package org.zetamesh.gnss.v3;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.Closeable;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.IntSupplier;

final class GroupLink {
    interface Hike {
        void begin();
        void gps(boolean enabled);
        void point(double lat, double lon, double meters, boolean continued);
        void ended(boolean completed, String message);
        void fallbackToSolo(String message);
        void changed();
    }

    private static final UUID UUID_ECO = UUID.fromString("2ba2aad0-76bc-4c80-acab-28fe78b0fb37");
    static final long TURN_MS = 5 * 60_000L; // 5분 기준 교대
    private static final long SHORT_TURN_MS = 2 * 60_000L; // 전원 저배터리 시 단축 주기
    private static final long WATCHDOG_GRACE_MS = 35_000L;
    private static final int LOW_BATTERY_PCT = 20;
    private static final int MAX_CLIENTS = 7;

    private final Handler loop = new Handler(Looper.getMainLooper());
    private final Hike hike;
    private final IntSupplier batteryReader;
    private final String mountain;
    private final String code;
    private final boolean host;
    private String policy;
    private final ArrayList<Peer> peers = new ArrayList<>();
    private final ArrayList<Peer> waiting = new ArrayList<>();
    private final Runnable turnEnd = this::endLocalTurn;
    private final Runnable watchdog = this::onWatchdogTimeout;
    private BluetoothServerSocket server;
    private Peer connection;
    private boolean running;
    private boolean closed;
    private boolean ready;
    private boolean ownGps;
    private long deadline;
    private long currentTurnDurationMs = TURN_MS;
    private int turnStep;
    private int activeSlot = 0; // 0 = host, 1..N = peers.get(slot - 1)
    private int turnBattery = -1;
    private int sequence;
    private int members = 1;

    GroupLink(BluetoothAdapter adapter, Hike hike, IntSupplier batteryReader,
              String mountain, String address, String pin, String requestedPolicy) throws IOException {
        this.hike = hike;
        this.batteryReader = batteryReader;
        this.mountain = mountain;
        this.policy = normalizePolicy(requestedPolicy);
        host = address == null;
        code = host ? String.format(Locale.US, "%06d", new SecureRandom().nextInt(1_000_000)) : pin;
        if (host) {
            server = adapter.listenUsingRfcommWithServiceRecord("Eco Trekking", UUID_ECO);
            BluetoothServerSocket listener = server;
            startThread(() -> accept(listener));
        } else {
            BluetoothDevice device = adapter.getRemoteDevice(address);
            connection = new Peer(device.createRfcommSocketToServiceRecord(UUID_ECO));
            Peer peer = connection;
            loop.postDelayed(() -> {
                if (!closed && !ready) finish(false, "방장에게 연결하지 못했어요. 산과 동행 코드를 확인해 주세요.");
            }, 20_000);
            startThread(() -> connect(peer));
        }
    }

    private static String normalizePolicy(String raw) {
        if ("time5m".equals(raw) || "battery".equals(raw)) return raw;
        return "hybrid";
    }

    private int readLocalBattery() {
        int pct = batteryReader == null ? -1 : batteryReader.getAsInt();
        return (pct >= 1 && pct <= 100) ? pct : -1;
    }

    JSONObject state() {
        int myBatt = readLocalBattery();
        int shownMembers = host ? peers.size() + 1 : members;
        int shownTurnDevice = running ? (activeSlot + 1) : 0;
        return packet("group",
                "mountain", mountain,
                "host", host,
                "code", host ? code : "",
                "ready", ready,
                "members", shownMembers,
                "running", running,
                "gps", ownGps,
                "turn", shownTurnDevice,
                "policy", policy,
                "myBattery", myBatt,
                "turnBattery", running ? turnBattery : myBatt,
                "turnMinutes", (int) (currentTurnDurationMs / 60_000L));
    }

    void start() {
        if (!host || closed || running || peers.isEmpty()) return;
        members = peers.size() + 1;
        running = true;
        turnStep = 0;
        activeSlot = pickNextSlot(-1);
        hike.begin();
        if (closed) return;
        broadcast(packet("begin", "members", members, "policy", policy));
        openTurn();
    }

    boolean ownsGps() {
        return ownGps && SystemClock.elapsedRealtime() < deadline;
    }

    void fix(double lat, double lon, double meters, boolean continued) {
        if (!ownsGps() || closed) return;
        int batt = readLocalBattery();
        JSONObject message = packet("fix", "turn", turnStep, "lat", lat, "lon", lon,
                "meters", meters, "continued", continued, "battery", batt);
        if (host) {
            turnBattery = batt;
            commit(message);
        } else {
            connection.send(message);
        }
    }

    void stop() {
        if (closed) return;
        if (!host && running) {
            ownGps = false;
            loop.removeCallbacks(turnEnd);
            hike.gps(false);
            connection.send(packet("end"));
            expectActivity(TURN_MS);
            return;
        }
        finish(running, "");
    }

