import { useEffect, useRef, useState } from 'react';
import { controlTorrentDownload } from '../lib/offlineDownloads';
import type { TorrentTransferAction } from '../lib/torrents/torrentEngineClient';

/** Pauses, goes on with or stops a torrent, telling when it is being done and why it could not be. */
export function useTorrentControl(id: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = async (action: TorrentTransferAction) => {
    setBusy(true);
    setError('');
    let failure = '';
    try {
      await controlTorrentDownload(id, action);
    } catch (err) {
      failure = err instanceof Error ? err.message : 'O motor de torrent não respondeu.';
    }
    if (!mounted.current) return;
    setError(failure);
    setBusy(false);
  };
  return { busy, error, run };
}
