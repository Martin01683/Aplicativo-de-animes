import { create } from 'zustand';
import {
  getOfflineDownloadsSnapshot,
  subscribeOfflineDownloads,
  type OfflineDownloadRecord,
} from '../lib/offlineDownloads.ts';

export interface DownloadsStoreState {
  records: OfflineDownloadRecord[];
  syncFromStorage: () => void;
}

export const useDownloadsStore = create<DownloadsStoreState>((set) => ({
  records: getOfflineDownloadsSnapshot(),
  syncFromStorage: () => set({ records: getOfflineDownloadsSnapshot() }),
}));

// Keep Zustand store synchronized with offlineDownloads mutations from both Web & Android native events
subscribeOfflineDownloads(() => {
  useDownloadsStore.setState({ records: getOfflineDownloadsSnapshot() });
});
