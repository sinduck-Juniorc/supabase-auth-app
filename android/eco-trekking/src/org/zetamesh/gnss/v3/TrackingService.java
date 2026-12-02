package org.zetamesh.gnss.v3;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Handler;
import android.os.Build;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import java.io.IOException;

public final class TrackingService extends Service implements LocationListener {
    static final String START = "org.zetamesh.gnss.v3.START";
    static final String STOP = "org.zetamesh.gnss.v3.STOP";
    static final String KICK_MEMBER = "org.zetamesh.gnss.v3.KICK_MEMBER";
    static final String BEGIN_GROUP = "org.zetamesh.gnss.v3.BEGIN_GROUP";
    static final String CHANGED = "org.zetamesh.gnss.v3.CHANGED";
    static final String EXTRA_OWNER = "session_owner";
    private static final String CHANNEL = "hike";
    private static final long INTERVAL_MS = 5_000;
    private static final long GAP_MS = 120_000;
    private static final long CHECKPOINT_MS = 30_000;
    static long activeStartedAt;
    private static String message = "";
    // Keep the last session's owner so its completion message reaches only that account.
    private static String sessionOwner;
    static TrackingService current;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable checkpoint = this::saveProgress;
    private HikeStore store;
    private LocationManager locations;
    private long hikeId;
    private Location lastPoint;
    private Location lastSavedPoint;
    private long lastSavedAtMs;
    private long keepNoticeUntilMs;
    private long lastSignal;
    private long gpsStartedAt;
    private boolean gap;
    private boolean tracking;
    private GroupLink group;

