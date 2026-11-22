package org.zetamesh.gnss.v3.relay;

import android.app.*;
import android.bluetooth.*;
import android.bluetooth.le.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.Locale;

public final class FieldService extends Service {
    static final String SOURCE = "송신", RELAY = "중계", SINK = "최종 수신", STOP = "종료";
    static boolean running;
    private static final long LIMIT_MS = 180000, PERIOD_MS = 3000, BURST_MS = 1200;
    private static final String CHANNEL = "field_trial";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable stopBurst = this::endAd;
    private PowerManager power;
    private PowerManager.WakeLock cpu;
    private BluetoothLeScanner scanner;
    private BluetoothLeAdvertiser advertiser;
    private ScanCallback listener;
    private AdvertiseCallback publication;
    private FieldTrial trial;
    private String role;
    private int attempts, advertised, advertisedDark, nextSeq, lastSeq;
    private long startTime, lastReceive, maxBetween;
    private boolean watchingRadio;
    private final BroadcastReceiver radio = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            int state = i.getIntExtra(BluetoothAdapter.EXTRA_STATE, -1);
            if (state == BluetoothAdapter.STATE_TURNING_OFF || state == BluetoothAdapter.STATE_OFF) finish("Bluetooth 꺼짐");
        }
    };

    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (STOP.equals(action)) { if (running) finish("사용자 종료"); else stopSelf(); return START_NOT_STICKY; }
        if (running) return START_NOT_STICKY;
        if (!SOURCE.equals(action) && !RELAY.equals(action) && !SINK.equals(action)) { stopSelf(); return START_NOT_STICKY; }
        role = action; trial = new FieldTrial();
        attempts = advertised = advertisedDark = nextSeq = 0; lastSeq = -1;
        startTime = SystemClock.elapsedRealtime(); lastReceive = maxBetween = 0;
        running = true;
        try {
            getSystemService(NotificationManager.class).createNotificationChannel(
                    new NotificationChannel(CHANNEL,"BLE 측정",NotificationManager.IMPORTANCE_LOW));
            int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
            if (Build.VERSION.SDK_INT == 30 && !SOURCE.equals(role)) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
            startForeground(1, notification(), type);
            power = getSystemService(PowerManager.class);
            cpu = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "EcoRelay:fieldTrial");
            cpu.acquire(LIMIT_MS + 5000);
            BluetoothAdapter adapter = getSystemService(BluetoothManager.class).getAdapter();
            if (adapter == null || !adapter.isEnabled()) { finish("Bluetooth를 켜고 다시 시작하세요."); return START_NOT_STICKY; }
            if (!SINK.equals(role)) {
                advertiser = adapter.getBluetoothLeAdvertiser();
                if (advertiser == null) { finish("BLE 광고를 지원하지 않습니다."); return START_NOT_STICKY; }
            }
            IntentFilter filter = new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED);
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(radio, filter, Context.RECEIVER_EXPORTED);
            else registerReceiver(radio, filter);
            watchingRadio = true;
            save("측정 중");
            handler.postDelayed(() -> finish("3분 측정 시간 종료"), LIMIT_MS);
            if (SOURCE.equals(role)) {
                trial.session = new SecureRandom().nextInt(); save("송신 대기 · 10초");
                handler.postDelayed(sendNext, 10000);
            } else {
                scanner = adapter.getBluetoothLeScanner();
                if (scanner == null) { finish("Bluetooth 스캔을 시작할 수 없습니다."); return START_NOT_STICKY; }
                listen();
            }
        } catch (RuntimeException e) { finish("시작 실패 · " + e.getClass().getSimpleName()); }
        return START_NOT_STICKY;
    }

    private Notification notification() {
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open = PendingIntent.getActivity(this,0,new Intent(this,RelayActivity.class),flags);
        PendingIntent stop = PendingIntent.getService(this,1,new Intent(this,FieldService.class).setAction(STOP),flags);
        return new Notification.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
                .setContentTitle("에코 트레킹 · " + role).setContentText("BLE 측정 중 · 최대 3분")
                .setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(null,"측정 종료",stop).build()).build();
    }

    private final Runnable sendNext = new Runnable() {
        @Override public void run() {
            if (!running) return;
            if (nextSeq == FieldTrial.TOTAL) { finish("송신 회차 완료"); return; }
            int seq = nextSeq++;
            attempts++; lastSeq = seq;
            publish(FieldTrial.SOURCE, seq);
            if (running) handler.postDelayed(this, PERIOD_MS);
        }
    };
    private void listen() {
        final int kind = RELAY.equals(role) ? FieldTrial.SOURCE : FieldTrial.RELAY;
        ScanFilter filter = new ScanFilter.Builder().setManufacturerData(RelayWire.COMPANY,
                new byte[]{'Z','R',1,(byte)kind}).build();
        listener = new ScanCallback() {
            @Override public void onScanFailed(int code) { if (listener == this) finish("스캔 실패 " + code); }
            @Override public void onScanResult(int type, ScanResult result) {
                if (listener != this || result.getScanRecord() == null) return;
                long at = result.getTimestampNanos() / 1000000L;
                if (at < startTime || SystemClock.elapsedRealtime() - at > 2000) return;
                byte[] data = result.getScanRecord().getManufacturerSpecificData(RelayWire.COMPANY);
                if (!trial.accept(data, kind, !power.isInteractive())) return;
                lastSeq = data[8] & 255;
                if (lastReceive != 0) maxBetween = Math.max(maxBetween, at - lastReceive);
                lastReceive = Math.max(lastReceive, at);
                if (RELAY.equals(role)) { attempts++; publish(FieldTrial.RELAY, lastSeq); }
                if (running) save("측정 중");
            }
        };
        scanner.startScan(Collections.singletonList(filter),new ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).setReportDelay(0).build(),listener);
    }
    private void publish(int kind, int seq) {
        endAd();
        final int bit = 1 << seq;
        publication = new AdvertiseCallback() {
            @Override public void onStartSuccess(AdvertiseSettings settings) {
                if (publication != this) return;
                advertised |= bit;
                if (!power.isInteractive()) advertisedDark |= bit;
                save("측정 중");
            }
            @Override public void onStartFailure(int code) { if (publication == this) finish("광고 시작 실패 " + code); }
        };
        try {
            advertiser.startAdvertising(new AdvertiseSettings.Builder().setConnectable(false)
                    .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY).setTimeout((int) BURST_MS).build(),
                    new AdvertiseData.Builder().addManufacturerData(RelayWire.COMPANY,FieldTrial.frame(kind,trial.session,seq)).build(),publication);
            handler.postDelayed(stopBurst, BURST_MS);
            save("측정 중");
        } catch (RuntimeException e) { finish("광고 오류 · " + e.getClass().getSimpleName()); }
    }
    private void endAd() {
        handler.removeCallbacks(stopBurst);
        AdvertiseCallback old = publication; publication = null;
        if (old != null) try { advertiser.stopAdvertising(old); } catch (RuntimeException ignored) {}
    }
    private void save(String state) {
        String id = trial.seen != 0 || SOURCE.equals(role) ? String.format(Locale.ROOT,"%08X",trial.session) : "대기";
        StringBuilder s = new StringBuilder(role).append(" · ").append(state).append("\n세션 ").append(id);
        if (!SINK.equals(role)) s.append("\n광고 시도 ").append(attempts).append(" · 시작 확인 ").append(Integer.bitCount(advertised))
                .append("\n화면 꺼짐 중 광고 시작 순번 ").append(FieldTrial.numbers(advertisedDark));
        if (!SOURCE.equals(role)) s.append("\n고유 수신 ").append(Integer.bitCount(trial.seen)).append(" / 계획 30")
                .append("\n수신 순번 ").append(FieldTrial.numbers(trial.seen))
                .append("\n화면 꺼짐 중 수신 순번 ").append(FieldTrial.numbers(trial.dark))
                .append("\n최장 수신 간격 ").append(Integer.bitCount(trial.seen) >= 2 ? maxBetween + " ms" : "산출 대기");
        if (lastSeq >= 0) s.append("\n최근 순번 ").append(lastSeq).append(" · 값 ").append(lastSeq & 1);
        getSharedPreferences("field",MODE_PRIVATE).edit().putBoolean("active",running).putString("summary",s.toString()).apply();
    }
    private void finish(String why) {
        if (!running) return;
        running = false;
        handler.removeCallbacksAndMessages(null);
        ScanCallback old = listener; listener = null;
        if (old != null) try { scanner.stopScan(old); } catch (RuntimeException ignored) {}
        endAd();
        if (watchingRadio) { unregisterReceiver(radio); watchingRadio = false; }
        if (cpu != null && cpu.isHeld()) cpu.release();
        save(why);
        stopForeground(STOP_FOREGROUND_REMOVE); stopSelf();
    }
    @Override public void onDestroy() { finish("서비스 종료"); super.onDestroy(); }
}
