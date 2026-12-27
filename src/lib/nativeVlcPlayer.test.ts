import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  classifyPlayerTapZone,
  classifyVerticalSwipeAction,
  computeSwipeBrightness,
  computeSwipeVolume,
  findUpcomingNextEpisode,
  isSameEpisodeUrl,
  placeOfNativeEpisode,
  resolveSeriesEpisodesForEpisode,
  resolveSeriesPrevNext,
  shouldEnableDesktopShortcuts,
  withUncensoredServerLabels,
  withVisitedEpisodeArtwork,
} from './nativeVlcPlayer.ts';
import type { AnimeDetails, AnimeEpisodeLink } from './types.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');

describe('nativeVlcPlayer & platform guards', () => {
  it('disables desktop keyboard shortcuts inside the native Android APK', () => {
    assert.equal(
      shouldEnableDesktopShortcuts(
        true,
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36'
      ),
      false
    );
    assert.equal(
      shouldEnableDesktopShortcuts(true, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'),
      false
    );
  });

  it('disables desktop keyboard shortcuts on Android mobile browsers', () => {
    assert.equal(
      shouldEnableDesktopShortcuts(
        false,
        'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36'
      ),
      false
    );
  });

  it('enables desktop keyboard shortcuts on desktop web browsers', () => {
    assert.equal(
      shouldEnableDesktopShortcuts(
        false,
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'
      ),
      true
    );
    assert.equal(
      shouldEnableDesktopShortcuts(
        false,
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15'
      ),
      true
    );
  });

  it('matches episode URLs across trailing slashes and http/https variants', () => {
    assert.equal(
      isSameEpisodeUrl(
        'https://topanimes.net/episodio/frieren-episodio-5/',
        'http://www.topanimes.net/episodio/frieren-episodio-5'
      ),
      true
    );
    assert.equal(
      isSameEpisodeUrl(
        'https://topanimes.net/episodio/frieren-episodio-5/',
        'https://topanimes.net/episodio/frieren-episodio-6/'
      ),
      false
    );
  });

  it('resolves adjacent prev/next episodes for both ascending and descending episode lists', () => {
    const asc: AnimeEpisodeLink[] = [
      { numberLabel: '1', episodeNumber: 1, title: 'Ep 1', url: 'https://topanimes.net/episodio/a-ep-1/' },
      { numberLabel: '2', episodeNumber: 2, title: 'Ep 2', url: 'https://topanimes.net/episodio/a-ep-2/' },
      { numberLabel: '3', episodeNumber: 3, title: 'Ep 3', url: 'https://topanimes.net/episodio/a-ep-3/' },
    ];
    assert.deepEqual(resolveSeriesPrevNext(asc, 'https://topanimes.net/episodio/a-ep-2'), {
      currentIndex: 1,
      prevUrl: 'https://topanimes.net/episodio/a-ep-1/',
      nextUrl: 'https://topanimes.net/episodio/a-ep-3/',
    });

    const desc: AnimeEpisodeLink[] = [...asc].reverse();
    assert.deepEqual(resolveSeriesPrevNext(desc, 'https://topanimes.net/episodio/a-ep-2/'), {
      currentIndex: 1,
      prevUrl: 'https://topanimes.net/episodio/a-ep-1/',
      nextUrl: 'https://topanimes.net/episodio/a-ep-3/',
    });
  });

  it('never advances into unreleased/unavailable episodes and surfaces upcomingNextEpisode instead', () => {
    const mixed: AnimeEpisodeLink[] = [
      {
        numberLabel: 'EP 1',
        episodeNumber: 1,
        seasonNumber: 1,
        title: 'Ep 1',
        url: 'https://topanimes.net/episodio/a-ep-1/',
        availableOnServer: true,
      },
      {
        numberLabel: 'EP 2',
        episodeNumber: 2,
        seasonNumber: 1,
        title: 'Ep 2',
        url: 'https://topanimes.net/episodio/a-ep-2/',
        availableOnServer: true,
      },
      {
        numberLabel: 'EP 3',
        episodeNumber: 3,
        seasonNumber: 1,
        title: 'Ep 3',
        url: 'anisync://episode/anime/thetvdb/100/s1/e3',
        availableOnServer: false,
        date: '2026-11-29',
        airingAt: Math.floor(Date.parse('2026-11-29T19:00:00Z') / 1000),
        hasExactAiringTime: true,
      },
    ];

    // On the last available episode (EP 2), nextUrl must be undefined (never EP 3!)
    assert.deepEqual(resolveSeriesPrevNext(mixed, 'https://topanimes.net/episodio/a-ep-2/'), {
      currentIndex: 1,
      prevUrl: 'https://topanimes.net/episodio/a-ep-1/',
      nextUrl: undefined,
    });

    // findUpcomingNextEpisode identifies EP 3 so the player can show its release forecast
    const upcoming = findUpcomingNextEpisode(mixed, 'https://topanimes.net/episodio/a-ep-2/');
    assert.ok(upcoming);
    assert.equal(upcoming.episodeNumber, 3);
    assert.equal(upcoming.availableOnServer, false);

    // On EP 1, EP 2 is available so there is no unavailable upcoming next episode
    assert.equal(findUpcomingNextEpisode(mixed, 'https://topanimes.net/episodio/a-ep-1/'), undefined);
  });

  it('classifies left/center/right tap zones and vertical brightness vs volume sides', () => {
    assert.equal(classifyPlayerTapZone(120, 1000), 'left');
    assert.equal(classifyPlayerTapZone(500, 1000), 'center');
    assert.equal(classifyPlayerTapZone(820, 1000), 'right');
    assert.equal(classifyVerticalSwipeAction(300, 1000), 'brightness');
    assert.equal(classifyVerticalSwipeAction(600, 1000), 'volume');
  });

  it('computes clamped brightness and volume deltas cleanly for upward/downward swipes', () => {
    assert.ok(Math.abs(computeSwipeBrightness(0.5, -100, 400) - 0.75) < 0.001);
    assert.equal(computeSwipeBrightness(0.1, 200, 400), 0.01);
    assert.equal(computeSwipeBrightness(0.9, -200, 400), 1);

    assert.deepEqual(computeSwipeVolume(8, 15, -100, 300), {
      volume: 13,
      percent: 87,
      muted: false,
    });
    assert.deepEqual(computeSwipeVolume(3, 15, 300, 300), {
      volume: 0,
      percent: 0,
      muted: true,
    });
  });

  it('scopes Prev/Next navigation strictly to the opened episode audio track (DUB vs LEG)', () => {
    const dubEpisodes: AnimeEpisodeLink[] = [
      {
        numberLabel: 'EP 4',
        episodeNumber: 4,
        seasonNumber: 1,
        title: 'Episódio 4',
        url: 'https://topanimes.net/episodio/juukishi-dublado-ep-4/',
        audioType: 'DUB',
        availableOnServer: true,
      },
      {
        numberLabel: 'EP 5',
        episodeNumber: 5,
        seasonNumber: 1,
        title: 'Episódio 5',
        url: 'https://topanimes.net/episodio/juukishi-dublado-ep-5/',
        audioType: 'DUB',
        availableOnServer: true,
      },
      {
        numberLabel: 'EP 6',
        episodeNumber: 6,
        seasonNumber: 1,
        title: 'Episódio 6',
        url: 'anisync://episode/anime/thetvdb/999/s1/e6',
        availableOnServer: false,
      },
    ];
    const legEpisodes: AnimeEpisodeLink[] = [
      {
        numberLabel: 'EP 5',
        episodeNumber: 5,
        seasonNumber: 1,
        title: 'Episódio 5',
        url: 'https://www.hinatasoul.com/videos/juukishi-ep-5',
        audioType: 'LEG',
        availableOnServer: true,
      },
      {
        numberLabel: 'EP 6',
        episodeNumber: 6,
        seasonNumber: 1,
        title: 'Episódio 6',
        url: 'https://www.hinatasoul.com/videos/juukishi-ep-6',
        audioType: 'LEG',
        availableOnServer: true,
      },
      {
        numberLabel: 'EP 7',
        episodeNumber: 7,
        seasonNumber: 1,
        title: 'Episódio 7',
        url: 'https://www.hinatasoul.com/videos/juukishi-ep-7',
        audioType: 'LEG',
        availableOnServer: true,
      },
    ];

    const dualAudioAnime: AnimeDetails = {
      title: 'Tsuihou sareta Tensei Juukishi Dublado',
      url: 'https://topanimes.net/animes/juukishi-dublado/',
      kind: 'anime',
      poster: '',
      backdrop: '',
      synopsis: '',
      genres: [],
      audioType: 'DUB',
      episodes: dubEpisodes,
      audioTracks: {
        DUB: {
          audioType: 'DUB',
          episodes: dubEpisodes,
          playableCount: 2,
          sourceUrl: 'https://topanimes.net/animes/juukishi-dublado/',
        },
        LEG: {
          audioType: 'LEG',
          episodes: legEpisodes,
          playableCount: 3,
          sourceUrl: 'https://www.hinatasoul.com/animes/juukishi',
        },
      },
    };

    // Watching EP 5 DUB -> strictly stays in DUB track (never jumps to EP 6 LEG!)
    const dubList = resolveSeriesEpisodesForEpisode(
      dualAudioAnime,
      'https://topanimes.net/episodio/juukishi-dublado-ep-5/',
      'https://topanimes.net/animes/juukishi-dublado/'
    );
    assert.ok(dubList);
    const dubNav = resolveSeriesPrevNext(
      dubList,
      'https://topanimes.net/episodio/juukishi-dublado-ep-5/'
    );
    assert.equal(dubNav.prevUrl, 'https://topanimes.net/episodio/juukishi-dublado-ep-4/');
    assert.equal(dubNav.nextUrl, undefined);
    assert.equal(
      findUpcomingNextEpisode(dubList, 'https://topanimes.net/episodio/juukishi-dublado-ep-5/')
        ?.episodeNumber,
      6
    );

    // Watching EP 6 LEG (from Legendado tab) -> strictly stays in LEG track!
    const legList = resolveSeriesEpisodesForEpisode(
      dualAudioAnime,
      'https://www.hinatasoul.com/videos/juukishi-ep-6',
      'https://topanimes.net/animes/juukishi-dublado/'
    );
    assert.ok(legList);
    const legNav = resolveSeriesPrevNext(legList, 'https://www.hinatasoul.com/videos/juukishi-ep-6');
    assert.equal(legNav.prevUrl, 'https://www.hinatasoul.com/videos/juukishi-ep-5');
    assert.equal(legNav.nextUrl, 'https://www.hinatasoul.com/videos/juukishi-ep-7');
  });
});

// Regression: switching focus to another Android app destroys SurfaceView surfaces and causes
// LibVLC's AWindow.onSurfaceDestroyed() to detach views and disable the video track. Returning
// to TopAnimes left the video black because VlcPlayerActivity never re-attached views or restored
// playback in onStart()/onResume().
describe('VlcPlayerActivity - Android focus & LibVLC surface lifecycle', () => {
  const activityJava = readFileSync(
    resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'),
    'utf-8'
  );
  const rendererJava = readFileSync(
    resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/PlayerMenuRenderer.java'),
    'utf-8'
  );
  const layoutXml = readFileSync(
    resolve(ROOT, 'android/app/src/main/res/layout/activity_vlc_player.xml'),
    'utf-8'
  );
  const gradle = readFileSync(resolve(ROOT, 'android/app/build.gradle'), 'utf-8');
  const scrollbarXml = readFileSync(
    resolve(ROOT, 'android/app/src/main/res/drawable/bg_player_menu_scrollbar.xml'),
    'utf-8'
  );

  it('detaches LibVLC views and stops playback asynchronously without blocking UI in onStop()', () => {
    const onStopMatch = activityJava.match(/protected void onStop\(\)[\s\S]*?\r?\n {4}\}/);
    assert.ok(onStopMatch, 'missing onStop() lifecycle override');
    assert.match(onStopMatch[0], /stopMediaPlayerAsync\(/);
    assert.doesNotMatch(
      onStopMatch[0],
      /mediaPlayer\.stop\(\)/,
      'onStop() must not call synchronous mediaPlayer.stop() on the main UI thread'
    );
    assert.match(onStopMatch[0], /mediaPlayer\.detachViews\(\)/);
    assert.match(onStopMatch[0], /shouldStartPlaybackOnStart\s*=\s*true/);
  });

  it('re-attaches LibVLC views and restores video scale + playback on foreground return', () => {
    const onStartMatch = activityJava.match(/protected void onStart\(\)[\s\S]*?\r?\n {4}\}/);
    assert.ok(onStartMatch, 'missing onStart() lifecycle override');
    assert.match(onStartMatch[0], /attachVideoViewsIfNeeded\(\)/);
    assert.match(onStartMatch[0], /restorePlaybackAfterForeground\(/);

    const onResumeMatch = activityJava.match(/protected void onResume\(\)[\s\S]*?\r?\n {4}\}/);
    assert.ok(onResumeMatch, 'missing onResume() lifecycle override');
    assert.match(onResumeMatch[0], /enterImmersiveMode\(\)/);
    assert.match(onResumeMatch[0], /attachVideoViewsIfNeeded\(\)/);

    const attachHelperMatch = activityJava.match(
      /private void attachVideoViewsIfNeeded\(\)[\s\S]*?\r?\n {4}\}/
    );
    assert.ok(attachHelperMatch, 'missing attachVideoViewsIfNeeded() helper');
    assert.match(attachHelperMatch[0], /!mediaPlayer\.getVLCVout\(\)\.areViewsAttached\(\)/);
    assert.match(
      attachHelperMatch[0],
      /mediaPlayer\.attachViews\(videoLayout,\s*null,\s*true,\s*false\)/
    );
    assert.match(
      attachHelperMatch[0],
      /mediaPlayer\.setVideoScale\(SCALE_OPTIONS\[currentScaleIdx\]\)/
    );
  });

  it('registers and removes IVLCVout.Callback and handles Event.Vout for surface recovery', () => {
    assert.match(activityJava, /mediaPlayer\.getVLCVout\(\)\.addCallback\(voutCallback\)/);
    assert.match(activityJava, /\.getVLCVout\(\)\.removeCallback\(voutCallback\)/);
    assert.match(activityJava, /case MediaPlayer\.Event\.Vout:/);
    assert.match(activityJava, /public void onWindowFocusChanged\(boolean hasFocus\)/);
  });

  it('defers playback start if stream preparation completes while activity is stopped', () => {
    const prepMatch = activityJava.match(
      /private void prepareAndPlayCurrentStream\(boolean pauseAfterFirstFrame\)[\s\S]*?\r?\n {4}\}/
    );
    assert.ok(prepMatch, 'missing prepareAndPlayCurrentStream(boolean)');
    assert.match(prepMatch[0], /if\s*\(!isActivityStarted\)/);
    assert.match(prepMatch[0], /attachVideoViewsIfNeeded\(\)/);
  });

  it('prevents runaway auto-advance on premature LibVLC EndReached events', () => {
    // 1. Must require real forward playback progress (not Vout + 0ms tick) before confirming playback started
    assert.match(activityJava, /long forwardProgressMs = timeMs - firstTimeChangedMs;/);
    assert.match(
      activityJava,
      /boolean confirmedWithVideo = hasActiveVout[\s\S]*?playbackTimeAdvanceCount >= 2[\s\S]*?forwardProgressMs >= 500L;/
    );

    // 2. Must validate genuine playback end (position vs duration + elapsed time) in Event.EndReached
    assert.match(
      activityJava,
      /private static boolean isGenuinePlaybackEndMs\(long posMs, long durMs\)/
    );
    assert.match(
      activityJava,
      /if\s*\(!hasPlaybackStartedForStream[\s\S]*?\|\|\s*!enoughWatchTime[\s\S]*?\|\|\s*!isGenuinePlaybackEndMs\(posMs, durMs\)\)/
    );
    assert.match(
      activityJava,
      /Premature EndReached[\s\S]*?handlePlaybackError\(\);[\s\S]*?return;/
    );

    // 3. Must assign activePlaybackSessionGen AFTER setMedia() and right before play()
    assert.match(
      activityJava,
      /activePlaybackSessionGen = -1L;[\s\S]*?mediaPlayer\.setMedia\(media\);[\s\S]*?activePlaybackSessionGen = \+\+sessionCounter;[\s\S]*?mediaPlayer\.play\(\);/
    );

    // 4. Must immediately clear Vout / TimeChanged / elapsed markers in loadEpisodeInFullscreen
    const loadEpMatch = activityJava.match(
      /private void loadEpisodeInFullscreen\(String rawTargetUrl, boolean saveOutgoingProgress\)[\s\S]*?\r?\n {4}\}/
    );
    assert.ok(loadEpMatch, 'missing loadEpisodeInFullscreen(String, boolean)');
    assert.match(loadEpMatch[0], /hasActiveVout = false;/);
    assert.match(loadEpMatch[0], /firstTimeChangedMs = -1L;/);
    assert.match(loadEpMatch[0], /userSeekedInCurrentStream = false;/);
    assert.match(loadEpMatch[0], /streamPreparedWallMs = 0L;/);
  });

  it('draws the gear, quality, speed and scale screens with PlayerMenuRenderer', () => {
    assert.match(activityJava, /btnQuality\.setOnClickListener\(v -> toggleSettingsMenu\("quality"\)\)/);
    assert.doesNotMatch(activityJava, /"(main|speed|scale|quality)"\.equals\(tab\)/);
    assert.doesNotMatch(activityJava, /addSettingsRow\("(Servidor|Velocidade|Áudio|Escala de Tela)"/);
    assert.match(activityJava, /menuRenderer\.showMain\(/);
    assert.match(activityJava, /menuRenderer\.showQuality\(/);
    assert.match(activityJava, /PlayerMenuPlacement\.compute\(/);
    assert.match(activityJava, /menuRenderer\.applyPlacement\(/);
    assert.match(
      activityJava,
      /public void onConfigurationChanged\(Configuration newConfig\) \{(?:(?!\n {4}\})[\s\S])*refreshOpenSettingsMenu\(\);/
    );
  });

  it('draws the Áudio and the Legendas panels, without tabs, with only the first row fixed', () => {
    assert.match(rendererJava, /void showTracks\(/);
    // Like the web: each bar button opens its own section, titled with its name.
    assert.doesNotMatch(rendererJava, /headerTabs\.setVisibility\(View\.VISIBLE\)/);
    assert.match(
      rendererJava,
      /begin\(audioTab \? "tracks:audio" : "tracks:subs", audioTab \? "Áudio" : "Legendas"/
    );
    assert.match(rendererJava, /"Escolha o áudio \(1 clique\)/);
    assert.match(rendererJava, /"SAÍDA DE ÁUDIO"/);
    assert.match(rendererJava, /"Carregar legenda local \(\.srt \/ \.vtt \/ \.ass\)"/);
    assert.match(rendererJava, /"Combinar filtros"/);
    assert.match(activityJava, /menuUiState\.reset\(\)/);
    assert.match(activityJava, /btnAudio\.setOnClickListener\(v -> toggleSettingsMenu\("tracks:audio"\)\)/);
    assert.match(activityJava, /btnSubtitles\.setOnClickListener\(v -> toggleSettingsMenu\("tracks:subs"\)\)/);
    assert.doesNotMatch(activityJava, /"(servers|subs|audio)"\.equals\(tab\)/);
  });

  it('keeps the bar buttons visible and working under an open menu, like the web in full screen', () => {
    // The menu layer stops above the button row and does not dim the video.
    const overlay = layoutXml.match(/<FrameLayout\s+android:id="@\+id\/vlc_settings_overlay"[^>]*>/)?.[0] ?? '';
    assert.ok(overlay, 'missing vlc_settings_overlay');
    assert.doesNotMatch(overlay, /android:background=/);
    assert.match(rendererJava, /Math\.max\(dp\(PlayerMenuPlacement\.BAR_ROW_DP\)/);
    assert.match(rendererJava, /layerParams\.bottomMargin\s*=/);
    // Each bar button opens its menu, or closes it when it is the one open.
    assert.match(activityJava, /btnSettings\.setOnClickListener\(v -> toggleSettingsMenu\("main"\)\)/);
    assert.match(activityJava, /PlayerBarButtons\.tapClosesMenu\(/);
  });

  it('redraws an open menu through refreshOpenSettingsMenu after a server switch', () => {
    // renderSettingsTab only draws the TV screens now; the gear and the panel would come up empty.
    assert.doesNotMatch(activityJava, /VISIBLE\) \{\s*renderSettingsTab\(settingsTab\);/);
  });

  it('has separate Qualidade, Legendas and Áudio buttons, like the web bar', () => {
    assert.match(layoutXml, /android:id="@\+id\/vlc_btn_subtitles"[\s\S]*?android:contentDescription="Legendas"/);
    assert.match(layoutXml, /android:id="@\+id\/vlc_btn_audio"[\s\S]*?android:contentDescription="Áudio"/);
    assert.match(layoutXml, /@drawable\/ic_player_subtitle_lines/);
    assert.match(layoutXml, /@drawable\/ic_player_languages/);
    assert.doesNotMatch(layoutXml, /vlc_btn_tracks/);
    // Which buttons fit, and so which cards the gear lists, is decided by measuring each level.
    assert.match(activityJava, /PlayerBarButtons\.widestThatFits\(/);
    // The short audio label comes from the menu model, like the web's activeAudioBarLabel.
    assert.match(activityJava, /private void updateBarButtons\(PlayerMenuSnapshot snapshot\)/);
    assert.match(activityJava, /PlayerMenuComposer\.barLabel\(menuModelToDraw\(\), /);
    assert.match(activityJava, /btnAudio\.setTooltipText\(PlayerMenuComposer\.barTooltip\(audioLabel\)\)/);
  });

  it('looks for another server by itself when the server picked in the menu fails', () => {
    // The picked server's page can fail (an HTTP 403 that the next request does not get): it is
    // tried once more after half a second, then marked as failed and replaced like a failure
    // during playback, preferring the picked server's audio. The error shows only with none left.
    const failed =
      activityJava.match(/private void failManualSwitch\([\s\S]*?\n {4}\}/)?.[0] ?? '';
    assert.ok(failed, 'missing failManualSwitch');
    assert.match(activityJava, /MANUAL_SWITCH_RETRY_MS = 500L/);
    assert.match(activityJava, /resolveManualSwitch\(opt, gen, resumePos, false\)/);
    assert.match(failed, /failedServerNumes\.add\(opt\.nume\)/);
    assert.match(failed, /" indisponível agora\. Procurando outro servidor\."/);
    assert.match(
      failed,
      /triggerBestServerFailover\(remaining, resumePos, inferServerOptionAudioTag\(opt\)\)/
    );
    assert.match(failed, /if \(!remaining\.isEmpty\(\)\) \{[\s\S]*?return;\s*\}\s*clearMenuPendingSelection\(\);/);
    assert.match(
      activityJava,
      /private void triggerBestServerFailover\(\s*List<TopAnimesEpisodeResolver\.ServerOption> candidates,\s*long resumePositionMs,\s*String preferredAudioTag\s*\)/
    );
  });

  it('publishes the menu state again when JavaScript sends servers, even with none new', () => {
    // JavaScript may have learned more about servers it had already sent (audio, torrents):
    // a fresh state, not deduped, makes it build the menus again with that.
    const body = activityJava.match(/private void mergeExternalServerOptionsOnUi\([\s\S]*?\n {4}\}/)?.[0] ?? '';
    assert.match(body, /onServerOptionsUpdated\(\);\s*\}\s*[\s\S]*lastPublishedMenuState = "";\s*requestMenuStatePublish\(\);\s*\}$/);
  });

  it('reads LibVLC tracks for the menus only while the player is not stopping', () => {
    // The async stop holds LibVLC's input lock: a track read on the UI thread would wait for it.
    const snapshot = activityJava.match(/private PlayerMenuSnapshot buildMenuSnapshot\(\)[\s\S]*?\n {4}\}/)?.[0] ?? '';
    assert.match(snapshot, /hasPlaybackStartedForStream && mediaPlayer != null && !isStoppingOrDetaching/);
    const pending = activityJava.match(/private void applyMenuPendingSelection\([\s\S]*?\n {4}\}/)?.[0] ?? '';
    assert.match(pending, /if \(isStoppingOrDetaching\) return;/);
  });

  it('shows that the menu scrolls, as the web hint "Role para ver mais" does', () => {
    const scroll = layoutXml.match(/<ScrollView\s+android:id="@\+id\/vlc_settings_scroll"[^>]*>/)?.[0] ?? '';
    assert.ok(scroll, 'missing vlc_settings_scroll');
    assert.doesNotMatch(scroll, /android:scrollbars="none"/);
    assert.doesNotMatch(scroll, /android:requiresFadingEdge=/);
    // The scroll bar stays on screen in every menu, a little brighter than before.
    assert.match(scroll, /android:fadeScrollbars="false"/);
    assert.match(scrollbarXml, /android:color="#66FFFFFF"/);
    // No bottom scroll-hint banner covering cards; pinned header keeps Ativo + filters fixed above the scroll list.
    assert.doesNotMatch(layoutXml, /vlc_settings_scroll_hint/);
    assert.match(layoutXml, /android:id="@\+id\/vlc_settings_pinned_top"/);
    assert.match(layoutXml, /com\.topanimes\.player\.PlayerMenuCardLayout/);
    assert.match(rendererJava, /addPinnedSection\(active\)/);
    assert.match(rendererJava, /addPinnedSection\(toolbar\)/);
    // Each bar button turns orange only while its own menu is open, like the web's.
    assert.match(activityJava, /private void paintBarHighlights\(\)/);
    assert.match(activityJava, /"quality"\.equals\(settingsTab\)/);
  });

  it('keeps the Filtrar buttons and, with nothing to filter, shows why in their list, like the web', () => {
    const draw = (name: string) =>
      rendererJava.match(new RegExp(`private void ${name}\\([\\s\\S]*?\\n {4}\\}`))?.[0] ?? '';
    assert.match(draw('drawAudioTab'), /nothingToFilterMenu\(audio\.nothingToFilter\)/);
    assert.match(draw('drawSubtitleTab'), /nothingToFilterMenu\(subs\.nothingToFilter\)/);
  });

  it('keeps the menu open after a choice: the X, a tap outside or an action closes it', () => {
    const body = (name: string) =>
      activityJava.match(new RegExp(`public void ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n {4}\\}`))?.[0] ?? '';
    for (const choice of [
      'selectStream',
      'selectSpeed',
      'selectScale',
      'selectServer',
      'selectServerWithAudio',
      'selectAudioTrack',
      'selectSubtitleTrack',
      'selectAudioOutput',
      'pickLocalSubtitle',
    ]) {
      assert.ok(body(choice), `missing ${choice}`);
      assert.doesNotMatch(body(choice), /closeSettingsMenu\(\)/, choice);
    }
    // The open list shows the new choice checked.
    assert.match(body('selectStream'), /refreshOpenSettingsMenu\(\);/);
    assert.match(body('selectSpeed'), /refreshOpenSettingsMenu\(\);/);
    // A tap on the video around the menu closes it, and so does its X.
    assert.match(activityJava, /settingsOverlay\.setOnClickListener\(v -> closeSettingsMenu\(\)\);/);
    assert.match(body('closeMenu'), /closeSettingsMenu\(\);/);
    // Going back to the start is an action, not a setting: it still closes the menu.
    assert.match(body('restartFromBeginning'), /closeSettingsMenu\(\);/);
  });

  it('keeps the bar on screen while a menu or the episode list is open, like the web', () => {
    const body = (name: string) =>
      activityJava.match(new RegExp(`private void ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n {4}\\}`))?.[0] ?? '';
    // The auto-hide skips an open menu, so the menu is open before the controls are shown:
    // otherwise, with the video playing, the bar vanished 3 s later under the open menu.
    assert.match(
      body('scheduleControlsAutoHide'),
      /settingsOverlay\.getVisibility\(\) == View\.VISIBLE \|\| episodesOverlay\.getVisibility\(\) == View\.VISIBLE/,
    );
    for (const [opener, overlay] of [
      ['openSettingsMenu', 'settingsOverlay'],
      ['openEpisodesDrawer', 'episodesOverlay'],
    ]) {
      const code = body(opener);
      const opened = code.indexOf(`${overlay}.setVisibility(View.VISIBLE)`);
      const shown = code.indexOf('setControlsVisible(true)');
      assert.ok(opened >= 0 && shown >= 0, `missing ${opener}`);
      assert.ok(opened < shown, `${opener} shows the controls before opening ${overlay}`);
    }
  });

  it('keeps the scroll bar beside the list, never over its cards, like the web', () => {
    const scroll = layoutXml.match(/<ScrollView\s+android:id="@\+id\/vlc_settings_scroll"[^>]*>/)?.[0] ?? '';
    // The bar is drawn at the list's edge, over its end padding, not over the content.
    assert.match(scroll, /android:scrollbarStyle="outsideOverlay"/);
    // That padding is there only while the list scrolls (a list that fits keeps its width).
    assert.match(rendererJava, /PlayerMenuPlacement\.scrollBarGutterDp\(overflows\)/);
    assert.match(rendererJava, /scroll\.setPaddingRelative\(/);
  });

  it('offers the simple-menu switch only in debuggable builds', () => {
    assert.match(activityJava, /FLAG_DEBUGGABLE[\s\S]{0,400}ignoreMenuModelForDebug/);
    assert.match(gradle, /applicationIdSuffix "\.debug"/);
    // With the switch on, every menu draws the simple version: nothing reads the model directly.
    assert.doesNotMatch(activityJava, /PlayerMenuComposer\.\w+\(menuModel\b/);
    assert.match(activityJava, /return ignoreMenuModelForDebug \? null : menuModel;/);
  });

  it('labels subtitle/audio tracks with language instead of raw LibVLC "Track N"', () => {
    // Every external subtitle goes through attachSubtitleSlave so its label is remembered.
    const rawAddSlaveCalls = activityJava.match(/mediaPlayer\.addSlave\(/g) ?? [];
    assert.equal(rawAddSlaveCalls.length, 1, 'only attachSubtitleSlave may call mediaPlayer.addSlave');
    assert.match(
      activityJava,
      /private void attachSubtitleSlave\(Uri uri, boolean select, String label\)[\s\S]*?pendingSlaveSubtitleLabels\.addLast/
    );
    // ESAdded binds the next pending label to the new Text ES id.
    assert.match(
      activityJava,
      /case MediaPlayer\.Event\.ESAdded:[\s\S]*?IMedia\.Track\.Type\.Text[\s\S]*?slaveSubtitleLabelsById\.put\(esId, label\)/
    );
    // The menus' snapshot uses the language-aware label builder.
    assert.match(activityJava, /buildTrackLabels\(spuTracks, false, mediaTracks\)/);
    assert.match(activityJava, /buildTrackLabels\(audioTracks, true, mediaTracks\)/);
    assert.match(activityJava, /idioma não informado/);
    assert.doesNotMatch(activityJava, /formatSubtitleTrackName|formatAudioTrackName/);
  });
});

describe('Android TopAnimesEpisodeResolver & LocalProxyPlugin improvements', () => {
  const resolverJavaPath = resolve(
    ROOT,
    'android/app/src/main/java/com/topanimes/player/TopAnimesEpisodeResolver.java'
  );
  const proxyJavaPath = resolve(
    ROOT,
    'android/app/src/main/java/com/topanimes/player/LocalProxyPlugin.java'
  );
  const resolverJava = readFileSync(resolverJavaPath, 'utf8');
  const proxyJava = readFileSync(proxyJavaPath, 'utf8');

  it('parses JW Player sources & tracks in TopAnimesEpisodeResolver so KojimaCDN 1080p short-circuits', () => {
    assert.match(resolverJava, /Pattern\.compile\("sources\\\\s\*:\\\\s\*\(\\\\\[[\s\S]*?parseLooseJsArray/);
    assert.match(resolverJava, /Pattern\.compile\("tracks\\\\s\*:\\\\s\*\(\\\\\[[\s\S]*?parseLooseJsArray/);
    assert.match(resolverJava, /private static JSONArray parseLooseJsArray\(String raw\)/);
  });

  it('hydrates missing player iframes via doo_player_ajax / wp-json and filters new ad domains', () => {
    assert.match(resolverJava, /hydrateMissingDooPlayerSources\(html,\s*episodeUrl,\s*sourceMap\)/);
    assert.match(resolverJava, /action=doo_player_ajax&post=/);
    assert.match(resolverJava, /private static String postFormText\(/);
    assert.match(resolverJava, /metilinksemvoce\|viewanalitycs\|agl004\|videoad\|autotop\|canalfutebol/);
    assert.match(resolverJava, /private static String formatServerLabel\(String raw, String fallback\)/);
  });

  it('supports HTTP POST in LocalProxyPlugin.fetchPage for native DooPlay AJAX requests', () => {
    assert.match(proxyJava, /String rawMethod = call\.getString\("method",\s*"GET"\)/);
    assert.match(proxyJava, /String requestBody = call\.getString\("body",\s*null\)/);
    assert.match(proxyJava, /conn\.setDoOutput\(true\)/);
  });

  it('supports Hinata Soul episode, embed, and series episode resolution in TopAnimesEpisodeResolver', () => {
    assert.match(resolverJava, /public static boolean isHinataSoulUrl\(String rawUrl\)/);
    assert.match(resolverJava, /private static ResolvedEpisodeData resolveHinataSoulEpisode\(/);
    assert.match(resolverJava, /private static ResolvedEmbedData resolveHinataSoulEmbed\(/);
    assert.match(resolverJava, /private static List<EpisodeLink> fetchHinataSoulSeriesEpisodes\(/);
    assert.match(resolverJava, /ads\.animeyabu\.net\/adblock2\.php/);
  });

  it('keeps the centered Android play button unobstructed in AnimePlayer and VlcPlayerActivity', () => {
    const animePlayerTsx = readFileSync(
      resolve(ROOT, 'src/components/AnimePlayer.tsx'),
      'utf8'
    );
    const headerTsx = readFileSync(resolve(ROOT, 'src/components/Header.tsx'), 'utf8');
    const vlcLayoutXml = readFileSync(
      resolve(ROOT, 'android/app/src/main/res/layout/activity_vlc_player.xml'),
      'utf8'
    );
    const activityJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'),
      'utf8'
    );

    // Center Play button sits above the bottom HUD (z-[35] when menus are closed) with touch-manipulation
    assert.match(
      animePlayerTsx,
      /aria-label="Reproduzir episódio"[\s\S]*?touch-manipulation[\s\S]*?menuOpen \|\| episodesOpen \? 'z-20' : 'z-\[35\]'/
    );
    // Outer bottom HUD gradient must be pointer-events-none so it never swallows taps over the center play button on mobile
    assert.match(
      animePlayerTsx,
      /pointer-events-none absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t/
    );
    // Synchronous launch guard prevents duplicate native activity launches on rapid taps
    assert.match(animePlayerTsx, /nativeLaunchingRef\.current/);

    // Native fullscreen layout places vlc_btn_play_center after vlc_bottom_bar so it always stays on top
    const bottomBarIdx = vlcLayoutXml.indexOf('android:id="@+id/vlc_bottom_bar"');
    const centerBtnIdx = vlcLayoutXml.indexOf('android:id="@+id/vlc_btn_play_center"');
    assert.ok(bottomBarIdx > 0 && centerBtnIdx > bottomBarIdx, 'vlc_btn_play_center must follow vlc_bottom_bar');

    // Native togglePlayPause cancels stale single-tap HUD toggles and updates icons immediately
    const toggleMatch = activityJava.match(/private void togglePlayPause\(\)[\s\S]*?\r?\n {4}\}/);
    assert.ok(toggleMatch, 'missing togglePlayPause()');
    assert.match(toggleMatch[0], /uiHandler\.removeCallbacks\(singleTapRunnable\)/);
    assert.match(toggleMatch[0], /mediaPlayer\.play\(\);[\s\S]*?updatePlayPauseIcons\(true\)/);

    // Header brand subtitle only shows Animes (no Séries / Filmes)
    assert.doesNotMatch(headerTsx, /Animes\s*·\s*Séries\s*·\s*Filmes/);
  });

  it('pauses on headphone unplug/disconnect and owns Android MediaSession + media keys so external VLC is not triggered', () => {
    const activityJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'),
      'utf8'
    );
    const animeDetailTsx = readFileSync(
      resolve(ROOT, 'src/components/AnimeDetailView.tsx'),
      'utf8'
    );

    // Becoming noisy receiver for wired/Bluetooth disconnect
    assert.match(activityJava, /AudioManager\.ACTION_AUDIO_BECOMING_NOISY/);
    assert.match(activityJava, /Context\.RECEIVER_NOT_EXPORTED/);
    assert.match(activityJava, /registerBecomingNoisyReceiver\(\)/);
    assert.match(activityJava, /unregisterBecomingNoisyReceiver\(\)/);

    // Active MediaSession + PlaybackState so Bluetooth earbud play/pause does not wake external VLC
    assert.match(activityJava, /private void setupMediaSession\(\)/);
    assert.match(activityJava, /new MediaSession\(this,\s*TAG\)/);
    assert.match(activityJava, /mediaSession\.setPlaybackState\(playbackState\)/);
    assert.match(activityJava, /mediaSession\.setActive\(true\)/);
    assert.match(activityJava, /private void releaseMediaSession\(\)/);

    // Media key consumption in onKeyDown + onKeyUp
    assert.match(activityJava, /public boolean onKeyDown\(int keyCode,\s*KeyEvent event\)/);
    assert.match(activityJava, /public boolean onKeyUp\(int keyCode,\s*KeyEvent event\)/);
    assert.match(activityJava, /KeyEvent\.KEYCODE_MEDIA_PLAY/);
    assert.match(activityJava, /KeyEvent\.KEYCODE_MEDIA_PAUSE/);
    assert.match(activityJava, /KeyEvent\.KEYCODE_HEADSETHOOK/);

    // Episode list shows "Parou em" below the title (Option 2 layout) instead of crowding the title row
    assert.match(
      animeDetailTsx,
      /data-episode-title="true"[\s\S]*?font-medium text-\[#fb923c\][\s\S]*?Parou em \{formatPlaybackTimestamp\(resumeSec\)\}/
    );
  });

  it('configures Anisync brand name and sole standard launcher icon in AndroidManifest', () => {
    const manifestXml = readFileSync(
      resolve(ROOT, 'android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    const stringsXml = readFileSync(
      resolve(ROOT, 'android/app/src/main/res/values/strings.xml'),
      'utf8'
    );
    const bgColorsXml = readFileSync(
      resolve(ROOT, 'android/app/src/main/res/values/ic_launcher_background.xml'),
      'utf8'
    );

    assert.match(stringsXml, /<string name="app_name">Anisync<\/string>/);
    assert.match(stringsXml, /<string name="title_activity_main">Anisync<\/string>/);
    assert.match(
      manifestXml,
      /<activity[\s\S]*?android:name="\.MainActivity"[\s\S]*?android\.intent\.category\.LAUNCHER/
    );
    assert.doesNotMatch(manifestXml, /<activity-alias/);
    assert.match(bgColorsXml, /<color name="ic_launcher_background">#0e1115<\/color>/);
    assert.ok(existsSync(resolve(ROOT, 'public/pwa-192x192.png')));
    assert.ok(existsSync(resolve(ROOT, 'public/pwa-512x512.png')));
    assert.ok(
      existsSync(
        resolve(ROOT, 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png')
      )
    );
  });

  it('keeps VlcPlayerActivity alive across screen-off/launcher reopen and persists pending watch session', () => {
    const manifestXml = readFileSync(
      resolve(ROOT, 'android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    const activityJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'),
      'utf8'
    );
    const pluginJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/NativeVlcPlayerPlugin.java'),
      'utf8'
    );
    const resolverJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/TopAnimesEpisodeResolver.java'),
      'utf8'
    );

    // MainActivity must use singleTop (never singleTask) so tapping the launcher icon after
    // screen-off does not perform CLEAR_TOP and destroy VlcPlayerActivity
    assert.match(manifestXml, /android:name="\.MainActivity"[\s\S]*?android:launchMode="singleTop"/);
    assert.doesNotMatch(manifestXml, /android:launchMode="singleTask"/);

    // Active seek guard prevents pre-seek 0:00 TimeChanged events from resetting lastKnownPositionMs
    assert.match(activityJava, /activeSeekTargetMs\s*=\s*target/);
    assert.match(activityJava, /long\s+targetBeforeApply\s*=\s*pendingSeekMs/);
    assert.match(activityJava, /waitingForSeekCompletion/);

    // Full state and pending session are persisted in onPause/onStop/onSaveInstanceState
    assert.match(activityJava, /PREF_PENDING_SESSION_JSON/);
    assert.match(activityJava, /persistPendingSessionPref\(/);
    assert.match(activityJava, /consumePendingSessionJson\(/);
    assert.match(activityJava, /restoreFromSavedInstanceState\(savedInstanceState\)/);
    assert.match(pluginJava, /public void consumePendingSession\(PluginCall call\)/);
    assert.match(pluginJava, /VlcPlayerActivity\.consumePendingSessionJson\(getContext\(\)\)/);

    // Fullscreen episode switching supports both TopAnimes and Hinata Soul URLs
    assert.match(resolverJava, /public static String normalizeSupportedEpisodeUrl\(String rawUrl\)/);
    assert.match(
      activityJava,
      /TopAnimesEpisodeResolver\.normalizeSupportedEpisodeUrl\(rawTargetUrl\)/
    );
  });

  it('syncs late-arriving secondary servers live into VlcPlayerActivity and triggers failover on playback error', () => {
    const activityJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'),
      'utf8'
    );
    const pluginJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/NativeVlcPlayerPlugin.java'),
      'utf8'
    );
    const playerTsx = readFileSync(resolve(ROOT, 'src/components/AnimePlayer.tsx'), 'utf8');
    const appTsx = readFileSync(resolve(ROOT, 'src/App.tsx'), 'utf8');

    // Native plugin exposes updateServerOptions and emits episodeChanged
    assert.match(pluginJava, /public void updateServerOptions\(PluginCall call\)/);
    assert.match(pluginJava, /VlcPlayerActivity\.mergeExternalServerOptions\(/);
    assert.match(pluginJava, /static void notifyEpisodeChanged\(/);
    assert.match(pluginJava, /plugin\.notifyListeners\("episodeChanged",\s*data\)/);

    // VlcPlayerActivity tracks active instance, merges options safely on UI thread, refreshes settings sheet,
    // and auto-fails over if playback had already failed
    assert.match(activityJava, /activeInstance\s*=\s*new WeakReference<>\(this\)/);
    assert.match(activityJava, /public static boolean mergeExternalServerOptions\(/);
    assert.match(activityJava, /private void mergeExternalServerOptionsOnUi\(/);
    assert.match(activityJava, /if\s*\(playbackFailed\s*&&\s*!loadingEpisode\)/);
    assert.match(activityJava, /NativeVlcPlayerPlugin\.notifyEpisodeChanged\(/);

    // Web/React layer pushes updated playerOptions and resolves secondary providers on fullscreen episode change
    assert.match(playerTsx, /updateNativeVlcServerOptions\(episodeUrl,\s*playerOptions\)/);
    assert.match(appTsx, /updateNativeVlcServerOptions\(ep\.url,\s*extraOpts\)/);
    assert.match(appTsx, /addNativeVlcEpisodeChangedListener\(/);
  });

  it('knows which episode the native player went to, also when it is a special', () => {
    const coleus = {
      episodeUrl: 'https://topanimes.org/episodio/tensei-shitara-slime-datta-ken-coleus-no-yume-ova-2/',
      title: 'Coleus no Yume — OVA 2',
    };
    // As the page of the anime has it
    assert.deepEqual(placeOfNativeEpisode(coleus, { seasonNumber: 0, episodeNumber: 11 }), { seasonNumber: 0, episodeNumber: 11 });
    assert.deepEqual(placeOfNativeEpisode(coleus, null), { seasonNumber: 0, episodeNumber: 2 });
    assert.deepEqual(placeOfNativeEpisode({ episodeUrl: 'https://www.hinatasoul.com/videos/1', title: 'Especial 3 — Um dia' }, null), {
      seasonNumber: 0,
      episodeNumber: 3,
    });
    assert.deepEqual(placeOfNativeEpisode({ episodeUrl: 'https://www.hinatasoul.com/videos/1', title: 'Naruto ep 7' }, null), {
      seasonNumber: 1,
      episodeNumber: 7,
    });
    assert.deepEqual(placeOfNativeEpisode({ episodeUrl: 'https://topanimes.org/episodio/dr-stone-2x05/' }, undefined), {
      seasonNumber: 2,
      episodeNumber: 5,
    });
    const appTsx = readFileSync(resolve(ROOT, 'src/App.tsx'), 'utf8');
    assert.match(appTsx, /episodeUrl: targetUrl,\s*\.\.\.placeOfNativeEpisode\(event,/);
  });

  it('prevents Android UI freezes and ANRs on OdaCDN/HLS by offloading LibVLC stop/release and aborting proxy sessions immediately', () => {
    const activityJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'),
      'utf8'
    );
    const proxyJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/LocalProxyPlugin.java'),
      'utf8'
    );

    // VlcPlayerActivity serializes LibVLC stop/release on a dedicated background executor instead of Main UI thread
    assert.match(activityJava, /private final ExecutorService vlcControlExecutor = Executors\.newSingleThreadExecutor\(/);
    assert.match(activityJava, /private void stopMediaPlayerAsync\(boolean cancelProxySession, final Runnable onStoppedUi\)/);
    assert.match(activityJava, /private void cancelActiveProxySession\(\)/);
    assert.match(activityJava, /LocalProxyPlugin\.cancelStreamSession\(prevSid\)/);
    assert.match(activityJava, /pendingAsyncStops\.get\(\) <= 0/);

    // onDestroy() must also stop/release LibVLC off the UI thread
    const onDestroyMatch = activityJava.match(/protected void onDestroy\(\)[\s\S]*?\r?\n {4}\}/);
    assert.ok(onDestroyMatch, 'missing onDestroy()');
    assert.match(onDestroyMatch[0], /vlcControlExecutor\.execute\(/);
    assert.doesNotMatch(
      onDestroyMatch[0],
      /mediaPlayer\.stop\(\)|mediaPlayer\.release\(\)/,
      'onDestroy() must not call synchronous mediaPlayer.stop()/release() on the main UI thread'
    );

    // shouldSkipDirectFallbackForUrl covers disguised PNG-TS / anti-bot CDN hosts
    assert.match(activityJava, /lower\.contains\("b-cdn\.net"\)/);
    assert.match(activityJava, /lower\.contains\("qooglecdn\.com"\)/);
    assert.match(activityJava, /lower\.contains\("\/antivirus"\)/);

    // LocalProxyPlugin supports instant session cancellation, fast 4KB TS unmask probe, and bounded HLS timeouts
    assert.match(proxyJava, /public static void cancelStreamSession\(long sessionId\)/);
    assert.match(proxyJava, /activeProxyConnectionsBySession/);
    assert.match(proxyJava, /cancelledProxySessions/);
    assert.match(proxyJava, /TS_FAST_PROBE_BUFFER_SIZE\s*=\s*4096/);
    assert.match(proxyJava, /HLS_SEGMENT_CONNECT_TIMEOUT_MS\s*=\s*8000/);
    assert.match(proxyJava, /HLS_SEGMENT_READ_TIMEOUT_MS\s*=\s*12000/);
  });

  it('clears Android VLC SharedPreferences and live AnimePlayer resume state when history or pending episodes are removed', () => {
    const activityJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/VlcPlayerActivity.java'),
      'utf8'
    );
    const pluginJava = readFileSync(
      resolve(ROOT, 'android/app/src/main/java/com/topanimes/player/NativeVlcPlayerPlugin.java'),
      'utf8'
    );
    const bridgeTs = readFileSync(resolve(ROOT, 'src/lib/nativeVlcPlayer.ts'), 'utf8');
    const storageTs = readFileSync(resolve(ROOT, 'src/lib/storage.ts'), 'utf8');
    const playerTsx = readFileSync(resolve(ROOT, 'src/components/AnimePlayer.tsx'), 'utf8');
    const workspaceTsx = readFileSync(resolve(ROOT, 'src/components/EpisodeWorkspace.tsx'), 'utf8');

    assert.match(
      activityJava,
      /public static void clearEpisodeProgressPrefs\(Context ctx,\s*boolean clearAll,\s*List<String> urls\)/
    );
    assert.match(activityJava, /\.remove\(PREF_EPISODE_PROGRESS_JSON\)/);
    assert.match(activityJava, /\.remove\(PREF_PENDING_SESSION_JSON\)/);
    assert.match(pluginJava, /public void clearEpisodeProgress\(PluginCall call\)/);
    assert.match(pluginJava, /VlcPlayerActivity\.clearEpisodeProgressPrefs\(/);
    assert.match(bridgeTs, /export async function clearNativeVlcEpisodeProgress\(/);
    assert.match(storageTs, /clearNativeVlcEpisodeProgress\(\{\s*clearAll:\s*true\s*\}\)/);
    assert.match(storageTs, /export function subscribeEpisodeProgressCleared\(/);
    assert.match(playerTsx, /subscribeEpisodeProgressCleared\(/);
    assert.match(playerTsx, /forceStartPosition:\s*explicitStart \|\| targetStartMs < 2000/);
    assert.match(workspaceTsx, /subscribeEpisodeProgressCleared\(/);
  });
});

describe('withUncensoredServerLabels', () => {
  it('adds "Sem censura" to the label of the uncensored server only, for the native player menu', () => {
    const base = { embedUrl: 'https://x/e', providerKind: 'kojima' as const };
    const out = withUncensoredServerLabels([
      { ...base, nume: '1', label: 'TopAnimes [LEG] · KojimaCDN', uncensored: true },
      { ...base, nume: '2', label: 'Hinata Soul [LEG] · Full HD' },
      { ...base, nume: '3', label: 'Outro · Sem Censura', uncensored: true },
    ]);
    assert.deepEqual(
      out.map((o) => o.label),
      ['TopAnimes [LEG] · KojimaCDN · Sem censura', 'Hinata Soul [LEG] · Full HD', 'Outro · Sem Censura']
    );
  });
});

describe('withVisitedEpisodeArtwork', () => {
  const ep9 = 'https://topanimes.net/episodio/romelia-war-chronicle-episodio-9/';
  const ep10 = 'https://topanimes.net/episodio/romelia-war-chronicle-episodio-10/';
  const ep11 = 'https://topanimes.net/episodio/romelia-war-chronicle-episodio-11/';
  const ep9Image = 'https://img.example/romelia/ep9.jpg';
  const episode = (n: number, url: string, extra: Partial<AnimeEpisodeLink> = {}): AnimeEpisodeLink => ({
    numberLabel: `Episódio ${n}`,
    episodeNumber: n,
    title: `Romelia War Chronicle — Episódio ${n}`,
    url,
    ...extra,
  });
  // O player nativo grava a imagem com que foi aberto em todos os episódios assistidos nele.
  const nativeResult = {
    action: 'closed' as const,
    episodeUrl: ep11,
    positionMs: 0,
    durationMs: 0,
    streamIndex: 0,
    visitedEpisodes: [
      { url: ep9, title: 'Episódio 9', poster: ep9Image, completed: true },
      { url: ep10, title: 'Episódio 10', poster: ep9Image, completed: true },
      { url: ep11, title: 'Episódio 11', poster: ep9Image, positionMs: 60000 },
    ],
  };

  it('gives each episode watched after the next-episode button its own image, never the image of the episode the player opened with', () => {
    const out = withVisitedEpisodeArtwork(nativeResult, {
      episodeUrl: ep9,
      episodes: [
        episode(9, ep9, { thumb: ep9Image }),
        episode(10, ep10, { thumb: 'https://img.example/romelia/ep10.jpg' }),
        episode(11, ep11, { fallbackThumb: 'https://img.example/romelia/ep11-provider.jpg' }),
      ],
      seriesArtwork: 'https://img.example/romelia/series-backdrop.jpg',
    });
    assert.deepEqual(
      out.visitedEpisodes?.map((v) => v.poster),
      [ep9Image, 'https://img.example/romelia/ep10.jpg', 'https://img.example/romelia/ep11-provider.jpg']
    );
    assert.equal(out.episodeUrl, ep11);
    assert.equal(out.visitedEpisodes?.[1].completed, true);
  });

  it('uses the series image when the episode has no image of its own', () => {
    const out = withVisitedEpisodeArtwork(nativeResult, {
      episodeUrl: ep9,
      episodes: [episode(9, ep9), episode(10, ep10)],
      seriesArtwork: 'https://img.example/romelia/series-backdrop.jpg',
    });
    assert.deepEqual(out.visitedEpisodes?.map((v) => v.poster), [
      ep9Image,
      'https://img.example/romelia/series-backdrop.jpg',
      'https://img.example/romelia/series-backdrop.jpg',
    ]);
  });

  it('leaves the image empty, instead of repeating the image of another episode, when nothing else is known', () => {
    const out = withVisitedEpisodeArtwork(nativeResult, { episodeUrl: ep9 });
    assert.deepEqual(out.visitedEpisodes?.map((v) => v.poster), [ep9Image, '', '']);
  });

  it('keeps the result as it came when the episode the player opened with is unknown', () => {
    assert.equal(withVisitedEpisodeArtwork(nativeResult, { episodeUrl: undefined }), nativeResult);
    const withoutVisited = { ...nativeResult, visitedEpisodes: undefined };
    assert.equal(withVisitedEpisodeArtwork(withoutVisited, { episodeUrl: ep9 }), withoutVisited);
  });
});
