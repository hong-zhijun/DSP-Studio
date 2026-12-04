import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import {
  clearSessionCookie,
  createSession,
  deleteSessionByToken,
  getRequestUser,
  hashPassword,
  normalizeUsername,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  validatePassword,
  validateUsername,
  verifyPassword,
  type AppEnv,
  type PublicUser,
} from '../auth.ts';

interface AuthCredentialsBody {
  username?: unknown;
  password?: unknown;
}

async function readJsonBody(
  req: Request,
): Promise<AuthCredentialsBody | null> {
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as AuthCredentialsBody;
  } catch {
    return null;
  }
}

export function createAuthRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.post('/register', async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body) {
      return c.json({ error: '请求体格式错误，需提供有效的 JSON 数据。' }, 400);
    }

    const username = normalizeUsername(body.username);
    const usernameError = validateUsername(username);
    if (usernameError) {
      return c.json({ error: usernameError }, 400);
    }

    const passwordError = validatePassword(body.password);
    if (passwordError) {
      return c.json({ error: passwordError }, 400);
    }
    const password = body.password as string;

    const db = c.get('db');
    const existing = db
      .prepare(`SELECT id FROM users WHERE username = ?`)
      .get(username) as { id: number } | undefined;

    if (existing) {
      return c.json({ error: '该用户名已被注册，请更换其他用户名。' }, 409);
    }

    const passwordHash = await hashPassword(password);
    const createdAt = Date.now();

    let userId: number;
    try {
      const result = db
        .prepare(
          `INSERT INTO users (username, password_hash, created_at)
           VALUES (?, ?, ?)`,
        )
        .run(username, passwordHash, createdAt);
      userId = Number(result.lastInsertRowid);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('UNIQUE')) {
        return c.json({ error: '该用户名已被注册，请更换其他用户名。' }, 409);
      }
      throw err;
    }

    const session = createSession(db, userId, createdAt);
    setSessionCookie(c, session.token, session.expiresAt);

    const user: PublicUser = {
      id: userId,
      username,
      createdAt,
    };

    return c.json({ user }, 201);
  });

  router.post('/login', async (c) => {
    const body = await readJsonBody(c.req.raw);
    if (!body) {
      return c.json({ error: '请求体格式错误，需提供有效的 JSON 数据。' }, 400);
    }

    const username = normalizeUsername(body.username);
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password) {
      return c.json({ error: '请输入用户名和密码。' }, 400);
    }

    const db = c.get('db');
    const row = db
      .prepare(
        `SELECT id, username, password_hash, created_at
         FROM users
         WHERE username = ?`,
      )
      .get(username) as
      | {
          id: number;
          username: string;
          password_hash: string;
          created_at: number;
        }
      | undefined;

    if (!row) {
      return c.json({ error: '用户名或密码错误，请检查后重试。' }, 401);
    }

    const valid = await verifyPassword(password, row.password_hash);
    if (!valid) {
      return c.json({ error: '用户名或密码错误，请检查后重试。' }, 401);
    }

    const session = createSession(db, row.id);
    setSessionCookie(c, session.token, session.expiresAt);

    const user: PublicUser = {
      id: row.id,
      username: row.username,
      createdAt: row.created_at,
    };

    return c.json({ user }, 200);
  });

  router.post('/logout', (c) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    if (token) {
      deleteSessionByToken(c.get('db'), token);
    }
    clearSessionCookie(c);
    return c.json({ ok: true }, 200);
  });

  router.get('/me', (c) => {
    const token = getCookie(c, SESSION_COOKIE_NAME);
    const user = getRequestUser(c);
    if (token && !user) {
      clearSessionCookie(c);
    }
    return c.json({ user }, 200);
  });

  return router;
}
