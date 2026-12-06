export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  createdAt: number;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

interface AuthResponseBody {
  user?: AuthUser | null;
  error?: string;
}

async function requestJson<T>(
  url: string,
  init: RequestInit = {},
): Promise<T> {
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
    throw new ApiError('无法连接服务端接口，请确认本地后端服务正在运行。', 0);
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

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const data = await requestJson<AuthResponseBody>('/api/auth/me', {
    method: 'GET',
  });
  return data.user ?? null;
}

export async function loginWithPassword(
  username: string,
  password: string,
): Promise<AuthUser> {
  const data = await requestJson<AuthResponseBody>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  if (!data.user) {
    throw new ApiError('登录响应缺少用户信息。', 500);
  }
  return data.user;
}

export async function registerWithPassword(
  username: string,
  password: string,
  displayName?: string,
): Promise<AuthUser> {
  const data = await requestJson<AuthResponseBody>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      username,
      password,
      ...(displayName?.trim() ? { displayName: displayName.trim() } : {}),
    }),
  });
  if (!data.user) {
    throw new ApiError('注册响应缺少用户信息。', 500);
  }
  return data.user;
}

export async function updateUserProfile(payload: {
  displayName: string;
}): Promise<AuthUser> {
  const data = await requestJson<AuthResponseBody>('/api/auth/profile', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  if (!data.user) {
    throw new ApiError('更新资料响应缺少用户信息。', 500);
  }
  return data.user;
}

export async function logoutSession(): Promise<void> {
  await requestJson<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
  });
}
