package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.InterruptedIOException;
import org.junit.Test;

/**
 * The site moved from topanimes.net to topanimes.org (the .net host only answers with a 301). The
 * native player receives .org links from the app and must keep handling them, while links saved by
 * older versions (.net) keep working.
 */
public class TopAnimesEpisodeResolverTest {

    @Test
    public void aCancelledLoadAsksNothingElseOfTheSites() throws Exception {
        Thread.currentThread().interrupt();
        try {
            TopAnimesEpisodeResolver.resolveEpisode("https://topanimes.org/episodio/nao-existe-episodio-1/", "");
            fail("asked the site for the page");
        } catch (InterruptedIOException expected) {
            // Nothing was asked
        } finally {
            assertTrue("whoever runs next must know it was cancelled", Thread.interrupted());
        }
    }

    @Test(timeout = 5_000L)
    public void aCancelledLoadStopsWaitingForTheSite() {
        Thread.currentThread().interrupt();
        try {
            TopAnimesEpisodeResolver.sleepWhileWanted(60_000L);
            fail("waited for a video nobody wants");
        } catch (InterruptedIOException expected) {
            // Stopped at once
        } finally {
            assertTrue("or it would go on to the next server", Thread.interrupted());
        }
    }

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

    /**
     * The protector after metilinksemvoce.site keeps changing domain: subsbr.net, then
     * formadeganhardinheiro.net. Any mirror is told apart by its own /topanimeshd.php?token=mp1. link,
     * and the intermediary by its /topanimes.php?go= link, but never TopAnimes itself.
     */
    @Test
    public void recognisesTheProtectorOnAnyDomainItMovesTo() {
        assertTrue(TopAnimesEpisodeResolver.isProtectorStageUrl("https://subsbr.net/topanimeshd.php?token=abc"));
        assertTrue(TopAnimesEpisodeResolver.isProtectorStageUrl(
            "https://formadeganhardinheiro.net/topanimeshd.php?token=mp1.abcdef&xbr_origin=https%3A%2F%2Ftopanimes.org"));
        assertTrue(TopAnimesEpisodeResolver.isProtectorStageUrl("https://novo-espelho.example/topanimeshd.php?token=mp1.xyz"));
        assertTrue(TopAnimesEpisodeResolver.isProtectorStageUrl(
            "https://novo-espelho.example/topanimeshd.php?token=zzz&xbr_origin=https%3A%2F%2Ftopanimes.org"));
        assertFalse(TopAnimesEpisodeResolver.isProtectorStageUrl("https://topanimes.org/topanimeshd.php?token=mp1.abc"));
        assertFalse(TopAnimesEpisodeResolver.isProtectorStageUrl("https://novo-espelho.example/video.php?token=abc"));
        assertFalse(TopAnimesEpisodeResolver.isProtectorStageUrl("https://www.metilinksemvoce.site/topanimes.php?go=a7KbWo102X1o7DwQ"));

        assertTrue(TopAnimesEpisodeResolver.isMetilinkStageUrl("https://www.metilinksemvoce.site/topanimes.php?go=a7KbWo102X1o7DwQ"));
        assertTrue(TopAnimesEpisodeResolver.isMetilinkStageUrl("https://outro-intermediario.example/topanimes.php?go=a7KbWo102X1o7DwQ"));
        assertFalse(TopAnimesEpisodeResolver.isMetilinkStageUrl("https://formadeganhardinheiro.net/topanimeshd.php?token=mp1.abc"));

        assertTrue(TopAnimesEpisodeResolver.isTapProtectorUrl("https://formadeganhardinheiro.net/topanimeshd.php?token=mp1.abcdef"));
        assertTrue(TopAnimesEpisodeResolver.isTapProtectorUrl("https://outro-intermediario.example/topanimes.php?go=abc"));
    }

