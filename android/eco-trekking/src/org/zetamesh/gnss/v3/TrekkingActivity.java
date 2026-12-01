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
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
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

import javax.net.ssl.HttpsURLConnection;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.Locale;

public final class TrekkingActivity extends Activity {
    private static final String ORIGIN = "https://ecotrekking.appassets.androidplatform.net";
    private static final String PAGE = ORIGIN + "/index.html";
    private static final String[] MOUNTAINS = {"일상 산책", "북한산", "지리산", "팔공산", "무등산", "내장산"};
    private static final int MAX_DAILY_MAP_CALLS = 50;
    private static final String[] ZONE_STYLES = {
            "feature:all|element:labels|visibility:off",
            "feature:transit|visibility:off",
            "feature:administrative|visibility:off",
            "feature:landscape|element:geometry.fill|color:0xeae0c8",
            "feature:landscape|element:geometry.stroke|visibility:off",
            "feature:landscape.man_made|element:geometry.fill|color:0xf2c99b",
            "feature:landscape.man_made|element:geometry.stroke|visibility:off",
            "feature:landscape.natural|element:geometry.fill|color:0x8fd175",
            "feature:poi|element:geometry.stroke|visibility:off",
            "feature:poi.business|element:geometry.fill|color:0xf2c99b",
            "feature:poi.medical|element:geometry.fill|color:0xf2c99b",
            "feature:poi.government|element:geometry.fill|color:0xf2c99b",
            "feature:poi.park|element:geometry.fill|color:0x72bf60",
            "feature:poi.sports_complex|element:geometry.fill|color:0xc8e67a",
            "feature:poi.school|element:geometry.fill|color:0xc8e67a",
            "feature:water|element:geometry.fill|color:0x66bee0",
            "feature:road.highway|element:geometry.fill|color:0xdf9b46",
            "feature:road.highway|element:geometry.stroke|color:0xb87729",
            "feature:road.arterial|element:geometry.fill|color:0xeebe78",
            "feature:road.arterial|element:geometry.stroke|color:0xc99852",
            "feature:road.local|element:geometry.fill|color:0xffffff",
            "feature:road.local|element:geometry.stroke|color:0xe2d8c3"
    };
    private static final int LOCATION = 10;
    private static final int BLUETOOTH = 11;
    private static final int NOTIFICATION = 12;
    private final Object mapQuotaLock = new Object();
    private HikeStore store;
    private WebView web;
    private WebMessagePort port;
    private JSONObject pending;
    private boolean receiving;
    private Object backInvokedCallback;
    private long lastFallbackBackMs;
    private final BroadcastReceiver observer = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            snapshot();
        }
    };

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        store = HikeStore.get(this);
        CloudKeepAliveJobService.ensureScheduled(this);
        web = new WebView(this);
        web.setLayerType(View.LAYER_TYPE_HARDWARE, null);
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
        if (Build.VERSION.SDK_INT >= 33) {
            backInvokedCallback = Api33Back.register(this, this::requestSystemBack);
        }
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
            if ("/gmap-key.txt".equals(path) || "/supabase-config.json".equals(path)) return blocked();
            if ("/staticmap.png".equals(path)) return serveStaticMap(uri);
            String mime;
            if (path.endsWith(".html")) mime = "text/html";
            else if (path.endsWith(".js")) mime = "text/javascript";
            else if (path.endsWith(".css")) mime = "text/css";
            else if (path.endsWith(".png")) mime = "image/png";
            else if (path.endsWith(".jpg")) mime = "image/jpeg";
            else if (path.endsWith(".json")) mime = "application/json";
            else return blocked();
            try {
                boolean binary = mime.startsWith("image/");
                return new WebResourceResponse(mime, binary ? null : "UTF-8",
                        getAssets().open(path.substring(1)));
            } catch (IOException ignored) { }
        }
        return blocked();
    }

    private WebResourceResponse serveStaticMap(Uri uri) {
        try {
            double lat = Math.max(-85.0, Math.min(85.0, Double.parseDouble(uri.getQueryParameter("lat"))));
            double lon = Math.max(-180.0, Math.min(180.0, Double.parseDouble(uri.getQueryParameter("lon"))));
            int zoom = 16;
            String zParam = uri.getQueryParameter("zoom");
            if (zParam != null) zoom = Math.max(11, Math.min(17, Integer.parseInt(zParam)));
            String rawMode = uri.getQueryParameter("mode");
            String mode = ("terrain".equals(rawMode) || "hybrid".equals(rawMode)) ? rawMode : "zones";
            boolean isParkMap = !"zones".equals(mode);

            String latStr = String.format(Locale.US, "%.4f", lat);
            String lonStr = String.format(Locale.US, "%.4f", lon);
            String cacheSpec = "v4-" + mode + ":" + latStr + "," + lonStr + ":z" + zoom;
            String hash = shaHex("SHA-256", cacheSpec.getBytes(StandardCharsets.UTF_8));

            File mapDir = isParkMap
                    ? new File(getFilesDir(), "park_maps")
                    : new File(getCacheDir(), "maps");
            if (!mapDir.exists()) mapDir.mkdirs();
            File cacheFile = new File(mapDir, hash + ".png");
            if (cacheFile.isFile() && cacheFile.length() > 256) {
                return new WebResourceResponse("image/png", null, new FileInputStream(cacheFile));
            }

            String apiKey = readMapsApiKey();
            if (apiKey.isEmpty()) return blocked();

            synchronized (mapQuotaLock) {
                SharedPreferences prefs = getSharedPreferences("map_quota", MODE_PRIVATE);
                String today = LocalDate.now().toString();
                int count = today.equals(prefs.getString("date", "")) ? prefs.getInt("count", 0) : 0;
                if (count >= MAX_DAILY_MAP_CALLS) {
                    Log.w("EcoTrekking", "Daily Google Static Maps safety cap reached: " + count);
                    return new WebResourceResponse("text/plain", "UTF-8", 429, "Too Many Requests", null, null);
                }
                prefs.edit().putString("date", today).putInt("count", count + 1).apply();
            }

            StringBuilder query = new StringBuilder("https://maps.googleapis.com/maps/api/staticmap?");
            query.append("center=").append(latStr).append(",").append(lonStr)
                    .append("&zoom=").append(zoom)
                    .append(isParkMap ? "&size=640x640&scale=2" : "&size=640x420&scale=2")
                    .append("&maptype=").append(isParkMap ? mode : "roadmap")
                    .append("&language=ko")
                    .append("&key=").append(URLEncoder.encode(apiKey, "UTF-8"));
            if (isParkMap) {
                query.append("&style=").append(URLEncoder.encode("feature:poi.business|visibility:off", "UTF-8"));
                query.append("&style=").append(URLEncoder.encode("feature:transit|visibility:off", "UTF-8"));
            } else {
                for (String style : ZONE_STYLES) {
                    query.append("&style=").append(URLEncoder.encode(style, "UTF-8"));
                }
            }

            HttpsURLConnection conn = (HttpsURLConnection) new URL(query.toString()).openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("X-Android-Package", getPackageName());
            conn.setRequestProperty("X-Android-Cert", signingCertSha1());

            try {
                if (conn.getResponseCode() != 200) {
                    Log.w("EcoTrekking", "Static map HTTP " + conn.getResponseCode());
                    return blocked();
                }
                byte[] bytes = readBytes(conn.getInputStream(), 2 * 1024 * 1024);
                if (bytes.length > 256) {
                    File tmp = new File(mapDir, hash + ".tmp");
                    try (FileOutputStream out = new FileOutputStream(tmp)) {
                        out.write(bytes);
                    }
                    if (!tmp.renameTo(cacheFile)) {
                        try (FileOutputStream out = new FileOutputStream(cacheFile)) {
                            out.write(bytes);
                        }
                        tmp.delete();
                    }
                }
                return new WebResourceResponse("image/png", null, new ByteArrayInputStream(bytes));
            } finally {
                conn.disconnect();
            }
        } catch (Exception error) {
            Log.w("EcoTrekking", "Unable to fetch static map", error);
            return blocked();
        }
    }

    private String readMapsApiKey() {
        try (InputStream in = getAssets().open("gmap-key.txt")) {
            byte[] raw = readBytes(in, 4096);
            return new String(raw, StandardCharsets.UTF_8).trim();
        } catch (IOException ignored) {
            return "";
        }
    }

    private String signingCertSha1() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
            if (info.signingInfo != null) {
                Signature[] sigs = info.signingInfo.hasMultipleSigners()
                        ? info.signingInfo.getApkContentsSigners()
                        : info.signingInfo.getSigningCertificateHistory();
                if (sigs != null && sigs.length > 0) {
                    return shaHex("SHA-1", sigs[0].toByteArray()).toUpperCase(Locale.US);
                }
            }
        } catch (Exception ignored) { }
        return "30322C4F8F9FDFD008C92FA9412F42730A22197E";
    }

    private static String shaHex(String algorithm, byte[] data) throws Exception {
        byte[] digest = MessageDigest.getInstance(algorithm).digest(data);
        StringBuilder hex = new StringBuilder(digest.length * 2);
        for (byte b : digest) hex.append(String.format(Locale.US, "%02x", b & 0xff));
        return hex.toString();
    }

    private static byte[] readBytes(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) {
            if (out.size() + n > maxBytes) throw new IOException("Response too large");
            out.write(buf, 0, n);
        }
        return out.toByteArray();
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
        CloudSyncManager.syncIfStaleOnLaunch(this);
    }

    @Override public void onStop() {
        if (receiving) unregisterReceiver(observer);
        receiving = false;
        super.onStop();
    }

    @Override public void onDestroy() {
        if (Build.VERSION.SDK_INT >= 33 && backInvokedCallback != null) {
            Api33Back.unregister(this, backInvokedCallback);
            backInvokedCallback = null;
        }
        if (port != null) port.close();
        web.destroy();
        store.close();
        super.onDestroy();
    }

    @Override @SuppressWarnings("deprecation")
    public void onBackPressed() {
        requestSystemBack();
    }

    private void requestSystemBack() {
        if (port != null) {
            try {
                send(new JSONObject().put("kind", "back"));
                return;
            } catch (JSONException ignored) { }
        }
        long now = SystemClock.elapsedRealtime();
        if (now - lastFallbackBackMs < 2000) {
            finishOrBackground();
        } else {
            lastFallbackBackMs = now;
        }
    }

    private void finishOrBackground() {
        if (TrackingService.activeStartedAt != 0
                || (TrackingService.current != null && TrackingService.current.groupState() != null)) {
            moveTaskToBack(true);
        } else {
            finish();
        }
    }

    private static final class Api33Back {
        static Object register(Activity activity, Runnable action) {
            android.window.OnBackInvokedCallback cb = action::run;
            activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb);
            return cb;
        }

        static void unregister(Activity activity, Object cb) {
            if (cb instanceof android.window.OnBackInvokedCallback) {
                activity.getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(
                        (android.window.OnBackInvokedCallback) cb);
            }
        }
    }

    private void handle(String raw) {
        if (raw == null || raw.length() > 4096) return;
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
                case "mountainWalks":
                    String mtnName = request.optString("mountain");
                    send(new JSONObject().put("kind", "mountainWalks").put("mountain", mtnName)
                            .put("points", store.mountainPoints(mtnName)));
                    break;
                case "launch": queueLaunch(request); break;
                case "stop": serviceCommand(TrackingService.STOP); break;
                case "beginGroup": serviceCommand(TrackingService.BEGIN_GROUP); break;
                case "devices":
                    if (hasBluetoothPermission()) pairedDevices();
                    else requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, BLUETOOTH);
                    break;
                case "bluetoothSettings": startActivity(new Intent(Settings.ACTION_BLUETOOTH_SETTINGS)); break;
                case "authSignUp":
                    CloudSyncManager.signUp(this, request.optString("email"), request.optString("password"),
                            request.optString("recName"), request.optString("recPhone"),
                            payload -> runOnUiThread(() -> send(payload)));
                    break;
                case "authSignIn":
                    CloudSyncManager.signIn(this, request.optString("email"), request.optString("password"),
                            payload -> runOnUiThread(() -> send(payload)));
                    break;
                case "authSignOut":
                    CloudSyncManager.signOut(this, payload -> runOnUiThread(() -> send(payload)));
                    break;
                case "authSaveRecovery":
                    CloudSyncManager.saveRecoveryInfo(this, request.optString("recName"), request.optString("recPhone"),
                            payload -> runOnUiThread(() -> send(payload)));
                    break;
                case "authFindId":
                    CloudSyncManager.findAccountId(this, request.optString("recName"), request.optString("recPhone"),
                            payload -> runOnUiThread(() -> send(payload)));
                    break;
                case "authResetRequest":
                    CloudSyncManager.requestPasswordReset(this, request.optString("email"),
                            payload -> runOnUiThread(() -> send(payload)));
                    break;
                case "authResetComplete":
                    CloudSyncManager.completePasswordReset(this, request.optString("email"),
                            request.optString("tokenOrUrl"), request.optString("newPassword"),
                            payload -> runOnUiThread(() -> send(payload)));
                    break;
                case "authUpdatePassword":
                    CloudSyncManager.updatePasswordWhileLoggedIn(this, request.optString("newPassword"),
                            payload -> runOnUiThread(() -> send(payload)));
                    break;
                case "cloudSync":
                    CloudSyncManager.syncAsync(this, request.optBoolean("forceAll", false),
                            payload -> runOnUiThread(() -> send(payload)));
                    break;
                case "closeApp": runOnUiThread(this::finishOrBackground); break;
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
            JSONArray lastCenter = store.lastCenter();
            send(new JSONObject().put("kind", "state")
                    .put("active", active == null ? JSONObject.NULL : active)
                    .put("group", service == null ? JSONObject.NULL : service.groupState())
                    .put("lastCenter", lastCenter == null ? JSONObject.NULL : lastCenter)
                    .put("cloud", CloudSyncManager.currentCloudState(this))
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
        for (String key : new String[]{"mode", "mountain", "address", "pin", "policy"}) {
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
