package com.topanimes.player;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * The site moved from topanimes.net to topanimes.org (the .net host only answers with a 301). The
 * native player receives .org links from the app and must keep handling them, while links saved by
 * older versions (.net) keep working.
 */
public class TopAnimesEpisodeResolverTest {

    @Test
    public void keepsLiveTopAnimesOrgEpisodeAndSeriesUrls() {
        assertEquals(
            "https://topanimes.org/episodio/sousou-no-frieren-episodio-1/",
            TopAnimesEpisodeResolver.normalizeSupportedEpisodeUrl(
                "https://topanimes.org/episodio/sousou-no-frieren-episodio-1/"
            )
        );
        assertEquals(
            "https://www.topanimes.org/animes/sousou-no-frieren/",
            TopAnimesEpisodeResolver.normalizeTopAnimesUrl(
                "  https://www.topanimes.org/animes/sousou-no-frieren/  "
            )
        );
    }

    @Test
    public void keepsLegacyTopAnimesNetUrlsSavedByOlderVersions() {
        assertEquals(
            "https://topanimes.net/episodio/naruto-episodio-1/",
            TopAnimesEpisodeResolver.normalizeSupportedEpisodeUrl(
                "https://topanimes.net/episodio/naruto-episodio-1/"
            )
        );
        assertEquals(
            "https://www.topanimes.net/animes/naruto/",
            TopAnimesEpisodeResolver.normalizeTopAnimesUrl("https://www.topanimes.net/animes/naruto/")
        );
    }

    @Test
    public void resolvesRelativeLinksAgainstTheLiveOrigin() {
        assertEquals(
            "https://topanimes.org/animes/sousou-no-frieren/",
            TopAnimesEpisodeResolver.normalizeTopAnimesUrl("/animes/sousou-no-frieren/")
        );
    }

    @Test
    public void rejectsUrlsFromOtherHosts() {
        assertEquals("", TopAnimesEpisodeResolver.normalizeTopAnimesUrl("https://example.com/episodio/x/"));
        assertEquals(
            "",
            TopAnimesEpisodeResolver.normalizeTopAnimesUrl("https://topanimes.org.example.com/episodio/x/")
        );
        assertEquals("", TopAnimesEpisodeResolver.normalizeSupportedEpisodeUrl("javascript:void(0)"));
    }

    @Test
    public void unwrapsPlayerLinksBehindTheTopAnimesOrgAvisoPage() {
        // Iframe sources as the live episode pages serve them.
        assertEquals(
            "https://abyssplayer.com/wX47NKLEDb?thumbnail=https://image.tmdb.org/t/p/original",
            TopAnimesEpisodeResolver.unwrapAvisoUrl(
                "https://topanimes.org/aviso/?url=https%3A%2F%2Fabyssplayer.com%2FwX47NKLEDb"
                    + "%3Fthumbnail%3Dhttps%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Foriginal"
            )
        );
        assertEquals(
            "https://csst.online/embed/1103051",
            TopAnimesEpisodeResolver.unwrapAvisoUrl(
                "https://topanimes.org/aviso/?url=https%3A%2F%2Fcsst.online%2Fembed%2F1103051"
                    + "%26poster%3Dhttps%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Foriginal%2Fposter.jpg"
            )
        );
    }

    @Test
    public void stillUnwrapsLegacyTopAnimesNetAvisoLinks() {
        assertEquals(
            "https://abyssplayer.com/abc123",
            TopAnimesEpisodeResolver.unwrapAvisoUrl(
                "https://topanimes.net/aviso/?url=https%3A%2F%2Fabyssplayer.com%2Fabc123"
            )
        );
    }

    @Test
    public void parsesTapEpisodeIssueScriptAndButtons() {
        String html = "<div id=\"tap-episode-player\">"
            + "<button class=\"tap-open\" data-num=\"1\"><span>▶</span> KojimaCDN</button>"
            + "<button class=\"tap-open\" data-num=\"2\">Zuplay</button>"
            + "<script>const params = new URLSearchParams();"
            + "params.set('action', 'tap_secure_issue');"
            + "params.set('episode', '48123');"
            + "params.set('nonce', 'abc999xyz');"
            + "fetch('https://topanimes.org/wp-admin/admin-ajax.php', { method: 'POST', body: params });"
            + "</script></div>";

        TopAnimesEpisodeResolver.TapIssueConfig cfg = TopAnimesEpisodeResolver.parseTapEpisodeIssueConfig(
            html,
            "https://topanimes.org/episodio/demo-episodio-24/"
        );
        assertEquals("48123", cfg.episode);
        assertEquals("abc999xyz", cfg.nonce);
        assertEquals("https://topanimes.org/wp-admin/admin-ajax.php", cfg.ajaxUrl);

        java.util.List<TopAnimesEpisodeResolver.TapButton> btns = TopAnimesEpisodeResolver.extractTapEpisodeButtons(html);
        assertEquals(2, btns.size());
        assertEquals("1", btns.get(0).num);
        assertEquals("KojimaCDN", btns.get(0).label);
        assertEquals("2", btns.get(1).num);
        assertEquals("Zuplay", btns.get(1).label);
    }

    @Test
    public void extractsProPlayerFrameAndAntivirusCsrfAndTemplate() {
        String ppHtml = "<iframe id=\"ppFrame\" src=\"https://topanimes.org/antivirus2/yes/?id=sbt/f-cdn/id/270603/1/24/cdn_stream.m3u8&amp;img=https://img.example/a.jpg\"></iframe>";
        String embed = TopAnimesEpisodeResolver.extractProPlayerIframeSrc(ppHtml, "https://topanimes.org/player.php?id=x");
        assertEquals(
            "https://topanimes.org/antivirus2/yes/?id=sbt/f-cdn/id/270603/1/24/cdn_stream.m3u8&img=https://img.example/a.jpg",
            embed
        );

        String avHtml = "<script>const csrfToken = \"0123456789abcdef\"; fetch('animesfhdminhapika.php?id=' + encodeURIComponent(id) + '&csrf=' + csrfToken);</script>";
        String signUrl = TopAnimesEpisodeResolver.extractAntivirusCsrfSignUrl(avHtml, embed);
        assertEquals(
            "https://topanimes.org/antivirus2/yes/animesfhdminhapika.php?id=sbt%2Ff-cdn%2Fid%2F270603%2F1%2F24%2Fcdn_stream.m3u8&csrf=0123456789abcdef",
            signUrl
        );

        TopAnimesEpisodeResolver.AntivirusSeriesTemplate tpl = TopAnimesEpisodeResolver.extractAntivirusSeriesTemplate(embed, 24);
        assertEquals(
            "https://topanimes.org/antivirus2/yes/?id=sbt/f-cdn/id/270603/1/23/cdn_stream.m3u8",
            TopAnimesEpisodeResolver.buildEpisodeEmbedFromTemplate(tpl, 23)
        );
    }
}
