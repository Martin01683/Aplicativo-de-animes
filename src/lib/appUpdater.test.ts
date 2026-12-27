import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_UPDATE_CANCELLED_TOAST_DEDUPE_KEY,
  buildFallbackRemoteRelease,
  buildReleaseIdentityKey,
  compareSemver,
  compareVersions,
  evaluateUpdateStatus,
  extractCommitShaFromNotes,
  formatBytes,
  formatCachedApkRemaining,
  isAllowedGitHubDownloadUrl,
  isAllowedRepoReleaseDownloadUrl,
  isApkUpdateBusy,
  isCachedApkMatchingRelease,
  isCancelledApkProgressEvent,
  normalizeSha256Digest,
  parseGitHubExpandedAssetsHtml,
  parseGitHubLatestWebJson,
  parseGitHubReleasePayload,
  parseGitHubReleasesAtom,
  parseVersionTuple,
  reduceApkDownloadProgress,
} from './appUpdater';

const SAMPLE_RELEASE_PAYLOAD = {
  id: 453376005,
  tag_name: 'latest-apk',
  target_commitish: '1150bf005d7585ecc192709d986330c2f0f78020',
  name: 'TopAnimes Android APK',
  html_url: 'https://github.com/Martin01683/Aplicativo-de-animes/releases/tag/latest-apk',
  published_at: '2026-11-21T02:11:00Z',
  updated_at: '2026-11-21T02:42:12Z',
  body: 'Build automático (release assinado) gerado após validação (7ea7c809c1317142fa6c3aa4818e9716afbfe30c).',
  assets: [
    {
      name: 'TopAnimes.apk',
      size: 92044913,
      updated_at: '2026-11-21T02:42:11Z',
      digest: 'sha256:848ba2a9b672e15b1ebb42b3ccbf7f9c3340f5ea3e71370fd36ae213dc00be3b',
      browser_download_url:
        'https://github.com/Martin01683/Aplicativo-de-animes/releases/download/latest-apk/TopAnimes.apk',
    },
  ],
};

test('extractCommitShaFromNotes and parseGitHubReleasePayload extract real release metadata', () => {
  assert.equal(
    extractCommitShaFromNotes(SAMPLE_RELEASE_PAYLOAD.body),
    '7ea7c809c1317142fa6c3aa4818e9716afbfe30c'
  );

  const parsed = parseGitHubReleasePayload(SAMPLE_RELEASE_PAYLOAD);
  assert.ok(parsed);
  assert.equal(parsed.tagName, 'latest-apk');
  assert.equal(parsed.releaseName, 'TopAnimes Android APK');
  assert.equal(parsed.commitSha, '7ea7c809c1317142fa6c3aa4818e9716afbfe30c');
  assert.equal(parsed.apkAsset?.name, 'TopAnimes.apk');
  assert.equal(parsed.apkAsset?.sizeBytes, 92044913);
  assert.equal(parsed.updatedAt, '2026-11-21T02:42:11Z');
});

test('isAllowedGitHubDownloadUrl blocks non-github and non-https URLs', () => {
  assert.equal(
    isAllowedGitHubDownloadUrl(
      'https://github.com/Martin01683/Aplicativo-de-animes/releases/download/latest-apk/TopAnimes.apk'
    ),
    true
  );
  assert.equal(
    isAllowedGitHubDownloadUrl('https://objects.githubusercontent.com/some-release/TopAnimes.apk'),
    true
  );
  assert.equal(isAllowedGitHubDownloadUrl('http://github.com/foo/bar.apk'), false);
  assert.equal(isAllowedGitHubDownloadUrl('https://evil.example.com/TopAnimes.apk'), false);
});

test('compareSemver compares versions accurately', () => {
  assert.equal(compareSemver('v1.0.5', '1.0.4'), 1);
  assert.equal(compareSemver('1.0.5', 'v1.0.5'), 0);
  assert.equal(compareSemver('1.0.2', '1.1.0'), -1);
});

