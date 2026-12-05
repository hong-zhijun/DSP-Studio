import { clear, del, get, set } from 'idb-keyval';
import {
  createSaveEnvelope,
  migrateAndValidateEnvelope,
  type ParseEnvelopeResult,
  type SaveEnvelope,
  type WorkspaceSavePayload,
} from './schema';

const LEGACY_INDEXED_DB_STORAGE_KEY = 'dsp-studio:workspace:primary';
const INDEXED_DB_STORAGE_KEY = 'dsp-studio:workspace:v3';
const IDB_KEYVAL_DB_NAME = 'keyval-store';

let activeStorageUserId: string | number | null = null;
let persistenceFlushesSuppressed = false;

export function isPersistenceFlushesSuppressed(): boolean {
  return persistenceFlushesSuppressed;
}

export function setPersistenceFlushesSuppressed(suppressed: boolean): void {
  persistenceFlushesSuppressed = suppressed;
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

export async function saveWorkspaceToIndexedDB(
  payload: WorkspaceSavePayload,
  createdAt?: number,
): Promise<SaveEnvelope<WorkspaceSavePayload>> {
  const envelope = createSaveEnvelope(payload, createdAt);
  if (persistenceFlushesSuppressed) {
    return envelope;
  }
  await set(getActiveStorageKey(), envelope);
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

export async function clearWorkspaceFromIndexedDB(): Promise<void> {
  const key = getActiveStorageKey();
  await Promise.all([
    del(key),
    del(LEGACY_INDEXED_DB_STORAGE_KEY),
    ...(key === INDEXED_DB_STORAGE_KEY ? [] : [del(INDEXED_DB_STORAGE_KEY)]),
  ]);
}

function deleteIndexedDbDatabaseSafe(
  name: string,
  timeoutMs = 1200,
): Promise<void> {
  if (typeof indexedDB === 'undefined' || !name) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    try {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = finish;
      req.onerror = finish;
      req.onblocked = finish;
    } catch {
      finish();
    }
  });
}

/**
 * Forcefully wipes every local browser cache layer for this origin:
 * - Suppresses any in-flight or unload persistence flushes so stale memory
 *   state can never be written back during reload.
 * - Clears all idb-keyval records and deletes IndexedDB databases.
 * - Clears localStorage and sessionStorage.
 * - Clears Cache Storage entries and unregisters Service Workers (if any).
 */
export async function purgeAllLocalCaches(): Promise<void> {
  setPersistenceFlushesSuppressed(true);

  const tasks: Promise<unknown>[] = [];

  // 1. Wipe idb-keyval object store (all users & legacy keys)
  if (typeof indexedDB !== 'undefined') {
    tasks.push(
      (async () => {
        try {
          await clear();
        } catch {
          await clearWorkspaceFromIndexedDB().catch(() => undefined);
        }
      })(),
    );
  }

  // 2. Delete IndexedDB databases for this origin
  if (typeof indexedDB !== 'undefined') {
    tasks.push(
      (async () => {
        const dbNames = new Set<string>([IDB_KEYVAL_DB_NAME]);
        const idbWithList = indexedDB as IDBFactory & {
          databases?: () => Promise<Array<{ name?: string }>>;
        };
        if (typeof idbWithList.databases === 'function') {
          try {
            const list = await idbWithList.databases();
            for (const info of list) {
              if (info?.name) dbNames.add(info.name);
            }
          } catch {
            // Ignore unsupported databases() implementations
          }
        }
        await Promise.all(
          Array.from(dbNames, (name) => deleteIndexedDbDatabaseSafe(name)),
        );
      })(),
    );
  }

  // 3. Clear localStorage & sessionStorage
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.clear();
    }
  } catch {
    // Ignore storage access error
  }
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.clear();
    }
  } catch {
    // Ignore storage access error
  }

  // 4. Clear Cache Storage (HTTP / PWA caches)
  if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
    tasks.push(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .catch(() => undefined),
    );
  }

  // 5. Unregister any Service Workers if present
  if (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof navigator.serviceWorker?.getRegistrations === 'function'
  ) {
    tasks.push(
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((reg) => reg.unregister())))
        .catch(() => undefined),
    );
  }

  await Promise.allSettled(tasks);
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
