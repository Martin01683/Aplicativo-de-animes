import assert from 'node:assert/strict';
import { test } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_UPDATE_INTERVAL_OPTIONS,
  DEFAULT_APP_SETTINGS,
  EPISODE_CHECK_INTERVAL_OPTIONS,
  formatRelativeTimestamp,
  getEpisodeCheckIntervalMs,
  sanitizeAppSettings,
  shouldRunScheduledAppUpdateCheck,
} from './settings';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '../..');

test('sanitizeAppSettings falls back cleanly on invalid or partial input', () => {
  assert.equal(DEFAULT_APP_SETTINGS.episodeCheckIntervalMinutes, 15);
  assert.deepEqual(sanitizeAppSettings(null), DEFAULT_APP_SETTINGS);
  assert.deepEqual(sanitizeAppSettings([]), DEFAULT_APP_SETTINGS);
  assert.deepEqual(
    sanitizeAppSettings({
      episodeCheckIntervalMinutes: 999,
      appUpdateIntervalHours: 999,
      defaultSection: 'invalid',
      defaultAudioFilter: 'BAD',
      skipIntroSeconds: 42,
      notifyNewEpisodes: false,
      autoDownloadAppUpdates: true,
      videoScale: 'invalid-scale',
    }),
    {
      ...DEFAULT_APP_SETTINGS,
      notifyNewEpisodes: false,
      autoDownloadAppUpdates: true,
    }
  );
});

