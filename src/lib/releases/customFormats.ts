import { BYTES_PER_GIB } from './qualityDefinitions.ts';
import {
  INDEXER_FLAG_OPTIONS,
  LanguageId,
  QualitySource,
  RELEASE_LANGUAGES,
  ReleaseType,
  Resolution,
  type CustomFormat,
  type CustomFormatSpecImplementation,
  type CustomFormatSpecification,
  type LanguageIdValue,
  type MatchedCustomFormat,
  type ParsedReleaseInfo,
} from './types.ts';

export const VALID_CUSTOM_FORMAT_IMPLEMENTATIONS: readonly CustomFormatSpecImplementation[] = [
  'ReleaseTitleSpecification',
  'ReleaseGroupSpecification',
  'SourceSpecification',
  'ResolutionSpecification',
  'LanguageSpecification',
  'IndexerFlagSpecification',
  'ReleaseTypeSpecification',
  'SizeSpecification',
];

const VALID_IMPL_SET = new Set<string>(VALID_CUSTOM_FORMAT_IMPLEMENTATIONS);
const VALID_LANGUAGE_IDS = new Set<number>(RELEASE_LANGUAGES.map((l) => l.id));
const VALID_SOURCE_VALUES = new Set<number>(Object.values(QualitySource));
const VALID_RESOLUTION_VALUES = new Set<number>(Object.values(Resolution));
const VALID_RELEASE_TYPE_VALUES = new Set<number>(Object.values(ReleaseType));
const VALID_INDEXER_FLAG_VALUES = new Set<number>(INDEXER_FLAG_OPTIONS.map((o) => o.value));

export const CUSTOM_FORMAT_SPEC_META: Record<
  CustomFormatSpecImplementation,
  {
    labelPt: string;
    implementationName: string;
    order: number;
    defaultFields: Record<string, string | number | boolean>;
  }
> = {
  ReleaseTitleSpecification: {
    labelPt: 'Título do lançamento',
    implementationName: 'Release Title',
    order: 1,
    defaultFields: { value: '' },
  },
  LanguageSpecification: {
    labelPt: 'Idioma',
    implementationName: 'Language',
    order: 3,
    defaultFields: { value: LanguageId.Original, exceptLanguage: false },
  },
  IndexerFlagSpecification: {
    labelPt: 'Sinalizador do indexador',
    implementationName: 'Indexer Flag',
    order: 4,
    defaultFields: { value: 1 },
  },
  SourceSpecification: {
    labelPt: 'Origem',
    implementationName: 'Source',
    order: 5,
    defaultFields: { value: QualitySource.Web },
  },
  ResolutionSpecification: {
    labelPt: 'Resolução',
    implementationName: 'Resolution',
    order: 6,
    defaultFields: { value: Resolution.R1080p },
  },
  SizeSpecification: {
    labelPt: 'Tamanho',
    implementationName: 'Size',
    order: 8,
    defaultFields: { min: 0, max: 10 },
  },
  ReleaseGroupSpecification: {
    labelPt: 'Grupo do lançamento',
    implementationName: 'Release Group',
    order: 9,
    defaultFields: { value: '' },
  },
  ReleaseTypeSpecification: {
    labelPt: 'Tipo de lançamento',
    implementationName: 'Release Type',
    order: 10,
    defaultFields: { value: ReleaseType.SeasonPack },
  },
};

const regexCache = new Map<string, RegExp | null>();

