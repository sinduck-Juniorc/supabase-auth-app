package org.zetamesh.gnss.v3;

import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.bluetooth.le.AdvertiseCallback;
import android.bluetooth.le.AdvertiseData;
import android.bluetooth.le.AdvertiseSettings;
import android.bluetooth.le.BluetoothLeAdvertiser;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.Closeable;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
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

    static final class DiscoveredHost {
        final BluetoothDevice device;
        final int psm;
        final int mountainIdx;
        final int roomTag;
        final String hostName;
        final int rssi;
        final long seenAtMs;

        DiscoveredHost(BluetoothDevice device, int psm, int mountainIdx, int roomTag,
                       String hostName, int rssi, long seenAtMs) {
            this.device = device;
            this.psm = psm;
            this.mountainIdx = mountainIdx;
            this.roomTag = roomTag;
            this.hostName = hostName == null ? "" : hostName;
            this.rssi = rssi;
            this.seenAtMs = seenAtMs;
        }
    }

    static final ConcurrentHashMap<String, DiscoveredHost> DISCOVERED_HOSTS = new ConcurrentHashMap<>();
    static final UUID UUID_ECO = UUID.fromString("2ba2aad0-76bc-4c80-acab-28fe78b0fb37");
    static final ParcelUuid PARCEL_UUID_BEACON = ParcelUuid.fromString("0000ec07-0000-1000-8000-00805f9b34fb");
    static final ParcelUuid PARCEL_UUID_NAME = ParcelUuid.fromString("0000ec08-0000-1000-8000-00805f9b34fb");
    static final String[] COURSE_NAMES = {"일상 산책", "북한산", "지리산", "팔공산", "무등산", "내장산"};

    static final long TURN_MS = 5 * 60_000L; // 5분 기준 교대
    private static final long SHORT_TURN_MS = 2 * 60_000L; // 전원 저배터리 시 단축 주기
    private static final long WATCHDOG_GRACE_MS = 35_000L;
    private static final int LOW_BATTERY_PCT = 20;
    private static final int MAX_CLIENTS = 7;

    private final Handler loop = new Handler(Looper.getMainLooper());
    private final BluetoothAdapter adapter;
    private final Hike hike;
    private final IntSupplier batteryReader;
    private final String mountain;
    private final String code;
    private final int roomTag;
    private final boolean host;
    private String policy;
    private final ArrayList<Peer> peers = new ArrayList<>();
    private final ArrayList<Peer> waiting = new ArrayList<>();
    private final Runnable turnEnd = this::endLocalTurn;
    private final Runnable watchdog = this::onWatchdogTimeout;
    private BluetoothServerSocket server;
    private BluetoothServerSocket insecureServer;
    private BluetoothServerSocket l2capServer;
    private BluetoothLeAdvertiser advertiser;
    private AdvertiseCallback advertiseCallback;
    private int hostPsm;
    private Peer connection;
    private boolean running;
    private boolean closed;
    private boolean ready;
    private boolean confirmed;
    private boolean ownGps;
    private long deadline;
    private long currentTurnDurationMs = TURN_MS;
    private int turnStep;
    private int activeSlot = 0; // 0 = host, 1..N = peers.get(slot - 1)
    private int turnBattery = -1;
    private int sequence;
    private int members = 1;
    private int nextNumber = 2;
    private int myNumber;

    GroupLink(BluetoothAdapter adapter, Hike hike, IntSupplier batteryReader,
              String mountain, String address, String pin, String requestedPolicy) throws IOException {
        this.adapter = adapter;
        this.hike = hike;
        this.batteryReader = batteryReader;
        this.mountain = mountain;
        this.policy = normalizePolicy(requestedPolicy);
        host = address == null;
        SecureRandom rng = new SecureRandom();
        code = host ? String.format(Locale.US, "%06d", rng.nextInt(1_000_000)) : pin;
        roomTag = host ? (10 + rng.nextInt(90)) : 0;

        if (host) {
            try { adapter.cancelDiscovery(); } catch (SecurityException ignored) { }
            int psm = 0;
            try {
                l2capServer = adapter.listenUsingInsecureL2capChannel();
                psm = l2capServer.getPsm();
                BluetoothServerSocket l2Listener = l2capServer;
                startThread(() -> accept(l2Listener));
            } catch (IOException | RuntimeException e) {
                Log.w("EcoTrekking", "L2CAP listener unavailable, falling back to RFCOMM", e);
            }
            try {
                insecureServer = adapter.listenUsingInsecureRfcommWithServiceRecord("Eco Trekking", UUID_ECO);
                BluetoothServerSocket insListener = insecureServer;
                startThread(() -> accept(insListener));
            } catch (IOException | RuntimeException e) {
                Log.w("EcoTrekking", "Insecure RFCOMM listener unavailable", e);
            }
            server = adapter.listenUsingRfcommWithServiceRecord("Eco Trekking", UUID_ECO);
            BluetoothServerSocket listener = server;
            startThread(() -> accept(listener));

            hostPsm = psm;
            startBleBeacon(psm);
        } else {
            try { adapter.cancelDiscovery(); } catch (SecurityException ignored) { }
            loop.postDelayed(() -> {
                if (!closed && !ready) finish(false, "방장에게 연결하지 못했어요. 코스와 6자리 코드를 확인해 주세요.");
            }, 22_000);
            startThread(() -> connectToHost(address));
        }
    }

    private static byte[] truncateUtf8(String text, int maxBytes) {
        if (text == null || text.isEmpty()) return new byte[0];
        byte[] full = text.trim().getBytes(StandardCharsets.UTF_8);
        if (full.length <= maxBytes) return full;
        int len = maxBytes;
        while (len > 0 && (full[len] & 0xC0) == 0x80) len--;
        return Arrays.copyOf(full, len);
    }

    private void startBleBeacon(int psm) {
        try {
            advertiser = adapter.getBluetoothLeAdvertiser();
            if (advertiser == null) return;
            int courseIdx = Math.max(0, Arrays.asList(COURSE_NAMES).indexOf(mountain));
            byte[] payload = new byte[]{
                    1,
                    (byte) (courseIdx & 0xFF),
                    (byte) ((psm >> 8) & 0xFF),
                    (byte) (psm & 0xFF),
                    (byte) (roomTag & 0xFF)
            };
            String localName = "";
            try { localName = adapter.getName(); } catch (SecurityException ignored) { }
            byte[] nameBytes = truncateUtf8(localName, 14);

            AdvertiseSettings settings = new AdvertiseSettings.Builder()
                    .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
                    .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
                    .setConnectable(true)
                    .setTimeout(0)
                    .build();
            AdvertiseData primary = new AdvertiseData.Builder()
                    .setIncludeDeviceName(false)
                    .setIncludeTxPowerLevel(false)
                    .addServiceUuid(PARCEL_UUID_BEACON)
                    .addServiceData(PARCEL_UUID_BEACON, payload)
                    .build();
            AdvertiseData.Builder scanRespBuilder = new AdvertiseData.Builder()
                    .setIncludeDeviceName(false)
                    .setIncludeTxPowerLevel(false);
            if (nameBytes.length > 0) {
                scanRespBuilder.addServiceData(PARCEL_UUID_NAME, nameBytes);
            }
            AdvertiseData scanResp = scanRespBuilder.build();
            advertiseCallback = new AdvertiseCallback() {
                @Override public void onStartFailure(int errorCode) {
                    Log.w("EcoTrekking", "BLE beacon advertise failed: " + errorCode);
                }
            };
            advertiser.startAdvertising(settings, primary, scanResp, advertiseCallback);
        } catch (RuntimeException error) {
            Log.w("EcoTrekking", "Unable to start BLE room beacon", error);
        }
    }

    private void restartBleBeaconIfOpen() {
        if (!host || closed || running) return;
        stopBleBeacon();
        if (peers.size() >= MAX_CLIENTS) return;
        startBleBeacon(hostPsm);
    }

    private void stopBleBeacon() {
        if (advertiser != null && advertiseCallback != null) {
            try { advertiser.stopAdvertising(advertiseCallback); }
            catch (RuntimeException ignored) { }
        }
        advertiseCallback = null;
        advertiser = null;
    }

    private void connectToHost(String address) {
        DiscoveredHost beaconHost = DISCOVERED_HOSTS.get(address);
        BluetoothSocket connectedSocket = null;

        // 1. Try direct BLE L2CAP channel first if discovered via Eco Trekking BLE room beacon (no pairing needed!)
        if (beaconHost != null && beaconHost.psm > 0) {
            try {
                BluetoothSocket sock = beaconHost.device.createInsecureL2capChannel(beaconHost.psm);
                sock.connect();
                connectedSocket = sock;
            } catch (IOException | SecurityException e) {
                Log.w("EcoTrekking", "BLE L2CAP connect failed, trying RFCOMM fallback", e);
            }
        }

        // 2. Fallback to Insecure RFCOMM (no pairing needed for Classic-discovered devices)
        if (connectedSocket == null) {
            try {
                BluetoothDevice dev = beaconHost != null ? beaconHost.device : adapter.getRemoteDevice(address);
                BluetoothSocket sock = dev.createInsecureRfcommSocketToServiceRecord(UUID_ECO);
                sock.connect();
                connectedSocket = sock;
            } catch (IOException | SecurityException e) {
                Log.w("EcoTrekking", "Insecure RFCOMM connect failed, trying bonded RFCOMM", e);
            }
        }

        // 3. Fallback to standard Secure RFCOMM for pre-paired devices
        if (connectedSocket == null) {
            try {
                BluetoothDevice dev = beaconHost != null ? beaconHost.device : adapter.getRemoteDevice(address);
                BluetoothSocket sock = dev.createRfcommSocketToServiceRecord(UUID_ECO);
                sock.connect();
                connectedSocket = sock;
            } catch (IOException | SecurityException e) {
                Log.w("EcoTrekking", "All Bluetooth connect methods failed", e);
                loop.post(() -> {
                    if (!closed) finish(false, "방장 기기에 연결할 수 없어요. 방장 화면이 열려 있는지 확인해 주세요.");
                });
                return;
            }
        }

        if (closed) {
            close(connectedSocket);
            return;
        }
        Peer peer = new Peer(connectedSocket);
        connection = peer;
        peer.send(packet("hello", "mountain", mountain, "code", code, "battery", readLocalBattery()));
        peer.read();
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
        JSONArray roster = new JSONArray();
        int prepared = 0;
        int started = 0;
        for (Peer peer : peers) {
            roster.put(packet("member", "id", peer.id, "number", peer.number, "name", peer.name));
            if (peer.prepared) prepared++;
            if (peer.started) started++;
        }
        int shownMembers = host ? peers.size() + 1 : members;
        int shownTurnDevice = running ? (activeSlot + 1) : 0;
        return packet("group",
                "mountain", mountain,
                "host", host,
                "code", host ? code : "",
                "roomTag", host ? roomTag : 0,
                "roster", roster, "myNumber", myNumber, "capacity", MAX_CLIENTS + 1,
                "ready", ready, "confirmed", confirmed, "prepared", prepared, "started", started,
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
        if (closed || running) return;
        if (!host) {
            if (ready && !confirmed && connection != null) {
                confirmed = true;
                connection.send(packet("prepared"));
                hike.changed();
            }
            return;
        }
        if (peers.isEmpty()) return;
        for (Peer peer : peers) if (!peer.prepared) return;
        stopBleBeacon();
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
        } else if (connection != null) {
            connection.send(message);
        }
    }

    void stop() {
        if (closed) return;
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
        return b > 0 ? b : 65;
    }

    private int pickNextSlot(int prevSlot) {
        int total = peers.size() + 1;
        if (total <= 1) return 0;

        boolean anyHealthy = false;
        for (int s = 0; s < total; s++) {
            if (effectiveBattery(s) > LOW_BATTERY_PCT) anyHealthy = true;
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
            while (!closed) {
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
                    }, 12_000);
                    startThread(peer::read);
                });
            }
        } catch (IOException | SecurityException ignored) {
            // Normal when server socket is closed on start/shutdown; individual peer sockets handle live drops.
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
                peer.number = nextNumber++;
                try { peer.name = peer.socket.getRemoteDevice().getName(); } catch (SecurityException ignored) { }
                peers.add(peer);
                peer.send(packet("accepted", "policy", policy, "number", peer.number));
                broadcast(packet("members", "members", peers.size() + 1, "policy", policy));
                restartBleBeaconIfOpen();
                hike.changed();
            } else {
                peer.send(packet("reject"), true);
            }
            return;
        }
        if (!peers.contains(peer)) return;
        if (kind.equals("prepared") && !running) {
            peer.prepared = true;
            hike.changed();
        } else if (kind.equals("started") && running) {
            peer.started = true;
            hike.changed();
        } else if (kind.equals("end")) {
            disconnected(peer);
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
            case "kicked":
                if (running) detachToSolo("방장이 동행에서 내보냈어요. 내 GPS로 기록을 이어갑니다.");
                else finish(false, "방장이 동행에서 내보냈어요.");
                break;
            case "accepted":
                myNumber = msg.optInt("number");
                ready = true;
                policy = normalizePolicy(msg.optString("policy", policy));
                hike.changed();
                break;
            case "reject":
                finish(false, "동행 코드 또는 선택한 코스가 방장과 달라요.");
                break;
            case "members":
                members = msg.optInt("members", 1);
                activeSlot = msg.optInt("slot", activeSlot);
                policy = normalizePolicy(msg.optString("policy", policy));
                hike.changed();
                break;
            case "begin":
                if (!confirmed || running) return;
                members = msg.optInt("members", 2);
                policy = normalizePolicy(msg.optString("policy", policy));
                running = true;
                hike.begin();
                if (closed) return;
                hike.changed();
                connection.send(packet("started"));
                expectActivity(TURN_MS);
                break;
            case "turn":
                if (!running || closed) return;
                turnStep = msg.optInt("turn", 0);
                activeSlot = msg.optInt("slot", 0);
                turnBattery = msg.optInt("turnBattery", -1);
                currentTurnDurationMs = Math.max(60_000L, msg.optLong("durationMs", TURN_MS));
                if (connection != null) connection.send(packet("battery", "battery", readLocalBattery()));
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
        else if (connection != null) {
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
                disconnected(stuck);
                return;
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

        removeMember(peer);
    }

    void kick(String id) {
        if (!host || closed) return;
        for (Peer peer : peers) {
            if (peer.id.equals(id)) {
                peer.send(packet("kicked"), true);
                removeMember(peer);
                return;
            }
        }
    }

    private void removeMember(Peer peer) {
        int removedSlot = peers.indexOf(peer) + 1;
        if (removedSlot == 0) return;
        boolean wasCurrent = activeSlot == removedSlot;
        if (removedSlot <= activeSlot) activeSlot--;
        if (peers.remove(peer)) {
            members = peers.size() + 1;
            if (running) {
                if (peers.isEmpty()) {
                    detachToSolo("마지막 참가자의 연결이 종료되어, 내 GPS로 경로 기록을 계속 이어갑니다.");
                } else {
                    broadcast(packet("members", "members", members, "policy", policy, "slot", activeSlot));
                    if (wasCurrent) advance();
                    else {
                        if (activeSlot > peers.size()) activeSlot = 0;
                        hike.changed();
                    }
                }
            } else {
                restartBleBeaconIfOpen();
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
        stopBleBeacon();
        loop.removeCallbacksAndMessages(null);
        close(l2capServer);
        close(insecureServer);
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
        final String id = UUID.randomUUID().toString();
        int number;
        String name = "";
        boolean closing;
        boolean prepared;
        boolean started;

        Peer(BluetoothSocket socket) { this.socket = socket; }

        void send(JSONObject message) { send(message, false); }

        synchronized void send(JSONObject message, boolean last) {
            if (closing || writes.isShutdown()) return;
            closing = last;
            if (last) new Handler(Looper.getMainLooper()).postDelayed(this::close, 5_000);
            writes.execute(() -> {
                try {
                    DataOutputStream out = new DataOutputStream(socket.getOutputStream());
                    out.writeUTF(message.toString());
                    out.flush();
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
