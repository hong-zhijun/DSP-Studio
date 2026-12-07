import { del, get, set } from 'idb-keyval';
import {
  createSaveEnvelope,
  migrateAndValidateEnvelope,
  type ParseEnvelopeResult,
  type SaveEnvelope,
  type WorkspaceSavePayload,
} from './schema';

const LEGACY_INDEXED_DB_STORAGE_KEY = 'dsp-studio:workspace:primary';
const INDEXED_DB_STORAGE_KEY = 'dsp-studio:workspace:v3';

let activeStorageUserId: string | number | null = null;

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
