import { describe, expect, it } from 'vitest';
import { createDefaultNyaaIndexer, sanitizeTorrentIndexersSettings } from './indexerTypes.ts';
import { refusedExtensionsFor, refusedFileGroups } from './refusedExtensions.ts';

describe('os arquivos que fazem um torrent ser recusado', () => {
  const refused = (indexer: object) =>
    refusedExtensionsFor(
      sanitizeTorrentIndexersSettings({ indexers: [{ ...createDefaultNyaaIndexer(), ...indexer }] }),
      'nyaa'
    );

  it('nenhum, sem nada escolhido', () => {
    expect(refused({})).toEqual([]);
  });

  it('as extensões dos grupos escolhidos', () => {
    expect(refused({ failDownloads: [0] })).toEqual(expect.arrayContaining(['exe', 'bat', 'sh']));
    expect(refused({ failDownloads: [0] })).not.toContain('lnk');
    expect(refused({ failDownloads: [2], customBlockedExtensions: ['.rar', 'zip'] })).toEqual(['rar', 'zip']);
  });

  it('executáveis e perigosos, quando um ajuste antigo pede para rejeitar sem dizer quais', () => {
    expect(refusedFileGroups({ rejectBlockedExtensions: true, failDownloads: [] })).toEqual([0, 1]);
    expect(refused({ rejectBlockedExtensions: true })).toEqual(expect.arrayContaining(['exe', 'lnk', 'scr']));
    expect(refused({ rejectBlockedExtensions: true, failDownloads: [1] })).not.toContain('exe');
  });

  it('nenhum, para um indexador que não existe mais', () => {
    expect(refusedExtensionsFor(sanitizeTorrentIndexersSettings(null), 'saiu')).toEqual([]);
  });
});

describe('o bloqueio por hash, que saiu do app', () => {
  it('não fica nos ajustes de quem já o tinha', () => {
    const settings = sanitizeTorrentIndexersSettings({
      indexers: [{ ...createDefaultNyaaIndexer(), rejectBlocklistedTorrentHashes: true }],
      blockedTorrents: [{ infoHash: 'a'.repeat(40), title: 'A', addedAt: 1 }],
    });
    expect(settings).not.toHaveProperty('blockedTorrents');
    expect(settings.indexers[0]).not.toHaveProperty('rejectBlocklistedTorrentHashes');
  });
});
