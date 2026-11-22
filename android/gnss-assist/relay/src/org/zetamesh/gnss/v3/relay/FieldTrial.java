package org.zetamesh.gnss.v3.relay;

/** One source and one relay per trial. Keep the first session until a new trial is started. */
final class FieldTrial {
    static final int SOURCE = 5, RELAY = 6, TOTAL = 30;
    int session, seen, dark;

    static byte[] frame(int kind, int session, int seq) {
        return new byte[]{'Z','R',1,(byte)kind, (byte)session,(byte)(session >>> 8),
                (byte)(session >>> 16),(byte)(session >>> 24),(byte)seq,(byte)(seq & 1)};
    }

    boolean accept(byte[] data, int kind, boolean screenOff) {
        if (!RelayWire.is(data, kind, 10)) return false;
        int seq = data[8] & 255;
        if (seq >= TOTAL || data[9] != (seq & 1)) return false;
        int id = RelayWire.i32(data, 4);
        int bit = 1 << seq;
        if ((seen != 0 && id != session) || (seen & bit) != 0) return false;
        session = id;
        seen |= bit;
        if (screenOff) dark |= bit;
        return true;
    }

    static String numbers(int mask) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < TOTAL; i++) {
            if ((mask & (1 << i)) == 0) continue;
            if (out.length() > 0) out.append(' ');
            out.append(i);
        }
        return out.length() == 0 ? "없음" : out.toString();
    }
}
