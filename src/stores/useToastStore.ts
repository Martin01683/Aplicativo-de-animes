import { create } from 'zustand';
import {
  dismissToastItem,
  enqueueToastItem,
  type AppNotificationToast,
  type ToastKind,
} from '../lib/notifications.ts';

export interface ShowToastOptions {
  kind?: ToastKind;
  description?: string;
  poster?: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
  dedupeKey?: string;
}

export interface ToastStoreState {
  toasts: AppNotificationToast[];
  showToast: (message: string, options?: ShowToastOptions) => void;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
}

let toastCounter = 0;

export const useToastStore = create<ToastStoreState>((set) => ({
  toasts: [],

  showToast: (message, options) => {
    const id = `toast-${++toastCounter}-${Date.now()}`;
    const inferredKind: ToastKind =
      options?.kind ||
      (/falha|erro|não foi possível|bloquead/i.test(message)
        ? 'warning'
        : /ativad|adicionado|concluíd|restaurad|reativad/i.test(message)
          ? 'success'
          : 'info');
    const item: AppNotificationToast = {
      id,
      kind: inferredKind,
      title: message,
      description: options?.description,
      poster: options?.poster,
      actionLabel: options?.actionLabel,
      onAction: options?.onAction,
      durationMs: options?.durationMs ?? (options?.actionLabel ? 6500 : 3800),
      dedupeKey: options?.dedupeKey,
    };
    set((state) => ({ toasts: enqueueToastItem(state.toasts, item, 3) }));
  },

  dismissToast: (id) =>
    set((state) => ({ toasts: dismissToastItem(state.toasts, id) })),

  clearToasts: () => set({ toasts: [] }),
}));
