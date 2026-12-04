import {
  createHash,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

export const SESSION_COOKIE_NAME = 'dsp_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const USERNAME_PATTERN = /^[A-Za-z0-9_-]{3,24}$/;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_SALT_BYTES = 16;

export interface PublicUser {
  id: number;
  username: string;
  createdAt: number;
}

export type AppEnv = {
  Variables: {
    db: DatabaseSync;
    user: PublicUser | null;
  };
};

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, SCRYPT_KEY_LENGTH, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

export function normalizeUsername(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

export function validateUsername(username: string): string | null {
  if (!username) {
    return '请输入用户名。';
  }
  if (!USERNAME_PATTERN.test(username)) {
    return '用户名需为 3~24 位字母、数字、下划线或短横线。';
  }
  return null;
}

export function validatePassword(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) {
    return '请输入密码。';
  }
  if (raw.length < 6) {
    return '密码长度至少需要 6 位字符。';
  }
  if (raw.length > 128) {
    return '密码长度不能超过 128 位字符。';
  }
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const derived = await scryptAsync(password, salt);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }

  const saltHex = parts[1];
  const expectedHex = parts[2];
  if (!saltHex || !expectedHex) {
    return false;
  }

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltHex, 'hex');
    expected = Buffer.from(expectedHex, 'hex');
  } catch {
    return false;
  }

  if (expected.length !== SCRYPT_KEY_LENGTH) {
    return false;
  }

  const derived = await scryptAsync(password, salt);
  if (derived.length !== expected.length) {
    return false;
  }

  return timingSafeEqual(derived, expected);
}

export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSession(
  db: DatabaseSync,
  userId: number,
  now = Date.now(),
): { token: string; expiresAt: number } {
  const token = generateSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = now + SESSION_TTL_MS;

  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(tokenHash, userId, expiresAt, now);

  return { token, expiresAt };
}

export function deleteSessionByToken(db: DatabaseSync, token: string): void {
  const tokenHash = hashSessionToken(token);
  db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
}

export function findUserBySessionToken(
  db: DatabaseSync,
  token: string,
  now = Date.now(),
): PublicUser | null {
  const tokenHash = hashSessionToken(token);
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.created_at, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash) as
    | {
        id: number;
        username: string;
        created_at: number;
        expires_at: number;
      }
    | undefined;

  if (!row) {
    return null;
  }

  if (row.expires_at <= now) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    return null;
  }

  return {
    id: row.id,
    username: row.username,
    createdAt: row.created_at,
  };
}

export function shouldUseSecureCookie(c: Context<AppEnv>): boolean {
  const envFlag = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (envFlag === 'false') {
    return false;
  }
  if (envFlag === 'true') {
    return true;
  }
  const forwardedProto = c.req
    .header('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === 'https') {
    return true;
  }
  return c.req.url.toLowerCase().startsWith('https://');
}

export function setSessionCookie(
  c: Context<AppEnv>,
  token: string,
  expiresAt: number,
): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: shouldUseSecureCookie(c),
    expires: new Date(expiresAt),
  });
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'Lax',
    path: '/',
    secure: shouldUseSecureCookie(c),
  });
}

export function getRequestUser(c: Context<AppEnv>): PublicUser | null {
  const token = getCookie(c, SESSION_COOKIE_NAME);
  if (!token) {
    return null;
  }
  return findUserBySessionToken(c.get('db'), token);
}

export const requireAuth: MiddlewareHandler<AppEnv> = async (c, next) => {
  const user = getRequestUser(c);
  if (!user) {
    c.set('user', null);
    return c.json({ error: '登录状态已失效，请重新登录。' }, 401);
  }
  c.set('user', user);
  await next();
};
