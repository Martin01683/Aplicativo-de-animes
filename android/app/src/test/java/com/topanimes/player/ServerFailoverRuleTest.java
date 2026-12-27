package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/**
 * The Android player switches servers by the same rule as the web: server-failover-cases.json is
 * written by src/lib/failoverRule.test.ts with the order the web's rule gives for each case (the
 * hand-written ones and hundreds of generated ones), its provider table, deadline and notice.
 */
public class ServerFailoverRuleTest {

    @Test
    public void givesTheSameOrderAsTheWebOnEveryCase() throws Exception {
        JSONObject fixture = new JSONObject(PlayerMenuModelTest.readResource("server-failover-cases.json"));
        JSONArray cases = fixture.getJSONArray("cases");
        assertTrue("the web test wrote too few cases", cases.length() >= 300);
        for (int i = 0; i < cases.length(); i++) {
            JSONObject ruleCase = cases.getJSONObject(i);
            String name = ruleCase.getString("name");
            List<ServerFailoverRule.Candidate<String>> candidates = new ArrayList<>();
            JSONArray raw = ruleCase.getJSONArray("candidates");
            for (int j = 0; j < raw.length(); j++) {
                JSONObject c = raw.getJSONObject(j);
                candidates.add(new ServerFailoverRule.Candidate<>(
                    c.getString("nume"),
                    c.getString("providerKind"),
                    c.optBoolean("directLink", false),
                    c.optBoolean("torrent", false),
                    c.getString("audio"),
                    c.getInt("height"),
                    c.optBoolean("unavailable", false),
                    c.getString("nume")
                ));
            }
            JSONObject options = ruleCase.getJSONObject("options");
            List<String> failed = strings(options.getJSONArray("failed"));
            String preferredAudio = options.isNull("preferredAudio") ? null : options.getString("preferredAudio");
            int cap = options.isNull("maxQualityHeight") ? 0 : options.getInt("maxQualityHeight");
            List<String> got = new ArrayList<>();
            for (ServerFailoverRule.Candidate<String> c : ServerFailoverRule.rank(
                candidates, failed, preferredAudio, options.getBoolean("allowTorrent"), cap
            )) {
                got.add(c.value);
            }
            assertEquals(name, strings(ruleCase.getJSONArray("expected")), got);
        }
    }

    @Test
    public void bestIsTheFirstOrNothing() {
        ServerFailoverRule.Candidate<String> a = new ServerFailoverRule.Candidate<>(
            "a", "kojima", false, false, "DUB", 720, false, "a");
        ServerFailoverRule.Candidate<String> b = new ServerFailoverRule.Candidate<>(
            "b", "zuplay", false, false, "LEG", 1080, false, "b");
        assertEquals("a", ServerFailoverRule.best(Arrays.asList(a, b), null, "DUB", false, 0).value);
        assertEquals("b", ServerFailoverRule.best(Arrays.asList(a, b), null, null, false, 0).value);
        assertNull(ServerFailoverRule.best(Arrays.asList(a, b), Arrays.asList("a", "b"), "DUB", false, 0));
        assertNull(ServerFailoverRule.best(Collections.<ServerFailoverRule.Candidate<String>>emptyList(), null, "DUB", false, 0));
    }

    @Test
    public void sharesTheProviderTableDeadlineAndNoticeWithTheWeb() throws Exception {
        JSONObject fixture = new JSONObject(PlayerMenuModelTest.readResource("server-failover-cases.json"));
        JSONObject table = fixture.getJSONObject("providerPriority");
        int kinds = 0;
        for (Iterator<String> it = table.keys(); it.hasNext(); kinds++) {
            String kind = it.next();
            assertEquals("priority of " + kind, table.getInt(kind), ServerFailoverRule.providerPriority(kind, false));
        }
        assertTrue("the web wrote no provider table", kinds >= 10);
        assertEquals(fixture.getInt("unknownProviderPriority"), ServerFailoverRule.providerPriority("not-a-provider", false));
        assertEquals(fixture.getInt("directLinkPriority"), ServerFailoverRule.providerPriority("blogger", true));
        assertEquals(fixture.getLong("probeDeadlineMs"), ServerFailoverRule.PROBE_DEADLINE_MS);
        JSONArray notices = fixture.getJSONArray("notices");
        assertTrue(notices.length() >= 2);
        for (int i = 0; i < notices.length(); i++) {
            JSONObject notice = notices.getJSONObject(i);
            assertEquals(
                notice.getString("text"),
                ServerFailoverRule.notice(notice.getString("server"), notice.getString("quality"))
            );
        }
    }

    private static List<String> strings(JSONArray array) throws Exception {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < array.length(); i++) out.add(array.getString(i));
        return out;
    }
}
