import { ApiError } from './authApi';
import type { SaveEnvelope, WorkspaceSavePayload } from '@/services/persistence';
import type { SaveSummary } from '@/types';

export interface CloudSaveRecord {
  schemaVersion: number;
  envelope: unknown;
  summary: Partial<SaveSummary>;
  updatedAt: number;
}

export interface NeighborListItem {
  username: string;
  createdAt: number;
  hasSave: boolean;
  schemaVersion: number | null;
  summary: Partial<SaveSummary>;
  updatedAt: number | null;
}

export interface NeighborSaveResponse {
  owner: {
    username: string;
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
