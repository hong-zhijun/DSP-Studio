import { create } from 'zustand';
import {
  fetchCurrentUser,
  loginWithPassword,
  logoutSession,
  registerWithPassword,
  type AuthUser,
} from '@/services/api/authApi';
import type { SaveEnvelope, WorkspaceSavePayload } from '@/services/persistence';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';
export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface VisitorModeState {
  active: boolean;
  ownerUsername: string | null;
  ownerCreatedAt: number | null;
  snapshotUpdatedAt: number | null;
  ownBackup: SaveEnvelope<WorkspaceSavePayload> | null;
}

export interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  submitting: boolean;
  visitorMode: VisitorModeState;
  cloudSyncStatus: CloudSyncStatus;
  lastCloudSyncedAt: number | null;

  checkSession: () => Promise<AuthUser | null>;
  login: (username: string, password: string) => Promise<AuthUser>;
  register: (username: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;

  enterVisitorMode: (params: {
    ownerUsername: string;
    ownerCreatedAt: number;
    snapshotUpdatedAt: number | null;
    ownBackup: SaveEnvelope<WorkspaceSavePayload>;
  }) => void;
  exitVisitorMode: () => SaveEnvelope<WorkspaceSavePayload> | null;
  setCloudSyncStatus: (status: CloudSyncStatus, syncedAt?: number) => void;
}

const EMPTY_VISITOR: VisitorModeState = {
  active: false,
  ownerUsername: null,
  ownerCreatedAt: null,
  snapshotUpdatedAt: null,
  ownBackup: null,
};

export const useAuthStore = create<AuthState>((set, get) => ({
  status: 'loading',
  user: null,
  submitting: false,
  visitorMode: EMPTY_VISITOR,
  cloudSyncStatus: 'idle',
  lastCloudSyncedAt: null,

  checkSession: async () => {
    set({ status: 'loading' });
    try {
      const user = await fetchCurrentUser();
      set({
        user,
        status: user ? 'authenticated' : 'unauthenticated',
        visitorMode: EMPTY_VISITOR,
      });
      return user;
    } catch {
      set({
        user: null,
        status: 'unauthenticated',
        visitorMode: EMPTY_VISITOR,
      });
      return null;
    }
  },

  login: async (username, password) => {
    set({ submitting: true });
    try {
      const user = await loginWithPassword(username, password);
      set({
        user,
        status: 'authenticated',
        submitting: false,
        visitorMode: EMPTY_VISITOR,
      });
      return user;
    } catch (err) {
      set({ submitting: false });
      throw err;
    }
  },

  register: async (username, password) => {
    set({ submitting: true });
    try {
      const user = await registerWithPassword(username, password);
      set({
        user,
        status: 'authenticated',
        submitting: false,
        visitorMode: EMPTY_VISITOR,
      });
      return user;
    } catch (err) {
      set({ submitting: false });
      throw err;
    }
  },

  logout: async () => {
    set({ submitting: true });
    try {
      await logoutSession();
    } finally {
      set({
        user: null,
        status: 'unauthenticated',
        submitting: false,
        visitorMode: EMPTY_VISITOR,
        cloudSyncStatus: 'idle',
        lastCloudSyncedAt: null,
      });
    }
  },

  enterVisitorMode: ({ ownerUsername, ownerCreatedAt, snapshotUpdatedAt, ownBackup }) => {
    set((state) => ({
      visitorMode: {
        active: true,
        ownerUsername,
        ownerCreatedAt,
        snapshotUpdatedAt,
        // Preserve original backup if jumping directly from neighbor A to neighbor B
        ownBackup: state.visitorMode.ownBackup ?? ownBackup,
      },
    }));
  },

  exitVisitorMode: () => {
    const backup = get().visitorMode.ownBackup;
    set({ visitorMode: EMPTY_VISITOR });
    return backup;
  },

  setCloudSyncStatus: (cloudSyncStatus, syncedAt) =>
    set((state) => ({
      cloudSyncStatus,
      lastCloudSyncedAt: syncedAt ?? state.lastCloudSyncedAt,
    })),
}));