    @Test
    public void recognisesHinataSoulR2AccountsWrappersVideoIdsAndSeasons() {
        assertTrue(TopAnimesEpisodeResolver.isHinataSoulEmbedUrl(
            "https://93b8425266e7d2c2320ee0df78b3c4b6.r2.cloudflarestorage.com/zful/590627.mp4"
        ));
        assertTrue(TopAnimesEpisodeResolver.isHinataSoulEmbedUrl(
            "https://abcdef0123456789abcdef0123456789.r2.cloudflarestorage.com/z333/590627.mp4"
        ));
        assertTrue(TopAnimesEpisodeResolver.isHinataSoulEmbedUrl("https://fatshark.xyz/filez5.php?t=abc"));
        assertTrue(TopAnimesEpisodeResolver.isHinataSoulEmbedUrl("https://rs12fbv.lol/data15.php?token=abc"));
        assertTrue(TopAnimesEpisodeResolver.isHinataSoulEmbedUrl("https://www.coempregos.com.br/?token=abc"));
        assertTrue(TopAnimesEpisodeResolver.isHinataSoulEmbedUrl("https://www.anitube23.vip/playerricas.php?url=x"));

        String epHtml = "<div class=\"AbasBox\">"
            + "<div class=\"Aba is-selected\" aba-type=\"0\" data-target=\"0\">SD</div>"
            + "<div class=\"Aba\" aba-type=\"1\" data-target=\"1\">HD</div>"
            + "<div class=\"Aba active\" aba-type=\"2\" data-target=\"2\">FULLHD</div>"
            + "</div><div class=\"videoBox\">"
            + "<div class=\"playerContainer\" id=\"0\"><div id=\"jwContainer_0\"></div><a href=\"https://fatshark.xyz/filez5.php?t=sd\"></a></div>"
            + "<div class=\"playerContainer\" id=\"1\"><div id=\"jwContainer_1\"></div><a href=\"https://fatshark.xyz/filez5.php?t=hd\"></a></div>"
            + "<div class=\"playerContainer\" id=\"2\"><div id=\"jwContainer_2\"></div><a href=\"https://fatshark.xyz/filez5.php?t=fhd\"></a></div>"
            + "</div>";
        java.util.Map<Integer, String> targets = TopAnimesEpisodeResolver.extractHinataSoulQualityTargets(epHtml);
        assertEquals("https://fatshark.xyz/filez5.php?t=fhd", targets.get(1080));
        assertEquals("https://fatshark.xyz/filez5.php?t=hd", targets.get(720));
        assertEquals("https://fatshark.xyz/filez5.php?t=sd", targets.get(480));

        String coempregosHtml = "<div id=\"player\">"
            + "<iframe src=\"https://www.anitube22.vip/playerricas.php?name=apphd/590627.mp4&amp;url=https://93b8425266e7d2c2320ee0df78b3c4b6.r2.cloudflarestorage.com/zful/590627.mp4\"></iframe>"
            + "</div>";
        TopAnimesEpisodeResolver.HinataSoulPlayerLink link = TopAnimesEpisodeResolver.extractHinataSoulPlayerLink(
            "https://www.coempregos.com.br/?token=abc",
            coempregosHtml
        );
        assertEquals(
            "https://93b8425266e7d2c2320ee0df78b3c4b6.r2.cloudflarestorage.com/zful/590627.mp4",
            link.vidUrl
        );
        assertEquals("https://www.anitube22.vip/", link.playerReferer);
        assertEquals("590627.mp4", TopAnimesEpisodeResolver.extractHinataSoulVideoFileName(link.vidUrl));
        assertTrue(TopAnimesEpisodeResolver.doesHinataSoulVideoFileMatch(link.vidUrl, "590627.mp4"));
        assertFalse(TopAnimesEpisodeResolver.doesHinataSoulVideoFileMatch(link.vidUrl, "590404.mp4"));

        assertEquals(1, TopAnimesEpisodeResolver.extractHinataSoulSeasonNumber("Jujutsu Kaisen"));
        assertEquals(2, TopAnimesEpisodeResolver.extractHinataSoulSeasonNumber("Sousou no Frieren 2nd Season - Dublado"));
        assertEquals(3, TopAnimesEpisodeResolver.extractHinataSoulSeasonNumber("Jujutsu Kaisen 3"));
    }