export function compileSafeReleaseRegex(rawPattern: string): RegExp | null {
  const raw = String(rawPattern || '');
  if (!raw || raw.length > 2000) return null;
  if (regexCache.has(raw)) {
    return regexCache.get(raw) ?? null;
  }

  let pattern = raw;
  let ignoreCase = true;

  if (pattern.startsWith('(?-i)')) {
    ignoreCase = false;
    pattern = pattern.slice(5);
  } else if (pattern.startsWith('(?i)')) {
    ignoreCase = true;
    pattern = pattern.slice(4);
  }

  // Strip redundant inline (?i) tokens when already case-insensitive
  if (ignoreCase) {
    pattern = pattern.replace(/\(\?i\)/g, '');
  }

  // Convert simple .NET-style inline (?i:...) / (?-i:...) fallback when runtime lacks ES2025 modifiers
  let compiled: RegExp | null;
  try {
    compiled = new RegExp(pattern, ignoreCase ? 'i' : '');
  } catch {
    try {
      const stripped = pattern.replace(/\(\?-?[imsx]+:/g, '(?:').replace(/\(\?-?[imsx]+\)/g, '');
      compiled = new RegExp(stripped, ignoreCase ? 'i' : '');
    } catch {
      compiled = null;
    }
  }

  if (regexCache.size > 500) {
    regexCache.clear();
  }
  regexCache.set(raw, compiled);
  return compiled;
}

export interface CustomFormatEvalContext {
  parsed: ParsedReleaseInfo;
  sizeBytes: number;
  indexerFlags: number;
  filename?: string;
  originalLanguageId?: LanguageIdValue;
}

function evaluateSpecification(
  spec: CustomFormatSpecification,
  ctx: CustomFormatEvalContext
): boolean {
  if (spec.implementation === 'LanguageSpecification') {
    const rawVal = Number(spec.fields.value ?? LanguageId.Unknown);
    const exceptLanguage = Boolean(spec.fields.exceptLanguage);
    const comparedLanguage =
      rawVal === LanguageId.Original &&
      ctx.originalLanguageId !== undefined &&
      ctx.originalLanguageId !== LanguageId.Unknown
        ? ctx.originalLanguageId
        : (rawVal as LanguageIdValue);

    const langs = ctx.parsed.languages;
    if (!langs || langs.length === 0) {
      return false;
    }

    const baseMatch = exceptLanguage
      ? langs.some((l) => l !== comparedLanguage)
      : langs.includes(comparedLanguage);

    return spec.negate ? !baseMatch : baseMatch;
  }

  let matched = false;
  switch (spec.implementation) {
    case 'ReleaseTitleSpecification': {
      const re = compileSafeReleaseRegex(String(spec.fields.value ?? ''));
      if (re) {
        matched =
          re.test(ctx.parsed.rawTitle) ||
          (Boolean(ctx.filename) && re.test(ctx.filename!));
      }
      break;
    }
    case 'ReleaseGroupSpecification': {
      const re = compileSafeReleaseRegex(String(spec.fields.value ?? ''));
      if (re && ctx.parsed.releaseGroup) {
        matched = re.test(ctx.parsed.releaseGroup);
      }
      break;
    }
    case 'SourceSpecification': {
      const target = Number(spec.fields.value ?? QualitySource.Unknown);
      matched = ctx.parsed.source === target;
      break;
    }
    case 'ResolutionSpecification': {
      const target = Number(spec.fields.value ?? Resolution.Unknown);
      matched = ctx.parsed.resolution === target;
      break;
    }
    case 'IndexerFlagSpecification': {
      const flag = Number(spec.fields.value ?? 0);
      matched = flag > 0 && (ctx.indexerFlags & flag) === flag;
      break;
    }
    case 'ReleaseTypeSpecification': {
      const target = Number(spec.fields.value ?? ReleaseType.Unknown);
      matched = ctx.parsed.releaseType === target;
      break;
    }
    case 'SizeSpecification': {
      const minGb = Number(spec.fields.min ?? 0);
      const maxGb = Number(spec.fields.max ?? 0);
      if (Number.isFinite(minGb) && Number.isFinite(maxGb) && maxGb > minGb) {
        matched = ctx.sizeBytes > minGb * BYTES_PER_GIB && ctx.sizeBytes <= maxGb * BYTES_PER_GIB;
      }
      break;
    }
  }

  return spec.negate ? !matched : matched;
}

export function evaluateCustomFormat(
  format: CustomFormat,
  ctx: CustomFormatEvalContext
): boolean {
  if (!format.specifications || format.specifications.length === 0) {
    return false;
  }

  const byImpl = new Map<CustomFormatSpecImplementation, CustomFormatSpecification[]>();
  for (const spec of format.specifications) {
    const list = byImpl.get(spec.implementation);
    if (list) list.push(spec);
    else byImpl.set(spec.implementation, [spec]);
  }

  for (const groupSpecs of byImpl.values()) {
    let anyMatched = false;
    for (const spec of groupSpecs) {
      const satisfied = evaluateSpecification(spec, ctx);
      if (spec.required && !satisfied) {
        return false;
      }
      if (satisfied) {
        anyMatched = true;
      }
    }
    if (!anyMatched) {
      return false;
    }
  }

  return true;
}

export function evaluateCustomFormats(
  formats: readonly CustomFormat[],
  ctx: CustomFormatEvalContext,
  formatScores: Record<string, number> = {}
): { matched: MatchedCustomFormat[]; totalScore: number } {
  const matched: MatchedCustomFormat[] = [];
  let totalScore = 0;

  for (const cf of formats) {
    if (evaluateCustomFormat(cf, ctx)) {
      const score = Number.isFinite(formatScores[cf.id]) ? Math.trunc(formatScores[cf.id]) : 0;
      matched.push({ id: cf.id, name: cf.name, score });
      totalScore += score;
    }
  }

  matched.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }));
  return { matched, totalScore };
}

function generateCustomFormatId(name: string, index: number): string {
  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `cf-${slug || 'format'}-${Date.now().toString(36)}-${index}`;
}