test('parseVersionTuple and compareVersions support CalVer vYYYY.M.MICRO, legacy SemVer, and emergency collision suffixes', () => {
  assert.deepEqual(parseVersionTuple('v2026.12.1'), [2026, 12, 1]);
  assert.deepEqual(parseVersionTuple('2027.1.10-teste'), [2027, 1, 10]);
  assert.deepEqual(parseVersionTuple('v2026.12.2.20261226131600'), [2026, 12, 2, 20261226131600]);
  assert.equal(parseVersionTuple('latest-apk'), null);

  // Legacy SemVer -> CalVer upgrade
  assert.equal(compareVersions('v2026.12.1', '1.0.64'), 1);
  // Same-month hotfix seconds apart
  assert.equal(compareVersions('v2026.12.2', '2026.12.1'), 1);
  assert.equal(compareVersions('v2026.12.10', '2026.12.9'), 1);
  // Monthly reset rollover (Dec -> Jan)
  assert.equal(compareVersions('v2027.1.1', '2026.12.25'), 1);
  // 4-segment collision suffix outranks base tag and stays below next MICRO
  assert.equal(compareVersions('v2026.12.2.20261226131605', '2026.12.2'), 1);
  assert.equal(compareVersions('v2026.12.3', 'v2026.12.2.20261226131605'), 1);

  // Emergency hotfix released just 5 seconds later MUST flag update immediately (ignoring 2-min tolerance)
  const emergencyHotfix = evaluateUpdateStatus({
    currentBuild: {
      version: '2026.12.1',
      androidVersionName: '2026.12.1',
      commitSha: '1111111111111111111111111111111111111111',
      builtAt: '2026-12-26T13:16:00Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: {
      ...parseGitHubReleasePayload(SAMPLE_RELEASE_PAYLOAD)!,
      tagName: 'v2026.12.2',
      releaseName: 'Anisync v2026.12.2',
      publishedAt: '2026-12-26T13:16:05Z',
      updatedAt: '2026-12-26T13:16:05Z',
      commitSha: '2222222222222222222222222222222222222222',
    },
  });
  assert.equal(emergencyHotfix.hasUpdate, true);
  assert.equal(emergencyHotfix.reason, 'newer-version');

  // Same CalVer release without SHA (Atom fallback) stays up-to-date
  const sameCalVerNoSha = evaluateUpdateStatus({
    currentBuild: {
      version: '2026.12.2',
      androidVersionName: '2026.12.2',
      commitSha: '2222222222222222222222222222222222222222',
      builtAt: '2026-12-26T13:16:05Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: {
      ...parseGitHubReleasePayload(SAMPLE_RELEASE_PAYLOAD)!,
      tagName: 'v2026.12.2',
      releaseName: 'Anisync v2026.12.2',
      publishedAt: '2026-12-26T13:35:00Z',
      updatedAt: '2026-12-26T13:35:00Z',
      commitSha: '',
    },
  });
  assert.equal(sameCalVerNoSha.hasUpdate, false);
  assert.equal(sameCalVerNoSha.reason, 'up-to-date');

  // Emergency 4-segment collision suffix also flags update immediately
  const collisionHotfix = evaluateUpdateStatus({
    currentBuild: {
      version: '2026.12.2',
      androidVersionName: '2026.12.2',
      commitSha: '2222222222222222222222222222222222222222',
      builtAt: '2026-12-26T13:16:05Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: {
      ...parseGitHubReleasePayload(SAMPLE_RELEASE_PAYLOAD)!,
      tagName: 'v2026.12.2.20261226131610',
      releaseName: 'Anisync v2026.12.2.20261226131610',
      publishedAt: '2026-12-26T13:16:10Z',
      updatedAt: '2026-12-26T13:16:10Z',
      commitSha: '3333333333333333333333333333333333333333',
    },
  });
  assert.equal(collisionHotfix.hasUpdate, true);
  assert.equal(collisionHotfix.reason, 'newer-version');
});

