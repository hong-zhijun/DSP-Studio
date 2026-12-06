import { Hono, type Context } from 'hono';
import { requireAuth, type AppEnv } from '../auth.ts';

export const MAX_SAVE_BODY_BYTES = 12 * 1024 * 1024; // 12 MiB
export const MAX_SAVE_SLOTS_PER_USER = 20;
const MAX_SLOT_NAME_LENGTH = 40;
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/;

interface SaveRow {
  schema_version: number;
  envelope_json: string;
  summary_json: string;
  updated_at: number;
}

interface SaveSlotMetaRow {
  id: number;
  name: string;
  schema_version: number;
  summary_json: string;
  created_at: number;
  updated_at: number;
}

interface SaveSlotDetailRow extends SaveSlotMetaRow {
  envelope_json: string;
}

interface PutSaveBody {
  name?: unknown;
  schemaVersion?: unknown;
  envelope?: unknown;
  summary?: unknown;
}

type ParsedSavePayloadResult =
  | {
      ok: true;
      body: PutSaveBody;
      schemaVersion: number;
      envelope: Record<string, unknown>;
      summary: unknown;
      envelopeJson: string;
      summaryJson: string;
    }
  | {
      ok: false;
      status: 400 | 413;
      error: string;
    };

function safeJsonParse(raw: string, fallback: unknown): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function normalizeSlotName(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

function validateSlotName(name: string): string | null {
  if (!name) {
    return '请输入存档名称。';
  }
  if (CONTROL_CHAR_PATTERN.test(name)) {
    return '存档名称不能包含控制字符。';
  }
  const len = Array.from(name).length;
  if (len < 1 || len > MAX_SLOT_NAME_LENGTH) {
    return `存档名称长度需为 1~${MAX_SLOT_NAME_LENGTH} 个字符。`;
  }
  return null;
}

function parseSlotId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return id;
}

async function parseAndValidateSaveBody(
  c: Context<AppEnv>,
): Promise<ParsedSavePayloadResult> {
  const contentLengthHeader = c.req.header('content-length');
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (
      Number.isFinite(declaredBytes) &&
      declaredBytes > MAX_SAVE_BODY_BYTES
    ) {
      return { ok: false, status: 413, error: '存档体积超过 12 MiB 上限。' };
    }
  }

  let rawText: string;
  try {
    rawText = await c.req.text();
  } catch {
    return { ok: false, status: 400, error: '无法读取存档请求体。' };
  }

  if (Buffer.byteLength(rawText, 'utf8') > MAX_SAVE_BODY_BYTES) {
    return { ok: false, status: 413, error: '存档体积超过 12 MiB 上限。' };
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      status: 400,
      error: '存档请求体不是合法的 JSON 格式。',
    };
  }

  if (
    !parsedBody ||
    typeof parsedBody !== 'object' ||
    Array.isArray(parsedBody)
  ) {
    return { ok: false, status: 400, error: '存档请求体必须为 JSON 对象。' };
  }

  const body = parsedBody as PutSaveBody;
  const envelope =
    body.envelope &&
    typeof body.envelope === 'object' &&
    !Array.isArray(body.envelope)
      ? (body.envelope as Record<string, unknown>)
      : null;

  if (!envelope) {
    return { ok: false, status: 400, error: '缺少有效的 envelope 存档对象。' };
  }

  if (envelope.app !== 'dsp-studio') {
    return { ok: false, status: 400, error: '存档 envelope.app 标识不合法。' };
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
    return {
      ok: false,
      status: 400,
      error: '存档 envelope.payload 缺少有效的 boards 或 graphs 结构。',
    };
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
    return {
      ok: false,
      status: 400,
      error: '缺少有效的整型 schemaVersion 字段。',
    };
  }

  const summary =
    body.summary &&
    typeof body.summary === 'object' &&
    !Array.isArray(body.summary)
      ? body.summary
      : {};

  return {
    ok: true,
    body,
    schemaVersion: rawSchemaVersion,
    envelope,
    summary,
    envelopeJson: JSON.stringify(envelope),
    summaryJson: JSON.stringify(summary),
  };
}