function normalizeSpecFields(
  impl: CustomFormatSpecImplementation,
  rawFields: unknown
): { ok: true; fields: Record<string, string | number | boolean> } | { ok: false; error: string } {
  const rawMap: Record<string, unknown> = {};
  if (Array.isArray(rawFields)) {
    for (const item of rawFields) {
      if (item && typeof item === 'object' && typeof (item as { name?: unknown }).name === 'string') {
        rawMap[(item as { name: string }).name] = (item as { value?: unknown }).value;
      }
    }
  } else if (rawFields && typeof rawFields === 'object') {
    Object.assign(rawMap, rawFields as Record<string, unknown>);
  }

  const allowedKeys = new Set(Object.keys(CUSTOM_FORMAT_SPEC_META[impl].defaultFields));
  for (const key of Object.keys(rawMap)) {
    if (!allowedKeys.has(key)) {
      return {
        ok: false,
        error: `Campo "${key}" não é suportado pela condição ${impl}.`,
      };
    }
  }

  switch (impl) {
    case 'ReleaseTitleSpecification':
    case 'ReleaseGroupSpecification': {
      const val = typeof rawMap.value === 'string' ? rawMap.value : String(rawMap.value ?? '');
      if (!val.trim()) {
        return { ok: false, error: `A condição ${impl} exige uma expressão regular em "value".` };
      }
      if (!compileSafeReleaseRegex(val)) {
        return { ok: false, error: `Expressão regular inválida em ${impl}: "${val}".` };
      }
      return { ok: true, fields: { value: val } };
    }
    case 'SourceSpecification': {
      const val = Number(rawMap.value);
      if (!VALID_SOURCE_VALUES.has(val)) {
        return { ok: false, error: `Valor de fonte inválido: ${String(rawMap.value)}.` };
      }
      return { ok: true, fields: { value: val } };
    }
    case 'ResolutionSpecification': {
      const val = Number(rawMap.value);
      if (!VALID_RESOLUTION_VALUES.has(val)) {
        return { ok: false, error: `Valor de resolução inválido: ${String(rawMap.value)}.` };
      }
      return { ok: true, fields: { value: val } };
    }
    case 'LanguageSpecification': {
      const val = Number(rawMap.value);
      if (!VALID_LANGUAGE_IDS.has(val)) {
        return { ok: false, error: `ID de idioma inválido: ${String(rawMap.value)}.` };
      }
      const exceptLanguage = Boolean(rawMap.exceptLanguage);
      return { ok: true, fields: { value: val, exceptLanguage } };
    }
    case 'IndexerFlagSpecification': {
      const val = Number(rawMap.value);
      if (!VALID_INDEXER_FLAG_VALUES.has(val)) {
        return { ok: false, error: `Flag de indexador inválida: ${String(rawMap.value)}.` };
      }
      return { ok: true, fields: { value: val } };
    }
    case 'ReleaseTypeSpecification': {
      const val = Number(rawMap.value);
      if (!VALID_RELEASE_TYPE_VALUES.has(val)) {
        return { ok: false, error: `Tipo de lançamento inválido: ${String(rawMap.value)}.` };
      }
      return { ok: true, fields: { value: val } };
    }
    case 'SizeSpecification': {
      const min = Number(rawMap.min ?? 0);
      const max = Number(rawMap.max ?? 0);
      if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max <= min) {
        return { ok: false, error: 'Limites de tamanho inválidos (máximo deve ser maior que mínimo).' };
      }
      return { ok: true, fields: { min, max } };
    }
  }
}

function extractRawSpecObject(rawSpec: unknown): {
  implementation: string;
  name?: unknown;
  negate?: unknown;
  required?: unknown;
  fields: unknown;
} | null {
  if (!rawSpec || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) return null;
  const s = rawSpec as Record<string, unknown>;

  // Support internal SQLite snapshot wrapper: { type: "ReleaseTitleSpecification", body: { ... } }
  if (typeof s.type === 'string' && s.body && typeof s.body === 'object' && !Array.isArray(s.body)) {
    const body = s.body as Record<string, unknown>;
    const fields: Record<string, unknown> = {};
    if (body.value !== undefined) fields.value = body.value;
    if (body.exceptLanguage !== undefined) fields.exceptLanguage = body.exceptLanguage;
    if (body.min !== undefined) fields.min = body.min;
    if (body.max !== undefined) fields.max = body.max;
    return {
      implementation: s.type.trim(),
      name: body.name,
      negate: body.negate,
      required: body.required,
      fields,
    };
  }

  return {
    implementation: String(s.implementation || '').trim(),
    name: s.name,
    negate: s.negate,
    required: s.required,
    fields: s.fields,
  };
}