    @Override public void onCreate() {
        super.onCreate();
        store = HikeStore.get(this);
        locations = getSystemService(LocationManager.class);
        current = this;
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? "" : intent.getAction();
        String caller = intent == null ? null : intent.getStringExtra(EXTRA_OWNER);
        if (caller == null || caller.isEmpty() || !caller.equals(CloudSyncManager.currentOwner(this))
                || (!START.equals(action) && !ownedBy(caller))) {
            if (!hasSession()) stopSelf(startId);
            return START_NOT_STICKY;
        }
        if (KICK_MEMBER.equals(action)) {
            if (group != null) group.kick(intent.getStringExtra("memberId"));
            return START_NOT_STICKY;
        }
        if (STOP.equals(action)) {
            if (group != null) group.stop();
            else if (hikeId != 0) end("completed", "");
            else stopSelf();
            return START_NOT_STICKY;
        }
        if (BEGIN_GROUP.equals(action) && group != null) {
            group.start();
            return START_NOT_STICKY;
        }
        if (!START.equals(action) || hikeId != 0 || group != null) {
            if (hikeId == 0 && group == null) stopSelf();
            return START_NOT_STICKY;
        }
        sessionOwner = caller;
        message = "";
        try {
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                throw new SecurityException("Precise location required");
            }
            if (!locations.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                throw new IllegalStateException("GPS disabled");
            }
            String mountain = intent.getStringExtra("mountain");
            String mode = intent.getStringExtra("mode");
            int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
            boolean collective = "host".equals(mode) || "join".equals(mode);
            if (collective && Build.VERSION.SDK_INT >= 31) types |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
            startForeground(1, notification("일상 산책".equals(mountain)), types);
            store.recover();
            if (collective) {
                group = new GroupLink(getSystemService(BluetoothManager.class).getAdapter(), new GroupLink.Hike() {
                    @Override public void begin() {
                        try { beginHike(mountain); }
                        catch (RuntimeException error) { storageFailure(error); }
                    }
                    @Override public void gps(boolean enabled) { toggleGps(enabled); }
                    @Override public void point(double lat, double lon, double meters, boolean continued) {
                        savePoint(lat, lon, meters, continued);
                    }
                    @Override public void ended(boolean completed, String info) {
                        group = null;
                        end(completed ? "completed" : "interrupted", info);
                    }
                    @Override public void fallbackToSolo(String info) {
                        group = null;
                        try {
                            if (hikeId == 0) beginHike(mountain);
                            toggleGps(true);
                            if (lastSavedPoint != null && SystemClock.elapsedRealtime() - lastSavedAtMs <= GAP_MS) {
                                Location seed = new Location(lastSavedPoint);
                                long nowNs = SystemClock.elapsedRealtimeNanos() - 1_000_000L;
                                seed.setElapsedRealtimeNanos(nowNs);
                                lastPoint = seed;
                                lastSignal = nowNs / 1_000_000L;
                                gpsStartedAt = lastSignal - 1L;
                                gap = false;
                            }
                            if (locations.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                                locations.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, INTERVAL_MS, 0f, TrackingService.this);
                            }
                            message = info;
                            keepNoticeUntilMs = SystemClock.elapsedRealtime() + 8_000L;
                            publish();
                        } catch (RuntimeException error) {
                            storageFailure(error);
                        }
                    }
                    @Override public void changed() { publish(); }
                }, this::readBatteryPct, mountain, intent.getStringExtra("address"),
                        intent.getStringExtra("pin"), intent.getStringExtra("policy"));
            } else {
                beginHike(mountain);
                toggleGps(true);
            }
            publish();
        } catch (IOException | RuntimeException error) {
            Log.e("EcoTrekking", "Unable to start location recording", error);
            end("interrupted", "시작할 수 없어요. GPS와 동행 모드의 Bluetooth 설정을 확인해 주세요.");
        }
        return START_NOT_STICKY;
    }

    private void beginHike(String mountain) {
        activeStartedAt = SystemClock.elapsedRealtime();
        hikeId = store.start(mountain, sessionOwner);
        handler.postDelayed(checkpoint, CHECKPOINT_MS);
    }

    boolean hasSession() {
        return hikeId != 0 || group != null;
    }

    boolean ownedBy(String owner) {
        return owner.equals(sessionOwner) && hasSession();
    }

    org.json.JSONObject groupState(String owner) {
        return group != null && owner.equals(sessionOwner) ? group.state() : null;
    }

    static String messageFor(String owner) {
        return owner.equals(sessionOwner) ? message : "";
    }

    private void toggleGps(boolean enabled) {
        if (!enabled) {
            if (tracking) locations.removeUpdates(this);
            tracking = false;
            return;
        }
        lastPoint = null;
        lastSignal = 0;
        gap = false;
        gpsStartedAt = SystemClock.elapsedRealtime();
        try {
            locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, INTERVAL_MS, 0f, this);
            tracking = true;
            if (group != null && locations.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locations.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, INTERVAL_MS, 0f, this);
            }
        } catch (RuntimeException error) {
            Log.e("EcoTrekking", "Unable to enable GPS for turn", error);
            end("interrupted", "GPS 기록을 시작할 수 없어요.");
        }
    }

    private Notification notification(boolean everydayWalk) {
        getSystemService(NotificationManager.class)
                .createNotificationChannel(new NotificationChannel(CHANNEL, "산행 기록", NotificationManager.IMPORTANCE_LOW));
        PendingIntent view = PendingIntent.getActivity(this, 0, new Intent(this, TrekkingActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent stop = PendingIntent.getService(this, 1,
                new Intent(this, TrackingService.class).setAction(STOP).putExtra(EXTRA_OWNER, sessionOwner),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_CANCEL_CURRENT);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_menu_mylocation)
                .setContentTitle("에코 트레킹")
                .setContentText(everydayWalk ? "일상 산책 경로를 기록하고 있어요." : "산행 경로를 기록하고 있어요.")
                .setOngoing(true).setContentIntent(view)
                .addAction(new Notification.Action.Builder(null, "기록 종료", stop).build()).build();
    }

    @Override public void onLocationChanged(Location point) {
        if (!tracking || (group != null && !group.ownsGps())
                || !point.hasAccuracy() || point.getAccuracy() > 28f) return;
        long signal = point.getElapsedRealtimeNanos() / 1_000_000;
        if (signal < gpsStartedAt || signal <= lastSignal) return;

        gap |= lastSignal != 0 && signal - lastSignal > GAP_MS;
        lastSignal = signal;
        boolean continued = lastPoint != null && !gap;
        double meters = continued ? lastPoint.distanceTo(point) : 0;
        if (continued && meters < Math.max(6.0, (lastPoint.getAccuracy() + point.getAccuracy()) * 0.62)) return;
        if (continued && meters > 12 * (signal - lastPoint.getElapsedRealtimeNanos() / 1_000_000) / 1000.0) {
            gap = true;
            return;
        }

        lastPoint = new Location(point);
        gap = false;
        if (group == null) savePoint(point.getLatitude(), point.getLongitude(), meters, continued);
        else group.fix(point.getLatitude(), point.getLongitude(), meters, continued);
    }

    private int readBatteryPct() {
        BatteryManager bm = getSystemService(BatteryManager.class);
        int pct = bm == null ? -1 : bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        return (pct >= 1 && pct <= 100) ? pct : -1;
    }

    private void savePoint(double lat, double lon, double meters, boolean continued) {
        try {
            store.addFix(hikeId, lat, lon, elapsed(), meters, continued);
            Location saved = new Location(LocationManager.GPS_PROVIDER);
            saved.setLatitude(lat);
            saved.setLongitude(lon);
            saved.setAccuracy(12f);
            lastSavedPoint = saved;
            lastSavedAtMs = SystemClock.elapsedRealtime();
            if (lastSavedAtMs >= keepNoticeUntilMs) message = "";
            publish();
        } catch (RuntimeException error) {
            storageFailure(error);
        }
    }

    @Override public void onProviderDisabled(String provider) {
        if (!LocationManager.GPS_PROVIDER.equals(provider)) return;
        gap = true;
        message = "GPS가 꺼져 있어요. 위치를 다시 켜면 기록을 이어갑니다.";
        publish();
    }

    @Override public void onProviderEnabled(String provider) {
        if (!LocationManager.GPS_PROVIDER.equals(provider)) return;
        message = "GPS 신호를 기다리는 중이에요.";
        publish();
    }

    private long elapsed() {
        return SystemClock.elapsedRealtime() - activeStartedAt;
    }

    private void saveProgress() {
        if (hikeId == 0) return;
        try {
            store.checkpoint(hikeId, elapsed(), "active");
            handler.postDelayed(checkpoint, CHECKPOINT_MS);
        } catch (RuntimeException error) {
            storageFailure(error);
        }
    }

    private void storageFailure(RuntimeException error) {
        Log.e("EcoTrekking", "Unable to persist location", error);
        end("interrupted", "저장 중 문제가 생겨 산행 기록을 중단했어요.");
    }

    private void end(String status, String text) {
        if (group != null) {
            GroupLink link = group;
            group = null;
            link.abort();
        }
        release();
        try {
            if (hikeId != 0) {
                store.checkpoint(hikeId, elapsed(), status);
                CloudSyncManager.syncAsync(getApplicationContext(), false, null);
            }
        } catch (RuntimeException error) {
            Log.e("EcoTrekking", "Unable to close hike", error);
            text = "종료 상태를 저장할 수 없어요. 앱을 다시 열어 기록을 확인해 주세요.";
        }
        hikeId = 0;
        activeStartedAt = 0;
        message = text;
        publish();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    private void release() {
        handler.removeCallbacks(checkpoint);
        toggleGps(false);
    }

    private void publish() {
        sendBroadcast(new Intent(CHANGED).setPackage(getPackageName()));
    }

    @Override public void onDestroy() {
        if (hikeId != 0 || group != null) end("interrupted", "산행 기록이 중단되었어요.");
        if (current == this) current = null;
        store.close();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
