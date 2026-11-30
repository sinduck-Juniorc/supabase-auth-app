package org.zetamesh.gnss.v3;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import javax.net.ssl.HttpsURLConnection;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

final class CloudSyncManager {
    interface Callback {
        void onResult(JSONObject payload);
    }

    private static final String PREFS = "cloud_auth";
    private static final ExecutorService IO_EXEC = Executors.newSingleThreadExecutor();
    private static volatile String cachedUrl;
    private static volatile String cachedKey;

    private CloudSyncManager() { }

    private static synchronized boolean ensureConfig(Context context) {
        if (cachedUrl != null && cachedKey != null) {
            return !cachedUrl.isEmpty() && !cachedKey.isEmpty();
        }
        try (InputStream in = context.getAssets().open("supabase-config.json")) {
            JSONObject cfg = new JSONObject(new String(readBytes(in, 8192), StandardCharsets.UTF_8));
            cachedUrl = cfg.optString("url", "").trim().replaceAll("/+$", "");
            cachedKey = cfg.optString("publishableKey", "").trim();
        } catch (Exception ignored) {
            cachedUrl = "";
            cachedKey = "";
        }
        return !cachedUrl.isEmpty() && !cachedKey.isEmpty();
    }

    static JSONObject currentCloudState(Context context) throws JSONException {
        boolean configured = ensureConfig(context);
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String email = prefs.getString("email", "");
        String userId = prefs.getString("user_id", "");
        String refreshToken = prefs.getString("refresh_token", "");
        boolean loggedIn = configured && !userId.isEmpty() && !refreshToken.isEmpty();
        int[] counts = HikeStore.get(context).syncCounts();
        return new JSONObject()
                .put("configured", configured)
                .put("loggedIn", loggedIn)
                .put("email", loggedIn ? email : "")
                .put("totalLocal", counts[0])
                .put("syncedLocal", counts[1])
                .put("lastSyncMs", prefs.getLong("last_sync_ms", 0L))
                .put("lastSyncNote", prefs.getString("last_sync_note", ""));
    }

