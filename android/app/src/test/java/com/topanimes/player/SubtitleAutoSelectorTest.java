package com.topanimes.player;

import static org.junit.Assert.assertEquals;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.Test;

public class SubtitleAutoSelectorTest {

    @Test
    public void prefersPtBrFullOverPtBrForcedAndEnglishForJapaneseAudio() {
        List<SubtitleAutoSelector.Candidate> tracks = Arrays.asList(
            new SubtitleAutoSelector.Candidate(2, "Inglês — Full", "eng", "English"),
            new SubtitleAutoSelector.Candidate(13, "Português — Brazilian (Forced)", "por", "Brazilian (Forced)"),
            new SubtitleAutoSelector.Candidate(14, "Português — Brazilian", "por", "Brazilian"),
            new SubtitleAutoSelector.Candidate(15, "Português — European", "por", "European")
        );

        int chosen = SubtitleAutoSelector.choosePreferredPortugueseTrackId(tracks, "Japonês", "jpn");
        assertEquals(14, chosen);
    }

    @Test
    public void fallsBackToPtPtFullWhenNoPtBrExists() {
        List<SubtitleAutoSelector.Candidate> tracks = Arrays.asList(
            new SubtitleAutoSelector.Candidate(2, "Inglês", "eng", ""),
            new SubtitleAutoSelector.Candidate(7, "Português", "por", "Full")
        );

        int chosen = SubtitleAutoSelector.choosePreferredPortugueseTrackId(tracks, "Japonês", "jpn");
        assertEquals(7, chosen);
    }

    @Test
    public void prefersForcedSignsWhenAudioIsPortugueseDub() {
        List<SubtitleAutoSelector.Candidate> tracks = Arrays.asList(
            new SubtitleAutoSelector.Candidate(13, "Português — Brazilian (Forced)", "por", "Brazilian (Forced)"),
            new SubtitleAutoSelector.Candidate(14, "Português — Brazilian", "por", "Brazilian")
        );

        int chosen = SubtitleAutoSelector.choosePreferredPortugueseTrackId(tracks, "Português (Brasil)", "por");
        assertEquals(13, chosen);
    }

    @Test
    public void returnsNoMatchForPortugueseDubWhenOnlyFullSubtitlesExist() {
        List<SubtitleAutoSelector.Candidate> tracks = Collections.singletonList(
            new SubtitleAutoSelector.Candidate(14, "Português — Brazilian", "por", "Brazilian")
        );

        int chosen = SubtitleAutoSelector.choosePreferredPortugueseTrackId(tracks, "Português", "pt-BR");
        assertEquals(SubtitleAutoSelector.NO_MATCH, chosen);
    }

    @Test
    public void returnsNoMatchWhenNoPortugueseSubtitleExists() {
        List<SubtitleAutoSelector.Candidate> tracks = Arrays.asList(
            new SubtitleAutoSelector.Candidate(2, "Inglês", "eng", ""),
            new SubtitleAutoSelector.Candidate(3, "Espanhol", "spa", "")
        );

        int chosen = SubtitleAutoSelector.choosePreferredPortugueseTrackId(tracks, "Japonês", "jpn");
        assertEquals(SubtitleAutoSelector.NO_MATCH, chosen);
    }
}