test('evaluateUpdateStatus handles matching commit, newer release timestamp, and semver tags', () => {
  const parsed = parseGitHubReleasePayload(SAMPLE_RELEASE_PAYLOAD)!;

  const sameCommit = evaluateUpdateStatus({
    currentBuild: {
      version: '1.0.10',
      commitSha: '7ea7c809c1317142fa6c3aa4818e9716afbfe30c',
      builtAt: '2026-11-21T02:34:07Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: parsed,
  });
  assert.equal(sameCommit.hasUpdate, false);
  assert.equal(sameCommit.reason, 'up-to-date');

  const newerRemoteBuild = evaluateUpdateStatus({
    currentBuild: {
      version: '1.0.9',
      commitSha: '1111111111111111111111111111111111111111',
      builtAt: '2026-11-20T20:00:00Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: parsed,
  });
  assert.equal(newerRemoteBuild.hasUpdate, true);
  assert.equal(newerRemoteBuild.reason, 'newer-release-build');

  const acknowledged = evaluateUpdateStatus({
    currentBuild: {
      version: '1.0.9',
      commitSha: '1111111111111111111111111111111111111111',
      builtAt: '2026-11-20T20:00:00Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: parsed,
    acknowledgedReleaseKey: buildReleaseIdentityKey(parsed),
  });
  assert.equal(acknowledged.hasUpdate, false);

  const olderRemoteBuild = evaluateUpdateStatus({
    currentBuild: {
      version: '1.0.11',
      commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      builtAt: '2026-11-21T04:30:00Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: parsed,
  });
  assert.equal(olderRemoteBuild.hasUpdate, false);

  const semverUpdate = evaluateUpdateStatus({
    currentBuild: {
      version: '1.0.10',
      commitSha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      builtAt: '2026-11-21T04:30:00Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: {
      ...parsed,
      tagName: 'v1.1.0',
    },
  });
  assert.equal(semverUpdate.hasUpdate, true);
  assert.equal(semverUpdate.reason, 'newer-version');
});

test('formatBytes formats APK sizes cleanly', () => {
  assert.equal(formatBytes(92044913), '87,8 MB');
  assert.equal(formatBytes(512_000), '500 KB');
  assert.equal(formatBytes(1_140_434_534), '1,06 GB');
  assert.equal(formatBytes(0), '—');
});

test('normalizeSha256Digest parses prefixed and raw 64-hex digests and rejects invalid input', () => {
  assert.equal(
    normalizeSha256Digest(
      'sha256:848BA2A9B672E15B1EBB42B3CCBF7F9C3340F5EA3E71370FD36AE213DC00BE3B'
    ),
    '848ba2a9b672e15b1ebb42b3ccbf7f9c3340f5ea3e71370fd36ae213dc00be3b'
  );
  assert.equal(
    normalizeSha256Digest('848ba2a9b672e15b1ebb42b3ccbf7f9c3340f5ea3e71370fd36ae213dc00be3b'),
    '848ba2a9b672e15b1ebb42b3ccbf7f9c3340f5ea3e71370fd36ae213dc00be3b'
  );
  assert.equal(normalizeSha256Digest('sha256:short'), '');
  assert.equal(normalizeSha256Digest(''), '');
  assert.equal(normalizeSha256Digest(undefined), '');
});

test('isCancelledApkProgressEvent and reduceApkDownloadProgress clear cancelled notices immediately', () => {
  assert.equal(
    isCancelledApkProgressEvent({
      stage: 'cancelled',
      message: 'Atualização cancelada.',
    }),
    true
  );
  assert.equal(
    isCancelledApkProgressEvent({
      stage: 'error',
      message: 'Instalação cancelada pelo usuário.',
    }),
    true
  );
  assert.equal(
    isCancelledApkProgressEvent({
      stage: 'error',
      message: 'Falha na verificação SHA-256 do APK baixado.',
    }),
    false
  );

  const cancelled = reduceApkDownloadProgress({
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
    stage: 'cancelled',
    message: 'Instalação cancelada pelo usuário.',
  });
  assert.equal(cancelled.progress, null);
  assert.equal(cancelled.downloading, false);
  assert.equal(cancelled.toastMessage, 'Instalação cancelada pelo usuário.');

  const legacyAborted = reduceApkDownloadProgress({
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
    stage: 'error',
    message: 'Instalação cancelada pelo usuário.',
  });
  assert.equal(legacyAborted.progress, null);
  assert.equal(legacyAborted.downloading, false);
  assert.equal(legacyAborted.toastMessage, 'Instalação cancelada pelo usuário.');

  const downloading = reduceApkDownloadProgress({
    downloadedBytes: 12_000_000,
    totalBytes: 88_000_000,
    percent: 14,
    stage: 'downloading',
  });
  assert.equal(downloading.downloading, true);
  assert.equal(downloading.progress?.percent, 14);
  assert.equal(downloading.toastMessage, undefined);

  const installed = reduceApkDownloadProgress({
    downloadedBytes: 88_000_000,
    totalBytes: 88_000_000,
    percent: 100,
    stage: 'installed',
  });
  assert.equal(installed.downloading, false);
  assert.equal(installed.acknowledgeRelease, true);
  assert.equal(installed.toastMessage, 'Atualização instalada com sucesso!');

  const failed = reduceApkDownloadProgress({
    downloadedBytes: 0,
    totalBytes: 0,
    percent: 0,
    stage: 'error',
    message: 'Falha ao instalar atualização no sistema.',
  });
  assert.equal(failed.downloading, false);
  assert.equal(failed.progress?.stage, 'error');
  assert.equal(failed.toastMessage, 'Falha ao instalar atualização no sistema.');
});

test('parses non-API GitHub web fallback endpoints (latest JSON, expanded_assets HTML, and Atom feed) safely', () => {
  const hint = parseGitHubLatestWebJson(
    JSON.stringify({
      id: 459686454,
      tag_name: 'v1.0.36',
      update_url: '/Martin01683/Aplicativo-de-animes/releases/tag/v1.0.36',
    })
  );
  assert.deepEqual(hint, {
    id: 459686454,
    tagName: 'v1.0.36',
    htmlUrl: 'https://github.com/Martin01683/Aplicativo-de-animes/releases/tag/v1.0.36',
  });

  const assetsHtml = `
    <ul>
      <li class="Box-row">
        <a href="/OtherUser/EvilRepo/releases/download/v1.0.36/Anisync.apk">Fake</a>
      </li>
      <li class="Box-row">
        <a href="/Martin01683/Aplicativo-de-animes/releases/download/v1.0.36/Anisync.apk">Anisync.apk</a>
        <span>sha256:71bc6bc403ba520afb88e9f8696b8b41fd737eeaba686731aca56a38a6e6c5b0</span>
        <span>192 MB</span>
        <relative-time datetime="2026-11-26T16:54:44Z">now</relative-time>
      </li>
      <li class="Box-row">
        <a href="/Martin01683/Aplicativo-de-animes/archive/refs/tags/v1.0.36.zip">Source code</a>
        <relative-time datetime="2026-11-26T16:49:33Z">now</relative-time>
      </li>
    </ul>
  `;
  const apk = parseGitHubExpandedAssetsHtml(assetsHtml, 'v1.0.36');
  assert.ok(apk);
  assert.equal(apk.name, 'Anisync.apk');
  assert.equal(
    apk.downloadUrl,
    'https://github.com/Martin01683/Aplicativo-de-animes/releases/download/v1.0.36/Anisync.apk'
  );
  assert.equal(
    apk.digest,
    'sha256:71bc6bc403ba520afb88e9f8696b8b41fd737eeaba686731aca56a38a6e6c5b0'
  );
  assert.equal(apk.sizeBytes, Math.round(192 * 1024 * 1024));
  assert.equal(apk.updatedAt, '2026-11-26T16:54:44Z');

  assert.equal(
    isAllowedRepoReleaseDownloadUrl(
      'https://github.com/OtherUser/EvilRepo/releases/download/v1.0.36/Anisync.apk'
    ),
    false
  );
  assert.equal(isAllowedRepoReleaseDownloadUrl(apk.downloadUrl), true);

  const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <id>tag:github.com,2008:Repository/1465981220/v1.0.36</id>
        <updated>2026-11-26T16:54:54Z</updated>
        <link rel="alternate" type="text/html" href="https://github.com/Martin01683/Aplicativo-de-animes/releases/tag/v1.0.36"/>
        <title>Anisync v1.0.36</title>
        <content type="html">&lt;h2&gt;Changelog&lt;/h2&gt;&lt;h3&gt;Correções&lt;/h3&gt;&lt;ul&gt;&lt;li&gt;Ajuste de busca (&lt;code&gt;4dd8ae3&lt;/code&gt;)&lt;/li&gt;&lt;/ul&gt;&lt;p&gt;Build (4dd8ae301234567890abcdef1234567890abcdef).&lt;/p&gt;</content>
      </entry>
    </feed>`;
  const atomEntry = parseGitHubReleasesAtom(atomXml, 'v1.0.36');
  assert.ok(atomEntry);
  assert.equal(atomEntry.tagName, 'v1.0.36');
  assert.equal(atomEntry.releaseName, 'Anisync v1.0.36');
  assert.equal(atomEntry.commitSha, '4dd8ae301234567890abcdef1234567890abcdef');
  assert.match(atomEntry.notes, /### Correções/);
  assert.match(atomEntry.notes, /- Ajuste de busca \(`4dd8ae3`\)/);

  const release = buildFallbackRemoteRelease({
    latestHint: hint,
    atomEntry,
    apkAsset: apk,
  });
  assert.ok(release);
  assert.equal(release.id, 459686454);
  assert.equal(release.tagName, 'v1.0.36');
  assert.equal(release.apkAsset?.digest, apk.digest);
});

test('extracts full 40-char commit SHA from GitHub Atom autolinked <a href=".../commit/..."> and never flags same semver as update', () => {
  const liveStyleAtomXml = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <id>tag:github.com,2008:Repository/1465981220/v1.0.38</id>
        <updated>2026-11-26T19:25:43Z</updated>
        <link rel="alternate" type="text/html" href="https://github.com/Martin01683/Aplicativo-de-animes/releases/tag/v1.0.38"/>
        <title>Anisync v1.0.38</title>
        <content type="html">&lt;h2&gt;Changelog&lt;/h2&gt;&lt;p&gt;Build automático (&lt;a class=&quot;commit-link&quot; href=&quot;https://github.com/Martin01683/Aplicativo-de-animes/commit/564585c26eafacd80095b1d5c2d0322468825004&quot;&gt;&lt;tt&gt;564585c&lt;/tt&gt;&lt;/a&gt;).&lt;/p&gt;</content>
      </entry>
    </feed>`;

  const atomEntry = parseGitHubReleasesAtom(liveStyleAtomXml, 'v1.0.38');
  assert.ok(atomEntry);
  assert.equal(atomEntry.commitSha, '564585c26eafacd80095b1d5c2d0322468825004');

  // Even when a fallback release has NO commitSha and was published 25 minutes after the git commit,
  // matching semantic version (1.0.38 === v1.0.38) MUST report up-to-date.
  const sameSemverNoSha = evaluateUpdateStatus({
    currentBuild: {
      version: '1.0.38',
      androidVersionName: '1.0.38',
      commitSha: '564585c26eafacd80095b1d5c2d0322468825004',
      builtAt: '2026-11-26T19:00:00Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: {
      id: 459822195,
      tagName: 'v1.0.38',
      releaseName: 'Anisync v1.0.38',
      htmlUrl: 'https://github.com/Martin01683/Aplicativo-de-animes/releases/tag/v1.0.38',
      publishedAt: '2026-11-26T19:25:43Z',
      updatedAt: '2026-11-26T19:25:43Z',
      commitSha: '',
      notes: 'Build (564585c).',
      apkAsset: {
        name: 'Anisync.apk',
        sizeBytes: 125924516,
        downloadUrl:
          'https://github.com/Martin01683/Aplicativo-de-animes/releases/download/v1.0.38/Anisync.apk',
        updatedAt: '2026-11-26T19:25:42Z',
      },
    },
  });
  assert.equal(sameSemverNoSha.hasUpdate, false);
  assert.equal(sameSemverNoSha.reason, 'up-to-date');

  // Matching androidVersionName overrides stale fallback bundle version.
  const androidVersionMatches = evaluateUpdateStatus({
    currentBuild: {
      version: '1.0.0',
      androidVersionName: '1.0.38',
      commitSha: '',
      builtAt: '',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: {
      id: 459822195,
      tagName: 'v1.0.38',
      releaseName: 'Anisync v1.0.38',
      htmlUrl: 'https://github.com/Martin01683/Aplicativo-de-animes/releases/tag/v1.0.38',
      publishedAt: '2026-11-26T19:25:43Z',
      updatedAt: '2026-11-26T19:25:43Z',
      commitSha: '564585c26eafacd80095b1d5c2d0322468825004',
      notes: '',
      apkAsset: {
        name: 'Anisync.apk',
        sizeBytes: 125924516,
        downloadUrl:
          'https://github.com/Martin01683/Aplicativo-de-animes/releases/download/v1.0.38/Anisync.apk',
        updatedAt: '2026-11-26T19:25:42Z',
      },
    },
  });
  assert.equal(androidVersionMatches.hasUpdate, false);
  assert.equal(androidVersionMatches.reason, 'up-to-date');

  // Older installed version MUST still detect a genuine newer semver release.
  const genuineNewer = evaluateUpdateStatus({
    currentBuild: {
      version: '1.0.36',
      androidVersionName: '1.0.36',
      commitSha: '4dd8ae3087718a89d2b99b2715cbcc9cc62d0aa1',
      builtAt: '2026-11-26T16:54:54Z',
      repository: 'Martin01683/Aplicativo-de-animes',
    },
    remoteRelease: {
      id: 459822195,
      tagName: 'v1.0.38',
      releaseName: 'Anisync v1.0.38',
      htmlUrl: 'https://github.com/Martin01683/Aplicativo-de-animes/releases/tag/v1.0.38',
      publishedAt: '2026-11-26T19:25:43Z',
      updatedAt: '2026-11-26T19:25:43Z',
      commitSha: '564585c26eafacd80095b1d5c2d0322468825004',
      notes: '',
      apkAsset: {
        name: 'Anisync.apk',
        sizeBytes: 125924516,
        downloadUrl:
          'https://github.com/Martin01683/Aplicativo-de-animes/releases/download/v1.0.38/Anisync.apk',
        updatedAt: '2026-11-26T19:25:42Z',
      },
    },
  });
  assert.equal(genuineNewer.hasUpdate, true);
  assert.equal(genuineNewer.reason, 'newer-version');
});

test('isApkUpdateBusy stays true across downloading, verifying, and installing stages', () => {
  assert.equal(isApkUpdateBusy(false, null), false);
  assert.equal(isApkUpdateBusy(true, null), true);
  assert.equal(isApkUpdateBusy(false, { stage: 'downloading' }), true);
  assert.equal(isApkUpdateBusy(false, { stage: 'verifying' }), true);
  assert.equal(isApkUpdateBusy(false, { stage: 'installing' }), true);
  assert.equal(isApkUpdateBusy(false, { stage: 'installed' }), false);
  assert.equal(isApkUpdateBusy(false, { stage: 'cancelled' }), false);
  assert.equal(isApkUpdateBusy(false, { stage: 'error' }), false);
});

test('isCachedApkMatchingRelease and formatCachedApkRemaining validate release identity and 10-minute expiry cap', () => {
  const release = parseGitHubReleasePayload(SAMPLE_RELEASE_PAYLOAD)!;
  const key = buildReleaseIdentityKey(release);
  const now = 1_765_000_000_000;

  assert.equal(
    isCachedApkMatchingRelease(
      {
        available: true,
        releaseKey: key,
        tagName: release.tagName,
        filename: 'Anisync.apk',
        sizeBytes: 92_044_913,
        savedAt: now - 3 * 60_000,
        expiresAt: now + 7 * 60_000,
      },
      release,
      now
    ),
    true
  );

  // Older than 10 minutes is rejected even if a legacy expiresAt is farther in the future
  assert.equal(
    isCachedApkMatchingRelease(
      {
        available: true,
        releaseKey: key,
        tagName: release.tagName,
        filename: 'Anisync.apk',
        sizeBytes: 92_044_913,
        savedAt: now - 11 * 60_000,
        expiresAt: now + 71 * 3_600_000,
      },
      release,
      now
    ),
    false
  );

  // Expired cache is rejected
  assert.equal(
    isCachedApkMatchingRelease(
      {
        available: true,
        releaseKey: key,
        tagName: release.tagName,
        filename: 'Anisync.apk',
        sizeBytes: 92_044_913,
        savedAt: now - 12 * 60_000,
        expiresAt: now - 1000,
      },
      release,
      now
    ),
    false
  );

  // Different release key is rejected
  assert.equal(
    isCachedApkMatchingRelease(
      {
        available: true,
        releaseKey: 'v1.0.99::other',
        tagName: 'v1.0.99',
        filename: 'Anisync.apk',
        sizeBytes: 92_044_913,
        savedAt: now,
        expiresAt: now + 10 * 60_000,
      },
      release,
      now
    ),
    false
  );

  assert.equal(formatCachedApkRemaining(now + 45 * 60_000, now), '45 min');
  assert.equal(formatCachedApkRemaining(now + 5 * 3_600_000, now), '5h');
  assert.equal(formatCachedApkRemaining(now + 50 * 3_600_000, now), '2d 2h');
  assert.equal(formatCachedApkRemaining(now + 72 * 3_600_000, now), '3d');
});

test('reduceApkDownloadProgress suppresses duplicate cancelled toasts when already notified', () => {
  assert.equal(APP_UPDATE_CANCELLED_TOAST_DEDUPE_KEY, 'app-update-cancelled');

  const suppressed = reduceApkDownloadProgress(
    {
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      stage: 'cancelled',
      message: 'Atualização cancelada.',
    },
    { suppressCancelledToast: true }
  );
  assert.equal(suppressed.progress, null);
  assert.equal(suppressed.downloading, false);
  assert.equal(suppressed.toastMessage, undefined);

  const notSuppressed = reduceApkDownloadProgress(
    {
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      stage: 'cancelled',
      message: 'Instalação cancelada pelo usuário.',
    },
    { suppressCancelledToast: false }
  );
  assert.equal(notSuppressed.progress, null);
  assert.equal(notSuppressed.downloading, false);
  assert.equal(notSuppressed.toastMessage, 'Instalação cancelada pelo usuário.');
});

