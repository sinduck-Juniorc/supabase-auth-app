package org.zetamesh.gnss.v3;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteStatement;
import android.util.JsonReader;
import android.util.JsonToken;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.List;
import java.io.IOException;
import java.util.UUID;

final class HikeStore extends SQLiteOpenHelper {
    private static final int DB_VERSION = 3;
    private static final Object WRITE_LOCK = new Object();
    private static HikeStore shared;
    private final Context context;

    static synchronized HikeStore get(Context context) {
        if (shared == null) {
            shared = new HikeStore(context.getApplicationContext());
        }
        return shared;
    }

    private HikeStore(Context context) {
        super(context, "hikes.db", null, DB_VERSION);
        this.context = context;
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
                + "client_uid TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0, owner_id TEXT NOT NULL DEFAULT '')");
        db.execSQL("CREATE UNIQUE INDEX one_active_hike ON hike(status) WHERE status='active'");
        db.execSQL("CREATE UNIQUE INDEX idx_hike_client_uid ON hike(owner_id, client_uid)");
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
        if (oldVersion < 3) {
            // Older databases cannot identify the account that created or downloaded each route.
            db.execSQL("ALTER TABLE hike ADD COLUMN owner_id TEXT NOT NULL DEFAULT ''");
            db.execSQL("DROP INDEX IF EXISTS idx_hike_client_uid");
            db.execSQL("CREATE UNIQUE INDEX idx_hike_client_uid ON hike(owner_id, client_uid)");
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

    long start(String mountain, String owner) {
        synchronized (WRITE_LOCK) {
            long started = System.currentTimeMillis();
            String uid = "h-" + started + "-" + UUID.randomUUID().toString().substring(0, 8);
            ContentValues values = new ContentValues();
            values.put("mountain", mountain);
            values.put("started", started);
            values.put("client_uid", uid);
            values.put("owner_id", owner);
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

    JSONObject active(String owner) throws JSONException {
        if (owner.isEmpty()) return null;
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT id, mountain, started, elapsed, meters, points, status, synced FROM hike WHERE status='active' AND owner_id=?",
                new String[]{owner})) {
            return rows.moveToFirst() ? summary(rows) : null;
        }
    }

    JSONArray history(long before) throws JSONException {
        JSONArray hikes = new JSONArray();
        String owner = CloudSyncManager.currentOwner(context);
        if (owner.isEmpty()) return hikes;
        String page = before == Long.MAX_VALUE ? "" : " AND (started,id) < (SELECT started,id FROM hike WHERE id=? AND owner_id=?)";
        String[] args = before == Long.MAX_VALUE ? new String[]{owner} : new String[]{owner, Long.toString(before), owner};
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT id, mountain, started, elapsed, meters, points, status, synced FROM hike "
                        + "WHERE status<>'active' AND owner_id=?" + page + " ORDER BY started DESC, id DESC LIMIT 26", args)) {
            while (rows.moveToNext()) hikes.put(summary(rows));
        }
        return hikes;
    }

    JSONArray route(long id, long from) throws JSONException {
        JSONArray points = new JSONArray();
        String owner = CloudSyncManager.currentOwner(context);
        if (owner.isEmpty()) return points;
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT f.lon, f.lat, f.continued FROM fix f JOIN hike h ON h.id=f.hike "
                        + "WHERE h.owner_id=? AND f.hike=? AND f.seq>=? ORDER BY f.seq LIMIT 2048",
                new String[]{owner, Long.toString(id), Long.toString(from)})) {
            while (rows.moveToNext()) {
                points.put(new JSONArray().put(rows.getDouble(0)).put(rows.getDouble(1)).put(rows.getInt(2) == 1));
            }
        }
        return points;
    }

    JSONArray lastCenter(String owner) throws JSONException {
        if (owner.isEmpty()) return null;
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT f.lon, f.lat FROM fix f JOIN hike h ON h.id=f.hike WHERE h.owner_id=? "
                        + "ORDER BY h.started DESC, h.id DESC, f.seq DESC LIMIT 1", new String[]{owner})) {
            return rows.moveToFirst()
                    ? new JSONArray().put(rows.getDouble(0)).put(rows.getDouble(1))
                    : null;
        }
    }

    JSONArray mountainPoints(String mountain) throws JSONException {
        JSONArray points = new JSONArray();
        String owner = CloudSyncManager.currentOwner(context);
        if (owner.isEmpty() || mountain == null || mountain.isEmpty()) return points;
        SQLiteDatabase db = getReadableDatabase();
        String[] args = {mountain, owner};
        int total = 0;
        try (Cursor cnt = db.rawQuery(
                "SELECT COUNT(*) FROM fix f JOIN hike h ON f.hike=h.id WHERE h.mountain=? AND h.owner_id=?", args)) {
            if (cnt.moveToFirst()) total = cnt.getInt(0);
        }
        if (total == 0) return points;
        int stride = Math.max(1, total / 2400);
        int idx = 0;
        try (Cursor rows = db.rawQuery(
                "SELECT f.lon, f.lat FROM fix f JOIN hike h ON f.hike=h.id WHERE h.mountain=? AND h.owner_id=? ORDER BY h.id, f.seq", args)) {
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

    int[] syncCounts(String owner) {
        if (owner.isEmpty()) return new int[]{0, 0};
        int total = 0;
        int synced = 0;
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT COUNT(*), COALESCE(SUM(CASE WHEN synced=1 THEN 1 ELSE 0 END), 0) "
                        + "FROM hike WHERE status<>'active' AND points>0 AND owner_id=?", new String[]{owner})) {
            if (rows.moveToFirst()) {
                total = rows.getInt(0);
                synced = rows.getInt(1);
            }
        }
        return new int[]{total, synced};
    }

    JSONArray completedHikesForUpload(String owner, boolean includeAll, long afterId) throws JSONException {
        JSONArray list = new JSONArray();
        SQLiteDatabase db = getReadableDatabase();
        String sql = "SELECT id, client_uid, mountain, started, elapsed, meters, points, status FROM hike "
                + "WHERE owner_id=? AND owner_id<>'' AND id>? AND status<>'active' AND points>0" + (includeAll ? "" : " AND synced=0")
                + " ORDER BY id LIMIT 10";
        try (Cursor rows = db.rawQuery(sql, new String[]{owner, Long.toString(afterId)})) {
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
                        .put("local_id", localId)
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

    void markSynced(String owner, List<String> clientUids) {
        if (clientUids == null || clientUids.isEmpty()) return;
        synchronized (WRITE_LOCK) {
            SQLiteDatabase db = getWritableDatabase();
            db.beginTransaction();
            try (SQLiteStatement stmt = db.compileStatement("UPDATE hike SET synced=1 WHERE client_uid=? AND owner_id=?")) {
                stmt.bindString(2, owner);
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

    boolean hasSyncedHike(String owner, String uid) {
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT 1 FROM hike WHERE owner_id=? AND client_uid=?", new String[]{owner, uid})) {
            return rows.moveToFirst();
        }
    }

    int importCloudHike(String owner, JSONObject item, JsonReader route) throws JSONException, IOException {
        String uid = item.getString("client_uid");
        long started = item.getLong("started_ms");
        if (uid.isEmpty() || started <= 0) return 0;
        route.beginArray();
        if (!route.hasNext()) {
            route.endArray();
            route.endObject();
            route.endArray();
            return 0;
        }

        synchronized (WRITE_LOCK) {
            SQLiteDatabase db = getWritableDatabase();
            db.beginTransaction();
            try {
                // A matching legacy UID proves nothing about the coordinates left on this device.
                // Keep that copy unassigned and restore the server's route under the verified account.
                if (hasSyncedHike(owner, uid)) return 0;
                ContentValues hike = new ContentValues();
                hike.put("mountain", item.optString("mountain", "일상 산책"));
                hike.put("started", started);
                hike.put("elapsed", Math.max(0L, item.optLong("elapsed_ms", 0L)));
                hike.put("meters", Math.max(0d, item.optDouble("meters", 0d)));
                hike.put("status", "interrupted".equals(item.optString("status")) ? "interrupted" : "completed");
                hike.put("client_uid", uid);
                hike.put("owner_id", owner);
                hike.put("synced", 1);
                long id = db.insertOrThrow("hike", null, hike);
                int count = 0;
                try (SQLiteStatement insert = db.compileStatement(
                        "INSERT INTO fix (hike, seq, lat, lon, elapsed, continued) VALUES (?, ?, ?, ?, ?, ?)")) {
                    while (route.hasNext()) {
                        route.beginArray();
                        double lon = route.nextDouble(), lat = route.nextDouble();
                        long elapsed = count * 5000L;
                        boolean continued = count > 0;
                        if (route.hasNext()) {
                            // Old cloud records use [lon,lat,continued], newer ones [lon,lat,elapsed,continued].
                            String third = nextPointValue(route);
                            if (route.hasNext()) {
                                elapsed = Long.parseLong(third);
                                continued = isContinuation(nextPointValue(route));
                            } else {
                                continued = isContinuation(third);
                            }
                        }
                        while (route.hasNext()) route.skipValue();
                        route.endArray();
                        insert.bindLong(1, id);
                        insert.bindLong(2, count++);
                        insert.bindDouble(3, lat);
                        insert.bindDouble(4, lon);
                        insert.bindLong(5, elapsed);
                        insert.bindLong(6, continued ? 1 : 0);
                        insert.executeInsert();
                    }
                }
                route.endArray();
                route.endObject();
                route.endArray();
                if (route.peek() != JsonToken.END_DOCUMENT) throw new IOException("Unexpected route data");
                db.execSQL("UPDATE hike SET points=? WHERE id=?", new Object[]{count, id});
                db.setTransactionSuccessful();
                return 1;
            } finally {
                db.endTransaction();
            }
        }
    }

    private static String nextPointValue(JsonReader route) throws IOException {
        return route.peek() == JsonToken.BOOLEAN ? Boolean.toString(route.nextBoolean()) : route.nextString();
    }

    private static boolean isContinuation(String value) {
        return "true".equalsIgnoreCase(value) || "1".equals(value);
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
