import { create } from 'zustand';
import {
  fetchCurrentUser,
  loginWithPassword,
  logoutSession,
  registerWithPassword,
  updateUserProfile,
  type AuthUser,
} from '@/services/api/authApi';
import {
  setActiveStorageUserId,
  type SaveEnvelope,
  type WorkspaceSavePayload,
} from '@/services/persistence';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';
export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface VisitorModeState {
  active: boolean;
  ownerUsername: string | null;
  ownerDisplayName?: string | null;
  ownerHomePlanetName?: string | null;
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
  register: (
    username: string,
    password: string,
    displayName?: string,
  ) => Promise<AuthUser>;
  updateProfile: (payload: { displayName: string }) => Promise<AuthUser>;
  logout: () => Promise<void>;

  enterVisitorMode: (params: {
    ownerUsername: string;
    ownerDisplayName?: string | null;
    ownerHomePlanetName?: string | null;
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
  ownerDisplayName: null,
  ownerHomePlanetName: null,
  ownerCreatedAt: null,
  snapshotUpdatedAt: null,
  ownBackup: null,
};

const COPIED_BLUEPRINTS_STORAGE_KEY = 'dsp-studio:copied-blueprints';

let beforeLogoutHandler: (() => Promise<void>) | null = null;

export function registerBeforeLogoutHandler(
  handler: (() => Promise<void>) | null,
): void {
  beforeLogoutHandler = handler;
}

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
      setActiveStorageUserId(user ? user.id : null);
      set({
        user,
        status: user ? 'authenticated' : 'unauthenticated',
        visitorMode: EMPTY_VISITOR,
      });
      return user;
    } catch {
      setActiveStorageUserId(null);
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
      setActiveStorageUserId(user.id);
      set({
        user,
        status: 'authenticated',
        submitting: false,
        visitorMode: EMPTY_VISITOR,
        cloudSyncStatus: 'idle',
        lastCloudSyncedAt: null,
      });
      return user;
    } catch (err) {
      set({ submitting: false });
      throw err;
    }
  },

  register: async (username, password, displayName) => {
    set({ submitting: true });
    try {
      const user = await registerWithPassword(username, password, displayName);
      setActiveStorageUserId(user.id);
      set({
        user,
        status: 'authenticated',
        submitting: false,
        visitorMode: EMPTY_VISITOR,
        cloudSyncStatus: 'idle',
        lastCloudSyncedAt: null,
      });
      return user;
    } catch (err) {
      set({ submitting: false });
      throw err;
    }
  },

  updateProfile: async (payload) => {
    const updatedUser = await updateUserProfile(payload);
    set({ user: updatedUser });
    return updatedUser;
  },

  logout: async () => {
    const wasAuthenticated = get().status === 'authenticated';
    set({ submitting: true });
    try {
      if (wasAuthenticated && beforeLogoutHandler) {
        await beforeLogoutHandler().catch(() => undefined);
      }
      await logoutSession();
    } finally {
      setActiveStorageUserId(null);
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.removeItem(COPIED_BLUEPRINTS_STORAGE_KEY);
        }
      } catch {
        // Ignore storage cleanup error
      }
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

  enterVisitorMode: ({
    ownerUsername,
    ownerDisplayName,
    ownerHomePlanetName,
    ownerCreatedAt,
    snapshotUpdatedAt,
    ownBackup,
  }) => {
    set((state) => ({
      visitorMode: {
        active: true,
        ownerUsername,
        ownerDisplayName: ownerDisplayName?.trim() || ownerUsername,
        ownerHomePlanetName: ownerHomePlanetName?.trim() || null,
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