    @Test
    public void followsThePagesBetweenHinataSoulAndItsPlayer() throws Exception {
        String page = "https://fatshark.xyz/filez5.php?t=abc";
        String next = "https://rs12fbv.lol/data15.php?token=abc&v=2";
        assertEquals(next, TopAnimesEpisodeResolver.nextHinataSoulPage(
            "<head><meta http-equiv=\"refresh\" content=\"0; url=https://rs12fbv.lol/data15.php?token=abc&amp;v=2\"></head>",
            page
        ));
        assertEquals(next, TopAnimesEpisodeResolver.nextHinataSoulPage(
            "<meta content='0; url=https://rs12fbv.lol/data15.php?token=abc&amp;v=2' http-equiv='refresh'>",
            page
        ));
        assertEquals("https://fatshark.xyz/outra.php", TopAnimesEpisodeResolver.nextHinataSoulPage(
            "<meta http-equiv=\"refresh\" content=\"0; url=/outra.php\">",
            page
        ));
        assertEquals(next, TopAnimesEpisodeResolver.nextHinataSoulPage(
            "<script>window.location.href = \"" + next + "\";</script>",
            page
        ));
        assertEquals("", TopAnimesEpisodeResolver.nextHinataSoulPage(
            "<script>location.replace('https://rs12fbv.lol/error.php')</script>",
            page
        ));
        assertEquals("", TopAnimesEpisodeResolver.nextHinataSoulPage("<p>Fim</p>", page));
    }

    @Test
    public void onlyUsesTheHinataSoulQualitiesThatHaveATab() {
        String tabs = "<div class=\"Aba\" data-target=\"0\">SD</div><div class=\"Aba\" data-target=\"1\">HD</div>";
        String players = "<div class=\"playerContainer\" id=\"0\"><a href=\"https://fatshark.xyz/filez5.php?t=sd\"></a></div>"
            + "<div class=\"playerContainer\" id=\"1\"><a href=\"https://fatshark.xyz/filez5.php?t=hd\"></a></div>"
            + "<div class=\"playerContainer\" id=\"2\"><a href=\"https://fatshark.xyz/filez5.php?t=nada\"></a></div>";
        java.util.Set<Integer> hdAndSd = new java.util.HashSet<>(java.util.Arrays.asList(720, 480));
        assertEquals(hdAndSd, TopAnimesEpisodeResolver.extractHinataSoulQualityTargets(tabs + players).keySet());
        // Without any tab, the number of each player says its quality
        assertEquals(3, TopAnimesEpisodeResolver.extractHinataSoulQualityTargets(players).size());
    }

    @Test
    public void knowsWhenHinataSoulHasMovedItsVideosToAnotherAccount() {
        assertTrue(TopAnimesEpisodeResolver.hasHinataSoulAccountChanged(403, ""));
        assertTrue(TopAnimesEpisodeResolver.hasHinataSoulAccountChanged(404, "<Error><Code>NoSuchBucket</Code></Error>"));
        // Only this video is missing
        assertFalse(TopAnimesEpisodeResolver.hasHinataSoulAccountChanged(404, "<Error><Code>NoSuchKey</Code></Error>"));
        assertFalse(TopAnimesEpisodeResolver.hasHinataSoulAccountChanged(206, ""));
    }

    /** Each label is one video, whose address ends in its place in the list. */
    private static java.util.List<String> hinataSoulEpisodes(String... labels) {
        java.util.List<TopAnimesEpisodeResolver.EpisodeLink> listed = new java.util.ArrayList<>();
        for (int i = 0; i < labels.length; i++) {
            String label = "Episódio " + labels[i];
            listed.add(TopAnimesEpisodeResolver.hinataSoulEpisode(label, label, "https://www.hinatasoul.com/videos/" + (i + 1)));
        }
        java.util.List<String> found = new java.util.ArrayList<>();
        for (TopAnimesEpisodeResolver.EpisodeLink ep : TopAnimesEpisodeResolver.withBothEpisodesOfEachVideo(listed)) {
            found.add(ep.numberLabel + " " + ep.url.replace("https://www.hinatasoul.com/videos/", ""));
        }
        return found;
    }

    @Test
    public void readsBothEpisodesOfAHinataSoulVideoThatHasTwo() {
        assertEquals(
            java.util.Arrays.asList("EP 1 1", "EP 2 1?ep=2", "EP 3 2", "EP 119 3", "EP 120 3?ep=120"),
            hinataSoulEpisodes("1,2", "03", "119,120")
        );
        assertEquals(
            java.util.Arrays.asList("EP 29 1", "EP 30 2"),
            hinataSoulEpisodes("29,30", "30")
        );
        assertEquals(
            java.util.Arrays.asList("EP 13 1", "Episódio 13,5 2", "EP 14 3"),
            hinataSoulEpisodes("13", "13,5", "14")
        );
    }

