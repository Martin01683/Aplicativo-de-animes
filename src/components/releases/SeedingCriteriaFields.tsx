import {
  SEASON_PACK_SEED_GOAL_OPTIONS,
  type SeasonPackSeedGoalMode,
  type TorrentIndexerSeedingConfig,
} from '../../lib/torrents/indexerTypes';
import { StyledSelect } from '../StyledSelect';

interface SeedingCriteriaFieldsProps {
  value: TorrentIndexerSeedingConfig;
  isNativeAndroid: boolean;
  onChange: (next: TorrentIndexerSeedingConfig) => void;
  /** Optional input background override so the fields match both modal and panel surfaces. */
  inputSurfaceClassName?: string;
}

/** Shared ratio, time, season-pack and Android Wi-Fi fields for global and per-indexer seeding. */
export function SeedingCriteriaFields({
  value,
  isNativeAndroid,
  onChange,
  inputSurfaceClassName = 'bg-[#151921]',
}: SeedingCriteriaFieldsProps) {
  const inputClass = `min-h-[36px] rounded-lg border border-white/12 px-2.5 py-1 font-mono text-xs text-white focus:border-[#f97316] focus:outline-none ${inputSurfaceClassName}`;

  return (
    <div className="space-y-3 border-t border-white/8 pt-2.5">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <label className="space-y-1">
          <span className="block text-[11px] text-slate-400">Proporção de semeadura</span>
          <input
            type="number"
            min={0}
            step={0.1}
            placeholder="Sem limite"
            value={value.ratioLimit ?? ''}
            onChange={(e) => {
              const val = Number(e.target.value);
              onChange({
                ...value,
                ratioLimit: e.target.value.trim() && val > 0 ? val : null,
              });
            }}
            className={`w-32 ${inputClass}`}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-[11px] text-slate-400">Tempo de semeadura (min)</span>
          <input
            type="number"
            min={0}
            placeholder="Sem limite"
            value={value.seedTimeMinutes ?? ''}
            onChange={(e) => {
              const val = Math.trunc(Number(e.target.value));
              onChange({
                ...value,
                seedTimeMinutes: e.target.value.trim() && val > 0 ? val : null,
              });
            }}
            className={`w-32 ${inputClass}`}
          />
        </label>
        <label className="space-y-1">
          <span className="block text-[11px] text-slate-400">
            Meta de semeadura (pacotes de temporada)
          </span>
          <StyledSelect
            value={value.seasonPackSeedGoal ?? 0}
            onChange={(e) =>
              onChange({
                ...value,
                seasonPackSeedGoal: Number(e.target.value) as SeasonPackSeedGoalMode,
              })
            }
            wrapperClassName="w-full sm:w-56"
            surfaceClassName={inputSurfaceClassName}
            options={SEASON_PACK_SEED_GOAL_OPTIONS.map((opt) => ({
              value: opt.value,
              label: opt.label,
            }))}
          />
        </label>
      </div>

      {(value.seasonPackSeedGoal ?? 0) === 1 && (
        <div className="grid gap-2.5 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="block text-[11px] text-slate-400">
              Proporção de semeadura (pacote de temporada)
            </span>
            <input
              type="number"
              min={0}
              step={0.1}
              placeholder="Sem limite"
              value={value.seasonPackRatioLimit ?? ''}
              onChange={(e) => {
                const val = Number(e.target.value);
                onChange({
                  ...value,
                  seasonPackRatioLimit: e.target.value.trim() && val > 0 ? val : null,
                });
              }}
              className={`w-full ${inputClass}`}
            />
          </label>
          <label className="space-y-1">
            <span className="block text-[11px] text-slate-400">
              Tempo de semeadura do pacote de temporada (min)
            </span>
            <input
              type="number"
              min={0}
              placeholder="Sem limite"
              value={value.seasonPackSeedTimeMinutes ?? ''}
              onChange={(e) => {
                const val = Math.trunc(Number(e.target.value));
                onChange({
                  ...value,
                  seasonPackSeedTimeMinutes: e.target.value.trim() && val > 0 ? val : null,
                });
              }}
              className={`w-full ${inputClass}`}
            />
          </label>
        </div>
      )}

      {isNativeAndroid && (
        <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-slate-200">
          <input
            type="checkbox"
            checked={value.wifiOnlyOnAndroid}
            onChange={(e) =>
              onChange({
                ...value,
                wifiOnlyOnAndroid: e.target.checked,
              })
            }
            className="h-3.5 w-3.5 accent-[#f97316]"
          />
          <span>Somente Wi-Fi no Android</span>
        </label>
      )}
    </div>
  );
}