    static void signUp(Context context, String rawEmail, String password, Callback cb) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                if (!ensureConfig(app)) {
                    emit(cb, errorPayload(app, "클라우드 설정 파일이 준비되지 않았어요."));
                    return;
                }
                String email = rawEmail == null ? "" : rawEmail.trim().toLowerCase(Locale.US);
                if (!email.contains("@") || password == null || password.length() < 6) {
                    emit(cb, errorPayload(app, "올바른 이메일 주소와 6자리 이상의 비밀번호를 입력해 주세요."));
                    return;
                }
                JSONObject body = new JSONObject().put("email", email).put("password", password);
                HttpResult res = requestJson("POST", cachedUrl + "/auth/v1/signup", null, null, body.toString());
                if (res.code >= 200 && res.code < 300) {
                    JSONObject json = new JSONObject(res.body);
                    // Detect duplicate obfuscated signup (identities empty array)
                    JSONObject userObj = json.has("user") && !json.isNull("user") ? json.optJSONObject("user") : json;
                    JSONArray identities = userObj == null ? null : userObj.optJSONArray("identities");
                    if (identities != null && identities.length() == 0) {
                        emit(cb, errorPayload(app, "이미 가입된 이메일이에요. [로그인] 탭에서 로그인해 주세요."));
                        return;
                    }
                    String accessToken = json.optString("access_token", "");
                    if (!accessToken.isEmpty()) {
                        saveSession(app, json);
                        SyncSummary s = performSyncInternal(app, true);
                        notifyServiceChanged(app);
                        emit(cb, okPayload(app, buildSyncMessage("회원가입 및 로그인 완료!", s), false));
                    } else {
                        emit(cb, new JSONObject()
                                .put("kind", "authResult")
                                .put("ok", true)
                                .put("needsEmailConfirm", true)
                                .put("email", email)
                                .put("cloud", currentCloudState(app))
                                .put("message", "인증 메일을 보냈어요! 메일함에서 Confirm(인증) 링크를 누른 뒤(연결 안내 창이 떠도 인증은 완료됩니다) 돌아와 [로그인]을 눌러 주세요."));
                    }
                } else {
                    emit(cb, errorPayload(app, translateAuthError(res.code, res.body)));
                }
            } catch (Exception error) {
                Log.w("EcoTrekking", "Sign-up failed", error);
                emitSafeError(app, cb, "네트워크 연결을 확인한 뒤 다시 시도해 주세요.");
            }
        });
    }

    static void signIn(Context context, String rawEmail, String password, Callback cb) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                if (!ensureConfig(app)) {
                    emit(cb, errorPayload(app, "클라우드 설정 파일이 준비되지 않았어요."));
                    return;
                }
                String email = rawEmail == null ? "" : rawEmail.trim().toLowerCase(Locale.US);
                if (!email.contains("@") || password == null || password.isEmpty()) {
                    emit(cb, errorPayload(app, "이메일과 비밀번호를 입력해 주세요."));
                    return;
                }
                JSONObject body = new JSONObject().put("email", email).put("password", password);
                HttpResult res = requestJson("POST", cachedUrl + "/auth/v1/token?grant_type=password", null, null, body.toString());
                if (res.code >= 200 && res.code < 300) {
                    JSONObject json = new JSONObject(res.body);
                    saveSession(app, json);
                    SyncSummary s = performSyncInternal(app, true);
                    notifyServiceChanged(app);
                    emit(cb, okPayload(app, buildSyncMessage("로그인 완료!", s), true));
                } else {
                    emit(cb, errorPayload(app, translateAuthError(res.code, res.body)));
                }
            } catch (Exception error) {
                Log.w("EcoTrekking", "Sign-in failed", error);
                emitSafeError(app, cb, "인터넷 연결을 확인해 주세요.");
            }
        });
    }

    static void signOut(Context context, Callback cb) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                String token = prefs.getString("access_token", "");
                if (ensureConfig(app) && !token.isEmpty()) {
                    try {
                        requestJson("POST", cachedUrl + "/auth/v1/logout", token, null, null);
                    } catch (IOException ignored) { }
                }
                prefs.edit().clear().apply();
                notifyServiceChanged(app);
                emit(cb, okPayload(app, "로그아웃되었어요. 휴대폰 내부의 산책 기록은 그대로 유지됩니다.", false));
            } catch (Exception error) {
                emitSafeError(app, cb, "로그아웃 처리 중 오류가 발생했어요.");
            }
        });
    }

    static void syncAsync(Context context, boolean forceUploadAll, Callback cb) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                if (!ensureConfig(app)) {
                    if (cb != null) emit(cb, errorPayload(app, "클라우드 설정이 없어요."));
                    return;
                }
                SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                if (prefs.getString("refresh_token", "").isEmpty()) {
                    if (cb != null) emit(cb, errorPayload(app, "먼저 로그인해 주세요."));
                    return;
                }
                SyncSummary s = performSyncInternal(app, forceUploadAll);
                if (s.restored > 0 || s.uploaded > 0) notifyServiceChanged(app);
                if (cb != null) {
                    emit(cb, okPayload(app, buildSyncMessage("동기화 완료!", s), s.restored > 0));
                }
            } catch (Exception error) {
                Log.w("EcoTrekking", "Cloud sync failed", error);
                if (cb != null) {
                    emitSafeError(app, cb, "현재 오프라인 상태예요. 인터넷이 연결되면 자동으로 백업됩니다.");
                }
            }
        });
    }

    static void syncIfStaleOnLaunch(Context context) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                if (!ensureConfig(app)) return;
                SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                long now = System.currentTimeMillis();
                long lastKeepalive = prefs.getLong("last_keepalive_ms", 0L);
                if (prefs.getString("refresh_token", "").isEmpty()) {
                    // Even when signed out, gently touch read-only keepalive at most once every 24h on app open
                    if (now - lastKeepalive > 24L * 3600_000L) {
                        pingKeepAliveTable();
                        prefs.edit().putLong("last_keepalive_ms", now).apply();
                    }
                    return;
                }
                long lastSync = prefs.getLong("last_sync_ms", 0L);
                int[] counts = HikeStore.get(app).syncCounts();
                boolean hasUnsynced = counts[0] > counts[1];
                if (hasUnsynced || now - lastSync > 10L * 60_000L) {
                    SyncSummary s = performSyncInternal(app, false);
                    if (s.restored > 0 || s.uploaded > 0) notifyServiceChanged(app);
                }
            } catch (Exception ignored) { }
        });
    }

    static void runKeepAliveAndSync(Context context, Runnable onDone) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                if (ensureConfig(app)) {
                    SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                    if (!prefs.getString("refresh_token", "").isEmpty()) {
                        performSyncInternal(app, false);
                    } else {
                        pingKeepAliveTable();
                    }
                    prefs.edit().putLong("last_keepalive_ms", System.currentTimeMillis()).apply();
                }
            } catch (Exception error) {
                Log.w("EcoTrekking", "Periodic keepalive check skipped", error);
            } finally {
                if (onDone != null) onDone.run();
            }
        });
    }

    private static void pingKeepAliveTable() throws IOException {
        requestJson("GET", cachedUrl + "/rest/v1/eco_keepalive?select=id,service_name&id=eq.1", null, null, null);
    }

    private static final class SyncSummary {
        final int uploaded;
        final int restored;
        SyncSummary(int uploaded, int restored) {
            this.uploaded = uploaded;
            this.restored = restored;
        }
    }

    private static SyncSummary performSyncInternal(Context app, boolean includeAllLocal) throws Exception {
        String token = validAccessToken(app);
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String userId = prefs.getString("user_id", "");
        if (token.isEmpty() || userId.isEmpty()) {
            throw new IOException("Session expired");
        }

        HikeStore store = HikeStore.get(app);
        int uploaded = 0;

        // 1. Upload local completed walks (atomic UPSERT on user_id, client_uid)
        JSONArray toUpload = store.completedHikesForUpload(includeAllLocal);
        if (toUpload.length() > 0) {
            JSONArray payload = new JSONArray();
            List<String> uids = new ArrayList<>(toUpload.length());
            String nowIso = Instant.now().toString();
            for (int i = 0; i < toUpload.length(); i++) {
                JSONObject row = toUpload.getJSONObject(i);
                row.put("user_id", userId);
                row.put("updated_at", nowIso);
                payload.put(row);
                uids.add(row.getString("client_uid"));
            }
            HttpResult upRes = requestJson(
                    "POST",
                    cachedUrl + "/rest/v1/eco_hikes?on_conflict=user_id,client_uid",
                    token,
                    "resolution=merge-duplicates,return=minimal",
                    payload.toString());
            if (upRes.code == 401) {
                token = refreshAccessToken(app);
                upRes = requestJson(
                        "POST",
                        cachedUrl + "/rest/v1/eco_hikes?on_conflict=user_id,client_uid",
                        token,
                        "resolution=merge-duplicates,return=minimal",
                        payload.toString());
            }
            if (upRes.code >= 200 && upRes.code < 300) {
                store.markSynced(uids);
                uploaded = uids.size();
            } else {
                throw new IOException("Upload HTTP " + upRes.code + ": " + upRes.body);
            }
        }

        // 2. Download cloud walks & auto-restore missing entries onto this phone
        String fetchUrl = cachedUrl + "/rest/v1/eco_hikes"
                + "?select=client_uid,mountain,started_ms,elapsed_ms,meters,points,status,route_points"
                + "&order=started_ms.desc&limit=200";
        HttpResult downRes = requestJson("GET", fetchUrl, token, null, null);
        if (downRes.code == 401) {
            token = refreshAccessToken(app);
            downRes = requestJson("GET", fetchUrl, token, null, null);
        }
        int restored = 0;
        if (downRes.code >= 200 && downRes.code < 300) {
            JSONArray remoteRows = new JSONArray(downRes.body);
            restored = store.importCloudHikes(remoteRows);
        } else {
            throw new IOException("Download HTTP " + downRes.code);
        }

        // 3. Touch per-user sync state row (also acts as genuine periodic Postgres write to prevent 7-day pause)
        int[] counts = store.syncCounts();
        JSONObject syncState = new JSONObject()
                .put("user_id", userId)
                .put("device_label", Build.MANUFACTURER + " " + Build.MODEL)
                .put("synced_hikes_count", counts[1])
                .put("last_synced_at", Instant.now().toString());
        requestJson(
                "POST",
                cachedUrl + "/rest/v1/eco_user_sync_state?on_conflict=user_id",
                token,
                "resolution=merge-duplicates,return=minimal",
                syncState.toString());

        long nowMs = System.currentTimeMillis();
        String note = "백업 " + counts[1] + "건 동기화됨";
        prefs.edit()
                .putLong("last_sync_ms", nowMs)
                .putLong("last_keepalive_ms", nowMs)
                .putString("last_sync_note", note)
                .apply();
        return new SyncSummary(uploaded, restored);
    }

    private static String buildSyncMessage(String prefix, SyncSummary s) {
        if (s.restored > 0 && s.uploaded > 0) {
            return prefix + " 클라우드에서 기록 " + s.restored + "건을 복구하고, 이 휴대폰의 기록 " + s.uploaded + "건을 백업했어요.";
        }
        if (s.restored > 0) {
            return prefix + " 클라우드에서 이전 산책·산행 기록 " + s.restored + "건을 자동 복구했어요!";
        }
        if (s.uploaded > 0) {
            return prefix + " 산책·산행 기록 " + s.uploaded + "건을 클라우드에 안전하게 백업했어요.";
        }
        return prefix + " 모든 산책 기록이 최신 상태로 동기화되어 있어요.";
    }

    private static String validAccessToken(Context app) throws Exception {
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String access = prefs.getString("access_token", "");
        long expiresAt = prefs.getLong("expires_at", 0L);
        long nowSec = System.currentTimeMillis() / 1000L;
        if (!access.isEmpty() && nowSec < expiresAt - 90L) {
            return access;
        }
        return refreshAccessToken(app);
    }

    private static String refreshAccessToken(Context app) throws Exception {
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String refresh = prefs.getString("refresh_token", "");
        if (refresh.isEmpty()) return "";
        JSONObject body = new JSONObject().put("refresh_token", refresh);
        HttpResult res = requestJson("POST", cachedUrl + "/auth/v1/token?grant_type=refresh_token", null, null, body.toString());
        if (res.code >= 200 && res.code < 300) {
            JSONObject json = new JSONObject(res.body);
            saveSession(app, json);
            return json.optString("access_token", "");
        }
        if (res.code == 400 || res.code == 401) {
            prefs.edit().clear().apply();
        }
        return "";
    }

    private static void saveSession(Context app, JSONObject json) {
        JSONObject user = json.optJSONObject("user");
        long nowSec = System.currentTimeMillis() / 1000L;
        long expiresAt = json.optLong("expires_at", nowSec + json.optLong("expires_in", 3600L));
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit()
                .putString("access_token", json.optString("access_token", ""))
                .putString("refresh_token", json.optString("refresh_token", prefs.getString("refresh_token", "")))
                .putLong("expires_at", expiresAt)
                .putString("user_id", user == null ? prefs.getString("user_id", "") : user.optString("id", ""))
                .putString("email", user == null ? prefs.getString("email", "") : user.optString("email", ""))
                .apply();
    }

    private static String translateAuthError(int code, String rawBody) {
        String lower = rawBody == null ? "" : rawBody.toLowerCase(Locale.US);
        if (lower.contains("invalid login credentials")) {
            return "이메일 또는 비밀번호가 일치하지 않아요.";
        }
        if (lower.contains("email not confirmed")) {
            return "아직 이메일 인증이 완료되지 않았어요. 메일함에서 Confirm(인증) 링크를 누른 뒤 다시 로그인해 주세요.";
        }
        if (lower.contains("user already registered") || lower.contains("already been registered")) {
            return "이미 가입된 이메일이에요. [로그인] 탭에서 로그인해 주세요.";
        }
        if (lower.contains("password should be at least") || lower.contains("weak_password")) {
            return "비밀번호는 6자리 이상으로 설정해 주세요.";
        }
        if (code == 429 || lower.contains("rate limit") || lower.contains("over_email_send_rate_limit")) {
            return "잠시 요청이 많았어요. 1분 정도 기다린 뒤 다시 시도해 주세요.";
        }
        return "요청을 완료할 수 없어요 (코드 " + code + "). 입력 내용을 확인해 주세요.";
    }

    private static JSONObject okPayload(Context app, String message, boolean reloadHistory) throws JSONException {
        return new JSONObject()
                .put("kind", "authResult")
                .put("ok", true)
                .put("reloadHistory", reloadHistory)
                .put("cloud", currentCloudState(app))
                .put("message", message);
    }

    private static JSONObject errorPayload(Context app, String message) throws JSONException {
        return new JSONObject()
                .put("kind", "authResult")
                .put("ok", false)
                .put("cloud", currentCloudState(app))
                .put("message", message);
    }

    private static void emitSafeError(Context app, Callback cb, String fallbackMsg) {
        if (cb == null) return;
        try {
            emit(cb, errorPayload(app, fallbackMsg));
        } catch (JSONException ignored) { }
    }

    private static void emit(Callback cb, JSONObject payload) {
        if (cb != null) cb.onResult(payload);
    }

    private static void notifyServiceChanged(Context app) {
        app.sendBroadcast(new Intent(TrackingService.CHANGED).setPackage(app.getPackageName()));
    }

    private static final class HttpResult {
        final int code;
        final String body;
        HttpResult(int code, String body) {
            this.code = code;
            this.body = body;
        }
    }

    private static HttpResult requestJson(String method, String url, String bearerToken, String preferHeader, String jsonBody)
            throws IOException {
        HttpsURLConnection conn = (HttpsURLConnection) new URL(url).openConnection();
        conn.setRequestMethod(method);
        conn.setConnectTimeout(12_000);
        conn.setReadTimeout(18_000);
        conn.setRequestProperty("apikey", cachedKey);
        conn.setRequestProperty("Accept", "application/json");
        if (bearerToken != null && !bearerToken.isEmpty()) {
            conn.setRequestProperty("Authorization", "Bearer " + bearerToken);
        }
        if (preferHeader != null && !preferHeader.isEmpty()) {
            conn.setRequestProperty("Prefer", preferHeader);
        }
        if (jsonBody != null) {
            byte[] payload = jsonBody.getBytes(StandardCharsets.UTF_8);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            try (OutputStream out = conn.getOutputStream()) {
                out.write(payload);
            }
        }
        try {
            int code = conn.getResponseCode();
            InputStream stream = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String resp = stream == null ? "" : new String(readBytes(stream, 4 * 1024 * 1024), StandardCharsets.UTF_8);
            return new HttpResult(code, resp);
        } finally {
            conn.disconnect();
        }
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
}
