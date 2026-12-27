import { Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { formatOfflineBytes } from '../../lib/offlineDownloadMeta';
import {
  useClearTorrentCacheMutation,
  useSaveTorrentLimitsMutation,
  useTorrentEngineSettingsQuery,
} from '../../lib/query/useTorrentQueries';
import {
  DEFAULT_SEEDING_CONFIG,
  type TorrentIndexerSeedingConfig,
} from '../../lib/torrents/indexerTypes';
import {
  DEFAULT_TORRENT_ENGINE_LIMITS,
  defaultTorrentEngineLimits,
  type TorrentEngineLimits,
  type TorrentStreamBufferMode,
} from '../../lib/torrents/torrentLibrary';
import { StyledSelect } from '../StyledSelect';
import { ToggleSwitch } from '../ToggleSwitch';
import { SeedingCriteriaFields } from './SeedingCriteriaFields';

type NumericLimit = Exclude<keyof TorrentEngineLimits, 'wifiOnly' | 'streamBufferMode'>;

const KB = 1024;
const MB = 1024 * KB;
const OTHER = 'other';
const BUTTON =
  'inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/12 bg-[#0d0f12] px-3 text-xs font-medium text-slate-100 transition-colors hover:border-[#f97316]/60 disabled:opacity-50 md:bg-[#151921]';

const DOWNLOAD_SPEEDS = [1, 2, 5, 10, 20].map((n) => n * MB);
const UPLOAD_SPEEDS = [256 * KB, 512 * KB, MB, 2 * MB, 5 * MB];

const speedText = (bytes: number) => {
  const [value, unit] = bytes >= MB ? [bytes / MB, 'MB/s'] : [bytes / KB, 'KB/s'];
  return `${value.toLocaleString('pt-BR', { maximumFractionDigits: unit === 'KB/s' ? 0 : 2 })} ${unit}`;
};

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h4 className="px-1 text-sm font-semibold text-white">{title}</h4>
      <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#151921] md:bg-[#0d0f12]/70">{children}</div>
    </section>
  );
}

const ROW = 'flex flex-col items-start gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between';

function RowText({ title, hint }: { title: string; hint: string }) {
  return (
    <>
      <span className="block text-sm font-medium text-slate-100">{title}</span>
      <span className="mt-0.5 block text-xs leading-relaxed text-slate-400">{hint}</span>
    </>
  );
}

