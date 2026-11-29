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

final class GroupLink {
    interface Hike {
        void begin();
        void gps(boolean enabled);
        void point(double lat, double lon, double meters, boolean continued);
        void ended(boolean completed, String message);
        void changed();
    }

    private static final UUID UUID_ECO = UUID.fromString("2ba2aad0-76bc-4c80-acab-28fe78b0fb37");
    private static final long TURN_MS = 60_000;
    private static final int MAX_CLIENTS = 7;
    private final Handler loop = new Handler(Looper.getMainLooper());
    private final Hike hike;
    private final String mountain;
    private final String code;
    private final boolean host;
    private final ArrayList<Peer> peers = new ArrayList<>();
    private final ArrayList<Peer> waiting = new ArrayList<>();
    private final Runnable turnEnd = this::endLocalTurn;
    private final Runnable watchdog = () -> finish(false, "동행 GPS 교대를 확인하지 못해 기록을 중단했어요.");
    private BluetoothServerSocket server;
    private Peer connection;
    private boolean running;
    private boolean closed;
    private boolean ready;
    private boolean ownGps;
    private long deadline;
    private int turn;
    private int sequence;
    private int members = 1;

    GroupLink(BluetoothAdapter adapter, Hike hike, String mountain, String address, String pin) throws IOException {
        this.hike = hike;
        this.mountain = mountain;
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

    JSONObject state() {
        return packet("group", "mountain", mountain, "host", host, "code", host ? code : "", "ready", ready,
                "members", host ? peers.size() + 1 : members, "running", running,
                "gps", ownGps, "turn", running ? (turn % (members) + 1) : 0);
    }

    void start() {
        if (!host || closed || running || peers.isEmpty()) return;
        members = peers.size() + 1;
        running = true;
        hike.begin();
        if (closed) return;
        broadcast(packet("begin", "members", members));
        openTurn();
    }

    boolean ownsGps() {
        return ownGps && SystemClock.elapsedRealtime() < deadline;
    }

    void fix(double lat, double lon, double meters, boolean continued) {
        if (!ownsGps() || closed) return;
        JSONObject message = packet("fix", "turn", turn, "lat", lat, "lon", lon,
                "meters", meters, "continued", continued);
        if (host) commit(message);
        else connection.send(message);
    }

    void stop() {
        if (closed) return;
        if (!host && running) {
            ownGps = false;
            loop.removeCallbacks(turnEnd);
            hike.gps(false);
            connection.send(packet("end"));
            expectActivity();
            return;
        }
        finish(running, "");
    }

    void abort() {
        if (closed) return;
        shutdown();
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
                if (!closed) finish(false, "동행 연결이 끊어졌어요.");
            });
        }
    }

    private void connect(Peer peer) {
        try {
            peer.socket.connect();
            peer.send(packet("hello", "mountain", mountain, "code", code));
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
        if (waiting.remove(peer)) {
            if (!running && kind.equals("hello") && mountain.equals(msg.optString("mountain"))
                    && code.equals(msg.optString("code"))) {
                peers.add(peer);
                peer.send(packet("accepted"));
                broadcast(packet("members", "members", peers.size() + 1));
                hike.changed();
            } else {
                peer.send(packet("reject"), true);
            }
            return;
        }
        if (!peers.contains(peer)) return;
        if (kind.equals("end")) {
            finish(running, "");
        } else if (running && currentPeer() == peer && msg.optInt("turn", -1) == turn) {
            if (kind.equals("fix")) commit(msg);
            if (kind.equals("released")) advance();
        }
    }

    private void receiveAsClient(JSONObject msg) {
        switch (msg.optString("kind")) {
            case "accepted":
                ready = true;
                hike.changed();
                break;
            case "reject":
                finish(false, "동행 코드 또는 선택한 산이 방장과 달라요.");
                break;
            case "members":
                if (!running) members = msg.optInt("members", 1);
                hike.changed();
                break;
            case "begin":
                if (!ready || running) return;
                members = msg.optInt("members", 2);
                running = true;
                hike.begin();
                expectActivity();
                break;
            case "turn":
                if (!running || closed) return;
                turn = msg.optInt("turn", -1);
                if (msg.optBoolean("you")) startLocalTurn();
                else hike.changed();
                expectActivity();
                break;
            case "point":
                if (!running || msg.optInt("sequence", -1) != sequence) {
                    finish(false, "공통 경로의 순서가 끊겨 기록을 중단했어요.");
                    return;
                }
                sequence++;
                applyPoint(msg);
                break;
            case "done":
                boolean inSync = msg.optInt("points", -1) == sequence;
                finish(msg.optBoolean("completed") && inSync,
                        inSync ? msg.optString("message") : "공통 경로의 마지막 점을 받지 못했어요.");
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
        int slot = turn % members;
        return slot == 0 ? null : peers.get(slot - 1);
    }

    private void openTurn() {
        Peer selected = currentPeer();
        for (Peer peer : peers) peer.send(packet("turn", "turn", turn, "you", peer == selected));
        if (selected == null) startLocalTurn();
        else {
            expectActivity();
            hike.changed();
        }
    }

    private void startLocalTurn() {
        ownGps = true;
        deadline = SystemClock.elapsedRealtime() + TURN_MS;
        hike.gps(true);
        if (!closed) loop.postDelayed(turnEnd, TURN_MS);
        hike.changed();
    }

    private void endLocalTurn() {
        if (closed || !ownGps) return;
        ownGps = false;
        hike.gps(false);
        if (closed) return;
        if (host) advance();
        else {
            connection.send(packet("released", "turn", turn));
            hike.changed();
        }
    }

    private void advance() {
        loop.removeCallbacks(watchdog);
        turn++;
        openTurn();
    }

    private void expectActivity() {
        loop.removeCallbacks(watchdog);
        loop.postDelayed(watchdog, TURN_MS + 25_000);
    }

    private void disconnected(Peer peer) {
        if (closed) return;
        peer.close();
        if (waiting.remove(peer)) return;
        if (!host || (peers.contains(peer) && running)) {
            finish(false, "동행 연결이 끊어져 공통 기록을 중단했어요.");
        } else if (peers.remove(peer)) {
            broadcast(packet("members", "members", peers.size() + 1));
            hike.changed();
        }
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
        hike.gps(false);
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
