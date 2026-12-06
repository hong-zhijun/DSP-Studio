import { Hono } from 'hono';
import { requireAuth, resolveDisplayName, type AppEnv } from '../auth.ts';

interface NeighborListRow {
  username: string;
  display_name: string | null;
  created_at: number;
  schema_version: number | null;
  summary_json: string | null;
  fallback_home_planet_name: string | null;
  updated_at: number | null;
}

interface NeighborSaveRow {
  username: string;
  display_name: string | null;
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

function extractHomePlanetName(
  summary: unknown,
  envelope?: unknown,
  fallbackName?: string | null,
): string | null {
  if (summary && typeof summary === 'object' && !Array.isArray(summary)) {
    const raw = (summary as { homePlanetName?: unknown }).homePlanetName;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  if (envelope && typeof envelope === 'object' && !Array.isArray(envelope)) {
    const payload = (envelope as { payload?: unknown }).payload;
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const boards = (payload as { boards?: unknown }).boards;
      if (Array.isArray(boards) && boards.length > 0) {
        const home =
          boards.find(
            (b) =>
              b &&
              typeof b === 'object' &&
              ((b as { id?: unknown }).id === 'board-mediterranean' ||
                (b as { planetSlot?: unknown }).planetSlot === 1),
          ) ?? boards[0];
        if (home && typeof home === 'object') {
          const name = (home as { name?: unknown }).name;
          if (typeof name === 'string' && name.trim().length > 0) {
            return name.trim();
          }
        }
      }
    }
  }
  if (typeof fallbackName === 'string' && fallbackName.trim().length > 0) {
    return fallbackName.trim();
  }
  return null;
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
           u.display_name,
           u.created_at,
           s.schema_version,
           s.summary_json,
           CASE
             WHEN s.envelope_json IS NOT NULL AND json_valid(s.envelope_json)
             THEN json_extract(s.envelope_json, '$.payload.boards[0].name')
             ELSE NULL
           END AS fallback_home_planet_name,
           s.updated_at
         FROM users u
         LEFT JOIN user_saves s ON s.user_id = u.id
         WHERE u.id != ?
         ORDER BY COALESCE(s.updated_at, u.created_at) DESC`,
      )
      .all(currentUser.id) as unknown as NeighborListRow[];

    const neighbors = rows.map((row) => {
      const summary = safeJsonParse(row.summary_json, {});
      return {
        username: row.username,
        displayName: resolveDisplayName(row.display_name, row.username),
        homePlanetName: extractHomePlanetName(
          summary,
          null,
          row.fallback_home_planet_name,
        ),
        createdAt: row.created_at,
        hasSave: row.updated_at !== null,
        schemaVersion: row.schema_version,
        summary,
        updatedAt: row.updated_at,
      };
    });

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
           u.display_name,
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

    const parsedEnvelope =
      row.envelope_json !== null ? safeJsonParse(row.envelope_json, null) : null;
    const parsedSummary = safeJsonParse(row.summary_json, {});

    return c.json(
      {
        owner: {
          username: row.username,
          displayName: resolveDisplayName(row.display_name, row.username),
          homePlanetName: extractHomePlanetName(parsedSummary, parsedEnvelope),
          createdAt: row.created_at,
        },
        readOnly: true,
        save:
          row.envelope_json !== null &&
          row.schema_version !== null &&
          row.updated_at !== null
            ? {
                schemaVersion: row.schema_version,
                envelope: parsedEnvelope,
                summary: parsedSummary,
                updatedAt: row.updated_at,
              }
            : null,
      },
      200,
    );
  });

  return router;
}