    void abort() {
        if (closed) return;
        shutdown();
    }

    private int batteryOfSlot(int slot) {
        if (slot == 0) return readLocalBattery();
        int idx = slot - 1;
        if (idx >= 0 && idx < peers.size()) return peers.get(idx).batteryPct;
        return -1;
    }

    private int effectiveBattery(int slot) {
        int b = batteryOfSlot(slot);
        return b > 0 ? b : 65; // 미수신 시 중립값 65% 가정
    }

    private int pickNextSlot(int prevSlot) {
        int total = peers.size() + 1;
        if (total <= 1) return 0;

        boolean anyHealthy = false;
        int maxBatt = -1;
        for (int s = 0; s < total; s++) {
            int b = effectiveBattery(s);
            if (b > LOW_BATTERY_PCT) anyHealthy = true;
            if (b > maxBatt) maxBatt = b;
        }
        currentTurnDurationMs = anyHealthy ? TURN_MS : SHORT_TURN_MS;

        if ("time5m".equals(policy)) {
            for (int step = 1; step <= total; step++) {
                int cand = (prevSlot + step + total) % total;
                if (!anyHealthy || effectiveBattery(cand) > LOW_BATTERY_PCT) return cand;
            }
            return (prevSlot + 1) % total;
        }

        if ("battery".equals(policy)) {
            int bestSlot = 0;
            int bestBatt = -1;
            for (int step = 1; step <= total; step++) {
                int cand = (Math.max(0, prevSlot) + step) % total;
                int b = effectiveBattery(cand);
                if (anyHealthy && b <= LOW_BATTERY_PCT) continue;
                if (b > bestBatt) {
                    bestBatt = b;
                    bestSlot = cand;
                }
            }
            return bestSlot;
        }

        // Default "hybrid": 5분 교대 + 배터리 잔량 우선 + 저배터리(20% 이하) 보호 + 연속 독점 완화
        int secondMax = -1;
        for (int s = 0; s < total; s++) {
            if (s == prevSlot) continue;
            int b = effectiveBattery(s);
            if (b > secondMax) secondMax = b;
        }
        boolean allowRepeatPrev = prevSlot >= 0 && (effectiveBattery(prevSlot) - secondMax >= 20);

        int bestSlot = -1;
        int bestBatt = -1;
        for (int step = 1; step <= total; step++) {
            int cand = (Math.max(0, prevSlot) + step) % total;
            int b = effectiveBattery(cand);
            if (anyHealthy && b <= LOW_BATTERY_PCT) continue;
            if (cand == prevSlot && !allowRepeatPrev && total > 1) continue;
            if (b > bestBatt) {
                bestBatt = b;
                bestSlot = cand;
            }
        }
        if (bestSlot >= 0) return bestSlot;
        return (prevSlot + 1) % total;
    }

    private void accept(BluetoothServerSocket listener) {
        try {
            while (true) {
                BluetoothSocket socket = listener.accept();
                loop.post(() -> {
                    if (closed || running || waiting.size() + peers.size() >= MAX_CLIENTS) {
                        close(socket);
                        return;
                    }
                    Peer peer = new Peer(socket);
                    waiting.add(peer);
                    loop.postDelayed(() -> {
                        if (waiting.remove(peer)) peer.close();
                    }, 10_000);
                    startThread(peer::read);
                });
            }
        } catch (IOException | SecurityException error) {
            loop.post(() -> {
                if (closed) return;
                if (running) detachToSolo("블루투스 연결이 끊어져 동행만 중단하고 내 GPS로 기록을 계속 이어갑니다.");
                else finish(false, "동행 대기 연결이 닫혔어요.");
            });
        }
    }

    private void connect(Peer peer) {
        try {
            peer.socket.connect();
            peer.send(packet("hello", "mountain", mountain, "code", code, "battery", readLocalBattery()));
            peer.read();
        } catch (IOException | SecurityException error) {
            loop.post(() -> disconnected(peer));
        }
    }

    private void receive(Peer peer, JSONObject msg) {
        if (closed) return;
        if (host) receiveAsHost(peer, msg);
        else receiveAsClient(msg);
    }

