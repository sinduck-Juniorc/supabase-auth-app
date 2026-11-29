package org.zetamesh.gnss.v3;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class HikeStore extends SQLiteOpenHelper {
    HikeStore(Context context) {
        super(context, "hikes.db", null, 1);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE hike (id INTEGER PRIMARY KEY, mountain TEXT NOT NULL, "
                + "started INTEGER NOT NULL, elapsed INTEGER NOT NULL DEFAULT 0, "
                + "meters REAL NOT NULL DEFAULT 0, points INTEGER NOT NULL DEFAULT 0, "
                + "status TEXT NOT NULL DEFAULT 'active')");
        db.execSQL("CREATE UNIQUE INDEX one_active_hike ON hike(status) WHERE status='active'");
        db.execSQL("CREATE TABLE fix (hike INTEGER NOT NULL, seq INTEGER NOT NULL, "
                + "lat REAL NOT NULL, lon REAL NOT NULL, elapsed INTEGER NOT NULL, "
                + "continued INTEGER NOT NULL, PRIMARY KEY(hike, seq), FOREIGN KEY(hike) REFERENCES hike(id))");
    }

    @Override public void onConfigure(SQLiteDatabase db) {
        db.setForeignKeyConstraintsEnabled(true);
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        throw new IllegalStateException("Missing hike database migration");
    }

    void recover() {
        getWritableDatabase().execSQL("UPDATE hike SET status='interrupted' WHERE status='active'");
    }

    long start(String mountain) {
        ContentValues values = new ContentValues();
        values.put("mountain", mountain);
        values.put("started", System.currentTimeMillis());
        return getWritableDatabase().insertOrThrow("hike", null, values);
    }

    void checkpoint(long id, long elapsed, String status) {
        getWritableDatabase().execSQL("UPDATE hike SET elapsed=?, status=? WHERE id=? AND status='active'",
                new Object[]{elapsed, status, id});
    }

    void addFix(long id, double lat, double lon, long elapsed, double meters, boolean continued) {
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

    JSONObject active() throws JSONException {
        try (Cursor rows = getReadableDatabase().rawQuery("SELECT * FROM hike WHERE status='active'", null)) {
            return rows.moveToFirst() ? summary(rows) : null;
        }
    }

    JSONArray history(long before) throws JSONException {
        JSONArray hikes = new JSONArray();
        try (Cursor rows = getReadableDatabase().rawQuery(
                "SELECT * FROM hike WHERE status<>'active' AND id<? ORDER BY id DESC LIMIT 26",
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

    private JSONObject summary(Cursor row) throws JSONException {
        return new JSONObject()
                .put("id", row.getLong(0))
                .put("mountain", row.getString(1))
                .put("started", row.getLong(2))
                .put("elapsedMs", row.getLong(3))
                .put("meters", row.getDouble(4))
                .put("points", row.getInt(5))
                .put("status", row.getString(6));
    }
}
