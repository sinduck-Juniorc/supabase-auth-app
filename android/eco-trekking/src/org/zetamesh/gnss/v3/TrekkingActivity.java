package org.zetamesh.gnss.v3;

import android.location.LocationListener;
import android.location.LocationManager;
import android.Manifest;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothClass;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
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
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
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
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public final class TrekkingActivity extends Activity {
    private static final String ORIGIN = "https://ecotrekking.appassets.androidplatform.net";
    private static final String PAGE = ORIGIN + "/index.html";
    private static final String[] MOUNTAINS = {"일상 산책", "북한산", "지리산", "팔공산", "무등산", "내장산"};
    private static final int MAX_DAILY_MAP_CALLS = 200;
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
    private static final int MAP_LOCATION = 41;
    private boolean mapLocationWanted;
    private boolean receiving;
    private boolean mapListening;
    private final LocationListener mapListener = fix -> {
        if (!mapLocationWanted || !receiving) return;
        try {
            send(new JSONObject().put("kind", "mapFix").put("lat", fix.getLatitude()).put("lon", fix.getLongitude()));
        } catch (JSONException error) { throw new IllegalStateException(error); }
    };

    private void refreshMapLocation(boolean ask) {
        LocationManager manager = getSystemService(LocationManager.class);
        if (mapListening) manager.removeUpdates(mapListener);
        mapListening = false;
        if (!mapLocationWanted || !receiving) return;
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION) && !granted(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            if (ask) requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, MAP_LOCATION);
            return;
        }
        for (String provider : new String[]{LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER}) {
            if (provider.equals(LocationManager.GPS_PROVIDER) && !granted(Manifest.permission.ACCESS_FINE_LOCATION)) continue;
            if (manager.isProviderEnabled(provider)) {
                manager.requestLocationUpdates(provider, 2000, 2f, mapListener);
                mapListening = true;
            }
        }
    }

    private static final int LOCATION = 10;
    private static final int BLUETOOTH = 11;
    private static final int NOTIFICATION = 12;
    private static final long SCAN_WINDOW_MS = 12_000L;
    private static final long HOST_STALE_MS = 45_000L;
    private final Object mapQuotaLock = new Object();
    private final Handler scanHandler = new Handler(Looper.getMainLooper());
    private final LinkedHashMap<String, String> classicFoundDevices = new LinkedHashMap<>();
    private HikeStore store;
    private WebView web;
    private WebMessagePort port;
    private JSONObject pending;
    private String pendingOwner;

    private boolean scanningDevices;
    private boolean discoveryReceiverRegistered;
    private boolean emitScheduled;
    private ScanCallback bleScanCallback;
    private Object backInvokedCallback;
    private long lastFallbackBackMs;
    private final Runnable scanStopTask = () -> stopDeviceScan(true);
    private final BroadcastReceiver discoveryReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            String action = intent == null ? null : intent.getAction();
            if (BluetoothDevice.ACTION_FOUND.equals(action)) {
                BluetoothDevice dev = extractBluetoothDevice(intent);
                if (dev != null && isCandidateClassicPeer(dev)) {
                    String addr = dev.getAddress();
                    String name = safeDeviceName(dev);
                    if (addr != null && !name.isEmpty()) {
                        classicFoundDevices.put(addr, name);
                        scheduleDeviceEmit();
                    }
                }
            } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(action)) {
                if (scanningDevices) scheduleDeviceEmit();
            }
        }
    };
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
        refreshMapLocation(false);
        snapshot();
        CloudSyncManager.syncIfStaleOnLaunch(this);
    }

    @Override public void onStop() {
        stopDeviceScan(false);
        if (receiving) unregisterReceiver(observer);
        receiving = false;
        refreshMapLocation(false);
        super.onStop();
    }

    @Override public void onDestroy() {
        stopDeviceScan(false);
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
        if (TrackingService.current != null && TrackingService.current.ownedBy(CloudSyncManager.currentOwner(this))) {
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
                case "mapLocation":
                    mapLocationWanted = request.optBoolean("enabled");
                    refreshMapLocation(true);
                    break;
                case "state": snapshot(); break;
                case "history":
                    long before = request.optLong("before", Long.MAX_VALUE);
                    send(new JSONObject().put("kind", "history").put("before", request.optLong("before"))
                            .put("accountGeneration", request.optLong("accountGeneration"))
                            .put("entries", store.history(before)));
                    break;
                case "route":
                    long id = request.getLong("id");
                    int from = Math.max(0, request.optInt("from"));
                    send(new JSONObject().put("kind", "route").put("id", id).put("from", from)
                            .put("accountGeneration", request.optLong("accountGeneration"))
                            .put("route", store.route(id, from)));
                    break;
                case "mountainWalks":
                    String mtnName = request.optString("mountain");
                    send(new JSONObject().put("kind", "mountainWalks").put("mountain", mtnName)
                            .put("accountGeneration", request.optLong("accountGeneration"))
                            .put("points", store.mountainPoints(mtnName)));
                    break;
                case "launch": queueLaunch(request); break;
                case "stop": serviceCommand(TrackingService.STOP); break;
                case "kickMember": serviceCommand(TrackingService.KICK_MEMBER, request.optString("id")); break;
                case "beginGroup": serviceCommand(TrackingService.BEGIN_GROUP); break;
                case "devices":
                    if (hasBluetoothPermission()) startDeviceScan();
                    else requestPermissions(bluetoothPermissions(), BLUETOOTH);
                    break;
                case "stopScan":
                    stopDeviceScan(false);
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
            JSONObject cloud = CloudSyncManager.currentCloudState(this);
            String owner = cloud.getString("userId");
            JSONObject active = service != null && service.ownedBy(owner) && TrackingService.activeStartedAt != 0
                    ? store.active(owner) : null;
            if (active != null) active.put("elapsedMs", SystemClock.elapsedRealtime() - TrackingService.activeStartedAt);
            JSONArray lastCenter = store.lastCenter(owner);
            JSONObject group = service == null ? null : service.groupState(owner);
            send(new JSONObject().put("kind", "state")
                    .put("active", active == null ? JSONObject.NULL : active)
                    .put("group", group == null ? JSONObject.NULL : group)
                    .put("lastCenter", lastCenter == null ? JSONObject.NULL : lastCenter)
                    .put("cloud", cloud)
                    .put("message", TrackingService.messageFor(owner)));
        } catch (JSONException | RuntimeException error) {
            Log.e("EcoTrekking", "Unable to read activity", error);
            alert("산행 정보를 읽을 수 없어요.");
        }
    }

    private void serviceCommand(String command) { serviceCommand(command, ""); }

    private void serviceCommand(String command, String memberId) {
        String owner = CloudSyncManager.currentOwner(this);
        if (TrackingService.current != null && TrackingService.current.ownedBy(owner)) {
            startService(new Intent(this, TrackingService.class).setAction(command).putExtra("memberId", memberId)
                    .putExtra(TrackingService.EXTRA_OWNER, owner));
        } else {
            snapshot();
            alert("이 계정에서 제어할 수 있는 산행이 없어요.");
        }
    }

    private boolean hasBluetoothPermission() {
        if (Build.VERSION.SDK_INT >= 31) {
            return granted(Manifest.permission.BLUETOOTH_CONNECT)
                    && granted(Manifest.permission.BLUETOOTH_SCAN)
                    && granted(Manifest.permission.BLUETOOTH_ADVERTISE);
        }
        return granted(Manifest.permission.ACCESS_FINE_LOCATION);
    }

    private String[] bluetoothPermissions() {
        if (Build.VERSION.SDK_INT >= 31) {
            return new String[]{
                    Manifest.permission.BLUETOOTH_CONNECT,
                    Manifest.permission.BLUETOOTH_SCAN,
                    Manifest.permission.BLUETOOTH_ADVERTISE
            };
        }
        return new String[]{
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
        };
    }

    private boolean granted(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private BluetoothAdapter bluetooth() {
        BluetoothManager manager = getSystemService(BluetoothManager.class);
        return manager == null ? null : manager.getAdapter();
    }

    @SuppressWarnings("deprecation")
    private static BluetoothDevice extractBluetoothDevice(Intent intent) {
        if (intent == null) return null;
        if (Build.VERSION.SDK_INT >= 33) {
            return intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice.class);
        }
        return intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
    }

    private static String safeDeviceName(BluetoothDevice device) {
        if (device == null) return "";
        try {
            String n = device.getName();
            return n == null ? "" : n.trim();
        } catch (SecurityException ignored) {
            return "";
        }
    }

    private static boolean isAudioOrAccessory(BluetoothDevice device) {
        try {
            BluetoothClass btClass = device.getBluetoothClass();
            if (btClass == null) return false;
            int major = btClass.getMajorDeviceClass();
            return major == BluetoothClass.Device.Major.AUDIO_VIDEO
                    || major == BluetoothClass.Device.Major.WEARABLE
                    || major == BluetoothClass.Device.Major.PERIPHERAL
                    || major == BluetoothClass.Device.Major.IMAGING
                    || major == BluetoothClass.Device.Major.TOY
                    || major == BluetoothClass.Device.Major.HEALTH;
        } catch (SecurityException ignored) {
            return false;
        }
    }

    private static boolean isCandidateClassicPeer(BluetoothDevice device) {
        if (device == null || isAudioOrAccessory(device)) return false;
        try {
            if (device.getType() == BluetoothDevice.DEVICE_TYPE_LE) return false;
            BluetoothClass btClass = device.getBluetoothClass();
            if (btClass != null && btClass.getMajorDeviceClass() == BluetoothClass.Device.Major.PHONE) {
                return true;
            }
            return !safeDeviceName(device).isEmpty();
        } catch (SecurityException ignored) {
            return false;
        }
    }

    private void startDeviceScan() {
        stopDeviceScan(false);
        BluetoothAdapter adapter = bluetooth();
        boolean enabled = adapter != null && adapter.isEnabled();
        if (!enabled) {
            try {
                send(new JSONObject()
                        .put("kind", "devices")
                        .put("enabled", false)
                        .put("scanning", false)
                        .put("devices", new JSONArray()));
            } catch (JSONException ignored) { }
            return;
        }

        long now = SystemClock.elapsedRealtime();
        GroupLink.DISCOVERED_HOSTS.entrySet().removeIf(e -> now - e.getValue().seenAtMs > HOST_STALE_MS);
        classicFoundDevices.clear();
        scanningDevices = true;

        try {
            BluetoothLeScanner scanner = adapter.getBluetoothLeScanner();
            if (scanner != null) {
                ScanSettings settings = new ScanSettings.Builder()
                        .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                        .build();
                bleScanCallback = new ScanCallback() {
                    @Override public void onScanResult(int callbackType, ScanResult result) {
                        handleBleScanResult(result);
                    }
                    @Override public void onBatchScanResults(List<ScanResult> results) {
                        for (ScanResult r : results) handleBleScanResult(r);
                    }
                };
                scanner.startScan(null, settings, bleScanCallback);
            }
        } catch (RuntimeException error) {
            Log.w("EcoTrekking", "BLE host scan unavailable", error);
        }

        try {
            IntentFilter filter = new IntentFilter();
            filter.addAction(BluetoothDevice.ACTION_FOUND);
            filter.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(discoveryReceiver, filter, Context.RECEIVER_EXPORTED);
            else registerReceiver(discoveryReceiver, filter);
            discoveryReceiverRegistered = true;
            if (adapter.isDiscovering()) adapter.cancelDiscovery();
            adapter.startDiscovery();
        } catch (RuntimeException error) {
            Log.w("EcoTrekking", "Classic Bluetooth discovery unavailable", error);
        }

        emitDiscoveredDevices();
        scanHandler.postDelayed(scanStopTask, SCAN_WINDOW_MS);
    }

    private void handleBleScanResult(ScanResult result) {
        if (result == null) return;
        ScanRecord record = result.getScanRecord();
        BluetoothDevice dev = result.getDevice();
        if (record == null || dev == null || dev.getAddress() == null) return;

        byte[] data = record.getServiceData(GroupLink.PARCEL_UUID_BEACON);
        List<ParcelUuid> uuids = record.getServiceUuids();
        boolean hasBeaconUuid = uuids != null && uuids.contains(GroupLink.PARCEL_UUID_BEACON);
        boolean hasValidPayload = data != null && data.length >= 5 && data[0] == 1;
        if (!hasValidPayload && !hasBeaconUuid) return;

        String addr = dev.getAddress();
        GroupLink.DiscoveredHost prev = GroupLink.DISCOVERED_HOSTS.get(addr);

        int mtnIdx = hasValidPayload ? (data[1] & 0xFF) : (prev != null ? prev.mountainIdx : 0);
        int psm = hasValidPayload ? (((data[2] & 0xFF) << 8) | (data[3] & 0xFF)) : (prev != null ? prev.psm : 0);
        int roomTag = hasValidPayload ? (data[4] & 0xFF) : (prev != null ? prev.roomTag : 0);

        String hostName = "";
        byte[] nameBytes = record.getServiceData(GroupLink.PARCEL_UUID_NAME);
        if (nameBytes != null && nameBytes.length > 0) {
            hostName = new String(nameBytes, StandardCharsets.UTF_8).trim();
        }
        if (hostName.isEmpty() && record.getDeviceName() != null) {
            hostName = record.getDeviceName().trim();
        }
        if (hostName.isEmpty()) hostName = safeDeviceName(dev);
        if (hostName.isEmpty() && prev != null) hostName = prev.hostName;

        boolean isNewOrImproved = prev == null
                || (prev.roomTag == 0 && roomTag > 0)
                || (prev.hostName.isEmpty() && !hostName.isEmpty());
        GroupLink.DISCOVERED_HOSTS.put(addr, new GroupLink.DiscoveredHost(
                dev, psm, mtnIdx, roomTag, hostName, result.getRssi(), SystemClock.elapsedRealtime()));
        if (isNewOrImproved) scheduleDeviceEmit();
    }

    private void scheduleDeviceEmit() {
        if (emitScheduled) return;
        emitScheduled = true;
        scanHandler.postDelayed(() -> {
            emitScheduled = false;
            emitDiscoveredDevices();
        }, 180L);
    }

    private void stopDeviceScan(boolean emitAfter) {
        scanHandler.removeCallbacks(scanStopTask);
        boolean wasScanning = scanningDevices;
        scanningDevices = false;
        BluetoothAdapter adapter = bluetooth();
        if (bleScanCallback != null) {
            try {
                BluetoothLeScanner scanner = adapter == null ? null : adapter.getBluetoothLeScanner();
                if (scanner != null) scanner.stopScan(bleScanCallback);
            } catch (RuntimeException ignored) { }
            bleScanCallback = null;
        }
        if (discoveryReceiverRegistered) {
            try { unregisterReceiver(discoveryReceiver); } catch (RuntimeException ignored) { }
            discoveryReceiverRegistered = false;
        }
        if (wasScanning && adapter != null) {
            try {
                if (adapter.isDiscovering()) adapter.cancelDiscovery();
            } catch (RuntimeException ignored) { }
        }
        if (emitAfter && wasScanning) {
            emitDiscoveredDevices();
        }
    }

    private void emitDiscoveredDevices() {
        if (port == null) return;
        try {
            BluetoothAdapter adapter = bluetooth();
            boolean enabled = adapter != null && adapter.isEnabled();
            JSONArray devices = new JSONArray();
            LinkedHashSet<String> seen = new LinkedHashSet<>();

            if (enabled) {
                long now = SystemClock.elapsedRealtime();
                ArrayList<Map.Entry<String, GroupLink.DiscoveredHost>> liveHosts = new ArrayList<>();
                for (Map.Entry<String, GroupLink.DiscoveredHost> entry : GroupLink.DISCOVERED_HOSTS.entrySet()) {
                    if (now - entry.getValue().seenAtMs <= HOST_STALE_MS) liveHosts.add(entry);
                }
                liveHosts.sort((a, b) -> Integer.compare(b.getValue().rssi, a.getValue().rssi));

                for (Map.Entry<String, GroupLink.DiscoveredHost> entry : liveHosts) {
                    String addr = entry.getKey();
                    GroupLink.DiscoveredHost h = entry.getValue();
                    int idx = (h.mountainIdx >= 0 && h.mountainIdx < MOUNTAINS.length) ? h.mountainIdx : 0;
                    String mtnRaw = MOUNTAINS[idx];
                    String courseLabel = idx == 0 ? "산책 모드" : mtnRaw;
                    String roomLabel = h.roomTag > 0 ? ("방 #" + h.roomTag) : "방장";
                    String hostSuffix = h.hostName.isEmpty() ? "" : (" · " + h.hostName);
                    devices.put(new JSONObject()
                            .put("address", addr)
                            .put("name", "🟢 " + roomLabel + " · " + courseLabel + hostSuffix)
                            .put("beacon", true)
                            .put("mountain", mtnRaw));
                    seen.add(addr);
                }

                for (Map.Entry<String, String> found : classicFoundDevices.entrySet()) {
                    String addr = found.getKey();
                    if (seen.contains(addr)) continue;
                    devices.put(new JSONObject()
                            .put("address", addr)
                            .put("name", "📱 " + found.getValue()));
                    seen.add(addr);
                }

                try {
                    for (BluetoothDevice bonded : adapter.getBondedDevices()) {
                        String addr = bonded.getAddress();
                        if (addr == null || seen.contains(addr) || isAudioOrAccessory(bonded)) continue;
                        String name = safeDeviceName(bonded);
                        devices.put(new JSONObject()
                                .put("address", addr)
                                .put("name", (name.isEmpty() ? addr : name) + " (페어링됨)"));
                        seen.add(addr);
                    }
                } catch (SecurityException ignored) { }
            }

            send(new JSONObject()
                    .put("kind", "devices")
                    .put("enabled", enabled)
                    .put("scanning", scanningDevices)
                    .put("devices", devices));
        } catch (JSONException error) {
            Log.w("EcoTrekking", "Unable to emit device list", error);
        }
    }

    private void queueLaunch(JSONObject request) {
        if (pending != null || (TrackingService.current != null && TrackingService.current.hasSession())) {
            alert("지금은 새 산행을 시작할 수 없어요.");
            return;
        }
        String mode = request.optString("mode");
        if (!Arrays.asList(MOUNTAINS).contains(request.optString("mountain"))
                || !Arrays.asList("solo", "host", "join").contains(mode)
                || ("join".equals(mode) && (!BluetoothAdapter.checkBluetoothAddress(request.optString("address"))
                    || !request.optString("pin").matches("[0-9]{6}")))) {
            alert("산과 동행 정보를 확인해 주세요.");
            return;
        }
        stopDeviceScan(false);
        pendingOwner = CloudSyncManager.currentOwner(this);
        if (pendingOwner.isEmpty()) {
            alert("산행을 시작하려면 먼저 로그인해 주세요.");
            return;
        }
        pending = request;
        launchWithPermissions();
    }

    private void launchWithPermissions() {
        if (pending == null) return;
        if (!pendingOwner.equals(CloudSyncManager.currentOwner(this))) {
            pending = null;
            alert("계정이 바뀌었어요. 산행을 다시 시작해 주세요.");
            return;
        }
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, LOCATION);
            return;
        }
        if (!"solo".equals(pending.optString("mode"))) {
            if (!hasBluetoothPermission()) {
                requestPermissions(bluetoothPermissions(), BLUETOOTH);
                return;
            }
            BluetoothAdapter adapter = bluetooth();
            if (adapter == null || !adapter.isEnabled()) {
                pending = null;
                alert("휴대폰의 Bluetooth를 켠 뒤 다시 시도해 주세요.");
                return;
            }
        }
        if (Build.VERSION.SDK_INT >= 33 && !granted(Manifest.permission.POST_NOTIFICATIONS)
                && !getPreferences(MODE_PRIVATE).getBoolean("notificationAsked", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("notificationAsked", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION);
            return;
        }
        Intent intent = new Intent(this, TrackingService.class).setAction(TrackingService.START)
                .putExtra(TrackingService.EXTRA_OWNER, pendingOwner);
        for (String key : new String[]{"mode", "mountain", "address", "pin", "policy"}) {
            if (pending.has(key)) intent.putExtra(key, pending.optString(key));
        }
        pending = null;
        try { startForegroundService(intent); }
        catch (RuntimeException error) { alert("산행을 시작할 수 없어요. 앱 화면에서 다시 시도해 주세요."); }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == MAP_LOCATION) { refreshMapLocation(false); return; }
        if (code == LOCATION && !granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
            pending = null;
            alert("경로 기록에는 정확한 위치 권한이 필요해요. 앱의 위치 권한을 확인해 주세요.");
        } else if (code == BLUETOOTH && !hasBluetoothPermission()) {
            pending = null;
            alert("동행 모드에 필요한 주변 기기 권한을 허용해 주세요.");
        } else if (code == BLUETOOTH && pending == null) {
            try { startDeviceScan(); }
            catch (RuntimeException error) { alert("주변 방장 기기를 검색할 수 없어요."); }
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
