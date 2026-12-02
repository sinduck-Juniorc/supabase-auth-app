package org.zetamesh.gnss.v3;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.JsonReader;
import android.os.Build;
import android.util.Log;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import javax.net.ssl.HttpsURLConnection;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.Consumer;

final class CloudSyncManager {
    interface Callback {
        void onResult(JSONObject payload);
    }

    private static final String PREFS = "cloud_auth";
    private static final ExecutorService IO_EXEC = Executors.newSingleThreadExecutor();
    private static volatile String cachedUrl;
    private static volatile String cachedKey;

    private CloudSyncManager() { }

    static String currentOwner(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return prefs.getString("refresh_token", "").isEmpty() ? "" : prefs.getString("user_id", "");
    }

    private static synchronized boolean ensureConfig(Context context) {
        if (cachedUrl != null && cachedKey != null) {
            return !cachedUrl.isEmpty() && !cachedKey.isEmpty();
        }
        try (InputStream in = context.getAssets().open("supabase-config.json")) {
            JSONObject cfg = new JSONObject(new String(readBytes(in, 8192), StandardCharsets.UTF_8));
            cachedUrl = cfg.optString("url", "").trim().replaceAll("/+$", "");
            cachedKey = cfg.optString("publishableKey", "").trim();
            if (!cachedUrl.isEmpty()) {
                SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                String prevUrl = prefs.getString("auth_server_url", "");
                if (!prevUrl.isEmpty() && !prevUrl.equals(cachedUrl)) {
                    prefs.edit()
                            .remove("access_token")
                            .remove("refresh_token")
                            .remove("user_id")
                            .remove("expires_at")
                            .putString("auth_server_url", cachedUrl)
                            .apply();
                } else if (prevUrl.isEmpty()) {
                    prefs.edit().putString("auth_server_url", cachedUrl).apply();
                }
            }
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
        int[] counts = HikeStore.get(context).syncCounts(loggedIn ? userId : "");
        return new JSONObject()
                .put("configured", configured)
                .put("keepAliveScheduled", CloudKeepAliveJobService.isScheduled(context))
                .put("loggedIn", loggedIn)
                .put("userId", loggedIn ? userId : "")
                .put("email", loggedIn ? email : "")
                .put("lastUsedEmail", prefs.getString("last_used_email", email))
                .put("recoverySaved", prefs.getBoolean("recovery_saved", false))
                .put("recoveryName", prefs.getString("recovery_name", ""))
                .put("totalLocal", counts[0])
                .put("syncedLocal", counts[1])
                .put("lastSyncMs", prefs.getLong("last_sync_ms", 0L))
                .put("lastSyncNote", prefs.getString("last_sync_note", ""));
    }

    static void signUp(Context context, String rawEmail, String password, String recName, String recPhone, Callback cb) {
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
                SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                JSONObject body = new JSONObject().put("email", email).put("password", password);
                HttpResult res = requestJson("POST", cachedUrl + "/auth/v1/signup", null, null, body.toString());
                if (res.code >= 200 && res.code < 300) {
                    JSONObject json = new JSONObject(res.body);
                    JSONObject userObj = json.has("user") && !json.isNull("user") ? json.optJSONObject("user") : json;
                    JSONArray identities = userObj == null ? null : userObj.optJSONArray("identities");
                    if (identities != null && identities.length() == 0) {
                        emit(cb, errorPayload(app, "이미 가입된 이메일이에요. [로그인 · 복구] 탭에서 로그인해 주세요."));
                        return;
                    }
                    String accessToken = json.optString("access_token", "");
                    prefs.edit().putString("last_used_email", email).putString("pending_rec_email", email)
                            .putString("pending_rec_name", recName == null ? "" : recName.trim())
                            .putString("pending_rec_phone", recPhone == null ? "" : recPhone.trim()).apply();
                    if (!accessToken.isEmpty()) {
                        saveSession(app, json);
                        trySavePendingRecoveryInfo(app);
                        finishAuthentication(app, cb, "회원가입 및 로그인 완료!");
                    } else {
                        emit(cb, new JSONObject()
                                .put("kind", "authResult")
                                .put("ok", true)
                                .put("needsEmailConfirm", true)
                                .put("email", email)
                                .put("cloud", currentCloudState(app))
                                .put("message", "인증 메일을 보냈어요! 메일함에서 Confirm(인증) 링크를 누른 뒤(빈 연결 창이 떠도 인증은 완료됩니다) 돌아와 [로그인]을 눌러 주세요."));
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
                    trySavePendingRecoveryInfo(app);
                    finishAuthentication(app, cb, "로그인 완료!");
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
            SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String token = prefs.getString("access_token", "");
            clearSession(prefs);
            notifyServiceChanged(app);
            try {
                emit(cb, okPayload(app, "이 기기에서 로그아웃되었어요. 기록은 해당 계정으로 다시 로그인하면 확인할 수 있어요.", true));
                if (!token.isEmpty() && ensureConfig(app)) {
                    requestJson("POST", cachedUrl + "/auth/v1/logout?scope=local", token, null, null);
                }
            } catch (IOException ignored) {
                // Local credentials have already been removed while offline.
            } catch (JSONException error) {
                emitSafeError(app, cb, "로그아웃 처리 중 오류가 발생했어요.");
            }
        });
    }

    private static void clearSession(SharedPreferences prefs) {
        String remembered = prefs.getString("last_used_email", prefs.getString("email", ""));
        prefs.edit().clear().putString("last_used_email", remembered).commit();
    }

    private static void finishAuthentication(Context app, Callback cb, String message) throws JSONException {
        notifyServiceChanged(app);
        try {
            message = buildSyncMessage(message, performSyncInternal(app, false));
        } catch (Exception error) {
            if (currentOwner(app).isEmpty()) {
                emit(cb, errorPayload(app, "세션이 만료되었어요. 다시 로그인해 주세요."));
                return;
            }
            message += " 기록 동기화는 다음 연결 때 다시 시도해요.";
        }
        notifyServiceChanged(app);
        emit(cb, okPayload(app, message, true));
    }

    static void saveRecoveryInfo(Context context, String rawName, String rawPhone, Callback cb) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                if (!ensureConfig(app)) {
                    emit(cb, errorPayload(app, "클라우드 설정이 준비되지 않았어요."));
                    return;
                }
                String normName = normalizeName(rawName);
                String normPhone = normalizePhone(rawPhone);
                if (normName.isEmpty() || normPhone.length() < 8) {
                    emit(cb, errorPayload(app, "이름(별명)과 휴대폰 번호(숫자 8자리 이상)를 정확히 입력해 주세요."));
                    return;
                }
                String token = validAccessToken(app);
                SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
                String userId = prefs.getString("user_id", "");
                String email = prefs.getString("email", "");
                if (token.isEmpty() || userId.isEmpty() || email.isEmpty()) {
                    emit(cb, errorPayload(app, "먼저 로그인한 상태에서 등록해 주세요."));
                    return;
                }
                upsertRecoveryLookup(token, userId, email, rawName.trim(), normName, normPhone);
                prefs.edit()
                        .putBoolean("recovery_saved", true)
                        .putString("recovery_name", rawName.trim())
                        .remove("pending_rec_name")
                        .remove("pending_rec_email")
                        .remove("pending_rec_phone")
                        .apply();
                emit(cb, okPayload(app, "아이디 찾기 정보(" + rawName.trim() + ")가 암호화되어 안전하게 등록되었어요!", false));
            } catch (Exception error) {
                Log.w("EcoTrekking", "Save recovery info failed", error);
                emitSafeError(app, cb, "아이디 찾기 정보를 저장할 수 없어요. 인터넷 연결을 확인해 주세요.");
            }
        });
    }

    static void findAccountId(Context context, String rawName, String rawPhone, Callback cb) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                if (!ensureConfig(app)) {
                    emit(cb, errorPayload(app, "클라우드 설정이 준비되지 않았어요."));
                    return;
                }
                String normName = normalizeName(rawName);
                String normPhone = normalizePhone(rawPhone);
                if (normName.isEmpty() || normPhone.length() < 8) {
                    emit(cb, errorPayload(app, "가입 시 등록한 이름(별명)과 휴대폰 번호를 입력해 주세요."));
                    return;
                }
                String hash = computeLookupHash(normName, normPhone);
                JSONObject body = new JSONObject().put("p_lookup_hash", hash);
                HttpResult res = requestJson("POST", cachedUrl + "/rest/v1/rpc/find_masked_account_emails", null, null, body.toString());
                if (res.code >= 200 && res.code < 300) {
                    JSONArray arr = new JSONArray(res.body);
                    if (arr.length() == 0) {
                        emit(cb, errorPayload(app, "일치하는 가입 계정을 찾지 못했어요. 이름·전화번호를 확인하거나 로그인 후 [아이디 찾기 정보 등록]을 먼저 설정해 주세요."));
                        return;
                    }
                    StringBuilder found = new StringBuilder();
                    for (int i = 0; i < arr.length(); i++) {
                        String m = arr.getJSONObject(i).optString("masked_email", "");
                        if (!m.isEmpty()) {
                            if (found.length() > 0) found.append(", ");
                            found.append(m);
                        }
                    }
                    emit(cb, new JSONObject()
                            .put("kind", "authResult")
                            .put("ok", true)
                            .put("foundEmailHint", found.toString())
                            .put("cloud", currentCloudState(app))
                            .put("message", "가입된 이메일 힌트: " + found));
                } else {
                    emit(cb, errorPayload(app, "조회 요청을 처리할 수 없어요."));
                }
            } catch (Exception error) {
                Log.w("EcoTrekking", "Find account ID failed", error);
                emitSafeError(app, cb, "네트워크 연결을 확인해 주세요.");
            }
        });
    }

    static void requestPasswordReset(Context context, String rawEmail, Callback cb) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                if (!ensureConfig(app)) {
                    emit(cb, errorPayload(app, "클라우드 설정이 준비되지 않았어요."));
                    return;
                }
                String email = rawEmail == null ? "" : rawEmail.trim().toLowerCase(Locale.US);
                if (!email.contains("@")) {
                    emit(cb, errorPayload(app, "비밀번호를 재설정할 가입 이메일 주소를 입력해 주세요."));
                    return;
                }
                JSONObject body = new JSONObject().put("email", email);
                HttpResult res = requestJson("POST", cachedUrl + "/auth/v1/recover?redirect_to=http://localhost:3000", null, null, body.toString());
                if (res.code >= 200 && res.code < 300) {
                    emit(cb, new JSONObject()
                            .put("kind", "authResult")
                            .put("ok", true)
                            .put("resetMailSent", true)
                            .put("email", email)
                            .put("cloud", currentCloudState(app))
                            .put("message", "비밀번호 재설정 메일을 보냈어요. 휴대폰에서 메일 버튼을 길게 눌러 링크를 복사한 뒤 아래 칸에 붙여넣으세요. PC에서 링크를 열려면 이 앱의 로컬 복구 페이지가 실행 중이어야 합니다."));
                } else {
                    emit(cb, errorPayload(app, translateAuthError(res.code, res.body)));
                }
            } catch (Exception error) {
                Log.w("EcoTrekking", "Password reset request failed", error);
                emitSafeError(app, cb, "네트워크 연결을 확인해 주세요.");
            }
        });
    }

    static void completePasswordReset(Context context, String rawEmail, String rawTokenOrUrl, String newPassword, Callback cb) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                if (!ensureConfig(app)) {
                    emit(cb, errorPayload(app, "클라우드 설정이 준비되지 않았어요."));
                    return;
                }
                if (newPassword == null || newPassword.length() < 6) {
                    emit(cb, errorPayload(app, "새 비밀번호는 6자리 이상으로 입력해 주세요."));
                    return;
                }
                String input = rawTokenOrUrl == null ? "" : rawTokenOrUrl.trim();
                if (input.isEmpty()) {
                    emit(cb, errorPayload(app, "메일의 재설정 링크 주소(또는 인증코드)를 붙여넣어 주세요."));
                    return;
                }

                String recoveryAccessToken = extractParam(input, "access_token");
                String refreshToken = extractParam(input, "refresh_token");

                // If user pasted the un-opened Supabase /auth/v1/verify?... link from Gmail
                if (recoveryAccessToken.isEmpty() && input.startsWith(cachedUrl + "/auth/v1/verify?")) {
                    HttpsURLConnection vConn = (HttpsURLConnection) new URL(input).openConnection();
                    vConn.setInstanceFollowRedirects(false);
                    vConn.setConnectTimeout(12_000);
                    vConn.setReadTimeout(15_000);
                    try {
                        int vCode = vConn.getResponseCode();
                        String loc = vConn.getHeaderField("Location");
                        if ((vCode == 301 || vCode == 302 || vCode == 303 || vCode == 307) && loc != null) {
                            recoveryAccessToken = extractParam(loc, "access_token");
                            refreshToken = extractParam(loc, "refresh_token");
                        }
                    } finally {
                        vConn.disconnect();
                    }
                }

                // Fallback: token_hash in URL or 6-digit OTP token
                if (recoveryAccessToken.isEmpty()) {
                    String tokenHash = extractParam(input, "token_hash");
                    JSONObject verifyBody = new JSONObject().put("type", "recovery");
                    if (!tokenHash.isEmpty()) {
                        verifyBody.put("token_hash", tokenHash);
                    } else {
                        String email = rawEmail == null ? "" : rawEmail.trim().toLowerCase(Locale.US);
                        verifyBody.put("email", email).put("token", input);
                    }
                    HttpResult vRes = requestJson("POST", cachedUrl + "/auth/v1/verify", null, null, verifyBody.toString());
                    if (vRes.code >= 200 && vRes.code < 300) {
                        JSONObject vj = new JSONObject(vRes.body);
                        recoveryAccessToken = vj.optString("access_token", "");
                        refreshToken = vj.optString("refresh_token", "");
                    }
                }

                if (recoveryAccessToken.isEmpty()) {
                    emit(cb, errorPayload(app, "유효하지 않거나 이미 만료된 재설정 링크예요. [재설정 메일 보내기]로 새 메일을 받은 뒤 다시 시도해 주세요."));
                    return;
                }

                JSONObject pwBody = new JSONObject().put("password", newPassword);
                HttpResult uRes = requestJson("PUT", cachedUrl + "/auth/v1/user", recoveryAccessToken, null, pwBody.toString());
                if (uRes.code >= 200 && uRes.code < 300) {
                    JSONObject userObj = new JSONObject(uRes.body);
                    if (refreshToken.isEmpty()) {
                        emit(cb, okPayload(app, "비밀번호가 변경되었어요. 새 비밀번호로 로그인해 주세요.", false));
                        return;
                    }
                    JSONObject sessionLike = new JSONObject()
                            .put("access_token", recoveryAccessToken)
                            .put("refresh_token", refreshToken)
                            .put("expires_in", 3600)
                            .put("user", userObj);
                    saveSession(app, sessionLike);
                    finishAuthentication(app, cb, "새 비밀번호로 변경 및 로그인 완료!");
                } else {
                    emit(cb, errorPayload(app, translateAuthError(uRes.code, uRes.body)));
                }
            } catch (Exception error) {
                Log.w("EcoTrekking", "Complete password reset failed", error);
                emitSafeError(app, cb, "비밀번호 변경 중 오류가 발생했어요. 새 재설정 메일로 다시 시도해 주세요.");
            }
        });
    }

    static void updatePasswordWhileLoggedIn(Context context, String newPassword, Callback cb) {
        Context app = context.getApplicationContext();
        IO_EXEC.execute(() -> {
            try {
                if (!ensureConfig(app)) {
                    emit(cb, errorPayload(app, "클라우드 설정이 준비되지 않았어요."));
                    return;
                }
                if (newPassword == null || newPassword.length() < 6) {
                    emit(cb, errorPayload(app, "새 비밀번호는 6자리 이상으로 입력해 주세요."));
                    return;
                }
                String token = validAccessToken(app);
                if (token.isEmpty()) {
                    emit(cb, errorPayload(app, "세션이 만료되었어요. 다시 로그인해 주세요."));
                    return;
                }
                JSONObject pwBody = new JSONObject().put("password", newPassword);
                HttpResult uRes = requestJson("PUT", cachedUrl + "/auth/v1/user", token, null, pwBody.toString());
                if (uRes.code >= 200 && uRes.code < 300) {
                    emit(cb, okPayload(app, "새 비밀번호로 안전하게 변경되었어요!", false));
                } else {
                    emit(cb, errorPayload(app, translateAuthError(uRes.code, uRes.body)));
                }
            } catch (Exception error) {
                emitSafeError(app, cb, "비밀번호를 변경할 수 없어요.");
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
                    emitSafeError(app, cb, currentOwner(app).isEmpty() ? "세션이 만료되었어요. 다시 로그인해 주세요." :
                            "동기화하지 못했어요. 연결을 확인한 뒤 다시 시도해 주세요.");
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
                int[] counts = HikeStore.get(app).syncCounts(currentOwner(app));
                boolean hasUnsynced = counts[0] > counts[1];
                if (hasUnsynced || now - lastSync > 10L * 60_000L) {
                    SyncSummary s = performSyncInternal(app, false);
                    if (s.restored > 0 || s.uploaded > 0) notifyServiceChanged(app);
                }
            } catch (Exception ignored) { }
        });
    }

    static Future<?> runKeepAliveAndSync(Context context, Consumer<Boolean> onDone) {
        Context app = context.getApplicationContext();
        return IO_EXEC.submit(() -> {
            boolean retry = false;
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
                retry = true;
                Log.w("EcoTrekking", "Periodic keepalive check skipped", error);
            } finally {
                onDone.accept(retry);
            }
        });
    }

    private static void pingKeepAliveTable() throws IOException, JSONException {
        HttpResult response = requestJson("GET", cachedUrl + "/rest/v1/eco_keepalive?select=id&id=eq.1", null, null, null);
        if (response.code != 200) throw new IOException("Keepalive HTTP " + response.code);
        JSONArray rows = new JSONArray(response.body);
        if (rows.length() != 1 || rows.getJSONObject(0).optInt("id") != 1) {
            throw new IOException("Keepalive row missing");
        }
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
        long afterId = 0;
        while (true) {
            JSONArray payload = store.completedHikesForUpload(userId, includeAllLocal, afterId);
            if (payload.length() == 0) break;
            List<String> uids = new ArrayList<>(payload.length());
            String nowIso = Instant.now().toString();
            for (int i = 0; i < payload.length(); i++) {
                JSONObject row = payload.getJSONObject(i);
                afterId = row.getLong("local_id");
                row.remove("local_id");
                row.put("user_id", userId);
                row.put("updated_at", nowIso);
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
                store.markSynced(userId, uids);
                uploaded += uids.size();
            } else {
                throw new IOException("Upload HTTP " + upRes.code);
            }
        }

        // 2. Download cloud walks & auto-restore missing entries onto this phone
        String ownHikes = cachedUrl + "/rest/v1/eco_hikes?user_id=eq." + Uri.encode(userId);
        String afterUid = "";
        int restored = 0;
        while (true) {
            String pageUrl = ownHikes + "&select=client_uid,mountain,started_ms,elapsed_ms,meters,points,status&order=client_uid.asc&limit=200"
                    + (afterUid.isEmpty() ? "" : "&client_uid=gt." + quoteFilterValue(afterUid));
            JSONArray ids = readCloudRows(app, pageUrl);
            if (ids.length() == 0) break;
            for (int i = 0; i < ids.length(); i++) {
                JSONObject metadata = ids.getJSONObject(i);
                String uid = metadata.getString("client_uid");
                if (!store.hasSyncedHike(userId, uid)) {
                    String detailUrl = ownHikes + "&client_uid=eq." + quoteFilterValue(uid) + "&select=route_points";
                    restored += restoreCloudRoute(app, store, userId, metadata, detailUrl);
                }
                afterUid = uid;
            }
        }

        // 3. Touch per-user sync state row (also acts as genuine periodic Postgres write to prevent 7-day pause)
        int[] counts = store.syncCounts(userId);
        JSONObject syncState = new JSONObject()
                .put("user_id", userId)
                .put("device_label", Build.MANUFACTURER + " " + Build.MODEL)
                .put("synced_hikes_count", counts[1])
                .put("last_synced_at", Instant.now().toString());
        HttpResult stateResult = requestJson(
                "POST",
                cachedUrl + "/rest/v1/eco_user_sync_state?on_conflict=user_id",
                validAccessToken(app),
                "resolution=merge-duplicates,return=minimal",
                syncState.toString());
        if (stateResult.code < 200 || stateResult.code >= 300) {
            throw new IOException("Sync state HTTP " + stateResult.code);
        }

        long nowMs = System.currentTimeMillis();
        String note = "백업 " + counts[1] + "건 동기화됨";
        prefs.edit()
                .putLong("last_sync_ms", nowMs)
                .putLong("last_keepalive_ms", nowMs)
                .putString("last_sync_note", note)
                .apply();
        return new SyncSummary(uploaded, restored);
    }

    private static String quoteFilterValue(String value) {
        return Uri.encode("\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\"");
    }

    private static JSONArray readCloudRows(Context app, String url) throws Exception {
        HttpResult result = requestJson("GET", url, validAccessToken(app), null, null);
        if (result.code == 401) {
            result = requestJson("GET", url, refreshAccessToken(app), null, null);
        }
        if (result.code < 200 || result.code >= 300) throw new IOException("Download HTTP " + result.code);
        return new JSONArray(result.body);
    }

    private static int restoreCloudRoute(Context app, HikeStore store, String owner, JSONObject metadata, String url) throws Exception {
        // Only the serial sync worker uses this app-private file. Download before locking SQLite.
        File route = new File(app.getCacheDir(), "cloud-route-download.tmp");
        try {
            int code = downloadRoute(url, validAccessToken(app), route);
            if (code == 401) code = downloadRoute(url, refreshAccessToken(app), route);
            if (code != 200) throw new IOException("Route HTTP " + code);
            try (JsonReader json = new JsonReader(new InputStreamReader(new FileInputStream(route), StandardCharsets.UTF_8))) {
                json.beginArray();
                if (!json.hasNext()) return 0; // The walk was removed after the metadata query.
                json.beginObject();
                if (!json.hasNext() || !json.nextName().equals("route_points")) throw new IOException("Missing route points");
                return store.importCloudHike(owner, metadata, json);
            }
        } finally {
            if (route.exists() && !route.delete()) Log.w("EcoTrekking", "Unable to remove temporary route");
        }
    }

    private static int downloadRoute(String url, String token, File route) throws IOException {
        HttpsURLConnection conn = openRequest("GET", url, token);
        try {
            int code = conn.getResponseCode();
            if (code != 200) return code;
            // Keep both RAM and temporary disk use bounded for a single cloud record.
            long remaining = 128L * 1024L * 1024L;
            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(route)) {
                byte[] buffer = new byte[32 * 1024];
                int count;
                while ((count = in.read(buffer)) != -1) {
                    if (Thread.currentThread().isInterrupted()) throw new java.io.InterruptedIOException();
                    remaining -= count;
                    if (remaining < 0) throw new IOException("Route exceeds temporary disk limit");
                    out.write(buffer, 0, count);
                }
            }
            return code;
        } finally {
            conn.disconnect();
        }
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
        if (refresh.isEmpty()) throw new IOException("Missing refresh token");
        JSONObject body = new JSONObject().put("refresh_token", refresh);
        HttpResult res = requestJson("POST", cachedUrl + "/auth/v1/token?grant_type=refresh_token", null, null, body.toString());
        if (res.code >= 200 && res.code < 300) {
            JSONObject json = new JSONObject(res.body);
            saveSession(app, json);
            return json.optString("access_token", "");
        }
        if (res.code >= 400 && res.code < 500) {
            JSONObject error;
            try { error = new JSONObject(res.body); } catch (JSONException ignored) { error = new JSONObject(); }
            String code = error.optString("error_code", error.optString("code", ""));
            switch (code) {
                case "refresh_token_already_used":
                case "refresh_token_not_found":
                case "session_expired":
                case "session_not_found":
                case "user_not_found":
                case "user_banned":
                    clearSession(prefs);
                    notifyServiceChanged(app);
                    break;
            }
        }
        throw new IOException("Session refresh HTTP " + res.code);
    }

    private static void saveSession(Context app, JSONObject json) throws IOException {
        JSONObject user = json.optJSONObject("user");
        long nowSec = System.currentTimeMillis() / 1000L;
        long expiresAt = json.optLong("expires_at", nowSec + json.optLong("expires_in", 3600L));
        SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String userId = user == null ? "" : user.optString("id", "");
        String access = json.optString("access_token", "");
        String refresh = json.optString("refresh_token", "");
        if (userId.isEmpty() || access.isEmpty() || refresh.isEmpty()) throw new IOException("Incomplete auth session");
        String userEmail = user.optString("email", "");
        SharedPreferences.Editor edit = prefs.edit();
        if (!userId.equals(prefs.getString("user_id", ""))) {
            edit.remove("last_sync_note").remove("last_sync_ms").remove("recovery_saved").remove("recovery_name");
        }
        boolean saved = edit.putString("access_token", access)
                .putString("refresh_token", refresh)
                .putLong("expires_at", expiresAt)
                .putString("user_id", userId)
                .putString("email", userEmail)
                .putString("last_used_email", userEmail.isEmpty() ? prefs.getString("last_used_email", "") : userEmail)
                .commit();
        if (!saved) throw new IOException("Session persistence failed");
    }

    private static void trySavePendingRecoveryInfo(Context app) {
        try {
            SharedPreferences prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String recName = prefs.getString("pending_rec_name", "");
            String recPhone = prefs.getString("pending_rec_phone", "");
            String normName = normalizeName(recName);
            String normPhone = normalizePhone(recPhone);
            if (normName.isEmpty() || normPhone.length() < 8) return;
            String token = prefs.getString("access_token", "");
            String userId = prefs.getString("user_id", "");
            String email = prefs.getString("email", "");
            if (token.isEmpty() || userId.isEmpty() || email.isEmpty() || !email.equalsIgnoreCase(prefs.getString("pending_rec_email", ""))) return;
            upsertRecoveryLookup(token, userId, email, recName, normName, normPhone);
            prefs.edit()
                    .putBoolean("recovery_saved", true)
                    .putString("recovery_name", recName)
                    .remove("pending_rec_name")
                    .remove("pending_rec_email")
                    .remove("pending_rec_phone")
                    .apply();
        } catch (Exception ignored) { }
    }

    private static void upsertRecoveryLookup(String token, String userId, String email, String displayName, String normName, String normPhone)
            throws Exception {
        JSONObject row = new JSONObject()
                .put("user_id", userId)
                .put("lookup_hash", computeLookupHash(normName, normPhone))
                .put("masked_email", maskEmail(email))
                .put("display_name", displayName.length() > 40 ? displayName.substring(0, 40) : displayName)
                .put("updated_at", Instant.now().toString());
        HttpResult res = requestJson(
                "POST",
                cachedUrl + "/rest/v1/eco_id_lookup?on_conflict=user_id",
                token,
                "resolution=merge-duplicates,return=minimal",
                row.toString());
        if (res.code < 200 || res.code >= 300) {
            throw new IOException("Lookup save HTTP " + res.code);
        }
    }

    private static String normalizeName(String raw) {
        return raw == null ? "" : raw.trim().replaceAll("\\s+", "").toLowerCase(Locale.US);
    }

    private static String normalizePhone(String raw) {
        return raw == null ? "" : raw.replaceAll("[^0-9]", "");
    }

    private static String computeLookupHash(String normName, String normPhone) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(("eco-id-v1|" + normName + "|" + normPhone).getBytes(StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder(64);
        for (byte b : digest) sb.append(String.format(Locale.US, "%02x", b & 0xff));
        return sb.toString();
    }

    private static String maskEmail(String email) {
        int at = email.indexOf('@');
        if (at <= 0) return "***";
        String local = email.substring(0, at);
        String domain = email.substring(at);
        if (local.length() <= 2) return local.substring(0, 1) + "***" + domain;
        if (local.length() <= 4) return local.substring(0, 2) + "***" + domain;
        return local.substring(0, 3) + "***" + local.substring(local.length() - 2) + domain;
    }

    private static String extractParam(String urlOrFragment, String key) {
        if (urlOrFragment == null || urlOrFragment.isEmpty()) return "";
        String target = key + "=";
        int idx = urlOrFragment.indexOf(target);
        while (idx >= 0) {
            char prev = idx == 0 ? '&' : urlOrFragment.charAt(idx - 1);
            if (prev == '?' || prev == '&' || prev == '#') {
                int start = idx + target.length();
                int end = urlOrFragment.length();
                for (int i = start; i < urlOrFragment.length(); i++) {
                    char c = urlOrFragment.charAt(i);
                    if (c == '&' || c == '#' || Character.isWhitespace(c)) {
                        end = i;
                        break;
                    }
                }
                try {
                    return URLDecoder.decode(urlOrFragment.substring(start, end), "UTF-8");
                } catch (Exception ignored) {
                    return urlOrFragment.substring(start, end);
                }
            }
            idx = urlOrFragment.indexOf(target, idx + 1);
        }
        return "";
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

    private static HttpsURLConnection openRequest(String method, String url, String bearerToken) throws IOException {
        if (Thread.currentThread().isInterrupted()) throw new java.io.InterruptedIOException();
        HttpsURLConnection conn = (HttpsURLConnection) new URL(url).openConnection();
        conn.setRequestMethod(method);
        conn.setConnectTimeout(12_000);
        conn.setReadTimeout(18_000);
        conn.setRequestProperty("apikey", cachedKey);
        conn.setRequestProperty("Accept", "application/json");
        if (bearerToken != null && !bearerToken.isEmpty()) {
            conn.setRequestProperty("Authorization", "Bearer " + bearerToken);
        }
        return conn;
    }

    private static HttpResult requestJson(String method, String url, String bearerToken, String preferHeader, String jsonBody)
            throws IOException {
        HttpsURLConnection conn = openRequest(method, url, bearerToken);
        try {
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
            int code = conn.getResponseCode();
            try (InputStream stream = code >= 400 ? conn.getErrorStream() : conn.getInputStream()) {
                String resp = stream == null ? "" : new String(readBytes(stream, 4 * 1024 * 1024), StandardCharsets.UTF_8);
                return new HttpResult(code, resp);
            }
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
