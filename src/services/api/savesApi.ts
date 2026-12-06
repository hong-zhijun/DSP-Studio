import { ApiError } from './authApi';
import type { SaveEnvelope, WorkspaceSavePayload } from '@/services/persistence';
import type { SaveSummary } from '@/types';

export interface CloudSaveRecord {
  schemaVersion: number;
  envelope: unknown;
  summary: Partial<SaveSummary>;
  updatedAt: number;
}

export interface SaveSlotMeta {
  id: number;
  name: string;
  schemaVersion: number;
  summary: Partial<SaveSummary>;
  createdAt: number;
  updatedAt: number;
}

export interface SaveSlotDetail extends SaveSlotMeta {
  envelope: unknown;
}

export interface NeighborListItem {
  username: string;
  displayName: string;
  homePlanetName: string | null;
  createdAt: number;
  hasSave: boolean;
  schemaVersion: number | null;
  summary: Partial<SaveSummary>;
  updatedAt: number | null;
}

export interface NeighborSaveResponse {
  owner: {
    username: string;
    displayName: string;
    homePlanetName: string | null;
    createdAt: number;
  };
  readOnly: true;
  save: CloudSaveRecord | null;
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
      ...init,
    });
  } catch {
    throw new ApiError('无法连接云端存档服务，请检查网络或本地后端。', 0);
  }

  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const serverMessage =
      data &&
      typeof data === 'object' &&
      'error' in data &&
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `请求失败 (HTTP ${response.status})`;
    throw new ApiError(serverMessage, response.status);
  }

  return data as T;
}

export async function fetchMySave(): Promise<CloudSaveRecord | null> {
  const data = await requestJson<{ save: CloudSaveRecord | null }>('/api/saves/me', {
    method: 'GET',
  });
  return data.save ?? null;
}

export async function uploadMySave(
  envelope: SaveEnvelope<WorkspaceSavePayload>,
  summary: SaveSummary,
): Promise<CloudSaveRecord> {
  const data = await requestJson<{ save: CloudSaveRecord }>('/api/saves/me', {
    method: 'PUT',
    body: JSON.stringify({
      schemaVersion: envelope.schemaVersion,
      envelope,
      summary,
    }),
  });
  return data.save;
}

export const KEEPALIVE_MAX_BYTES = 60_000;

/**
 * Best-effort keepalive save used during tab close (`pagehide` / `beforeunload`)
 * so the final pre-close factory state is flushed before production stops.
 * Skips keepalive fetch when the serialized UTF-8 payload exceeds 60 KiB
 * (browser keepalive hard cap is 64 KiB).
 */
export function uploadMySaveKeepalive(
  envelope: SaveEnvelope<WorkspaceSavePayload>,
  summary: SaveSummary,
): boolean {
  try {
    const body = JSON.stringify({
      schemaVersion: envelope.schemaVersion,
      envelope,
      summary,
    });
    const byteLength = new TextEncoder().encode(body).byteLength;
    if (byteLength > KEEPALIVE_MAX_BYTES) {
      return false;
    }
    void fetch('/api/saves/me', {
      method: 'PUT',
      credentials: 'same-origin',
      keepalive: true,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body,
    }).catch(() => undefined);
    return true;
  } catch {
    // Ignore unload fetch errors
    return false;
  }
}

export async function fetchNeighbors(): Promise<NeighborListItem[]> {
  const data = await requestJson<{ neighbors: NeighborListItem[] }>('/api/neighbors', {
    method: 'GET',
  });
  return data.neighbors ?? [];
}

export async function fetchNeighborSave(
  username: string,
): Promise<NeighborSaveResponse> {
  return requestJson<NeighborSaveResponse>(
    `/api/neighbors/${encodeURIComponent(username)}/save`,
    { method: 'GET' },
  );
}

export async function fetchSaveSlots(): Promise<{
  slots: SaveSlotMeta[];
  maxSlots: number;
}> {
  const data = await requestJson<{
    slots: SaveSlotMeta[];
    maxSlots: number;
  }>('/api/saves/slots', { method: 'GET' });
  return {
    slots: data.slots ?? [],
    maxSlots: data.maxSlots ?? 20,
  };
}

export async function createSaveSlot(
  name: string,
  envelope: SaveEnvelope<WorkspaceSavePayload>,
  summary: SaveSummary,
): Promise<SaveSlotMeta> {
  const data = await requestJson<{ slot: SaveSlotMeta }>('/api/saves/slots', {
    method: 'POST',
    body: JSON.stringify({
      name,
      schemaVersion: envelope.schemaVersion,
      envelope,
      summary,
    }),
  });
  return data.slot;
}

export async function fetchSaveSlot(slotId: number): Promise<SaveSlotDetail> {
  const data = await requestJson<{ slot: SaveSlotDetail }>(
    `/api/saves/slots/${slotId}`,
    { method: 'GET' },
  );
  return data.slot;
}

export async function overwriteSaveSlot(
  slotId: number,
  envelope: SaveEnvelope<WorkspaceSavePayload>,
  summary: SaveSummary,
  name?: string,
): Promise<SaveSlotMeta> {
  const data = await requestJson<{ slot: SaveSlotMeta }>(
    `/api/saves/slots/${slotId}`,
    {
      method: 'PUT',
      body: JSON.stringify({
        ...(name !== undefined ? { name } : {}),
        schemaVersion: envelope.schemaVersion,
        envelope,
        summary,
      }),
    },
  );
  return data.slot;
}

export async function renameSaveSlot(
  slotId: number,
  name: string,
): Promise<SaveSlotMeta> {
  const data = await requestJson<{ slot: SaveSlotMeta }>(
    `/api/saves/slots/${slotId}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    },
  );
  return data.slot;
}

export async function deleteSaveSlot(slotId: number): Promise<void> {
  await requestJson<{ ok: boolean; id: number }>(
    `/api/saves/slots/${slotId}`,
    { method: 'DELETE' },
  );
}
