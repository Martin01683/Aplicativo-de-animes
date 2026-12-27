import { QueryClientContext, useMutation, useQuery, type QueryClient } from '@tanstack/react-query';
import { useContext } from 'react';
import {
  clearTorrentCache,
  getTorrentEngineSettings,
  saveTorrentEngineLimits,
  type TorrentEngineSettings,
} from '../torrents/torrentEngineClient.ts';
import type { TorrentEngineLimits } from '../torrents/torrentLibrary.ts';
import { anisyncQueryClient, queryKeys } from './queryClient.ts';

function useResolvedQueryClient(): QueryClient {
  return useContext(QueryClientContext) ?? anisyncQueryClient;
}

export function useTorrentEngineSettingsQuery() {
  const queryClient = useResolvedQueryClient();
  return useQuery<TorrentEngineSettings>(
    {
      queryKey: queryKeys.torrentEngineSettings,
      queryFn: () => getTorrentEngineSettings(),
      staleTime: 0,
      gcTime: 0,
      retry: false,
      networkMode: 'always',
    },
    queryClient
  );
}

export function useSaveTorrentLimitsMutation() {
  const queryClient = useResolvedQueryClient();
  return useMutation<TorrentEngineLimits, Error, TorrentEngineLimits>(
    {
      mutationFn: (next) => saveTorrentEngineLimits(next),
      networkMode: 'always',
      onSuccess: (saved) => {
        queryClient.setQueryData<TorrentEngineSettings>(
          queryKeys.torrentEngineSettings,
          (prev) => (prev ? { ...prev, limits: saved } : prev)
        );
      },
    },
    queryClient
  );
}

export function useClearTorrentCacheMutation() {
  const queryClient = useResolvedQueryClient();
  return useMutation<number, Error, void>(
    {
      mutationFn: () => clearTorrentCache(),
      networkMode: 'always',
      onSuccess: (cacheBytes) => {
        queryClient.setQueryData<TorrentEngineSettings>(
          queryKeys.torrentEngineSettings,
          (prev) => (prev ? { ...prev, cacheBytes } : prev)
        );
      },
    },
    queryClient
  );
}
