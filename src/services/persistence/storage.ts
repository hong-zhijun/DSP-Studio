import { del, get, set, setMany } from 'idb-keyval';
import {
  createSaveEnvelope,
  migrateAndValidateEnvelope,
  type ParseEnvelopeResult,
  type SaveEnvelope,
  type WorkspaceSavePayload,
} from './schema';

const LEGACY_INDEXED_DB_STORAGE_KEY = 'dsp-studio:workspace:primary';
const INDEXED_DB_STORAGE_KEY = 'dsp-studio:workspace:v3';
const INDEXED_DB_SYNC_META_KEY = 'dsp-studio:workspace:v3:sync-meta';

let activeStorageUserId: string | number | null = null;
let localDirtyGeneration = 0;
let cloudSyncQueue: Promise<unknown> = Promise.resolve();
const cachedSyncMetaByKey = new Map<string, WorkspaceSyncMeta>();

export interface WorkspaceSyncMeta {
  /** Server updatedAt of the last cloud snapshot this browser hydrated from or uploaded. */
  baseCloudUpdatedAt: number | null;
  /** Client envelope.updatedAt of the last snapshot confirmed uploaded to cloud. */
  lastSyncedEnvelopeUpdatedAt: number | null;
  /** True when local IndexedDB has edits not yet confirmed persisted to cloud. */
  pendingCloudSync: boolean;
}

export type SaveWorkspaceSyncOption =
  | { mode: 'dirty' }
  | { mode: 'synced'; cloudUpdatedAt: number; markClean?: boolean };

export function bumpLocalDirtyGeneration(): number {
  localDirtyGeneration += 1;
  return localDirtyGeneration;
}

export function getLocalDirtyGeneration(): number {
  return localDirtyGeneration;
}

/**
 * Serializes cloud snapshot uploads so overlapping sync triggers (debounced edit,
 * 30s timer, visibilitychange, manual sync button) never race out of order.
 */
export function withCloudSyncLock<T>(task: () => Promise<T>): Promise<T> {
  const next = cloudSyncQueue.then(task, task);
  cloudSyncQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function setActiveStorageUserId(userId: string | number | null): void {
  activeStorageUserId = userId;
}

export function getActiveStorageKey(
  userId: string | number | null = activeStorageUserId,
): string {
  if (
    userId !== null &&
    userId !== undefined &&
    String(userId).trim().length > 0
  ) {
    return `${INDEXED_DB_STORAGE_KEY}:u:${String(userId).trim()}`;
  }
  return INDEXED_DB_STORAGE_KEY;
}

export function getActiveSyncMetaKey(
  userId: string | number | null = activeStorageUserId,
): string {
  if (
    userId !== null &&
    userId !== undefined &&
    String(userId).trim().length > 0
  ) {
    return `${INDEXED_DB_SYNC_META_KEY}:u:${String(userId).trim()}`;
  }
  return INDEXED_DB_SYNC_META_KEY;
}

function parseWorkspaceSyncMeta(raw: unknown): WorkspaceSyncMeta | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const baseCloudUpdatedAt =
    typeof obj.baseCloudUpdatedAt === 'number' &&
    Number.isFinite(obj.baseCloudUpdatedAt)
      ? obj.baseCloudUpdatedAt
      : null;
  const lastSyncedEnvelopeUpdatedAt =
    typeof obj.lastSyncedEnvelopeUpdatedAt === 'number' &&
    Number.isFinite(obj.lastSyncedEnvelopeUpdatedAt)
      ? obj.lastSyncedEnvelopeUpdatedAt
      : null;
  const pendingCloudSync = Boolean(obj.pendingCloudSync);
  return {
    baseCloudUpdatedAt,
    lastSyncedEnvelopeUpdatedAt,
    pendingCloudSync,
  };
}

export async function loadWorkspaceSyncMeta(): Promise<WorkspaceSyncMeta | null> {
  const metaKey = getActiveSyncMetaKey();
  const raw = await get<unknown>(metaKey);
  const parsed = parseWorkspaceSyncMeta(raw);
  if (parsed) {
    cachedSyncMetaByKey.set(metaKey, parsed);
  } else {
    cachedSyncMetaByKey.delete(metaKey);
  }
  return parsed;
}

export async function saveWorkspaceSyncMeta(
  meta: WorkspaceSyncMeta,
): Promise<void> {
  const metaKey = getActiveSyncMetaKey();
  cachedSyncMetaByKey.set(metaKey, meta);
  await set(metaKey, meta);
}

export async function markCloudSyncConfirmed(
  cloudUpdatedAt: number,
  syncedEnvelopeUpdatedAt: number,
  hasNewerLocalDirty: boolean,
): Promise<WorkspaceSyncMeta> {
  const next: WorkspaceSyncMeta = {
    baseCloudUpdatedAt: cloudUpdatedAt,
    lastSyncedEnvelopeUpdatedAt: syncedEnvelopeUpdatedAt,
    pendingCloudSync: hasNewerLocalDirty,
  };
  await saveWorkspaceSyncMeta(next).catch(() => undefined);
  return next;
}

/**
 * Decides whether local IndexedDB contains confirmed-newer unsynced edits built on top
 * of the fetched cloud snapshot (e.g., user refreshed before cloud sync completed,
 * keepalive exceeded 60 KiB, or backend was briefly restarting).
 *
 * Immune to client/server clock skew and safe against multi-device overwrites:
 * local only wins when `pendingCloudSync === true` AND the server's `cloudUpdatedAt`
 * is still identical to `baseCloudUpdatedAt` (meaning no other device/keepalive/rollback
 * modified the server row since this browser's last confirmed sync).
 */
