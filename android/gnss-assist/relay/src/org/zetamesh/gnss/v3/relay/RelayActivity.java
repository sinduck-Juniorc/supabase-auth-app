package org.zetamesh.gnss.v3.relay;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.*;
import android.widget.*;
import java.util.ArrayList;

public final class RelayActivity extends Activity implements SharedPreferences.OnSharedPreferenceChangeListener {
    private TextView result;
    private SharedPreferences report;
    private String pendingRole;
    private final ArrayList<Button> starts = new ArrayList<>();
    private Button stop;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) pendingRole = state.getString("role");
        report = getSharedPreferences("field", MODE_PRIVATE);
        ScrollView scroll = new ScrollView(this);
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        int pad = (int)(20 * getResources().getDisplayMetrics().density);
        body.setPadding(pad,pad,pad,pad);
        scroll.addView(body);
        TextView title = new TextView(this);
        title.setText("창가 BLE 측정 · 0.2.0"); title.setTextSize(24); body.addView(title);
        for (String role : new String[]{FieldService.RELAY, FieldService.SINK, FieldService.SOURCE}) {
            Button button = new Button(this);
            button.setText(role + " 시작");
            button.setOnClickListener(v -> authorize(role));
            starts.add(button); body.addView(button);
        }
        stop = new Button(this); stop.setText("측정 종료");
        stop.setOnClickListener(v -> startService(new Intent(this,FieldService.class).setAction(FieldService.STOP)));
        body.addView(stop);
        result = new TextView(this); result.setTextSize(18); result.setTextIsSelectable(true); body.addView(result);
        Button legacy = new Button(this); legacy.setText("이전 노트북 → 폰 → R4 모드");
        legacy.setOnClickListener(v -> startActivity(new Intent(this, LegacyRelayActivity.class)));
        starts.add(legacy); body.addView(legacy);
        setContentView(scroll);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state); state.putString("role", pendingRole);
    }
    @Override protected void onStart() {
        super.onStart(); report.registerOnSharedPreferenceChangeListener(this); render();
    }
    @Override protected void onStop() {
        report.unregisterOnSharedPreferenceChangeListener(this); super.onStop();
    }
    @Override public void onSharedPreferenceChanged(SharedPreferences prefs, String key) { render(); }
    private void render() {
        boolean running = FieldService.running;
        for (Button button : starts) button.setEnabled(!running);
        stop.setEnabled(running);
        String text = report.getString("summary", "1. 태블릿에서 최종 수신 시작\n2. 폰에서 중계 시작\n3. 두 화면을 잠그고 R4 RESET");
        if (!running && report.getBoolean("active", false)) text += "\n서비스 중단 · 마지막 저장값";
        result.setText(text);
    }
    private void authorize(String role) {
        pendingRole = role;
        ArrayList<String> needed = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31) {
            needed.add(Manifest.permission.BLUETOOTH_CONNECT);
            if (!FieldService.SOURCE.equals(role)) needed.add(Manifest.permission.BLUETOOTH_SCAN);
            if (!FieldService.SINK.equals(role)) needed.add(Manifest.permission.BLUETOOTH_ADVERTISE);
        } else if (!FieldService.SOURCE.equals(role)) needed.add(Manifest.permission.ACCESS_FINE_LOCATION);
        if (Build.VERSION.SDK_INT >= 33) needed.add(Manifest.permission.POST_NOTIFICATIONS);
        needed.removeIf(p -> checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED);
        if (needed.isEmpty()) begin();
        else requestPermissions(needed.toArray(new String[0]), 12);
    }
    @Override public void onRequestPermissionsResult(int code, String[] names, int[] grants) {
        super.onRequestPermissionsResult(code,names,grants);
        if (code != 12 || pendingRole == null || grants.length == 0) return;
        for (int i = 0; i < grants.length; ++i) {
            if (grants[i] != PackageManager.PERMISSION_GRANTED && !Manifest.permission.POST_NOTIFICATIONS.equals(names[i])) {
                result.setText("이 역할에 필요한 Bluetooth 또는 위치 권한을 허용해 주세요."); return;
            }
        }
        begin();
    }
    private void begin() {
        try { startForegroundService(new Intent(this,FieldService.class).setAction(pendingRole)); }
        catch (RuntimeException e) { result.setText("시작 실패 · " + e.getClass().getSimpleName()); }
    }
}
