package org.zetamesh.gnss.v3.relay;

import java.util.Arrays;

public final class FieldTrialTest {
    private static void check(boolean passed) {
        if (!passed) throw new AssertionError("unexpected field trial result");
    }
    public static void main(String[] args) {
        int id = 0x89abcdef;
        FieldTrial phone = new FieldTrial(), tablet = new FieldTrial();
        for (int seq = 0; seq < FieldTrial.TOTAL; seq++) {
            byte[] source = FieldTrial.frame(FieldTrial.SOURCE, id, seq);
            if (seq == 0) check(Arrays.equals(source, new byte[]{90,82,1,5,-17,-51,-85,-119,0,0}));
            check(!tablet.accept(source,FieldTrial.RELAY,false));
            check(phone.accept(source,FieldTrial.SOURCE,seq >= 10));
            check(!phone.accept(source,FieldTrial.SOURCE,true));
            byte[] forwarded = FieldTrial.frame(FieldTrial.RELAY,phone.session,seq);
            check(!phone.accept(forwarded,FieldTrial.SOURCE,true));
            check(tablet.accept(forwarded,FieldTrial.RELAY,seq >= 10));
            check(!tablet.accept(forwarded,FieldTrial.RELAY,true));
        }
        check(Integer.bitCount(tablet.seen) == 30 && Integer.bitCount(tablet.dark) == 20);
        check(!new FieldTrial().accept(FieldTrial.frame(FieldTrial.RELAY,id,30),FieldTrial.RELAY,false));
        FieldTrial partial = new FieldTrial();
        check(partial.accept(FieldTrial.frame(FieldTrial.RELAY,id,3),FieldTrial.RELAY,true));
        check(!partial.accept(FieldTrial.frame(FieldTrial.RELAY,id+1,4),FieldTrial.RELAY,true));
        check(partial.accept(FieldTrial.frame(FieldTrial.RELAY,id,2),FieldTrial.RELAY,false));
        byte[] bad = FieldTrial.frame(FieldTrial.RELAY,id,4);
        bad[9] = 1;
        check(!partial.accept(bad,FieldTrial.RELAY,false));
        check(!partial.accept(new byte[0],FieldTrial.RELAY,false));
        check(FieldTrial.numbers(partial.seen).equals("2 3") && FieldTrial.numbers(partial.dark).equals("3"));
        System.out.println("PASS 30 source/relay frames, direct/duplicate/wrong-session rejection, screen-state accounting");
    }
}