test('sanitizeAppSettings preserves valid user values and migrates legacy removed notification options safely', () => {
  const result = sanitizeAppSettings({
    episodeCheckIntervalMinutes: 15,
    checkEpisodesOnStartup: false,
    notifyNewEpisodes: false,
    showInAppEpisodeToasts: false,
    notificationSound: true,
    quietHoursEnabled: true,
    quietHoursStart: 22,
    quietHoursEnd: 7,
    notifyAudioFilter: 'LEG',
    autoCheckAppUpdates: true,
    checkAppUpdatesOnStartup: false,
    appUpdateIntervalHours: 6,
    autoDownloadAppUpdates: true,
    defaultSection: 'library',
    defaultAudioFilter: 'DUB',
    calendarLayout: 'timeline',
    calendarDubLanguage: 'en',
    skipIntroSeconds: 90,
    autoPlayNextEpisode: true,
    videoScale: 'fill',
  });

  assert.equal(result.episodeCheckIntervalMinutes, 15);
  assert.equal(result.checkEpisodesOnStartup, false);
  assert.equal(result.notifyNewEpisodes, false);
  assert.equal(result.showInAppEpisodeToasts, false);
  // Removed options always migrate cleanly to disabled so users aren't stuck with hidden toggles
  assert.equal(result.notificationSound, false);
  assert.equal(result.quietHoursEnabled, false);
  assert.equal(result.quietHoursStart, 22);
  assert.equal(result.quietHoursEnd, 7);
  assert.equal(result.notifyAudioFilter, 'LEG');
  assert.equal(result.checkAppUpdatesOnStartup, false);
  assert.equal(result.appUpdateIntervalHours, 6);
  assert.equal(result.autoDownloadAppUpdates, true);
  assert.equal(result.defaultSection, 'library');
  assert.equal(result.defaultAudioFilter, 'DUB');
  assert.equal(result.calendarLayout, 'timeline');
  assert.equal(sanitizeAppSettings({ calendarLayout: 'invalid' }).calendarLayout, 'grid');
  assert.equal(result.calendarDubLanguage, 'en');
  assert.equal(DEFAULT_APP_SETTINGS.calendarDubLanguage, 'pt-br');
  assert.equal(sanitizeAppSettings({ calendarDubLanguage: 'jp' }).calendarDubLanguage, 'pt-br');
  assert.equal(sanitizeAppSettings({}).calendarDubLanguage, 'pt-br');
  assert.equal(result.skipIntroSeconds, 90);
  assert.equal(result.autoPlayNextEpisode, true);
  assert.equal(result.videoScale, 'fill');
  assert.equal(DEFAULT_APP_SETTINGS.maxConcurrentDownloads, 1);
  assert.equal(sanitizeAppSettings({ maxConcurrentDownloads: 3 }).maxConcurrentDownloads, 3);
  assert.equal(sanitizeAppSettings({ maxConcurrentDownloads: 0 }).maxConcurrentDownloads, 1);
  assert.equal(sanitizeAppSettings({ maxConcurrentDownloads: 99 }).maxConcurrentDownloads, 5);
  assert.equal(sanitizeAppSettings({ maxConcurrentDownloads: 'bad' }).maxConcurrentDownloads, 1);

  // Legacy 1 min and 5 min intervals migrate safely to 15 min
  assert.equal(sanitizeAppSettings({ episodeCheckIntervalMinutes: 1 }).episodeCheckIntervalMinutes, 15);
  assert.equal(sanitizeAppSettings({ episodeCheckIntervalMinutes: 5 }).episodeCheckIntervalMinutes, 15);
  assert.deepEqual(
    EPISODE_CHECK_INTERVAL_OPTIONS.map((opt) => opt.value),
    [15, 30, 60, 0]
  );

  // Invalid quiet hours and audio filter fall back cleanly
  const badNotificationOpts = sanitizeAppSettings({
    quietHoursStart: 99,
    quietHoursEnd: -3,
    notifyAudioFilter: 'INVALID',
  });
  assert.equal(badNotificationOpts.quietHoursStart, DEFAULT_APP_SETTINGS.quietHoursStart);
  assert.equal(badNotificationOpts.quietHoursEnd, DEFAULT_APP_SETTINGS.quietHoursEnd);
  assert.equal(badNotificationOpts.notifyAudioFilter, 'ALL');

  // Legacy appUpdateIntervalHours: 0 migrates to checkAppUpdatesOnStartup: true + 24h periodic interval
  const migrated = sanitizeAppSettings({ appUpdateIntervalHours: 0 });
  assert.equal(migrated.checkAppUpdatesOnStartup, true);
  assert.equal(migrated.appUpdateIntervalHours, 24);

  // Dropdown options must only contain periodic frequencies (startup check is a separate toggle)
  assert.deepEqual(
    APP_UPDATE_INTERVAL_OPTIONS.map((opt) => opt.value),
    [6, 24, 168]
  );

  // SettingsModal & MetadataPrioritiesPanel omit removed options, API key fields, and keep copy generic & PT-BR
  const modalTsx = readFileSync(resolve(ROOT, 'src/components/SettingsModal.tsx'), 'utf8');
  const metadataPanelTsx = readFileSync(
    resolve(ROOT, 'src/components/MetadataPrioritiesPanel.tsx'),
    'utf8'
  );
  assert.doesNotMatch(modalTsx, /Som discreto ao chegar episódio novo/);
  assert.doesNotMatch(modalTsx, /Horário silencioso \(Não perturbe\)/);
  assert.doesNotMatch(
    modalTsx,
    /Ordem de prioridade entre TheTVDB, AniList, MyAnimeList e LiveChart/
  );
  assert.doesNotMatch(modalTsx, /Catálogo \(Descobrir\)/);
  assert.doesNotMatch(modalTsx, /Chave TheTVDB|tvdbApiKey|tvdbPin/);
  assert.doesNotMatch(metadataPanelTsx, /Chave TheTVDB|tvdbApiKey|tvdbPin/);
  assert.doesNotMatch(metadataPanelTsx, /Catálogo \(Descobrir\)/);
  assert.doesNotMatch(metadataPanelTsx, /fallback/i);

  // Per-source disabled capabilities sanitize cleanly, strip unknown domains, and protect sole essential sources
  const sanitizedCaps = sanitizeAppSettings({
    metadataDisabledCapabilities: {
      myanimelist: ['ratings', 'catalogDiscover'],
      anilist: ['tags', 'ratings'],
      providers: ['generalInfo'],
    },
    metadataGlobalDisabledSources: ['myanimelist', 'anilist'], // AniList is essential -> auto-recovered
    metadataFieldRules: {
      synopsis: { order: ['anilist', 'thetvdb'] },
    },
    metadataWarningAccepted: true,
    catalogCredentials: { tvdbApiKey: 'legacy-secret', tvdbPin: '1234' },
  });
  assert.deepEqual(sanitizedCaps.metadataDisabledCapabilities, {
    myanimelist: ['ratings'],
    anilist: ['ratings'],
  });
  assert.deepEqual(sanitizedCaps.metadataGlobalDisabledSources, ['myanimelist']);
  assert.deepEqual(sanitizedCaps.metadataFieldRules.synopsis?.order, [
    'anilist',
    'thetvdb',
    'myanimelist',
    'providers',
  ]);
  assert.equal(sanitizedCaps.metadataWarningAccepted, true);
  assert.equal('catalogCredentials' in sanitizedCaps, false);
  assert.equal(DEFAULT_APP_SETTINGS.allowHttpToTorrentFailover, true);
  assert.equal(sanitizeAppSettings({}).allowHttpToTorrentFailover, true);
  assert.equal(sanitizeAppSettings({ allowHttpToTorrentFailover: false }).allowHttpToTorrentFailover, false);
  assert.equal(DEFAULT_APP_SETTINGS.torrentIndexers.options.seeding.enabled, false);
  assert.equal(DEFAULT_APP_SETTINGS.torrentIndexers.indexers[0].seeding.enabled, false);
  assert.doesNotMatch(modalTsx, /Desativado por padrão para evitar conexões P2P automáticas/);
  assert.equal(DEFAULT_APP_SETTINGS.metadataWarningAccepted, false);
});

