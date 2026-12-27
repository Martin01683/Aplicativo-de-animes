import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inflateRawSync } from 'node:zlib';
import type { ExternalDatabaseSnapshot } from './releases/releaseBackupImporter.ts';

const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');
const ZIP_LOCAL_HEADER_SIG = 0x04034b50;
const ZIP_CENTRAL_DIR_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const MAX_UNCOMPRESSED_DB_BYTES = 128 * 1024 * 1024; // 128 MiB guard against zip bombs

const RELEASE_TABLES = [
  'QualityDefinitions',
  'QualityProfiles',
  'CustomFormats',
  'Indexers',
  'Config',
] as const;

export function isSqliteBuffer(buf: Buffer): boolean {
  return buf.length >= SQLITE_MAGIC.length && buf.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC);
}

export function isZipBuffer(buf: Buffer): boolean {
  return buf.length >= 4 && buf.readUInt32LE(0) === ZIP_LOCAL_HEADER_SIG;
}

/**
 * Minimal, dependency-free ZIP Central Directory reader that locates and extracts
 * the first valid SQLite `.db` database inside a `.zip` archive.
 * Protects against path traversal and oversized/zip-bomb payloads.
 */
export function extractSqliteFromZipBuffer(zipBuf: Buffer): Buffer | null {
  if (!isZipBuffer(zipBuf) || zipBuf.length < 22) {
    return null;
  }

  // Locate End-of-Central-Directory (EOCD) scanning backwards (max 64 KiB comment)
  const minOffset = Math.max(0, zipBuf.length - 65557);
  let eocdOffset = -1;
  for (let i = zipBuf.length - 22; i >= minOffset; i -= 1) {
    if (zipBuf.readUInt32LE(i) === ZIP_EOCD_SIG) {
      const commentLen = zipBuf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === zipBuf.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) return null;

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > zipBuf.length) return null;

  const entries: Array<{
    name: string;
    compressionMethod: number;
    compressedSize: number;
    uncompressedSize: number;
    localHeaderOffset: number;
  }> = [];

  let cursor = cdOffset;
  for (let i = 0; i < totalEntries && cursor + 46 <= cdOffset + cdSize; i += 1) {
    if (zipBuf.readUInt32LE(cursor) !== ZIP_CENTRAL_DIR_SIG) break;
    const compressionMethod = zipBuf.readUInt16LE(cursor + 10);
    const compressedSize = zipBuf.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuf.readUInt32LE(cursor + 24);
    const fileNameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd > zipBuf.length) break;

    const name = zipBuf.subarray(nameStart, nameEnd).toString('utf8');
    cursor = nameEnd + extraLen + commentLen;

    // Skip directories and path traversal entries
    if (!name || name.endsWith('/') || name.includes('..')) continue;
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }

  // Prefer `.db` / `.sqlite` / `.sqlite3` files first (ignoring logs.db if another db exists)
  const prioritized = entries
    .filter((e) => /\.(?:db|sqlite|sqlite3)$/i.test(e.name))
    .sort((a, b) => {
      const aIsLogs = /(?:^|\/)logs\.db$/i.test(a.name) ? 1 : 0;
      const bIsLogs = /(?:^|\/)logs\.db$/i.test(b.name) ? 1 : 0;
      if (aIsLogs !== bIsLogs) return aIsLogs - bIsLogs;
      return b.uncompressedSize - a.uncompressedSize;
    });

  for (const entry of prioritized) {
    if (entry.uncompressedSize > MAX_UNCOMPRESSED_DB_BYTES) {
      throw new Error('O banco de dados dentro do arquivo .zip excede o limite seguro de 128 MB.');
    }
    if (entry.localHeaderOffset + 30 > zipBuf.length) continue;
    if (zipBuf.readUInt32LE(entry.localHeaderOffset) !== ZIP_LOCAL_HEADER_SIG) continue;
    const lhNameLen = zipBuf.readUInt16LE(entry.localHeaderOffset + 26);
    const lhExtraLen = zipBuf.readUInt16LE(entry.localHeaderOffset + 28);
    const dataStart = entry.localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > zipBuf.length) continue;

    const compressedSlice = zipBuf.subarray(dataStart, dataEnd);
    let raw: Buffer;
    if (entry.compressionMethod === 0) {
      raw = Buffer.from(compressedSlice);
    } else if (entry.compressionMethod === 8) {
      raw = inflateRawSync(compressedSlice, { maxOutputLength: MAX_UNCOMPRESSED_DB_BYTES });
    } else {
      continue;
    }

    if (isSqliteBuffer(raw)) {
      return raw;
    }
  }

  return null;
}