export function sanitizeCustomFormats(raw: unknown): CustomFormat[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomFormat[] = [];
  const seenIds = new Set<string>();

  for (let idx = 0; idx < raw.length; idx += 1) {
    const item = raw[idx];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) continue;
    const specsRaw = Array.isArray(obj.specifications) ? obj.specifications : [];
    const specifications: CustomFormatSpecification[] = [];
    for (const s of specsRaw) {
      const extracted = extractRawSpecObject(s);
      if (!extracted) continue;
      if (!VALID_IMPL_SET.has(extracted.implementation)) continue;
      const typedImpl = extracted.implementation as CustomFormatSpecImplementation;
      const normalized = normalizeSpecFields(typedImpl, extracted.fields);
      if (!normalized.ok) continue;
      specifications.push({
        name:
          typeof extracted.name === 'string' && extracted.name.trim()
            ? extracted.name.trim()
            : CUSTOM_FORMAT_SPEC_META[typedImpl].labelPt,
        implementation: typedImpl,
        negate: Boolean(extracted.negate),
        required: Boolean(extracted.required),
        fields: normalized.fields,
      });
    }
    if (specifications.length === 0) continue;
    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : generateCustomFormatId(name, idx);
    const id = seenIds.has(rawId) ? `${rawId}-${idx}` : rawId;
    seenIds.add(id);
    out.push({
      id,
      name,
      includeCustomFormatWhenRenaming: Boolean(obj.includeCustomFormatWhenRenaming),
      specifications,
    });
  }

  return out;
}

export type ImportCustomFormatsResult =
  | { ok: true; formats: CustomFormat[] }
  | { ok: false; error: string };

export function importCustomFormatsFromJson(rawJson: string): ImportCustomFormatsResult {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, error: 'Cole ou selecione um conteúdo JSON válido.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'JSON inválido ou malformado.' };
  }

  const list = Array.isArray(parsed) ? parsed : [parsed];
  if (list.length === 0) {
    return { ok: false, error: 'O JSON não contém nenhum formato personalizado.' };
  }

  const formats: CustomFormat[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, error: `Item #${i + 1} não é um objeto JSON de formato personalizado.` };
    }
    const obj = entry as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) {
      return { ok: false, error: `Item #${i + 1} está sem o campo obrigatório "name".` };
    }
    if (!Array.isArray(obj.specifications) || obj.specifications.length === 0) {
      return {
        ok: false,
        error: `O formato "${name}" precisa ter ao menos uma condição em "specifications".`,
      };
    }

    const specs: CustomFormatSpecification[] = [];
    for (let j = 0; j < obj.specifications.length; j += 1) {
      const extracted = extractRawSpecObject(obj.specifications[j]);
      if (!extracted) {
        return { ok: false, error: `Condição #${j + 1} de "${name}" é inválida.` };
      }
      if (!VALID_IMPL_SET.has(extracted.implementation)) {
        return {
          ok: false,
          error: `Condição desconhecida "${extracted.implementation}" no formato "${name}".`,
        };
      }
      const typedImpl = extracted.implementation as CustomFormatSpecImplementation;
      const fieldsRes = normalizeSpecFields(typedImpl, extracted.fields);
      if (!fieldsRes.ok) {
        return { ok: false, error: `Formato "${name}": ${fieldsRes.error}` };
      }
      specs.push({
        name:
          typeof extracted.name === 'string' && extracted.name.trim()
            ? extracted.name.trim()
            : CUSTOM_FORMAT_SPEC_META[typedImpl].implementationName,
        implementation: typedImpl,
        negate: Boolean(extracted.negate),
        required: Boolean(extracted.required),
        fields: fieldsRes.fields,
      });
    }

    formats.push({
      id: generateCustomFormatId(name, i),
      name,
      includeCustomFormatWhenRenaming: Boolean(obj.includeCustomFormatWhenRenaming),
      specifications: specs,
    });
  }

  return { ok: true, formats };
}

export function exportCustomFormatToJson(format: CustomFormat): string {
  const payload = {
    name: format.name,
    includeCustomFormatWhenRenaming: format.includeCustomFormatWhenRenaming,
    specifications: format.specifications.map((s) => ({
      name: s.name,
      implementation: s.implementation,
      negate: s.negate,
      required: s.required,
      fields: { ...s.fields },
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function exportCustomFormatsToJson(formats: readonly CustomFormat[]): string {
  if (formats.length === 1) {
    return exportCustomFormatToJson(formats[0]);
  }
  const payload = formats.map((format) => ({
    name: format.name,
    includeCustomFormatWhenRenaming: format.includeCustomFormatWhenRenaming,
    specifications: format.specifications.map((s) => ({
      name: s.name,
      implementation: s.implementation,
      negate: s.negate,
      required: s.required,
      fields: { ...s.fields },
    })),
  }));
  return JSON.stringify(payload, null, 2);
}