test('getEpisodeCheckIntervalMs returns null for manual mode and ms otherwise', () => {
  assert.equal(getEpisodeCheckIntervalMs(0), null);
  assert.equal(getEpisodeCheckIntervalMs(15), 900_000);
  assert.equal(getEpisodeCheckIntervalMs(30), 1_800_000);
  assert.equal(getEpisodeCheckIntervalMs(60), 3_600_000);
});

test('shouldRunScheduledAppUpdateCheck separates startup check from periodic interval window', () => {
  const now = Date.parse('2026-11-21T12:00:00.000Z');

  // Both toggles disabled -> never runs
  assert.equal(
    shouldRunScheduledAppUpdateCheck(
      { autoCheckAppUpdates: false, checkAppUpdatesOnStartup: false, appUpdateIntervalHours: 24 },
      null,
      now,
      { isStartup: true }
    ),
    false
  );

  // Startup toggle enabled runs on startup even if periodic autoCheck is disabled or recently checked
  assert.equal(
    shouldRunScheduledAppUpdateCheck(
      { autoCheckAppUpdates: false, checkAppUpdatesOnStartup: true, appUpdateIntervalHours: 24 },
      '2026-11-21T11:59:00.000Z',
      now,
      { isStartup: true }
    ),
    true
  );

  // Startup toggle must NOT trigger periodic background checks while the app stays open
  assert.equal(
    shouldRunScheduledAppUpdateCheck(
      { autoCheckAppUpdates: true, checkAppUpdatesOnStartup: true, appUpdateIntervalHours: 24 },
      '2026-11-21T06:00:00.000Z',
      now
    ),
    false
  );

  // Periodic interval check with startup disabled waits for the configured window
  assert.equal(
    shouldRunScheduledAppUpdateCheck(
      { autoCheckAppUpdates: true, checkAppUpdatesOnStartup: false, appUpdateIntervalHours: 24 },
      '2026-11-21T06:00:00.000Z',
      now,
      { isStartup: true }
    ),
    false
  );

  assert.equal(
    shouldRunScheduledAppUpdateCheck(
      { autoCheckAppUpdates: true, checkAppUpdatesOnStartup: false, appUpdateIntervalHours: 24 },
      '2026-11-20T11:00:00.000Z',
      now
    ),
    true
  );
});

test('formatRelativeTimestamp formats recent and null timestamps cleanly', () => {
  const now = Date.parse('2026-11-21T12:00:00.000Z');
  assert.equal(formatRelativeTimestamp(null, now), 'Ainda não verificado');
  assert.equal(formatRelativeTimestamp('2026-11-21T11:59:40.000Z', now), 'Agora mesmo');
  assert.equal(formatRelativeTimestamp('2026-11-21T11:45:00.000Z', now), 'Há 15 min');
  assert.equal(formatRelativeTimestamp('2026-11-21T09:00:00.000Z', now), 'Há 3 h');
});

test('App.tsx runs startup app update check at most once without callback dependency loops', () => {
  const appTsx = readFileSync(resolve(ROOT, 'src/App.tsx'), 'utf-8');
  assert.match(appTsx, /appUpdateResultRef\.current\?\.latestRelease/);
  assert.doesNotMatch(appTsx, /\[appUpdateResult,\s*markReleaseAcknowledged,\s*showToast\]/);
  assert.match(appTsx, /if\s*\(cancelled\s*\|\|\s*startupAppUpdateCheckedRef\.current\)\s*return;/);
  assert.match(appTsx, /if\s*\(checkingAppUpdateRef\.current\)\s*return;/);
  assert.match(appTsx, /updateToastNotifiedForRef\.current\s*!==\s*key/);
});