    @Test
    public void looksForAnEpisodeInTheHinataSoulPagesThatMayHaveIt() {
        assertEquals(java.util.Arrays.asList(12, 11, 13), TopAnimesEpisodeResolver.hinataSoulPagesWithEpisode(300, 25, 20));
        assertEquals(java.util.Arrays.asList(20, 19), TopAnimesEpisodeResolver.hinataSoulPagesWithEpisode(1000, 25, 20));
        assertEquals(java.util.Arrays.asList(2, 3), TopAnimesEpisodeResolver.hinataSoulPagesWithEpisode(26, 25, 20));
        assertEquals(java.util.Collections.emptyList(), TopAnimesEpisodeResolver.hinataSoulPagesWithEpisode(30, 25, 1));
    }

    @Test
    public void extractsBloggerHtmlEncodedStreamsAndCloudplayJwVariables() {
        assertEquals("zuplay", TopAnimesEpisodeResolver.classifyProviderKind("Cloudplay", ""));

        String bloggerHtml = "<c-wiz data-p=\"%.@.&quot;tok&quot;,null,"
            + "[[&quot;https://rr2---sn-demo.googlevideo.com/videoplayback?expire\\u003d1798400000\\u0026amp;itag\\u003d22&quot;,[22]],"
            + "[&quot;https://rr2---sn-demo.googlevideo.com/videoplayback?expire\\u003d1798400000\\u0026amp;itag\\u003d18&quot;,[18]]]\"></c-wiz>";
        TopAnimesEpisodeResolver.ExtractedResult blogger = TopAnimesEpisodeResolver.extractStreamsFromEmbed(
            "https://www.blogger.com/video.g?token=demo",
            bloggerHtml
        );
        assertEquals("Blogger", blogger.provider);
        assertEquals(2, blogger.streams.size());
        assertEquals(720, blogger.streams.get(0).height);
        assertEquals(
            "https://rr2---sn-demo.googlevideo.com/videoplayback?expire=1798400000&itag=22",
            blogger.streams.get(0).url
        );

        String cloudplayHtml = "<script>(function(){var V=\"https://08tcxab4bdtihz6azza.alibabacdn.net/c69862?token=ok&ts=1798404135&ht=video/mp4&cdn=2\","
            + "T=\"mp4\",P=\"https://image.tmdb.org/t/p/original/p.jpg\";"
            + "var p=jwplayer(\"player\").setup({sources:[{file:V,type:T}],image:P});})();</script>";
        TopAnimesEpisodeResolver.ExtractedResult cloudplay = TopAnimesEpisodeResolver.extractStreamsFromEmbed(
            "https://player.booonceivu.shop/?poxy=b-1/335788/1/12.mp4",
            cloudplayHtml
        );
        assertEquals(1, cloudplay.streams.size());
        assertEquals("mp4", cloudplay.streams.get(0).format);
        assertEquals(
            "https://08tcxab4bdtihz6azza.alibabacdn.net/c69862?token=ok&ts=1798404135&ht=video/mp4&cdn=2",
            cloudplay.streams.get(0).url
        );

        assertEquals(
            "https://www.blogger.com/video.g?token=AD6v5dyDemoToken1234567890",
            TopAnimesEpisodeResolver.unwrapBloggerTokenWrapperUrl(
                "https://rogeriobetin.com/bg/?id=AD6v5dyDemoToken1234567890&img=https://img.example/a.jpg"
            )
        );
        assertTrue(TopAnimesEpisodeResolver.looksLikeHtmlOrXmlErrorPayload("<!doctype html><html><title>Parked</title></html>"));
        assertTrue(TopAnimesEpisodeResolver.looksLikeHtmlOrXmlErrorPayload("<?xml version=\"1.0\"?><Error><Code>NoSuchKey</Code></Error>"));
        assertFalse(TopAnimesEpisodeResolver.looksLikeHtmlOrXmlErrorPayload("G@\u0000\u0010"));
    }
}
