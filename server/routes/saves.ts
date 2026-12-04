import { Hono } from 'hono';
import { requireAuth, type AppEnv } from '../auth.ts';

export const MAX_SAVE_BODY_BYTES = 12 * 1024 * 1024; // 12 MiB

interface SaveRow {
  schema_version: number;
  envelope_json: string;
  summary_json: string;
  updated_at: number;
}

interface PutSaveBody {
  schemaVersion?: unknown;
  envelope?: unknown;
  summary?: unknown;
}

function safeJsonParse(raw: string, fallback: unknown): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function createSavesRoutes(): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.use('*', requireAuth);

  router.get('/me', (c) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: '未登录。' }, 401);
    }

    const row = c
      .get('db')
      .prepare(
        `SELECT schema_version, envelope_json, summary_json, updated_at
         FROM user_saves
         WHERE user_id = ?`,
      )
      .get(user.id) as SaveRow | undefined;

    if (!row) {
      return c.json({ save: null }, 200);
    }

    return c.json(
      {
        save: {
          schemaVersion: row.schema_version,
          envelope: safeJsonParse(row.envelope_json, null),
          summary: safeJsonParse(row.summary_json, {}),
          updatedAt: row.updated_at,
        },
      },
      200,
    );
  });

  router.put('/me', async (c) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: '未登录。' }, 401);
    }

    const contentLengthHeader = c.req.header('content-length');
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_SAVE_BODY_BYTES) {
        return c.json({ error: '存档体积超过 12 MiB 上限。' }, 413);
      }
    }

    let rawText: string;
    try {
      rawText = await c.req.text();
    } catch {
      return c.json({ error: '无法读取存档请求体。' }, 400);
    }

    if (Buffer.byteLength(rawText, 'utf8') > MAX_SAVE_BODY_BYTES) {
      return c.json({ error: '存档体积超过 12 MiB 上限。' }, 413);
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      return c.json({ error: '存档请求体不是合法的 JSON 格式。' }, 400);
    }

    if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
      return c.json({ error: '存档请求体必须为 JSON 对象。' }, 400);
    }

    const body = parsedBody as PutSaveBody;
    const envelope =
      body.envelope && typeof body.envelope === 'object' && !Array.isArray(body.envelope)
        ? (body.envelope as Record<string, unknown>)
        : null;

    if (!envelope) {
      return c.json({ error: '缺少有效的 envelope 存档对象。' }, 400);
    }

    if (envelope.app !== 'dsp-studio') {
      return c.json({ error: '存档 envelope.app 标识不合法。' }, 400);
    }

    const payload =
      envelope.payload &&
      typeof envelope.payload === 'object' &&
      !Array.isArray(envelope.payload)
        ? (envelope.payload as Record<string, unknown>)
        : null;

    if (
      !payload ||
      !Array.isArray(payload.boards) ||
      payload.boards.length === 0 ||
      !payload.graphs ||
      typeof payload.graphs !== 'object' ||
      Array.isArray(payload.graphs)
    ) {
      return c.json(
        { error: '存档 envelope.payload 缺少有效的 boards 或 graphs 结构。' },
        400,
      );
    }

    const rawSchemaVersion =
      typeof body.schemaVersion === 'number'
        ? body.schemaVersion
        : envelope.schemaVersion;

    if (
      typeof rawSchemaVersion !== 'number' ||
      !Number.isInteger(rawSchemaVersion) ||
      rawSchemaVersion < 0
    ) {
      return c.json({ error: '缺少有效的整型 schemaVersion 字段。' }, 400);
    }

    const summary =
      body.summary && typeof body.summary === 'object' && !Array.isArray(body.summary)
        ? body.summary
        : {};

    const updatedAt = Date.now();
    const envelopeJson = JSON.stringify(envelope);
    const summaryJson = JSON.stringify(summary);

    c.get('db')
      .prepare(
        `INSERT INTO user_saves (user_id, schema_version, envelope_json, summary_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           schema_version = excluded.schema_version,
           envelope_json = excluded.envelope_json,
           summary_json = excluded.summary_json,
           updated_at = excluded.updated_at`,
      )
      .run(user.id, rawSchemaVersion, envelopeJson, summaryJson, updatedAt);

    return c.json(
      {
        save: {
          schemaVersion: rawSchemaVersion,
          envelope,
          summary,
          updatedAt,
        },
      },
      200,
    );
  });

  return router;
}