/** A limit chosen from a list, or written when none of the list serves. */
function LimitRow({
  name,
  title,
  hint,
  value,
  choices,
  speed = false,
  onSave,
}: {
  name: NumericLimit;
  title: string;
  hint: string;
  value: number;
  choices: readonly number[];
  /** In bytes per second, written in MB/s. */
  speed?: boolean;
  onSave: (value: number) => Promise<boolean>;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const standard = DEFAULT_TORRENT_ENGINE_LIMITS[name];
  const text = (n: number) => {
    const written = n === 0 ? 'Sem limite' : speed ? speedText(n) : String(n);
    return n === standard && n > 0 ? `${written} (padrão)` : written;
  };
  const listed = [...new Set([...choices, ...(value > 0 ? [value] : [])])].sort((a, b) => a - b);
  const typed = Number((draft ?? '').replace(',', '.'));
  const usable = Math.round(typed * (speed ? MB : 1));
  const valid = Number.isFinite(typed) && usable >= (speed ? KB : 1);

  return (
    <div className={ROW}>
      <label htmlFor={id} className="w-full min-w-0 sm:flex-1">
        <RowText title={title} hint={hint} />
      </label>
      <div className="w-full shrink-0 space-y-2 sm:w-44">
        <StyledSelect
          id={id}
          aria-label={title}
          value={draft === null ? value : OTHER}
          onChange={(e) => {
            if (e.target.value === OTHER) {
              setDraft('');
              return;
            }
            setDraft(null);
            void onSave(Number(e.target.value));
          }}
          surfaceClassName="min-h-[40px] font-medium text-slate-100 md:bg-[#151921]"
          options={[
            { value: 0, label: text(0) },
            ...listed.map((n) => ({ value: n, label: text(n) })),
            { value: OTHER, label: 'Outro valor...' },
          ]}
        />
        {draft !== null && (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!valid) return;
              void onSave(usable).then((done) => {
                if (done) setDraft(null);
              });
            }}
          >
            <span className="relative min-w-0 flex-1">
              <input
                autoFocus
                inputMode={speed ? 'decimal' : 'numeric'}
                aria-label={speed ? `${title} em MB/s` : `${title}: outro valor`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                className={`h-10 w-full rounded-lg border border-white/12 bg-[#0d0f12] pl-3 text-xs tabular-nums text-white focus:border-[#f97316] focus:outline-none ${speed ? 'pr-12' : 'pr-3'}`}
              />
              {speed && (
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[11px] text-slate-400">MB/s</span>
              )}
            </span>
            <button type="submit" disabled={!valid} className={BUTTON}>
              Usar
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

/** How the torrent engine behaves: speed, queue, connections and what it keeps on disk. */
export function TorrentPanel({
  isNativeAndroid,
  globalSeeding,
  onChangeGlobalSeeding,
  onOpenIndexers,
}: {
  isNativeAndroid: boolean;
  globalSeeding: TorrentIndexerSeedingConfig;
  onChangeGlobalSeeding: (next: TorrentIndexerSeedingConfig) => void;
  onOpenIndexers: () => void;
}) {
  const [saveError, setSaveError] = useState('');
  const bufferModeId = useId();
  const defaultLimits = defaultTorrentEngineLimits(isNativeAndroid);
  const settingsQuery = useTorrentEngineSettingsQuery();
  const saveLimitsMutation = useSaveTorrentLimitsMutation();
  const clearCacheMutation = useClearTorrentCacheMutation();
  const limits = settingsQuery.isError ? null : (settingsQuery.data?.limits ?? null);
  const cacheBytes = settingsQuery.data?.cacheBytes ?? 0;
  const clearing = clearCacheMutation.isPending;

  if (!limits) {
    const loadError = settingsQuery.isError
      ? errorText(settingsQuery.error, 'Não foi possível ler as configurações de torrent.')
      : '';
    return (
      <div data-torrent-panel="true" className="rounded-xl border border-white/10 bg-[#151921] p-4 md:bg-[#0d0f12]/70">
        {loadError ? (
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p role="alert" className="text-xs leading-relaxed text-rose-200">
              Não deu para ler as configurações do torrent. {loadError}
            </p>
            <button type="button" onClick={() => void settingsQuery.refetch()} className={BUTTON}>
              Tentar de novo
            </button>
          </div>
        ) : (
          <p role="status" className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#f97316]" />
            Lendo as configurações do torrent...
          </p>
        )}
      </div>
    );
  }

  const save = async (next: TorrentEngineLimits) => {
    setSaveError('');
    try {
      await saveLimitsMutation.mutateAsync(next);
      return true;
    } catch (err) {
      setSaveError(errorText(err, 'Não foi possível salvar as configurações de torrent.'));
      return false;
    }
  };
  const clearCache = async () => {
    setSaveError('');
    try {
      await clearCacheMutation.mutateAsync();
    } catch (err) {
      setSaveError(errorText(err, 'Não foi possível limpar o cache de torrent.'));
    }
  };
  const row = (name: NumericLimit, title: string, hint: string, choices: readonly number[], speed = false) => (
    <LimitRow
      name={name}
      title={title}
      hint={hint}
      choices={choices}
      speed={speed}
      value={limits[name]}
      onSave={(value) => save({ ...limits, [name]: value })}
    />
  );
  const limitsChanged = (Object.keys(defaultLimits) as Array<keyof TorrentEngineLimits>).some(
    (key) => limits[key] !== defaultLimits[key]
  );
  const seedingChanged =
    globalSeeding.enabled !== DEFAULT_SEEDING_CONFIG.enabled ||
    globalSeeding.ratioLimit !== DEFAULT_SEEDING_CONFIG.ratioLimit ||
    globalSeeding.seedTimeMinutes !== DEFAULT_SEEDING_CONFIG.seedTimeMinutes ||
    (globalSeeding.seasonPackSeedGoal ?? 0) !== (DEFAULT_SEEDING_CONFIG.seasonPackSeedGoal ?? 0) ||
    (globalSeeding.seasonPackRatioLimit ?? null) !== (DEFAULT_SEEDING_CONFIG.seasonPackRatioLimit ?? null) ||
    (globalSeeding.seasonPackSeedTimeMinutes ?? null) !== (DEFAULT_SEEDING_CONFIG.seasonPackSeedTimeMinutes ?? null) ||
    globalSeeding.wifiOnlyOnAndroid !== DEFAULT_SEEDING_CONFIG.wifiOnlyOnAndroid;
  const changed = limitsChanged || seedingChanged;

  const resetToDefaults = async () => {
    if (seedingChanged) {
      onChangeGlobalSeeding({ ...DEFAULT_SEEDING_CONFIG });
    }
    if (limitsChanged) {
      await save({ ...defaultLimits });
    }
  };

  return (
    <div className="space-y-5" data-torrent-panel="true">
      <Group title="Velocidade">
        {row('downloadRateLimit', 'Limite de download', 'Soma de tudo o que baixa ou toca por torrent.', DOWNLOAD_SPEEDS, true)}
        {row('uploadRateLimit', 'Limite de envio', 'O que você manda para outras pessoas. Limite se a internet ficar lenta enquanto semeia.', UPLOAD_SPEEDS, true)}
      </Group>

      <Group title="Fila">
        {row('maxActiveDownloads', 'Baixando ao mesmo tempo', 'Os outros torrents esperam a vez.', [1, 2, 3, 4, 6, 10])}
        {row('maxActiveSeeds', 'Semeando ao mesmo tempo', 'Torrents já baixados que você compartilha de uma vez.', [1, 3, 5, 8, 15])}
        <div className="space-y-3 px-4 py-4">
          <div className="flex items-center justify-between gap-4">
            <label htmlFor="torrent-global-seeding" className="min-w-0 flex-1 cursor-pointer">
              <RowText
                title="Semear após baixar (global)"
                hint="Desativado por padrão (para automaticamente em 100%). Vale para indexadores configurados para seguir o global."
              />
            </label>
            <ToggleSwitch
              id="torrent-global-seeding"
              checked={globalSeeding.enabled}
              onChange={(enabled) => onChangeGlobalSeeding({ ...globalSeeding, enabled })}
              label="Semear após baixar (global)"
            />
          </div>
          {globalSeeding.enabled && (
            <SeedingCriteriaFields
              value={globalSeeding}
              isNativeAndroid={isNativeAndroid}
              onChange={onChangeGlobalSeeding}
              inputSurfaceClassName="bg-[#0d0f12] md:bg-[#151921]"
            />
          )}
        </div>
        <div className={ROW}>
          <div className="w-full min-w-0 sm:flex-1">
            <RowText
              title="Quando parar de semear por indexador"
              hint="Em cada indexador você pode seguir o global, desligar a semeadura ou definir regras próprias."
            />
          </div>
          <button type="button" onClick={onOpenIndexers} className={`${BUTTON} w-full shrink-0 sm:w-44`}>
            Abrir Indexadores
          </button>
        </div>
        {isNativeAndroid && (
          <div className="flex items-center justify-between gap-4 px-4 py-4">
            <label htmlFor="torrent-wifi-only" className="min-w-0 flex-1 cursor-pointer">
              <RowText
                title="Usar torrent somente no Wi-Fi"
                hint="Nos dados móveis os torrents esperam e continuam sozinhos quando o Wi-Fi volta."
              />
            </label>
            <ToggleSwitch
              id="torrent-wifi-only"
              checked={limits.wifiOnly}
              onChange={(wifiOnly) => void save({ ...limits, wifiOnly })}
              label="Usar torrent somente no Wi-Fi"
            />
          </div>
        )}
      </Group>

      <Group title="Conexões">
        {row('maxConnections', 'Conexões no total', 'Mais conexões acham mais peers, mas podem deixar a internet da casa lenta.', [50, 100, 160, 300, 500])}
        {row('maxConnectionsPerTorrent', 'Conexões por torrent', 'Impede que um torrent só ocupe todas as conexões.', [20, 50, 100])}
      </Group>

      <Group title="Armazenamento">
        <div className={ROW}>
          <label htmlFor={bufferModeId} className="w-full min-w-0 sm:flex-1">
            <RowText
              title="Buffer do streaming"
              hint="Define se o streaming pré-carrega o episódio inteiro no cache temporário ou apenas 48 MB à frente do player."
            />
          </label>
          <div className="w-full shrink-0 sm:w-56">
            <StyledSelect
              id={bufferModeId}
              aria-label="Buffer do streaming"
              value={limits.streamBufferMode}
              onChange={(e) => {
                const streamBufferMode: TorrentStreamBufferMode =
                  e.target.value === 'window' ? 'window' : 'full';
                void save({ ...limits, streamBufferMode });
              }}
              surfaceClassName="min-h-[40px] font-medium text-slate-100 md:bg-[#151921]"
              options={[
                {
                  value: 'full',
                  label: isNativeAndroid ? 'Episódio inteiro' : 'Episódio inteiro (padrão)',
                },
                {
                  value: 'window',
                  label: isNativeAndroid ? 'Buffer limitado (48 MB) (padrão)' : 'Buffer limitado (48 MB)',
                },
              ]}
            />
          </div>
        </div>
        <div className={ROW}>
          <div className="w-full min-w-0 sm:flex-1">
            <RowText
              title={`Cache: ${cacheBytes > 0 ? formatOfflineBytes(cacheBytes) : 'Vazio'}`}
              hint="Vídeos que você assistiu por torrent sem baixar. Limpar não apaga os episódios salvos."
            />
          </div>
          <button
            type="button"
            disabled={clearing || cacheBytes <= 0}
            onClick={() => void clearCache()}
            className={`${BUTTON} w-full shrink-0 sm:w-44`}
          >
            {clearing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            Limpar
          </button>
        </div>
      </Group>

      {(saveError || changed) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
          {saveError ? (
            <p role="alert" className="text-xs text-rose-300">
              {saveError}
            </p>
          ) : (
            <span />
          )}
          {changed && (
            <button type="button" onClick={() => void resetToDefaults()} className={BUTTON}>
              <RotateCcw className="h-3.5 w-3.5" />
              Voltar ao padrão
            </button>
          )}
        </div>
      )}
    </div>
  );
}
