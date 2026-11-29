package org.zetamesh.gnss.v3;

import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.Arrays;

public final class TrekkingActivity extends Activity {
    private static final String ORIGIN = "https://ecotrekking.appassets.androidplatform.net";
    private static final String PAGE = ORIGIN + "/index.html";
    private static final String[] MOUNTAINS = {"북한산", "지리산", "팔공산", "무등산", "내장산"};
    private static final int LOCATION = 10;
    private static final int BLUETOOTH = 11;
    private static final int NOTIFICATION = 12;
    private HikeStore store;
    private WebView web;
    private WebMessagePort port;
    private JSONObject pending;
    private boolean receiving;
    private final BroadcastReceiver observer = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            snapshot();
        }
    };

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        store = new HikeStore(this);
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setGeolocationEnabled(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return localFile(request.getUrl());
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (PAGE.equals(url)) attachPort();
            }
        });
        setContentView(web);
        getWindow().getDecorView().setOnApplyWindowInsetsListener(this::applyInsets);
        if (TrackingService.current == null) {
            try { store.recover(); }
            catch (RuntimeException error) { Log.e("EcoTrekking", "Unable to recover hike database", error); }
        }
        web.loadUrl(PAGE);
    }

    private WindowInsets applyInsets(View view, WindowInsets insets) {
        if (Build.VERSION.SDK_INT >= 35) {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            web.setPadding(bars.left, bars.top, bars.right, bars.bottom);
        }
        return insets;
    }

    private WebResourceResponse localFile(Uri uri) {
        String path = uri.getPath();
        if ("https".equals(uri.getScheme()) && "ecotrekking.appassets.androidplatform.net".equals(uri.getAuthority())
                && path != null && path.matches("/[a-z0-9.-]+")) {
            String mime;
            if (path.endsWith(".html")) mime = "text/html";
            else if (path.endsWith(".js")) mime = "text/javascript";
            else if (path.endsWith(".css")) mime = "text/css";
            else if (path.endsWith(".png")) mime = "image/png";
            else if (path.endsWith(".json")) mime = "application/json";
            else return blocked();
            try {
                return new WebResourceResponse(mime, mime.equals("image/png") ? null : "UTF-8",
                        getAssets().open(path.substring(1)));
            } catch (IOException ignored) { }
        }
        return blocked();
    }

    private WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
    }

    private void attachPort() {
        if (port != null) port.close();
        WebMessagePort[] channel = web.createWebMessageChannel();
        port = channel[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort channel, WebMessage message) {
                handle(message.getData());
            }
        });
        web.postWebMessage(new WebMessage("eco-trekking", new WebMessagePort[]{channel[1]}), Uri.parse(ORIGIN));
    }

    @Override public void onStart() {
        super.onStart();
        IntentFilter filter = new IntentFilter(TrackingService.CHANGED);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(observer, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(observer, filter);
        receiving = true;
        snapshot();
    }

    @Override public void onStop() {
        if (receiving) unregisterReceiver(observer);
        receiving = false;
        super.onStop();
    }

    @Override public void onDestroy() {
        if (port != null) port.close();
        web.destroy();
        store.close();
        super.onDestroy();
    }

    private void handle(String raw) {
        if (raw == null || raw.length() > 1024) return;
        try {
            JSONObject request = new JSONObject(raw);
            switch (request.optString("kind")) {
                case "state": snapshot(); break;
                case "history":
                    long before = request.optLong("before", Long.MAX_VALUE);
                    send(new JSONObject().put("kind", "history").put("before", request.optLong("before"))
                            .put("entries", store.history(before)));
                    break;
                case "route":
                    long id = request.getLong("id");
                    int from = Math.max(0, request.optInt("from"));
                    send(new JSONObject().put("kind", "route").put("id", id).put("from", from)
                            .put("route", store.route(id, from)));
                    break;
                case "launch": queueLaunch(request); break;
                case "stop": serviceCommand(TrackingService.STOP); break;
                case "beginGroup": serviceCommand(TrackingService.BEGIN_GROUP); break;
                case "devices":
                    if (hasBluetoothPermission()) pairedDevices();
                    else requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, BLUETOOTH);
                    break;
                case "bluetoothSettings": startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); break;
                default: break;
            }
        } catch (JSONException | RuntimeException error) {
            pending = null;
            Log.e("EcoTrekking", "Unable to handle app action", error);
            alert("요청을 처리할 수 없어요. 다시 시도해 주세요.");
        }
    }

    private void snapshot() {
        if (port == null) return;
        try {
            TrackingService service = TrackingService.current;
            JSONObject active = TrackingService.activeStartedAt == 0 ? null : store.active();
            if (active != null) active.put("elapsedMs", SystemClock.elapsedRealtime() - TrackingService.activeStartedAt);
            send(new JSONObject().put("kind", "state")
                    .put("active", active == null ? JSONObject.NULL : active)
                    .put("group", service == null ? JSONObject.NULL : service.groupState())
                    .put("message", TrackingService.message));
        } catch (JSONException | RuntimeException error) {
            Log.e("EcoTrekking", "Unable to read activity", error);
            alert("산행 정보를 읽을 수 없어요.");
        }
    }

    private void serviceCommand(String command) {
        if (TrackingService.current != null) startService(new Intent(this, TrackingService.class).setAction(command));
        else snapshot();
    }

    private boolean hasBluetoothPermission() {
        return Build.VERSION.SDK_INT < 31 || granted(Manifest.permission.BLUETOOTH_CONNECT);
    }

    private boolean granted(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private BluetoothAdapter bluetooth() {
        BluetoothManager manager = getSystemService(BluetoothManager.class);
        return manager == null ? null : manager.getAdapter();
    }

    private void pairedDevices() throws JSONException {
        BluetoothAdapter adapter = bluetooth();
        JSONArray devices = new JSONArray();
        boolean enabled = adapter != null && adapter.isEnabled();
        if (enabled) {
            for (BluetoothDevice device : adapter.getBondedDevices()) {
                if (device.getType() == BluetoothDevice.DEVICE_TYPE_LE) continue;
                devices.put(new JSONObject().put("address", device.getAddress())
                        .put("name", device.getName() == null ? device.getAddress() : device.getName()));
            }
        }
        send(new JSONObject().put("kind", "devices").put("enabled", enabled).put("devices", devices));
    }

    private void queueLaunch(JSONObject request) {
        if (pending != null || TrackingService.activeStartedAt != 0
                || (TrackingService.current != null && TrackingService.current.groupState() != null)) return;
        String mode = request.optString("mode");
        if (!Arrays.asList(MOUNTAINS).contains(request.optString("mountain"))
                || !Arrays.asList("solo", "host", "join").contains(mode)
                || ("join".equals(mode) && (!BluetoothAdapter.checkBluetoothAddress(request.optString("address"))
                    || !request.optString("pin").matches("[0-9]{6}")))) {
            alert("산과 동행 정보를 확인해 주세요.");
            return;
        }
        pending = request;
        launchWithPermissions();
    }

    private void launchWithPermissions() {
        if (pending == null) return;
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, LOCATION);
            return;
        }
        if (!"solo".equals(pending.optString("mode"))) {
            if (!hasBluetoothPermission()) {
                requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, BLUETOOTH);
                return;
            }
            BluetoothAdapter adapter = bluetooth();
            if (adapter == null || !adapter.isEnabled()) {
                pending = null;
                alert("Bluetooth를 켜고 동행 휴대폰을 페어링해 주세요.");
                return;
            }
        }
        if (Build.VERSION.SDK_INT >= 33 && !granted(Manifest.permission.POST_NOTIFICATIONS)
                && !getPreferences(MODE_PRIVATE).getBoolean("notificationAsked", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("notificationAsked", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION);
            return;
        }
        Intent intent = new Intent(this, TrackingService.class).setAction(TrackingService.START);
        for (String key : new String[]{"mode", "mountain", "address", "pin"}) {
            if (pending.has(key)) intent.putExtra(key, pending.optString(key));
        }
        pending = null;
        try { startForegroundService(intent); }
        catch (RuntimeException error) { alert("산행을 시작할 수 없어요. 앱 화면에서 다시 시도해 주세요."); }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == LOCATION && !granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            pending = null;
            alert("경로 기록에는 정확한 위치 권한이 필요해요. 앱의 위치 권한을 확인해 주세요.");
        } else if (code == BLUETOOTH && !hasBluetoothPermission()) {
            pending = null;
            alert("동행 모드에 필요한 주변 기기 권한을 허용해 주세요.");
        } else if (code == BLUETOOTH && pending == null) {
            try { pairedDevices(); }
            catch (JSONException | RuntimeException error) { alert("페어링된 기기를 읽을 수 없어요."); }
        } else {
            launchWithPermissions();
        }
    }

    private void alert(String message) {
        try { send(new JSONObject().put("kind", "alert").put("message", message)); }
        catch (JSONException error) { throw new IllegalStateException(error); }
    }

    private void send(JSONObject data) {
        if (port != null) port.postMessage(new WebMessage(data.toString()));
    }
}
