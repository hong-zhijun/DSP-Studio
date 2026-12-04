import { Hono } from 'hono';
import { requireAuth, type AppEnv } from '../auth.ts';

interface NeighborListRow {
  username: string;
  created_at: number;
  schema_version: number | null;
  summary_json: string | null;
  updated_at: number | null;
}

interface NeighborSaveRow {
  username: string;
  created_at: number;
  schema_version: number | null;
  envelope_json: string | null;
  summary_json: string | null;
  updated_at: number | null;
}

function safeJsonParse(raw: string | null, fallback: unknown): unknown {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function createNeighborsRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.use('*', requireAuth);

  router.get('/', (c) => {
    const currentUser = c.get('user');
    if (!currentUser) {
      return c.json({ error: '未登录。' }, 401);
    }

    const rows = c
      .get('db')
      .prepare(
        `SELECT
           u.username,
           u.created_at,
           s.schema_version,
           s.summary_json,
           s.updated_at
         FROM users u
         LEFT JOIN user_saves s ON s.user_id = u.id
         WHERE u.id != ?
         ORDER BY COALESCE(s.updated_at, u.created_at) DESC`,
      )
      .all(currentUser.id) as unknown as NeighborListRow[];

    const neighbors = rows.map((row) => ({
      username: row.username,
      createdAt: row.created_at,
      hasSave: row.updated_at !== null,
      schemaVersion: row.schema_version,
      summary: safeJsonParse(row.summary_json, {}),
      updatedAt: row.updated_at,
    }));

    return c.json({ neighbors }, 200);
  });

  router.get('/:username/save', (c) => {
    const username = c.req.param('username').trim();
    if (!username) {
      return c.json({ error: '目标用户名无效。' }, 400);
    }

    const row = c
      .get('db')
      .prepare(
        `SELECT
           u.username,
           u.created_at,
           s.schema_version,
           s.envelope_json,
           s.summary_json,
           s.updated_at
         FROM users u
         LEFT JOIN user_saves s ON s.user_id = u.id
         WHERE u.username = ?`,
      )
      .get(username) as NeighborSaveRow | undefined;

    if (!row) {
      return c.json({ error: '未找到该操作员账号。' }, 404);
    }

    return c.json(
      {
        owner: {
          username: row.username,
          createdAt: row.created_at,
        },
        readOnly: true,
        save:
          row.envelope_json !== null &&
          row.schema_version !== null &&
          row.updated_at !== null
            ? {
                schemaVersion: row.schema_version,
                envelope: safeJsonParse(row.envelope_json, null),
                summary: safeJsonParse(row.summary_json, {}),
                updatedAt: row.updated_at,
              }
            : null,
      },
      200,
    );
  });

  return router;
}
