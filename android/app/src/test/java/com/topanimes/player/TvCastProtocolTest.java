package com.topanimes.player;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class TvCastProtocolTest {

    @Test
    public void castV2ProtobufMessageRoundTripsAndFramesCleanly() throws Exception {
        String jsonPayload = "{\"type\":\"LAUNCH\",\"appId\":\"CC1AD845\",\"requestId\":1}";
        ByteArrayOutputStream framedOut = new ByteArrayOutputStream();
        TvCastProtocol.writeFramedCastMessage(
            framedOut,
            "sender-1",
            "receiver-0",
            TvCastProtocol.CAST_NS_RECEIVER,
            jsonPayload
        );

        TvCastProtocol.CastPacket decoded = TvCastProtocol.readFramedCastMessage(
            new ByteArrayInputStream(framedOut.toByteArray())
        );
        assertNotNull(decoded);
        assertEquals(0, decoded.protocolVersion);
        assertEquals("sender-1", decoded.sourceId);
        assertEquals("receiver-0", decoded.destinationId);
        assertEquals(TvCastProtocol.CAST_NS_RECEIVER, decoded.namespace);
        assertEquals(0, decoded.payloadType);
        assertEquals(jsonPayload, decoded.payloadUtf8);
    }

    @Test
    public void parsesSsdpHeadersAndUpnpMediaRendererDeviceDescription() {
        String ssdp = "HTTP/1.1 200 OK\r\n"
            + "LOCATION: http://192.168.1.42:9197/dmr\r\n"
            + "ST: urn:schemas-upnp-org:service:AVTransport:1\r\n"
            + "USN: uuid:tv-sala-123::urn:schemas-upnp-org:service:AVTransport:1\r\n\r\n";
        Map<String, String> headers = TvCastProtocol.parseSsdpResponseHeaders(ssdp);
        assertEquals("http://192.168.1.42:9197/dmr", headers.get("location"));

        String xml = "<?xml version=\"1.0\"?>"
            + "<root xmlns=\"urn:schemas-upnp-org:device-1-0\">"
            + "<device>"
            + "<friendlyName>Samsung QLED &amp; Sala</friendlyName>"
            + "<manufacturer>Samsung</manufacturer>"
            + "<modelName>QN55Q60</modelName>"
            + "<UDN>uuid:tv-sala-123</UDN>"
            + "<serviceList>"
            + "<service>"
            + "<serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>"
            + "<controlURL>/upnp/control/AVTransport1</controlURL>"
            + "</service>"
            + "<service>"
            + "<serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType>"
            + "<controlURL>/upnp/control/RenderingControl1</controlURL>"
            + "</service>"
            + "</serviceList>"
            + "</device>"
            + "</root>";

        TvCastProtocol.CastDevice device = TvCastProtocol.parseUpnpDeviceDescription(
            xml,
            "http://192.168.1.42:9197/dmr"
        );
        assertNotNull(device);
        assertEquals("Samsung QLED & Sala", device.name);
        assertEquals("dlna", device.protocol);
        assertEquals("192.168.1.42", device.host);
        assertEquals(9197, device.port);
        assertEquals("http://192.168.1.42:9197/upnp/control/AVTransport1", device.avTransportControlUrl);
        assertEquals("http://192.168.1.42:9197/upnp/control/RenderingControl1", device.renderingControlUrl);
    }

    @Test
    public void buildsValidDidlLiteSoapAndParsesDlnaTimestamps() {
        String didl = TvCastProtocol.buildDidlLiteMetadata(
            "Frieren & Fern - EP 1",
            "Sousou no Frieren",
            "https://img.example.com/poster.jpg?a=1&b=2",
            "http://192.168.1.10:50000/cast/abc/stream.mp4?url=x&referer=y",
            "video/mp4"
        );
        assertTrue(didl.contains("Frieren &amp; Fern - EP 1"));
        assertTrue(didl.contains("http-get:*:video/mp4:DLNA.ORG_OP=01;DLNA.ORG_CI=0"));
        assertTrue(didl.contains("<upnp:albumArtURI>https://img.example.com/poster.jpg?a=1&amp;b=2</upnp:albumArtURI>"));

        Map<String, String> args = new LinkedHashMap<>();
        args.put("InstanceID", "0");
        args.put("Speed", "1");
        String soap = TvCastProtocol.buildSoapEnvelope(
            TvCastProtocol.UPNP_AV_TRANSPORT_SERVICE,
            "Play",
            args
        );
        assertTrue(soap.contains("<u:Play xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\">"));
        assertTrue(soap.contains("<Speed>1</Speed>"));

        assertEquals("01:02:05", TvCastProtocol.formatDlnaTime(3_725_000L));
        assertEquals(3_725_000L, TvCastProtocol.parseDlnaTimeMs("01:02:05"));
        assertEquals(75_500L, TvCastProtocol.parseDlnaTimeMs("00:01:15.500"));
        assertEquals(-1L, TvCastProtocol.parseDlnaTimeMs("NOT_IMPLEMENTED"));
    }

    @Test
    public void rewritesM3u8ManifestForLanProxyWithoutLoopbackAndConvertsSrtToVtt() {
        String manifest = "#EXTM3U\n"
            + "#EXT-X-VERSION:3\n"
            + "#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n"
            + "#EXTINF:6.0,\n"
            + "seg001.png\n"
            + "#EXTINF:6.0,\n"
            + "https://cdn.example.com/hls/seg002.ts\n";

        String rewritten = TvCastProtocol.rewriteM3u8ForLanProxy(
            manifest,
            "https://cdn.example.com/hls/index.m3u8",
            "http://192.168.1.50:49152",
            "secret123",
            "https://topanimes.net/"
        );

        assertFalse(rewritten.contains("127.0.0.1"));
        assertTrue(rewritten.contains("http://192.168.1.50:49152/cast/secret123/stream.mp4?url="));
        assertTrue(rewritten.contains("http://192.168.1.50:49152/cast/secret123/segment.ts?url="));
        assertTrue(rewritten.contains("&hls_seg=1"));

        String srt = "1\r\n00:00:01,250 --> 00:00:04,500\r\nOlá mundo!\r\n";
        String vtt = TvCastProtocol.convertSrtToVtt(srt);
        assertTrue(vtt.startsWith("WEBVTT\n\n"));
        assertTrue(vtt.contains("00:00:01.250 --> 00:00:04.500"));

        assertTrue(TvCastProtocol.isChromecastVideoCapable("4101"));
        assertFalse(TvCastProtocol.isChromecastVideoCapable("4100"));
        assertTrue(TvCastProtocol.isChromecastVideoCapable(""));
    }

    private static void writeDnsName(ByteArrayOutputStream out, String name) {
        for (String label : name.split("\\.")) {
            byte[] b = label.getBytes(StandardCharsets.UTF_8);
            out.write(b.length);
            out.write(b, 0, b.length);
        }
        out.write(0);
    }

    private static void writeUint16(ByteArrayOutputStream out, int v) {
        out.write((v >> 8) & 0xFF);
        out.write(v & 0xFF);
    }

    private static void writeUint32(ByteArrayOutputStream out, int v) {
        out.write((v >> 24) & 0xFF);
        out.write((v >> 16) & 0xFF);
        out.write((v >> 8) & 0xFF);
        out.write(v & 0xFF);
    }

    @Test
    public void buildsAndParsesMdnsChromecastDiscoveryPackets() {
        byte[] query = TvCastProtocol.buildMdnsPtrQuery(TvCastProtocol.MDNS_GOOGLECAST_QUERY, true);
        assertTrue(query.length > 16);
        assertEquals(1, ((query[4] & 0xFF) << 8) | (query[5] & 0xFF)); // QDCOUNT = 1
        assertEquals(0x80, query[query.length - 2] & 0xFF); // QU bit set
        assertEquals(0x01, query[query.length - 1] & 0xFF); // CLASS IN

        ByteArrayOutputStream pkt = new ByteArrayOutputStream();
        writeUint16(pkt, 0); // ID
        writeUint16(pkt, 0x8400); // Response
        writeUint16(pkt, 0); // QDCOUNT
        writeUint16(pkt, 4); // ANCOUNT (PTR, SRV, TXT, A)
        writeUint16(pkt, 0); // NSCOUNT
        writeUint16(pkt, 0); // ARCOUNT

        String instance = "Chromecast-TV._googlecast._tcp.local";
        String targetHost = "chromecast-tv.local";

        // 1. PTR
        ByteArrayOutputStream ptrData = new ByteArrayOutputStream();
        writeDnsName(ptrData, instance);
        writeDnsName(pkt, "_googlecast._tcp.local");
        writeUint16(pkt, 12);
        writeUint16(pkt, 1);
        writeUint32(pkt, 120);
        writeUint16(pkt, ptrData.size());
        pkt.write(ptrData.toByteArray(), 0, ptrData.size());

        // 2. SRV
        ByteArrayOutputStream srvData = new ByteArrayOutputStream();
        writeUint16(srvData, 0);
        writeUint16(srvData, 0);
        writeUint16(srvData, 8009);
        writeDnsName(srvData, targetHost);
        writeDnsName(pkt, instance);
        writeUint16(pkt, 33);
        writeUint16(pkt, 1);
        writeUint32(pkt, 120);
        writeUint16(pkt, srvData.size());
        pkt.write(srvData.toByteArray(), 0, srvData.size());

        // 3. TXT
        ByteArrayOutputStream txtData = new ByteArrayOutputStream();
        for (String kv : new String[]{"fn=TV da Sala", "md=Chromecast Ultra", "id=abc123", "ca=4101"}) {
            byte[] b = kv.getBytes(StandardCharsets.UTF_8);
            txtData.write(b.length);
            txtData.write(b, 0, b.length);
        }
        writeDnsName(pkt, instance);
        writeUint16(pkt, 16);
        writeUint16(pkt, 1);
        writeUint32(pkt, 120);
        writeUint16(pkt, txtData.size());
        pkt.write(txtData.toByteArray(), 0, txtData.size());

        // 4. A
        writeDnsName(pkt, targetHost);
        writeUint16(pkt, 1);
        writeUint16(pkt, 1);
        writeUint32(pkt, 120);
        writeUint16(pkt, 4);
        pkt.write(192); pkt.write(168); pkt.write(1); pkt.write(88);

        byte[] raw = pkt.toByteArray();
        TvCastProtocol.MdnsRecordSummary parsed = TvCastProtocol.parseMdnsResponsePacket(raw, raw.length);
        List<TvCastProtocol.CastDevice> devices = TvCastProtocol.extractChromecastDevicesFromMdns(parsed);

        assertEquals(1, devices.size());
        TvCastProtocol.CastDevice dev = devices.get(0);
        assertEquals("cast:abc123", dev.id);
        assertEquals("TV da Sala", dev.name);
        assertEquals("Chromecast Ultra", dev.model);
        assertEquals("192.168.1.88", dev.host);
        assertEquals(8009, dev.port);
        assertEquals("chromecast", dev.protocol);
    }

    @Test
    public void parsesLocalOfflineAssetsAndRewritesOfflineHlsForLanCast() {
        String offlineMp4 = "http://127.0.0.1:41234/offline/dl_1111_2222/video.mp4";
        TvCastProtocol.LocalOfflineAsset parsed = TvCastProtocol.parseLocalOfflineAsset(offlineMp4);
        assertNotNull(parsed);
        assertEquals("dl_1111_2222", parsed.downloadId);
        assertEquals("video.mp4", parsed.fileName);
        assertTrue(TvCastProtocol.isSupportedCastSourceUrl(offlineMp4));
        assertFalse(TvCastProtocol.isSupportedCastSourceUrl("http://127.0.0.1:41234/secret/admin"));
        assertFalse(TvCastProtocol.isSupportedCastSourceUrl("http://127.0.0.1:41234/offline/dl_1/../../etc/passwd"));

        String lanUrl = TvCastProtocol.buildLanOfflineAssetUrl(
            "http://192.168.1.50:49152",
            "tok123",
            "dl_1111_2222",
            "playlist.m3u8"
        );
        assertEquals("http://192.168.1.50:49152/cast/tok123/offline/dl_1111_2222/playlist.m3u8", lanUrl);

        String offlineM3u8 = "#EXTM3U\n"
            + "#EXT-X-VERSION:3\n"
            + "#EXT-X-KEY:METHOD=AES-128,URI=\"key_0.bin\"\n"
            + "#EXT-X-MAP:URI=\"init_0.mp4\"\n"
            + "#EXTINF:6.0,\n"
            + "seg_00000.ts\n"
            + "#EXTINF:6.0,\n"
            + "seg_00001.ts\n";
        String rewritten = TvCastProtocol.rewriteOfflineM3u8ForLanProxy(
            offlineM3u8,
            "http://192.168.1.50:49152",
            "tok123",
            "dl_1111_2222"
        );
        assertTrue(rewritten.contains("URI=\"http://192.168.1.50:49152/cast/tok123/offline/dl_1111_2222/key_0.bin\""));
        assertTrue(rewritten.contains("URI=\"http://192.168.1.50:49152/cast/tok123/offline/dl_1111_2222/init_0.mp4\""));
        assertTrue(rewritten.contains("\nhttp://192.168.1.50:49152/cast/tok123/offline/dl_1111_2222/seg_00000.ts\n"));
        assertFalse(rewritten.contains("127.0.0.1"));
    }

    @Test
    public void convertsVttToSrtAndEmitsDlnaSubtitleDidlLiteAndStabilityGuards() {
        String vtt = "WEBVTT\n\n"
            + "00:01.250 --> 00:04.500 align:center\n"
            + "<i>Olá</i> TV!\n\n"
            + "01:02:03.000 --> 01:02:06.500\n"
            + "Segunda linha\n";
        String srt = TvCastProtocol.convertVttToSrt(vtt);
        assertTrue(srt.contains("1\n00:00:01,250 --> 00:00:04,500\nOlá TV!"));
        assertTrue(srt.contains("2\n01:02:03,000 --> 01:02:06,500\nSegunda linha"));

        String didlWithSub = TvCastProtocol.buildDidlLiteMetadata(
            "Ep 1",
            "Anime",
            "",
            "http://192.168.1.10:5000/cast/tok/stream.mp4",
            "video/mp4",
            "http://192.168.1.10:5000/cast/tok/subtitle.srt"
        );
        assertTrue(didlWithSub.contains("protocolInfo=\"http-get:*:text/srt:*\""));
        assertTrue(didlWithSub.contains("<sec:CaptionInfoEx sec:type=\"srt\">http://192.168.1.10:5000/cast/tok/subtitle.srt</sec:CaptionInfoEx>"));
        assertTrue(didlWithSub.contains("<sec:CaptionInfo sec:type=\"srt\">http://192.168.1.10:5000/cast/tok/subtitle.srt</sec:CaptionInfo>"));

        // Bug #1 guard: Chromecast/DLNA always retain remote controls; pure lan-link does not
        assertTrue(TvCastProtocol.hasRemotePlaybackControls("dlna", "background-proxy"));
        assertTrue(TvCastProtocol.hasRemotePlaybackControls("chromecast", "direct"));
        assertTrue(TvCastProtocol.hasRemotePlaybackControls("dlna", "lan-link"));
        assertFalse(TvCastProtocol.hasRemotePlaybackControls("lan", "lan-link"));

        // Bug #3 guard: short HLS segment duration or transient STOPPED poll must NEVER kill DLNA cast
        assertFalse(TvCastProtocol.isGenuineDlnaCompletion(true, 0L, 15_000L, 5));
        assertFalse(TvCastProtocol.isGenuineDlnaCompletion(true, 1_435_000L, 1_440_000L, 1));
        assertFalse(TvCastProtocol.isGenuineDlnaCompletion(true, 1_435_000L, 1_440_000L, 2));
        assertFalse(TvCastProtocol.isGenuineDlnaCompletion(true, 600_000L, 1_440_000L, 5));
        assertTrue(TvCastProtocol.isGenuineDlnaCompletion(true, 1_432_000L, 1_440_000L, 3));
    }

    @Test
    public void detectsPresignedHeadAvoidanceAndParsesContentRangeLength() {
        String r2Url = "https://173fe263eae04670ecfcebf237fd6480.r2.cloudflarestorage.com/zful/ep1.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef";
        assertTrue(TvCastProtocol.shouldAvoidUpstreamHead(r2Url));
        assertTrue(TvCastProtocol.isSafeExternalHttpUrl(r2Url));
        assertTrue(TvCastProtocol.isSafeExternalHttpUrl("https://cdn.example.com/anime [1080p]/ep 1.mp4"));
        assertFalse(TvCastProtocol.shouldAvoidUpstreamHead("https://cdn.example.com/ep1.mp4"));

        assertEquals(314572800L, TvCastProtocol.parseTotalLengthFromContentRange("bytes 0-0/314572800"));
        assertEquals(1024L, TvCastProtocol.parseTotalLengthFromContentRange("bytes 0-511/1024"));
        assertEquals(-1L, TvCastProtocol.parseTotalLengthFromContentRange("bytes 0-0/*"));
        assertEquals(-1L, TvCastProtocol.parseTotalLengthFromContentRange(""));
    }

    @Test
    public void normalizesDlnaVideoMimeExtractsSoapFaultsAndDetectsHlsUnsupportedTvs() {
        assertEquals("video/mp4", TvCastProtocol.normalizeDlnaVideoMimeType("application/octet-stream", "https://cdn.example.com/ep1.mp4", "mp4"));
        assertEquals("video/mp2t", TvCastProtocol.normalizeDlnaVideoMimeType("image/png", "https://cdn.example.com/seg.ts", "mp4"));
        assertEquals("video/mp2t", TvCastProtocol.normalizeDlnaVideoMimeType("text/plain", "https://cdn.example.com/master.m3u8", "hls"));
        assertEquals("video/mp4", TvCastProtocol.normalizeDlnaVideoMimeType("video/mp4; codecs=\"avc1\"", "https://cdn.example.com/ep1", "mp4"));

        String soapFault = "<?xml version=\"1.0\"?><s:Envelope><s:Body><s:Fault><detail>"
            + "<UPnPError><errorCode>714</errorCode><errorDescription>Illegal MIME-type</errorDescription></UPnPError>"
            + "</detail></s:Fault></s:Body></s:Envelope>";
        assertEquals("714: Illegal MIME-type", TvCastProtocol.extractUpnpSoapFaultDetail(soapFault));
        assertEquals("", TvCastProtocol.extractUpnpSoapFaultDetail("<html>Error</html>"));

        TvCastProtocol.CastDevice lgTv = new TvCastProtocol.CastDevice(
            "dlna:lg",
            "[LG] webOS TV UQ7500PSF",
            "LG Electronics",
            "LG TV",
            "192.168.1.25",
            1952,
            TvCastProtocol.PROTOCOL_DLNA,
            "http://192.168.1.25:1952/AVTransport/control",
            "http://192.168.1.25:1952/RenderingControl/control",
            "http://192.168.1.25:1952/description.xml"
        );
        assertTrue(TvCastProtocol.isLikelyHlsUnsupportedDlnaDevice(lgTv));

        TvCastProtocol.CastDevice chromecast = new TvCastProtocol.CastDevice(
            "cast:1",
            "Chromecast Sala",
            "Google",
            "Chromecast",
            "192.168.1.30",
            8009,
            TvCastProtocol.PROTOCOL_CHROMECAST,
            "",
            "",
            ""
        );
        assertFalse(TvCastProtocol.isLikelyHlsUnsupportedDlnaDevice(chromecast));

        String relayDidl = TvCastProtocol.buildDidlLiteMetadata(
            "Frieren Ep 1",
            "Sousou no Frieren",
            "",
            "http://192.168.1.10:49152/cast/tok/m1/s1/video.ts",
            "video/mp2t",
            "",
            1_440_000L,
            true
        );
        assertTrue(relayDidl.contains("DLNA.ORG_OP=10;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000"));
        assertTrue(relayDidl.contains("duration=\"00:24:00\""));

        String unknownDurRelayDidl = TvCastProtocol.buildDidlLiteMetadata(
            "Frieren Ep 1",
            "Sousou no Frieren",
            "",
            "http://192.168.1.10:49152/cast/tok/m1/s1/video.ts",
            "video/mp2t",
            "",
            0L,
            true
        );
        assertTrue(unknownDurRelayDidl.contains("DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=01700000000000000000000000000000"));

        String minimalDidl = TvCastProtocol.buildMinimalDidlLiteMetadata(
            "Frieren Ep 1",
            "http://192.168.1.10:49152/cast/tok/m1/s1/video.ts",
            "video/mp2t",
            1_440_000L
        );
        assertTrue(minimalDidl.contains("protocolInfo=\"http-get:*:video/mp2t:*\""));
        assertTrue(minimalDidl.contains("<upnp:class>object.item.videoItem</upnp:class>"));
        assertTrue(minimalDidl.contains("duration=\"00:24:00\""));
    }

    @Test
    public void parsesHlsPlaylistsForDlnaContinuousRelayAndSegmentSeeking() {
        String master = "#EXTM3U\n"
            + "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\n"
            + "360p/index.m3u8\n"
            + "#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x720\n"
            + "720p/index.m3u8\n";
        TvCastProtocol.HlsPlaylistInfo masterInfo = TvCastProtocol.parseHlsPlaylistForDlna(
            master,
            "https://vid.example.com/hls/master.m3u8"
        );
        assertTrue(masterInfo.isMaster);
        assertEquals("https://vid.example.com/hls/720p/index.m3u8", masterInfo.bestVariantUrl);

        String media = "#EXTM3U\n"
            + "#EXT-X-VERSION:3\n"
            + "#EXT-X-MEDIA-SEQUENCE:10\n"
            + "#EXT-X-MAP:URI=\"init.mp4\"\n"
            + "#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\",IV=0x0000000000000000000000000000000a\n"
            + "#EXTINF:6.0,\n"
            + "seg0.m4s\n"
            + "#EXTINF:6.0,\n"
            + "seg1.m4s\n"
            + "#EXTINF:4.5,\n"
            + "seg2.m4s\n"
            + "#EXT-X-ENDLIST\n";
        TvCastProtocol.HlsPlaylistInfo mediaInfo = TvCastProtocol.parseHlsPlaylistForDlna(
            media,
            "https://vid.example.com/hls/720p/index.m3u8"
        );
        assertFalse(mediaInfo.isMaster);
        assertEquals("https://vid.example.com/hls/720p/init.mp4", mediaInfo.initMapUrl);
        assertEquals(3, mediaInfo.segments.size());
        assertEquals(16_500L, mediaInfo.totalDurationMs);
        assertEquals("AES-128", mediaInfo.segments.get(0).keyMethod);
        assertEquals("https://vid.example.com/hls/720p/key.bin", mediaInfo.segments.get(0).keyUri);
        assertEquals(10L, mediaInfo.segments.get(0).mediaSequence);
        assertEquals(11L, mediaInfo.segments.get(1).mediaSequence);
        assertEquals(6000L, mediaInfo.segments.get(1).startMs);
        assertEquals(12000L, mediaInfo.segments.get(2).startMs);

        assertEquals(0, TvCastProtocol.findHlsSegmentIndexForTimeMs(mediaInfo.segments, 0L));
        assertEquals(1, TvCastProtocol.findHlsSegmentIndexForTimeMs(mediaInfo.segments, 7500L));
        assertEquals(2, TvCastProtocol.findHlsSegmentIndexForTimeMs(mediaInfo.segments, 13000L));

        byte[] ivHex = TvCastProtocol.buildAes128IvBytes("0x0000000000000000000000000000000a", 99L);
        assertEquals(16, ivHex.length);
        assertEquals(10, ivHex[15] & 0xFF);

        byte[] ivSeq = TvCastProtocol.buildAes128IvBytes("", 258L);
        assertEquals(16, ivSeq.length);
        assertEquals(1, ivSeq[14] & 0xFF);
        assertEquals(2, ivSeq[15] & 0xFF);
    }

    @Test
    public void directionAwareHlsSeekRelayClockAndHttpRangeParsingPreventJumpToZero() {
        // 10-second segments (typical Vidstreaming HLS): 0..10s, 10..20s, 20..30s, 30..40s, 40..50s
        String playlist = "#EXTM3U\n"
            + "#EXT-X-VERSION:3\n"
            + "#EXTINF:10.0,\nseg0.ts\n"
            + "#EXTINF:10.0,\nseg1.ts\n"
            + "#EXTINF:10.0,\nseg2.ts\n"
            + "#EXTINF:10.0,\nseg3.ts\n"
            + "#EXTINF:10.0,\nseg4.ts\n"
            + "#EXT-X-ENDLIST\n";
        TvCastProtocol.HlsPlaylistInfo info = TvCastProtocol.parseHlsPlaylistForDlna(
            playlist,
            "https://vid.example.com/hls/index.m3u8"
        );
        assertEquals(5, info.segments.size());

        // Forward +5s from 0:04 (target 0:09 inside seg 0) MUST advance to seg 1 (0:10), NOT jump back to 0:00!
        assertEquals(1, TvCastProtocol.findHlsSegmentIndexForSeek(info.segments, 4_000L, 9_000L));
        // Forward +5s from 0:12 (target 0:17 inside seg 1) MUST advance to seg 2 (0:20), NOT jump back to 0:10!
        assertEquals(2, TvCastProtocol.findHlsSegmentIndexForSeek(info.segments, 12_000L, 17_000L));
        // Backward -5s from 0:21 (target 0:16) moves back to seg 1 (0:10)
        assertEquals(1, TvCastProtocol.findHlsSegmentIndexForSeek(info.segments, 21_000L, 16_000L));
        // Backward -5s from 0:26 (target 0:21) lands cleanly on seg 2 start (0:20, 6s back)
        assertEquals(2, TvCastProtocol.findHlsSegmentIndexForSeek(info.segments, 26_000L, 21_000L));
        // Backward near segment start (0:21 -> 0:20.2) steps back to seg 1 (0:10) instead of repeating seg 2
        assertEquals(1, TvCastProtocol.findHlsSegmentIndexForSeek(info.segments, 21_000L, 20_200L));
        // Large scrub to 0:38 picks nearest boundary seg 4 (0:40) vs seg 3 (0:30)
        assertEquals(4, TvCastProtocol.findHlsSegmentIndexForSeek(info.segments, 4_000L, 38_000L));
        // Explicit seek to 0:00 returns seg 0
        assertEquals(0, TvCastProtocol.findHlsSegmentIndexForSeek(info.segments, 25_000L, 0L));

        // Relay clock Mode 1: TV reports original MPEG-TS PTS (300s -> 305s) — must return 305s, NEVER double-count 605s!
        assertEquals(
            305_000L,
            TvCastProtocol.resolveHlsRelayPositionMs(300_000L, 305_000L, 300_000L, true, 300_000L, 10_000L, 15_000L, 1_440_000L, true)
        );
        // Relay clock Mode 2: TV reports relative time from 0 (0 -> 5s) — returns 305s
        assertEquals(
            305_000L,
            TvCastProtocol.resolveHlsRelayPositionMs(300_000L, 5_000L, 0L, true, 300_000L, 10_000L, 15_000L, 1_440_000L, true)
        );
        // Relay clock Mode 3: TV reports frozen 00:00:00 on chunked TS — advances smoothly by wall clock while playing
        assertEquals(
            305_000L,
            TvCastProtocol.resolveHlsRelayPositionMs(300_000L, 0L, 0L, false, 300_000L, 10_000L, 15_000L, 1_440_000L, true)
        );
        // Relay clock Mode 3 paused: freezes cleanly instead of advancing
        assertEquals(
            305_000L,
            TvCastProtocol.resolveHlsRelayPositionMs(300_000L, 0L, 0L, false, 305_000L, 15_000L, 25_000L, 1_440_000L, false)
        );

        // HTTP byte-range parser for MP4 206 Partial Content emulation
        long[] openEnd = TvCastProtocol.parseHttpByteRangeHeader("bytes=1000-", 5000L);
        assertNotNull(openEnd);
        assertEquals(1000L, openEnd[0]);
        assertEquals(4999L, openEnd[1]);

        long[] bounded = TvCastProtocol.parseHttpByteRangeHeader("bytes=500-999", 5000L);
        assertNotNull(bounded);
        assertEquals(500L, bounded[0]);
        assertEquals(999L, bounded[1]);

        long[] suffix = TvCastProtocol.parseHttpByteRangeHeader("bytes=-200", 5000L);
        assertNotNull(suffix);
        assertEquals(4800L, suffix[0]);
        assertEquals(4999L, suffix[1]);

        assertNull(TvCastProtocol.parseHttpByteRangeHeader("bytes=6000-", 5000L));
        assertNull(TvCastProtocol.parseHttpByteRangeHeader(null, 5000L));
    }

    @Test
    public void parsesAndFormatsDlnaTimeSeekRangeAndBuildsRichNotificationMetadata() {
        assertEquals(557_000L, TvCastProtocol.parseDlnaTimeSeekRangeStartMs("npt=557.000-"));
        assertEquals(557_500L, TvCastProtocol.parseDlnaTimeSeekRangeStartMs("npt=557.5-1561.000"));
        assertEquals(557_000L, TvCastProtocol.parseDlnaTimeSeekRangeStartMs("npt=00:09:17-"));
        assertEquals(557_250L, TvCastProtocol.parseDlnaTimeSeekRangeStartMs("npt=00:09:17.250-00:26:01.000"));
        assertEquals(0L, TvCastProtocol.parseDlnaTimeSeekRangeStartMs("npt=0-"));
        assertEquals(-1L, TvCastProtocol.parseDlnaTimeSeekRangeStartMs("invalid"));
        assertEquals(-1L, TvCastProtocol.parseDlnaTimeSeekRangeStartMs(null));

        assertEquals(
            "npt=557.000-1561.000/1561.000",
            TvCastProtocol.formatDlnaTimeSeekRangeHeader(557_000L, 1_561_000L, false)
        );
        assertEquals(
            "npt=00:09:17.000-00:26:01.000/00:26:01.000",
            TvCastProtocol.formatDlnaTimeSeekRangeHeader(557_000L, 1_561_000L, true)
        );
        assertEquals("", TvCastProtocol.formatDlnaTimeSeekRangeHeader(10_000L, 0L, false));

        // Notification title avoids duplicating series name when already embedded
        assertEquals("Sousou no Frieren ep 1", TvCastProtocol.buildNotificationTitle("Sousou no Frieren ep 1", "Sousou no Frieren"));
        assertEquals("Sousou no Frieren · Episódio 1", TvCastProtocol.buildNotificationTitle("Episódio 1", "Sousou no Frieren"));
        assertEquals("Transmitindo para TV", TvCastProtocol.buildNotificationTitle("", ""));

        // Notification subtitle displays quality, compact audio tag, and TV name
        assertEquals(
            "SD (480p) · LEG · [LG] webOS TV UQ7500PSF",
            TvCastProtocol.buildNotificationSubtitle("Sousou no Frieren", "Sousou no Frieren ep 1", "SD (480p)", "Japonês (Legendado)", "[LG] webOS TV UQ7500PSF")
        );
        assertEquals(
            "1080p · DUB · Chromecast Sala",
            TvCastProtocol.buildNotificationSubtitle("Frieren", "Ep 2", "1080p", "Português (Dublado)", "Chromecast Sala")
        );
    }

    @Test
    public void shiftsSrtTimestampsNormalizesVideoScaleAndTogglesDlnaTimeSeekFlag() {
        String sampleSrt = "1\n00:00:05,000 --> 00:00:08,000\nEarly cue\n\n"
            + "2\n00:02:00,700 --> 00:02:04,200\nFrieren.\n\n"
            + "3\n00:10:01,520 --> 00:10:05,000\nSegunda linha\n";
        String shifted = TvCastProtocol.shiftSrtTimestamps(sampleSrt, -120_000L);
        assertFalse(shifted.contains("Early cue"));
        assertTrue(shifted.contains("1\n00:00:00,700 --> 00:00:04,200\nFrieren."));
        assertTrue(shifted.contains("2\n00:08:01,520 --> 00:08:05,000\nSegunda linha"));

        assertEquals("best-fit", TvCastProtocol.normalizeVideoScale(null));
        assertEquals("best-fit", TvCastProtocol.normalizeVideoScale("default"));
        assertEquals("fit-screen", TvCastProtocol.normalizeVideoScale("fit"));
        assertEquals("fill", TvCastProtocol.normalizeVideoScale("fill"));
        assertEquals("16:9", TvCastProtocol.normalizeVideoScale("16:9"));
        assertEquals("original", TvCastProtocol.normalizeVideoScale("original"));
        assertEquals("Full", TvCastProtocol.mapVideoScaleToDlnaAspect("fill"));

        String didlNoSeek = TvCastProtocol.buildDidlLiteMetadata(
            "Ep 1", "Anime", "", "http://192.168.1.10:5000/cast/tok/hls/r1-s1-i5/video.ts",
            "video/mp2t", "", 1_440_000L, true, false
        );
        assertTrue(didlNoSeek.contains("DLNA.ORG_OP=00;"));
        String didlWithSeek = TvCastProtocol.buildDidlLiteMetadata(
            "Ep 1", "Anime", "", "http://192.168.1.10:5000/cast/tok/hls/r1-s1-i0/video.ts",
            "video/mp2t", "", 1_440_000L, true, true
        );
        assertTrue(didlWithSeek.contains("DLNA.ORG_OP=10;"));
    }

    @Test
    public void parsesUpnpEventSubUrlsRenderingControlLastChangeAndStaleVolumeGuard() {
        String xml = "<?xml version=\"1.0\"?>"
            + "<root xmlns=\"urn:schemas-upnp-org:device-1-0\"><device>"
            + "<friendlyName>[LG] webOS TV UQ7500PSF</friendlyName>"
            + "<manufacturer>LG Electronics</manufacturer>"
            + "<modelName>LG TV</modelName>"
            + "<UDN>uuid:lg-uq7500</UDN>"
            + "<serviceList>"
            + "<service>"
            + "<serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>"
            + "<controlURL>/AVTransport/control</controlURL>"
            + "<eventSubURL>/AVTransport/event</eventSubURL>"
            + "</service>"
            + "<service>"
            + "<serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType>"
            + "<controlURL>/RenderingControl/control</controlURL>"
            + "<eventSubURL>/RenderingControl/event</eventSubURL>"
            + "</service>"
            + "</serviceList></device></root>";

        TvCastProtocol.CastDevice dev = TvCastProtocol.parseUpnpDeviceDescription(
            xml,
            "http://192.168.1.90:1500/dmr.xml"
        );
        assertNotNull(dev);
        assertEquals("http://192.168.1.90:1500/AVTransport/event", dev.avTransportEventSubUrl);
        assertEquals("http://192.168.1.90:1500/RenderingControl/event", dev.renderingControlEventSubUrl);

        String notifyXml = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
            + "<e:propertyset xmlns:e=\"urn:schemas-upnp-org:event-1-0\"><e:property><LastChange>"
            + "&lt;Event xmlns=&quot;urn:schemas-upnp-org:metadata-1-0/RCS/&quot;&gt;"
            + "&lt;InstanceID val=&quot;0&quot;&gt;"
            + "&lt;VolumeDB channel=&quot;Master&quot; val=&quot;-1200&quot;/&gt;"
            + "&lt;Volume channel=&quot;LF&quot; val=&quot;12&quot;/&gt;"
            + "&lt;Volume val=&quot;34&quot; channel=&quot;Master&quot;/&gt;"
            + "&lt;Mute channel=&quot;Master&quot; val=&quot;0&quot;/&gt;"
            + "&lt;/InstanceID&gt;&lt;/Event&gt;"
            + "</LastChange></e:property></e:propertyset>";
        TvCastProtocol.RenderingControlEvent ev = TvCastProtocol.parseDlnaRenderingControlLastChange(notifyXml);
        assertEquals(0.34, ev.volume, 0.0001);
        assertEquals(Boolean.FALSE, ev.muted);

        String muteOnly = "<e:propertyset xmlns:e=\"urn:schemas-upnp-org:event-1-0\"><e:property><LastChange><![CDATA["
            + "<Event xmlns=\"urn:schemas-upnp-org:metadata-1-0/RCS/\"><InstanceID val=\"0\">"
            + "<Mute channel='Master' val='1'/></InstanceID></Event>"
            + "]]></LastChange></e:property></e:propertyset>";
        TvCastProtocol.RenderingControlEvent muteEv = TvCastProtocol.parseDlnaRenderingControlLastChange(muteOnly);
        assertTrue(muteEv.volume < 0.0);
        assertEquals(Boolean.TRUE, muteEv.muted);

        assertEquals(300, TvCastProtocol.parseUpnpGenaTimeoutSeconds("Second-300"));
        assertEquals(1800, TvCastProtocol.parseUpnpGenaTimeoutSeconds("infinite"));
        assertEquals(60, TvCastProtocol.parseUpnpGenaTimeoutSeconds("Second-10"));

        assertFalse(TvCastProtocol.shouldAcceptPolledDlnaVolume(0.20, 0.20, 0.34, 10_000L, true, 11_000L));
        assertFalse(TvCastProtocol.shouldAcceptPolledDlnaVolume(0.20, 0.20, 0.34, 10_000L, true, 40_000L));
        assertTrue(TvCastProtocol.shouldAcceptPolledDlnaVolume(0.34, 0.20, 0.34, 10_000L, true, 11_000L));
        assertTrue(TvCastProtocol.shouldAcceptPolledDlnaVolume(0.41, 0.20, 0.34, 10_000L, true, 13_000L));
        assertTrue(TvCastProtocol.shouldAcceptPolledDlnaVolume(0.20, 0.20, -1.0, 0L, false, 11_000L));
    }

    @Test
    public void parsesLocalTorrentStreamsBuildsLanTorrentUrlAndRejectsInvalidLoopbackUrls() {
        String validTorrent = "http://127.0.0.1:49210/stream/0123456789abcdef0123456789abcdef/sess_abc-123";
        TvCastProtocol.LocalTorrentStream parsed = TvCastProtocol.parseLocalTorrentStream(validTorrent);
        assertNotNull(parsed);
        assertEquals(49210, parsed.port);
        assertEquals("0123456789abcdef0123456789abcdef", parsed.token);
        assertEquals("sess_abc-123", parsed.sessionId);
        assertTrue(TvCastProtocol.isSupportedCastSourceUrl(validTorrent));
        assertTrue(TvCastProtocol.isLocalOnlyCastSourceUrl(validTorrent));
        assertFalse(TvCastProtocol.isSafeExternalHttpUrl(validTorrent));

        assertEquals(
            "http://192.168.1.50:49152/cast/tok123/torrent/sess_abc-123/video.mkv",
            TvCastProtocol.buildLanTorrentStreamUrl("http://192.168.1.50:49152", "tok123", "sess_abc-123", ".mkv")
        );
        assertEquals(
            "http://192.168.1.50:49152/cast/tok123/torrent/sess_abc-123/video.mp4",
            TvCastProtocol.buildLanTorrentStreamUrl("http://192.168.1.50:49152", "tok123", "sess_abc-123", ".mp4")
        );
        assertEquals("video/x-matroska", TvCastProtocol.guessOfflineMimeType("episode.mkv"));

        // Reject arbitrary localhost endpoints, non-loopback hosts, short tokens, and path traversal
        assertNull(TvCastProtocol.parseLocalTorrentStream("http://127.0.0.1:49210/other/abc/def"));
        assertNull(TvCastProtocol.parseLocalTorrentStream("http://192.168.1.10:49210/stream/0123456789abcdef/sess_1"));
        assertNull(TvCastProtocol.parseLocalTorrentStream("http://127.0.0.1:49210/stream/short/sess_1"));
        assertNull(TvCastProtocol.parseLocalTorrentStream("http://127.0.0.1:49210/stream/0123456789abcdef/../etc"));
        assertFalse(TvCastProtocol.isSupportedCastSourceUrl("http://127.0.0.1:49210/other/abc/def"));
    }
}
