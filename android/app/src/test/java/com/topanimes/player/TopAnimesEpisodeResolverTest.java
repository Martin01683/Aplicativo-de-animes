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
}