function listExistingTables(db: DatabaseSync): Set<string> {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name?: string }>;
  return new Set(rows.map((r) => String(r.name || '')));
}

function queryTableRows(
  db: DatabaseSync,
  tableName: string
): Array<Record<string, unknown>> {
  const rows = db.prepare(`SELECT * FROM "${tableName}"`).all();
  return rows.map((row) => ({ ...(row as Record<string, unknown>) }));
}

export function inspectReleaseBackupBuffer(rawBuf: Buffer): ExternalDatabaseSnapshot {
  if (!rawBuf || rawBuf.length === 0) {
    throw new Error('Arquivo de backup vazio.');
  }

  let sqliteBytes: Buffer;
  if (isZipBuffer(rawBuf)) {
    const extracted = extractSqliteFromZipBuffer(rawBuf);
    if (!extracted) {
      throw new Error(
        'Nenhum banco de dados SQLite (.db) válido foi encontrado dentro do arquivo .zip.'
      );
    }
    sqliteBytes = extracted;
  } else if (isSqliteBuffer(rawBuf)) {
    sqliteBytes = rawBuf;
  } else {
    throw new Error(
      'Arquivo não reconhecido. Envie um backup .zip contendo um banco .db, um arquivo .db (SQLite) ou um .json.'
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anisync-backup-'));
  const tmpDbPath = path.join(tmpDir, 'snapshot.db');

  let db: DatabaseSync | null = null;
  try {
    fs.writeFileSync(tmpDbPath, sqliteBytes);
    db = new DatabaseSync(tmpDbPath, { readOnly: true });
    const tables = listExistingTables(db);

    const matchedTables = RELEASE_TABLES.filter((t) => tables.has(t));
    if (
      !tables.has('QualityProfiles') &&
      !tables.has('CustomFormats') &&
      !tables.has('QualityDefinitions') &&
      !tables.has('Indexers')
    ) {
      throw new Error(
        'O banco SQLite enviado não contém tabelas de Perfis, Qualidade, Formatos Personalizados ou Indexadores.'
      );
    }

    const snapshot: ExternalDatabaseSnapshot = {
      sourceFormat: 'sqlite',
      qualityDefinitions: tables.has('QualityDefinitions')
        ? queryTableRows(db, 'QualityDefinitions')
        : [],
      qualityProfiles: tables.has('QualityProfiles')
        ? queryTableRows(db, 'QualityProfiles')
        : [],
      customFormats: tables.has('CustomFormats')
        ? queryTableRows(db, 'CustomFormats')
        : [],
      indexers: tables.has('Indexers') ? queryTableRows(db, 'Indexers') : [],
      config: {},
    };

    if (tables.has('Config')) {
      const cfgRows = queryTableRows(db, 'Config');
      const allowedKeys = new Set([
        'downloadpropersandrepacks',
        'propersandrepacks',
        'maximumsize',
        'rsssyncinterval',
      ]);
      for (const row of cfgRows) {
        const k = String(row.Key ?? row.key ?? '').trim().toLowerCase();
        if (allowedKeys.has(k)) {
          snapshot.config![k] = String(row.Value ?? row.value ?? '');
        }
      }
    }

    if (matchedTables.length === 0) {
      throw new Error('Nenhuma configuração compatível encontrada no banco de dados.');
    }

    return snapshot;
  } finally {
    try {
      db?.close();
    } catch {
      // ignore close errors
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}