export function shouldPreferLocalOverCloud(params: {
  localEnvelope: SaveEnvelope<WorkspaceSavePayload>;
  localMeta: WorkspaceSyncMeta | null;
  cloudUpdatedAt: number;
}): boolean {
  const { localEnvelope, localMeta, cloudUpdatedAt } = params;
  if (!localMeta || !localMeta.pendingCloudSync) {
    return false;
  }
  if (localMeta.baseCloudUpdatedAt === null) {
    return false;
  }
  if (cloudUpdatedAt !== localMeta.baseCloudUpdatedAt) {
    return false;
  }
  if (
    localMeta.lastSyncedEnvelopeUpdatedAt !== null &&
    localEnvelope.updatedAt < localMeta.lastSyncedEnvelopeUpdatedAt
  ) {
    return false;
  }
  return true;
}

export async function saveWorkspaceToIndexedDB(
  payload: WorkspaceSavePayload,
  createdAt?: number,
  syncOption: SaveWorkspaceSyncOption = { mode: 'dirty' },
): Promise<SaveEnvelope<WorkspaceSavePayload>> {
  const envelope = createSaveEnvelope(payload, createdAt);
  const storageKey = getActiveStorageKey();
  const metaKey = getActiveSyncMetaKey();

  let nextMeta: WorkspaceSyncMeta;
  if (syncOption.mode === 'synced') {
    nextMeta = {
      baseCloudUpdatedAt: syncOption.cloudUpdatedAt,
      lastSyncedEnvelopeUpdatedAt: envelope.updatedAt,
      pendingCloudSync: syncOption.markClean === false,
    };
  } else {
    const existing =
      cachedSyncMetaByKey.get(metaKey) ??
      (await loadWorkspaceSyncMeta().catch(() => null));
    nextMeta = {
      baseCloudUpdatedAt: existing?.baseCloudUpdatedAt ?? null,
      lastSyncedEnvelopeUpdatedAt: existing?.lastSyncedEnvelopeUpdatedAt ?? null,
      pendingCloudSync: true,
    };
  }

  cachedSyncMetaByKey.set(metaKey, nextMeta);
  await setMany([
    [storageKey, envelope],
    [metaKey, nextMeta],
  ]);

  return envelope;
}

export async function loadWorkspaceFromIndexedDB(): Promise<ParseEnvelopeResult | null> {
  const key = getActiveStorageKey();
  const raw = await get<unknown>(key);
  if (raw !== undefined && raw !== null) {
    return migrateAndValidateEnvelope(raw);
  }

  // One-time compatibility fallback for legacy single-key V3 cache when migrating to per-user keys
  if (key !== INDEXED_DB_STORAGE_KEY) {
    const legacySingleRaw = await get<unknown>(INDEXED_DB_STORAGE_KEY);
    if (legacySingleRaw !== undefined && legacySingleRaw !== null) {
      const migrated = migrateAndValidateEnvelope(legacySingleRaw);
      if (migrated.ok) {
        await set(key, migrated.envelope).catch(() => undefined);
        await del(INDEXED_DB_STORAGE_KEY).catch(() => undefined);
      }
      return migrated;
    }
  }

  // Clean up legacy V1/V2 local cache so stale data never overwrites fresh V3 saves
  await del(LEGACY_INDEXED_DB_STORAGE_KEY).catch(() => undefined);
  return null;
}

export async function loadWorkspaceWithMetaFromIndexedDB(): Promise<{
  parsed: ParseEnvelopeResult | null;
  syncMeta: WorkspaceSyncMeta | null;
}> {
  const [parsed, syncMeta] = await Promise.all([
    loadWorkspaceFromIndexedDB(),
    loadWorkspaceSyncMeta().catch(() => null),
  ]);
  return { parsed, syncMeta };
}

export async function clearWorkspaceFromIndexedDB(options?: {
  preserveSyncMeta?: boolean;
}): Promise<void> {
  const key = getActiveStorageKey();
  const metaKey = getActiveSyncMetaKey();
  const tasks: Array<Promise<void>> = [
    del(key),
    del(LEGACY_INDEXED_DB_STORAGE_KEY),
    ...(key === INDEXED_DB_STORAGE_KEY ? [] : [del(INDEXED_DB_STORAGE_KEY)]),
  ];
  if (!options?.preserveSyncMeta) {
    cachedSyncMetaByKey.delete(metaKey);
    cachedSyncMetaByKey.delete(INDEXED_DB_SYNC_META_KEY);
    tasks.push(
      del(metaKey),
      ...(metaKey === INDEXED_DB_SYNC_META_KEY
        ? []
        : [del(INDEXED_DB_SYNC_META_KEY)]),
    );
  }
  await Promise.all(tasks);
}

export function serializeSaveEnvelope(
  envelope: SaveEnvelope<WorkspaceSavePayload>,
): string {
  return JSON.stringify(envelope, null, 2);
}

export function parseImportedSaveJson(jsonText: string): ParseEnvelopeResult {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    return migrateAndValidateEnvelope(parsed);
  } catch (err) {
    return {
      ok: false,
      error: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function downloadSaveEnvelopeJson(
  envelope: SaveEnvelope<WorkspaceSavePayload>,
  filename?: string,
): void {
  const json = serializeSaveEnvelope(envelope);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const stamp = new Date(envelope.updatedAt)
    .toISOString()
    .replace(/[:.]/g, '-')
    .slice(0, 19);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename ?? `dsp-studio-save-${stamp}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface DebouncedSaver {
  schedule: (task: () => void | Promise<void>) => void;
  cancel: () => void;
}

export function createDebouncedSaver(delayMs = 800): DebouncedSaver {
  let timer: ReturnType<typeof setTimeout> | null = null;

  return {
    schedule(task) {
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = null;
        void task();
      }, delayMs);
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
  };
}