    private void receiveAsHost(Peer peer, JSONObject msg) {
        String kind = msg.optString("kind");
        int reportedBatt = msg.optInt("battery", -1);
        if (reportedBatt >= 1 && reportedBatt <= 100) peer.batteryPct = reportedBatt;

        if (waiting.remove(peer)) {
            if (!running && kind.equals("hello") && mountain.equals(msg.optString("mountain"))
                    && code.equals(msg.optString("code"))) {
                peers.add(peer);
                peer.send(packet("accepted", "policy", policy));
                broadcast(packet("members", "members", peers.size() + 1, "policy", policy));
                hike.changed();
            } else {
                peer.send(packet("reject"), true);
            }
            return;
        }
        if (!peers.contains(peer)) return;
        if (kind.equals("end")) {
            finish(running, "");
        } else if (kind.equals("battery")) {
            hike.changed();
        } else if (running && currentPeer() == peer && msg.optInt("turn", -1) == turnStep) {
            if (kind.equals("fix")) {
                if (peer.batteryPct > 0) turnBattery = peer.batteryPct;
                expectActivity(currentTurnDurationMs);
                commit(msg);
            }
            if (kind.equals("released")) advance();
        }
    }

    private void receiveAsClient(JSONObject msg) {
        switch (msg.optString("kind")) {
            case "accepted":
                ready = true;
                policy = normalizePolicy(msg.optString("policy", policy));
                hike.changed();
                break;
            case "reject":
                finish(false, "동행 코드 또는 선택한 코스가 방장과 달라요.");
                break;
            case "members":
                if (!running) members = msg.optInt("members", 1);
                policy = normalizePolicy(msg.optString("policy", policy));
                hike.changed();
                break;
            case "begin":
                if (!ready || running) return;
                members = msg.optInt("members", 2);
                policy = normalizePolicy(msg.optString("policy", policy));
                running = true;
                hike.begin();
                expectActivity(TURN_MS);
                break;
            case "turn":
                if (!running || closed) return;
                turnStep = msg.optInt("turn", 0);
                activeSlot = msg.optInt("slot", 0);
                turnBattery = msg.optInt("turnBattery", -1);
                currentTurnDurationMs = Math.max(60_000L, msg.optLong("durationMs", TURN_MS));
                connection.send(packet("battery", "battery", readLocalBattery()));
                if (msg.optBoolean("you")) startLocalTurn();
                else {
                    if (ownGps) {
                        ownGps = false;
                        loop.removeCallbacks(turnEnd);
                        hike.gps(false);
                    }
                    hike.changed();
                }
                expectActivity(currentTurnDurationMs);
                break;
            case "point":
                if (!running) return;
                int incomingSeq = msg.optInt("sequence", sequence);
                if (incomingSeq >= sequence) sequence = incomingSeq + 1;
                expectActivity(currentTurnDurationMs);
                applyPoint(msg);
                break;
            case "done":
                finish(msg.optBoolean("completed", true), msg.optString("message", ""));
                break;
            default:
                break;
        }
    }

    private void commit(JSONObject msg) {
        double lat = msg.optDouble("lat"), lon = msg.optDouble("lon"), meters = msg.optDouble("meters");
        if (!Double.isFinite(lat) || !Double.isFinite(lon) || !Double.isFinite(meters)
                || Math.abs(lat) > 90 || Math.abs(lon) > 180 || meters < 0 || meters > 1500) return;
        JSONObject point = packet("point", "sequence", sequence++, "lat", lat, "lon", lon,
                "meters", meters, "continued", msg.optBoolean("continued"));
        applyPoint(point);
        if (!closed) broadcast(point);
    }

    private void applyPoint(JSONObject msg) {
        hike.point(msg.optDouble("lat"), msg.optDouble("lon"), msg.optDouble("meters"), msg.optBoolean("continued"));
    }

    private Peer currentPeer() {
        if (activeSlot <= 0 || activeSlot > peers.size()) return null;
        return peers.get(activeSlot - 1);
    }

    private void openTurn() {
        members = peers.size() + 1;
        if (activeSlot >= members) activeSlot = 0;
        turnBattery = batteryOfSlot(activeSlot);
        Peer selected = currentPeer();
        for (Peer peer : peers) {
            peer.send(packet("turn",
                    "turn", turnStep,
                    "slot", activeSlot,
                    "turnBattery", turnBattery,
                    "durationMs", currentTurnDurationMs,
                    "you", peer == selected));
        }
        if (selected == null) {
            startLocalTurn();
        } else {
            if (ownGps) {
                ownGps = false;
                loop.removeCallbacks(turnEnd);
                hike.gps(false);
            }
            expectActivity(currentTurnDurationMs);
            hike.changed();
        }
    }

    private void startLocalTurn() {
        ownGps = true;
        deadline = SystemClock.elapsedRealtime() + currentTurnDurationMs;
        hike.gps(true);
        loop.removeCallbacks(turnEnd);
        if (!closed) loop.postDelayed(turnEnd, currentTurnDurationMs);
        hike.changed();
    }

    private void endLocalTurn() {
        if (closed || !ownGps) return;
        ownGps = false;
        hike.gps(false);
        if (closed) return;
        if (host) advance();
        else {
            connection.send(packet("released", "turn", turnStep, "battery", readLocalBattery()));
            hike.changed();
        }
    }

