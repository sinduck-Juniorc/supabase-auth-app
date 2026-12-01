package org.zetamesh.gnss.v3;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteStatement;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.List;
import java.util.UUID;

final class HikeStore extends SQLiteOpenHelper {
    private static final int DB_VERSION = 2;
    private static final Object WRITE_LOCK = new Object();
    private static HikeStore shared;

    static synchronized HikeStore get(Context context) {
        if (shared == null) {
            shared = new HikeStore(context.getApplicationContext());
        }
        return shared;
    }

    private HikeStore(Context context) {
        super(context, "hikes.db", null, DB_VERSION);
    }

    @Override public void onConfigure(SQLiteDatabase db) {
        db.setForeignKeyConstraintsEnabled(true);
        db.enableWriteAheadLogging();
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE hike (id INTEGER PRIMARY KEY, mountain TEXT NOT NULL, "
                + "started INTEGER NOT NULL, elapsed INTEGER NOT NULL DEFAULT 0, "
                + "meters REAL NOT NULL DEFAULT 0, points INTEGER NOT NULL DEFAULT 0, "
                + "status TEXT NOT NULL DEFAULT 'active', "
                + "client_uid TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0)");
        db.execSQL("CREATE UNIQUE INDEX one_active_hike ON hike(status) WHERE status='active'");
        db.execSQL("CREATE UNIQUE INDEX idx_hike_client_uid ON hike(client_uid)");
        db.execSQL("CREATE TABLE fix (hike INTEGER NOT NULL, seq INTEGER NOT NULL, "
                + "lat REAL NOT NULL, lon REAL NOT NULL, elapsed INTEGER NOT NULL, "
                + "continued INTEGER NOT NULL, PRIMARY KEY(hike, seq), FOREIGN KEY(hike) REFERENCES hike(id))");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 2) {
            db.execSQL("ALTER TABLE hike ADD COLUMN client_uid TEXT");
            db.execSQL("ALTER TABLE hike ADD COLUMN synced INTEGER NOT NULL DEFAULT 0");
            db.execSQL("UPDATE hike SET client_uid = 'h-' || started || '-' || id "
                    + "WHERE client_uid IS NULL OR client_uid = ''");
            db.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS idx_hike_client_uid ON hike(client_uid)");
        }
    }

    @Override public synchronized void close() {
        // Keep shared singleton helper open across Activity/Service lifecycles to prevent lock races.
    }

    void recover() {
        synchronized (WRITE_LOCK) {
            getWritableDatabase().execSQL("UPDATE hike SET status='interrupted', synced=0 WHERE status='active'");
        }
    }

    long start(String mountain) {
        synchronized (WRITE_LOCK) {
            long started = System.currentTimeMillis();
            String uid = "h-" + started + "-" + UUID.randomUUID().toString().substring(0, 8);
            ContentValues values = new ContentValues();
            values.put("mountain", mountain);
            values.put("started", started);
            values.put("client_uid", uid);
            values.put("synced", 0);
            return getWritableDatabase().insertOrThrow("hike", null, values);
        }
    }

    void checkpoint(long id, long elapsed, String status) {
        synchronized (WRITE_LOCK) {
            getWritableDatabase().execSQL(
                    "UPDATE hike SET elapsed=?, status=?, synced=0 WHERE id=? AND status='active'",
                    new Object[]{elapsed, status, id});
        }
    }

    void addFix(long id, double lat, double lon, long elapsed, double meters, boolean continued) {
        synchronized (WRITE_LOCK) {
            SQLiteDatabase db = getWritableDatabase();
            db.beginTransaction();
            try {
                db.execSQL("INSERT INTO fix SELECT id, points, ?, ?, ?, ? FROM hike WHERE id=? AND status='active'",
                        new Object[]{lat, lon, elapsed, continued ? 1 : 0, id});
                db.execSQL("UPDATE hike SET points=points+1, elapsed=?, meters=meters+? WHERE id=? AND status='active'",
                        new Object[]{elapsed, meters, id});
                db.setTransactionSuccessful();
            } finally {
                db.endTransaction();
            }
        }
    }

    JSONObject active() throws JSONException {
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT id, mountain, started, elapsed, meters, points, status, synced FROM hike WHERE status='active'", null)) {
            return rows.moveToFirst() ? summary(rows) : null;
        }
    }

    JSONArray history(long before) throws JSONException {
        JSONArray hikes = new JSONArray();
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT id, mountain, started, elapsed, meters, points, status, synced FROM hike "
                        + "WHERE status<>'active' AND id<? ORDER BY started DESC, id DESC LIMIT 26",
                new String[]{Long.toString(before)})) {
            while (rows.moveToNext()) hikes.put(summary(rows));
        }
        return hikes;
    }

    JSONArray route(long id, long from) throws JSONException {
        JSONArray points = new JSONArray();
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT lon, lat, continued FROM fix WHERE hike=? AND seq>=? ORDER BY seq LIMIT 2048",
                new String[]{Long.toString(id), Long.toString(from)})) {
            while (rows.moveToNext()) {
                points.put(new JSONArray().put(rows.getDouble(0)).put(rows.getDouble(1)).put(rows.getInt(2) == 1));
            }
        }
        return points;
    }

    JSONArray lastCenter() throws JSONException {
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT lon, lat FROM fix ORDER BY hike DESC, seq DESC LIMIT 1", null)) {
            return rows.moveToFirst()
                    ? new JSONArray().put(rows.getDouble(0)).put(rows.getDouble(1))
                    : null;
        }
    }

    JSONArray mountainPoints(String mountain) throws JSONException {
        JSONArray points = new JSONArray();
        if (mountain == null || mountain.isEmpty()) return points;
        SQLiteDatabase db = getReadableDatabase();
        int total = 0;
        try (Cursor cnt = db.rawQuery(
                "SELECT COUNT(*) FROM fix f JOIN hike h ON f.hike=h.id WHERE h.mountain=?",
                new String[]{mountain})) {
            if (cnt.moveToFirst()) total = cnt.getInt(0);
        }
        if (total == 0) return points;
        int stride = Math.max(1, total / 2400);
        int idx = 0;
        try (Cursor rows = db.rawQuery(
                "SELECT f.lon, f.lat FROM fix f JOIN hike h ON f.hike=h.id WHERE h.mountain=? ORDER BY h.id, f.seq",
                new String[]{mountain})) {
            while (rows.moveToNext()) {
                if (idx % stride == 0) {
                    double lon = Math.round(rows.getDouble(0) * 1e5d) / 1e5d;
                    double lat = Math.round(rows.getDouble(1) * 1e5d) / 1e5d;
                    points.put(new JSONArray().put(lon).put(lat));
                }
                idx++;
            }
        }
        return points;
    }

    int[] syncCounts() {
        int total = 0;
        int synced = 0;
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT COUNT(*), COALESCE(SUM(CASE WHEN synced=1 THEN 1 ELSE 0 END), 0) "
                        + "FROM hike WHERE status<>'active' AND points>0", null)) {
            if (rows.moveToFirst()) {
                total = rows.getInt(0);
                synced = rows.getInt(1);
            }
        }
        return new int[]{total, synced};
    }

    JSONArray completedHikesForUpload(boolean includeAll) throws JSONException {
        JSONArray list = new JSONArray();
        SQLiteDatabase db = getReadableDatabase();
        String sql = "SELECT id, client_uid, mountain, started, elapsed, meters, points, status FROM hike "
                + "WHERE status<>'active' AND points>0" + (includeAll ? "" : " AND synced=0")
                + " ORDER BY started ASC LIMIT 100";
        try (Cursor rows = db.rawQuery(sql, null)) {
            while (rows.moveToNext()) {
                long localId = rows.getLong(0);
                String clientUid = rows.getString(1);
                if (clientUid == null || clientUid.isEmpty()) {
                    clientUid = "h-" + rows.getLong(3) + "-" + localId;
                }
                JSONArray pts = new JSONArray();
                try (Cursor fixRows = db.rawQuery(
                        "SELECT lon, lat, elapsed, continued FROM fix WHERE hike=? ORDER BY seq",
                        new String[]{Long.toString(localId)})) {
                    while (fixRows.moveToNext()) {
                        double lon = Math.round(fixRows.getDouble(0) * 1e7d) / 1e7d;
                        double lat = Math.round(fixRows.getDouble(1) * 1e7d) / 1e7d;
                        pts.put(new JSONArray()
                                .put(lon)
                                .put(lat)
                                .put(fixRows.getLong(2))
                                .put(fixRows.getInt(3)));
                    }
                }
                if (pts.length() == 0) continue;
                String status = "interrupted".equals(rows.getString(7)) ? "interrupted" : "completed";
                list.put(new JSONObject()
                        .put("client_uid", clientUid)
                        .put("mountain", rows.getString(2))
                        .put("started_ms", rows.getLong(3))
                        .put("elapsed_ms", Math.max(0L, rows.getLong(4)))
                        .put("meters", Math.max(0d, rows.getDouble(5)))
                        .put("points", pts.length())
                        .put("status", status)
                        .put("route_points", pts));
            }
        }
        return list;
    }

    void markSynced(List<String> clientUids) {
        if (clientUids == null || clientUids.isEmpty()) return;
        synchronized (WRITE_LOCK) {
            SQLiteDatabase db = getWritableDatabase();
            db.beginTransaction();
            try (SQLiteStatement stmt = db.compileStatement("UPDATE hike SET synced=1 WHERE client_uid=?")) {
                for (String uid : clientUids) {
                    stmt.bindString(1, uid);
                    stmt.executeUpdateDelete();
                }
                db.setTransactionSuccessful();
            } finally {
                db.endTransaction();
            }
        }
    }

    int importCloudHikes(JSONArray remoteRows) throws JSONException {
        if (remoteRows == null || remoteRows.length() == 0) return 0;
        int restored = 0;
        synchronized (WRITE_LOCK) {
            SQLiteDatabase db = getWritableDatabase();
            db.beginTransaction();
            try (SQLiteStatement insertFix = db.compileStatement(
                    "INSERT INTO fix (hike, seq, lat, lon, elapsed, continued) VALUES (?, ?, ?, ?, ?, ?)")) {
                for (int i = 0; i < remoteRows.length(); i++) {
                    JSONObject item = remoteRows.optJSONObject(i);
                    if (item == null) continue;
                    String clientUid = item.optString("client_uid", "").trim();
                    String mountain = item.optString("mountain", "일상 산책").trim();
                    long startedMs = item.optLong("started_ms", 0L);
                    long elapsedMs = Math.max(0L, item.optLong("elapsed_ms", 0L));
                    double meters = Math.max(0d, item.optDouble("meters", 0d));
                    String status = "interrupted".equals(item.optString("status")) ? "interrupted" : "completed";
                    JSONArray routePts = item.optJSONArray("route_points");
                    if (clientUid.isEmpty() || startedMs <= 0L || routePts == null || routePts.length() == 0) continue;

                    boolean exists = false;
                    try (Cursor check = db.rawQuery(
                            "SELECT id FROM hike WHERE client_uid=? OR (ABS(started - ?) < 1500 AND mountain=? AND points=?)",
                            new String[]{clientUid, Long.toString(startedMs), mountain, Integer.toString(routePts.length())})) {
                        if (check.moveToFirst()) {
                            long existingId = check.getLong(0);
                            db.execSQL("UPDATE hike SET synced=1 WHERE id=?", new Object[]{existingId});
                            exists = true;
                        }
                    }
                    if (exists) continue;

                    ContentValues hv = new ContentValues();
                    hv.put("mountain", mountain);
                    hv.put("started", startedMs);
                    hv.put("elapsed", elapsedMs);
                    hv.put("meters", meters);
                    hv.put("points", routePts.length());
                    hv.put("status", status);
                    hv.put("client_uid", clientUid);
                    hv.put("synced", 1);
                    long newHikeId = db.insertOrThrow("hike", null, hv);

                    for (int s = 0; s < routePts.length(); s++) {
                        JSONArray pt = routePts.optJSONArray(s);
                        if (pt == null || pt.length() < 2) continue;
                        double lon = pt.optDouble(0);
                        double lat = pt.optDouble(1);
                        long ptElapsed = pt.length() >= 4 ? pt.optLong(2, s * 5000L) : s * 5000L;
                        boolean cont = pt.length() >= 4
                                ? (pt.optInt(3, s > 0 ? 1 : 0) != 0 || pt.optBoolean(3, false))
                                : (pt.length() >= 3 ? pt.optBoolean(2, s > 0) : s > 0);
                        insertFix.bindLong(1, newHikeId);
                        insertFix.bindLong(2, s);
                        insertFix.bindDouble(3, lat);
                        insertFix.bindDouble(4, lon);
                        insertFix.bindLong(5, ptElapsed);
                        insertFix.bindLong(6, cont ? 1L : 0L);
                        insertFix.executeInsert();
                    }
                    restored++;
                }
                db.setTransactionSuccessful();
            } finally {
                db.endTransaction();
            }
        }
        return restored;
    }

    private JSONObject summary(Cursor row) throws JSONException {
        return new JSONObject()
                .put("id", row.getLong(0))
                .put("mountain", row.getString(1))
                .put("started", row.getLong(2))
                .put("elapsedMs", row.getLong(3))
                .put("meters", row.getDouble(4))
                .put("points", row.getInt(5))
                .put("status", row.getString(6))
                .put("synced", row.getInt(7) == 1);
    }
}