function serializeSlotMeta(row: SaveSlotMetaRow) {
  return {
    id: row.id,
    name: row.name,
    schemaVersion: row.schema_version,
    summary: safeJsonParse(row.summary_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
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

    const parsed = await parseAndValidateSaveBody(c);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, parsed.status);
    }

    const updatedAt = Date.now();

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
      .run(
        user.id,
        parsed.schemaVersion,
        parsed.envelopeJson,
        parsed.summaryJson,
        updatedAt,
      );

    return c.json(
      {
        save: {
          schemaVersion: parsed.schemaVersion,
          envelope: parsed.envelope,
          summary: parsed.summary,
          updatedAt,
        },
      },
      200,
    );
  });

  // ---------------------------------------------------------------------------
  // Multi-Save Slots API (per-user manual cloud save slots)
  // ---------------------------------------------------------------------------

  router.get('/slots', (c) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: '未登录。' }, 401);
    }

    const rows = c
      .get('db')
      .prepare(
        `SELECT id, name, schema_version, summary_json, created_at, updated_at
         FROM user_save_slots
         WHERE user_id = ?
         ORDER BY updated_at DESC, id DESC`,
      )
      .all(user.id) as unknown as SaveSlotMetaRow[];

    return c.json(
      {
        slots: rows.map(serializeSlotMeta),
        maxSlots: MAX_SAVE_SLOTS_PER_USER,
      },
      200,
    );
  });

  router.post('/slots', async (c) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: '未登录。' }, 401);
    }

    const parsed = await parseAndValidateSaveBody(c);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, parsed.status);
    }

    const name = normalizeSlotName(parsed.body.name);
    const nameError = validateSlotName(name);
    if (nameError) {
      return c.json({ error: nameError }, 400);
    }

    const db = c.get('db');
    const countRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM user_save_slots WHERE user_id = ?`,
      )
      .get(user.id) as { cnt: number };

    if (countRow.cnt >= MAX_SAVE_SLOTS_PER_USER) {
      return c.json(
        {
          error: `存档数量已达上限 (${MAX_SAVE_SLOTS_PER_USER} 个)，请覆盖或删除旧存档后再新建。`,
        },
        400,
      );
    }

    const now = Date.now();
    const result = db
      .prepare(
        `INSERT INTO user_save_slots (
           user_id, name, schema_version, envelope_json, summary_json, created_at, updated_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        user.id,
        name,
        parsed.schemaVersion,
        parsed.envelopeJson,
        parsed.summaryJson,
        now,
        now,
      );

    const slotId = Number(result.lastInsertRowid);

    return c.json(
      {
        slot: {
          id: slotId,
          name,
          schemaVersion: parsed.schemaVersion,
          summary: parsed.summary,
          createdAt: now,
          updatedAt: now,
        },
      },
      201,
    );
  });

  router.get('/slots/:slotId', (c) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: '未登录。' }, 401);
    }

    const slotId = parseSlotId(c.req.param('slotId'));
    if (slotId === null) {
      return c.json({ error: '无效的存档编号。' }, 400);
    }

    const row = c
      .get('db')
      .prepare(
        `SELECT id, name, schema_version, envelope_json, summary_json, created_at, updated_at
         FROM user_save_slots
         WHERE id = ? AND user_id = ?`,
      )
      .get(slotId, user.id) as SaveSlotDetailRow | undefined;

    if (!row) {
      return c.json({ error: '未找到该存档。' }, 404);
    }

    return c.json(
      {
        slot: {
          ...serializeSlotMeta(row),
          envelope: safeJsonParse(row.envelope_json, null),
        },
      },
      200,
    );
  });

  router.put('/slots/:slotId', async (c) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: '未登录。' }, 401);
    }

    const slotId = parseSlotId(c.req.param('slotId'));
    if (slotId === null) {
      return c.json({ error: '无效的存档编号。' }, 400);
    }

    const db = c.get('db');
    const existing = db
      .prepare(
        `SELECT id, name, created_at FROM user_save_slots WHERE id = ? AND user_id = ?`,
      )
      .get(slotId, user.id) as
      | { id: number; name: string; created_at: number }
      | undefined;

    if (!existing) {
      return c.json({ error: '未找到该存档。' }, 404);
    }

    const parsed = await parseAndValidateSaveBody(c);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, parsed.status);
    }

    let nextName = existing.name;
    if (parsed.body.name !== undefined) {
      const normalized = normalizeSlotName(parsed.body.name);
      const nameError = validateSlotName(normalized);
      if (nameError) {
        return c.json({ error: nameError }, 400);
      }
      nextName = normalized;
    }

    const updatedAt = Date.now();
    db.prepare(
      `UPDATE user_save_slots
       SET name = ?, schema_version = ?, envelope_json = ?, summary_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(
      nextName,
      parsed.schemaVersion,
      parsed.envelopeJson,
      parsed.summaryJson,
      updatedAt,
      slotId,
      user.id,
    );

    return c.json(
      {
        slot: {
          id: existing.id,
          name: nextName,
          schemaVersion: parsed.schemaVersion,
          summary: parsed.summary,
          createdAt: existing.created_at,
          updatedAt,
        },
      },
      200,
    );
  });

  router.patch('/slots/:slotId', async (c) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: '未登录。' }, 401);
    }

    const slotId = parseSlotId(c.req.param('slotId'));
    if (slotId === null) {
      return c.json({ error: '无效的存档编号。' }, 400);
    }

    let parsedBody: unknown;
    try {
      parsedBody = await c.req.json();
    } catch {
      return c.json({ error: '请求体格式错误，需提供有效的 JSON 数据。' }, 400);
    }

    if (
      !parsedBody ||
      typeof parsedBody !== 'object' ||
      Array.isArray(parsedBody)
    ) {
      return c.json({ error: '请求体必须为 JSON 对象。' }, 400);
    }

    const name = normalizeSlotName((parsedBody as { name?: unknown }).name);
    const nameError = validateSlotName(name);
    if (nameError) {
      return c.json({ error: nameError }, 400);
    }

    const db = c.get('db');
    const existing = db
      .prepare(
        `SELECT id, schema_version, summary_json, created_at
         FROM user_save_slots
         WHERE id = ? AND user_id = ?`,
      )
      .get(slotId, user.id) as
      | {
          id: number;
          schema_version: number;
          summary_json: string;
          created_at: number;
        }
      | undefined;

    if (!existing) {
      return c.json({ error: '未找到该存档。' }, 404);
    }

    const updatedAt = Date.now();
    db.prepare(
      `UPDATE user_save_slots
       SET name = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(name, updatedAt, slotId, user.id);

    return c.json(
      {
        slot: {
          id: existing.id,
          name,
          schemaVersion: existing.schema_version,
          summary: safeJsonParse(existing.summary_json, {}),
          createdAt: existing.created_at,
          updatedAt,
        },
      },
      200,
    );
  });

  router.delete('/slots/:slotId', (c) => {
    const user = c.get('user');
    if (!user) {
      return c.json({ error: '未登录。' }, 401);
    }

    const slotId = parseSlotId(c.req.param('slotId'));
    if (slotId === null) {
      return c.json({ error: '无效的存档编号。' }, 400);
    }

    const result = c
      .get('db')
      .prepare(`DELETE FROM user_save_slots WHERE id = ? AND user_id = ?`)
      .run(slotId, user.id);

    if (Number(result.changes) === 0) {
      return c.json({ error: '未找到该存档。' }, 404);
    }

    return c.json({ ok: true, id: slotId }, 200);
  });

  return router;
}
