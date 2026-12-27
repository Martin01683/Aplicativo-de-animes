package com.topanimes.player;

/** What a tap in the player menus asks the player to do. VlcPlayerActivity implements it. */
interface PlayerMenuActions {
    /** "main" | "quality" | "speed" | "scale" | "tracks:audio" | "tracks:subs". */
    void openScreen(String screen);

    void closeMenu();

    void selectStream(int index);

    void selectSpeed(float speed);

    void selectScale(int index);

    void restartFromBeginning();

    void toggleOrientation();

    void selectServer(String nume);

    /** Remembers the audio asked for on that server, then switches to it. */
    void selectServerWithAudio(String nume, String audioChipId, String audioLanguageKey);

    void selectAudioTrack(int trackId);

    /** -1 turns subtitles off. */
    void selectSubtitleTrack(int trackId);

    void pickLocalSubtitle();

    void selectAudioOutput(String modeId, String modeLabel);

    /** A filter, the sort or an expanded card changed: redraw the open screen. */
    void onMenuUiChanged();
}