    private void advance() {
        loop.removeCallbacks(watchdog);
        turnStep++;
        activeSlot = pickNextSlot(activeSlot);
        openTurn();
    }

    private void expectActivity(long baseDurationMs) {
        loop.removeCallbacks(watchdog);
        loop.postDelayed(watchdog, baseDurationMs + WATCHDOG_GRACE_MS);
    }

    private void onWatchdogTimeout() {
        if (closed) return;
        if (!running) {
            finish(false, "동행 연결 대기 시간이 지났어요.");
            return;
        }
        if (host) {
            Peer stuck = currentPeer();
            if (stuck != null) {
                peers.remove(stuck);
                stuck.close();
            }
            if (!peers.isEmpty()) {
                members = peers.size() + 1;
                broadcast(packet("members", "members", members, "policy", policy));
                advance();
                return;
            }
        }
        detachToSolo("동행 응답이 없거나 거리가 멀어져 동행만 종료하고, 내 GPS로 경로 기록을 계속 이어갑니다.");
    }

    private void disconnected(Peer peer) {
        if (closed) return;
        peer.close();
        if (waiting.remove(peer)) return;

        if (!host) {
            if (running) {
                detachToSolo("블루투스 거리가 멀어져 동행만 종료하고, 내 GPS로 경로 기록을 계속 이어갑니다.");
            } else {
                finish(false, "방장과의 블루투스 연결이 끊어졌어요.");
            }
            return;
        }

        boolean wasCurrent = (currentPeer() == peer);
        if (peers.remove(peer)) {
            members = peers.size() + 1;
            if (running) {
                if (peers.isEmpty()) {
                    detachToSolo("동행 참가자와 블루투스 거리가 멀어져 동행만 종료하고, 내 GPS로 경로 기록을 계속 이어갑니다.");
                } else {
                    broadcast(packet("members", "members", members, "policy", policy));
                    if (wasCurrent) advance();
                    else {
                        if (activeSlot > peers.size()) activeSlot = 0;
                        hike.changed();
                    }
                }
            } else {
                broadcast(packet("members", "members", members, "policy", policy));
                hike.changed();
            }
        }
    }

    private void detachToSolo(String reason) {
        shutdown();
        hike.fallbackToSolo(reason);
    }

    private void finish(boolean completed, String message) {
        if (host) {
            for (Peer peer : peers) peer.send(packet("done", "completed", completed, "message", message, "points", sequence), true);
            peers.clear();
        }
        shutdown();
        hike.ended(completed, message);
    }

    private void shutdown() {
        closed = true;
        ownGps = false;
        loop.removeCallbacksAndMessages(null);
        close(server);
        close(connection);
        for (Peer peer : peers) peer.close();
        for (Peer peer : waiting) peer.close();
    }

    private void broadcast(JSONObject message) {
        for (Peer peer : peers) peer.send(message);
    }

    private void startThread(Runnable task) {
        Thread thread = new Thread(task, "eco-group-bluetooth");
        thread.setDaemon(true);
        thread.start();
    }

    private static JSONObject packet(String kind, Object... fields) {
        JSONObject msg = new JSONObject();
        try {
            msg.put("kind", kind);
            for (int i = 0; i < fields.length; i += 2) msg.put((String) fields[i], fields[i + 1]);
            return msg;
        } catch (JSONException error) {
            throw new IllegalArgumentException(error);
        }
    }

    private static void close(Closeable item) {
        if (item == null) return;
        try { item.close(); } catch (IOException ignored) { }
    }

    private final class Peer implements Closeable {
        final BluetoothSocket socket;
        final ExecutorService writes = Executors.newSingleThreadExecutor();
        volatile int batteryPct = -1;
        boolean closing;

        Peer(BluetoothSocket socket) { this.socket = socket; }

        void send(JSONObject message) { send(message, false); }

        synchronized void send(JSONObject message, boolean last) {
            if (closing || writes.isShutdown()) return;
            closing = last;
            if (last) new Handler(Looper.getMainLooper()).postDelayed(this::close, 5_000);
            writes.execute(() -> {
                try {
                    new DataOutputStream(socket.getOutputStream()).writeUTF(message.toString());
                } catch (IOException | SecurityException error) {
                    loop.post(() -> disconnected(this));
                } finally {
                    if (last) close();
                }
            });
        }

        void read() {
            try {
                DataInputStream stream = new DataInputStream(socket.getInputStream());
                while (true) {
                    String data = stream.readUTF();
                    if (data.length() > 1024) break;
                    JSONObject message = new JSONObject(data);
                    loop.post(() -> receive(this, message));
                }
            } catch (IOException | JSONException | SecurityException ignored) {
            }
            loop.post(() -> disconnected(this));
        }

        @Override public synchronized void close() {
            closing = true;
            GroupLink.close(socket);
            writes.shutdownNow();
        }
    }
}
