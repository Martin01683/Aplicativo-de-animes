import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { mapExternalDatabaseSnapshot } from './releases/releaseBackupImporter.ts';
import {
  extractSqliteFromZipBuffer,
  inspectReleaseBackupBuffer,
} from './serverBackupReader.ts';

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Builds a valid minimal ZIP archive in memory (supports deflate method 8 and store method 0). */
function buildTestZip(
  entries: Array<{ name: string; data: Buffer; compress?: boolean }>
): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const method = entry.compress ? 8 : 0;
    const payload = entry.compress ? deflateRawSync(entry.data) : entry.data;
    const checksum = crc32(entry.data);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(checksum, 14);
    lh.writeUInt32LE(payload.length, 18);
    lh.writeUInt32LE(entry.data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localChunks.push(lh, nameBuf, payload);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(checksum, 16);
    ch.writeUInt32LE(payload.length, 20);
    ch.writeUInt32LE(entry.data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    centralChunks.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + payload.length;
  }

  const cdBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

function createSampleSqliteBytes(): Buffer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-sqlite-fixture-'));
  const dbFile = path.join(dir, 'sample.db');
  const db = new DatabaseSync(dbFile);
  try {
    db.exec(`
      CREATE TABLE QualityDefinitions (Id INTEGER PRIMARY KEY, Quality INTEGER, Title TEXT, MinSize REAL, MaxSize REAL, PreferredSize REAL);
      CREATE TABLE CustomFormats (Id INTEGER PRIMARY KEY, Name TEXT, IncludeCustomFormatWhenRenaming INTEGER, Specifications TEXT);
      CREATE TABLE QualityProfiles (Id INTEGER PRIMARY KEY, Name TEXT, UpgradeAllowed INTEGER, Cutoff INTEGER, MinFormatScore INTEGER, CutoffFormatScore INTEGER, MinUpgradeFormatScore INTEGER, Items TEXT, FormatItems TEXT);
      CREATE TABLE ReleaseProfiles (Id INTEGER PRIMARY KEY, Name TEXT, Enabled INTEGER, Required TEXT, Ignored TEXT, IndexerId INTEGER, Tags TEXT);
      CREATE TABLE Tags (Id INTEGER PRIMARY KEY, Label TEXT);
      CREATE TABLE Indexers (Id INTEGER PRIMARY KEY, Name TEXT, Implementation TEXT, EnableRss INTEGER, EnableAutomaticSearch INTEGER, EnableInteractiveSearch INTEGER, Priority INTEGER, Tags TEXT, Settings TEXT);
      CREATE TABLE Config (Id INTEGER PRIMARY KEY, Key TEXT, Value TEXT);
    `);

    db.prepare(
      'INSERT INTO QualityDefinitions (Quality, Title, MinSize, MaxSize, PreferredSize) VALUES (?, ?, ?, ?, ?)'
    ).run(3, 'WEBDL-1080p', 2, 137.3, 95);

    db.prepare(
      'INSERT INTO CustomFormats (Id, Name, IncludeCustomFormatWhenRenaming, Specifications) VALUES (?, ?, ?, ?)'
    ).run(
      9,
      'Fansubs PT-BR',
      0,
      JSON.stringify([
        {
          type: 'ReleaseTitleSpecification',
          body: { name: 'World', value: '\\[WF\\]', negate: false, required: false },
        },
      ])
    );

    db.prepare(
      'INSERT INTO QualityProfiles (Id, Name, UpgradeAllowed, Cutoff, MinFormatScore, CutoffFormatScore, MinUpgradeFormatScore, Items, FormatItems) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      11,
      'Animes legendados',
      1,
      7,
      100,
      10000,
      1,
      JSON.stringify([
        { quality: 3, items: [], allowed: true },
        { quality: 7, items: [], allowed: true },
      ]),
      JSON.stringify([{ format: 9, score: 5000 }])
    );

    db.prepare(
      'INSERT INTO Indexers (Id, Name, Implementation, EnableRss, EnableAutomaticSearch, EnableInteractiveSearch, Priority, Tags, Settings) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      1,
      'Nyaa',
      'Nyaa',
      1,
      1,
      1,
      25,
      '[]',
      JSON.stringify({
        baseUrl: 'https://nyaa.si/',
        animeStandardFormatSearch: true,
        additionalParameters: '&cats=1_0&filter=1',
        minimumSeeders: 1,
      })
    );

    db.prepare('INSERT INTO Config (Key, Value) VALUES (?, ?)').run(
      'downloadpropersandrepacks',
      'DoNotPrefer'
    );
    db.prepare('INSERT INTO Config (Key, Value) VALUES (?, ?)').run('apikey', 'must-not-leak');
  } finally {
    db.close();
  }

  try {
    return fs.readFileSync(dbFile);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('serverBackupReader', () => {
  it('extracts and inspects a deflated SQLite database inside a .zip archive without leaking secrets', () => {
    const dbBytes = createSampleSqliteBytes();
    const zipBytes = buildTestZip([
      { name: 'config.xml', data: Buffer.from('<Config><ApiKey>secret</ApiKey></Config>'), compress: true },
      { name: 'archive.db', data: dbBytes, compress: true },
    ]);

    const snapshot = inspectReleaseBackupBuffer(zipBytes);
    assert.equal(snapshot.sourceFormat, 'sqlite');
    assert.equal(snapshot.qualityProfiles?.length, 1);
    assert.equal(snapshot.customFormats?.length, 1);
    assert.equal(snapshot.indexers?.length, 1);
    assert.equal(snapshot.config?.downloadpropersandrepacks, 'DoNotPrefer');
    assert.equal(snapshot.config?.apikey, undefined);

    const preview = mapExternalDatabaseSnapshot(snapshot);
    assert.equal(preview.qualityProfiles[0].name, 'Animes legendados');
    assert.equal(preview.customFormats[0].name, 'Fansubs PT-BR');
    assert.equal(preview.propersAndRepacks, 'doNotPrefer');
    assert.equal(preview.indexers[0].additionalParameters, '&cats=1_0&filter=1');
  });

  it('also reads a raw uncompressed SQLite .db buffer directly', () => {
    const dbBytes = createSampleSqliteBytes();
    const snapshot = inspectReleaseBackupBuffer(dbBytes);
    assert.equal(snapshot.qualityProfiles?.length, 1);
  });

  it('ignores path-traversal entries inside a zip archive', () => {
    const dbBytes = createSampleSqliteBytes();
    const maliciousZip = buildTestZip([
      { name: '../../evil.db', data: dbBytes, compress: false },
    ]);
    assert.equal(extractSqliteFromZipBuffer(maliciousZip), null);
    assert.throws(() => inspectReleaseBackupBuffer(maliciousZip));
  });

  it('rejects non-zip/non-sqlite garbage buffers cleanly', () => {
    assert.throws(() => inspectReleaseBackupBuffer(Buffer.from('not a valid archive')));
  });
});
