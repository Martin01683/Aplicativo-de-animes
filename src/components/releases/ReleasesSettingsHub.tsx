import { useState } from 'react';
import {
  Layers,
  Magnet,
  Radio,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type { AppSettings } from '../../lib/settings';
import { CustomFormatsPanel } from './CustomFormatsPanel';
import { IndexersPanel } from './IndexersPanel';
import { ProfilesPanel } from './ProfilesPanel';
import { QualityDefinitionsPanel } from './QualityDefinitionsPanel';
import { TorrentPanel } from './TorrentPanel';

export type ReleasesSubTabId =
  | 'profiles'
  | 'quality'
  | 'customFormats'
  | 'indexers'
  | 'torrent';

interface ReleasesSettingsHubProps {
  settings: AppSettings;
  isNativeAndroid: boolean;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  initialSubTab?: ReleasesSubTabId;
}

const SUBTABS: ReadonlyArray<{
  id: ReleasesSubTabId;
  label: string;
  mobileLabel?: string;
  icon: typeof Layers;
}> = [
  { id: 'profiles', label: 'Perfis', icon: Layers },
  { id: 'quality', label: 'Qualidade', icon: SlidersHorizontal },
  {
    id: 'customFormats',
    label: 'Formatos personalizados',
    mobileLabel: 'Formatos',
    icon: Sparkles,
  },
  { id: 'indexers', label: 'Indexadores', icon: Radio },
  { id: 'torrent', label: 'Torrent', icon: Magnet },
];

export function ReleasesSettingsHub({
  settings,
  isNativeAndroid,
  onUpdateSettings,
  initialSubTab = 'profiles',
}: ReleasesSettingsHubProps) {
  const [activeTab, setActiveTab] = useState<ReleasesSubTabId>(initialSubTab);

  return (
    <div className="space-y-4" data-settings-panel="releases">
      {/* Top Sub-tabs */}
      <div
        role="tablist"
        aria-label="Seções de Torrents e Releases"
        className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-[#151921] p-1.5 sm:flex sm:flex-wrap md:bg-[#0d0f12]/70"
      >
        {SUBTABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-label={tab.mobileLabel ? tab.label : undefined}
              title={tab.label}
              data-releases-subtab={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex min-h-[38px] w-full min-w-0 items-center max-sm:last:odd:col-span-2 justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors sm:min-h-[36px] sm:w-auto sm:shrink-0 sm:justify-start sm:whitespace-nowrap sm:px-3 ${
                active
                  ? 'bg-[#f97316] text-[#0d0f12]'
                  : 'text-slate-300 hover:bg-white/6 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              {tab.mobileLabel ? (
                <>
                  <span aria-hidden="true" className="truncate sm:hidden">
                    {tab.mobileLabel}
                  </span>
                  <span aria-hidden="true" className="hidden sm:inline">
                    {tab.label}
                  </span>
                </>
              ) : (
                <span className="truncate">{tab.label}</span>
              )}
            </button>
          );
        })}
      </div>

      {activeTab === 'profiles' && (
        <ProfilesPanel
          releaseConfig={settings.mediaReleases}
          onChangeConfig={(next) => onUpdateSettings({ mediaReleases: next })}
        />
      )}

      {activeTab === 'quality' && (
        <QualityDefinitionsPanel
          definitions={settings.mediaReleases.qualityDefinitions}
          onChange={(nextDefs) =>
            onUpdateSettings({
              mediaReleases: { ...settings.mediaReleases, qualityDefinitions: nextDefs },
            })
          }
        />
      )}

      {activeTab === 'customFormats' && (
        <CustomFormatsPanel
          releaseConfig={settings.mediaReleases}
          onChangeFormats={(nextFormats) =>
            onUpdateSettings({
              mediaReleases: { ...settings.mediaReleases, customFormats: nextFormats },
            })
          }
        />
      )}

      {activeTab === 'indexers' && (
        <IndexersPanel
          settings={settings.torrentIndexers}
          isNativeAndroid={isNativeAndroid}
          onChange={(next) => onUpdateSettings({ torrentIndexers: next })}
        />
      )}

      {activeTab === 'torrent' && (
        <TorrentPanel
          isNativeAndroid={isNativeAndroid}
          globalSeeding={settings.torrentIndexers.options.seeding}
          onChangeGlobalSeeding={(seeding) =>
            onUpdateSettings({
              torrentIndexers: {
                ...settings.torrentIndexers,
                options: { ...settings.torrentIndexers.options, seeding },
              },
            })
          }
          onOpenIndexers={() => setActiveTab('indexers')}
        />
      )}
    </div>
  );
}
