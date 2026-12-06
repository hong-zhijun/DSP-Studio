import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { Hono } from 'hono';
import { createApp } from '../app.ts';
import { SESSION_COOKIE_NAME, type AppEnv } from '../auth.ts';
import { runMigrations } from '../db.ts';

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get('set-cookie') ?? '';
  const match = setCookie.match(
    new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`),
  );
  return match ? `${SESSION_COOKIE_NAME}=${match[1]}` : '';
}

describe('Auth, Saves & Neighbors API (in-memory SQLite)', () => {
  let app: Hono<AppEnv>;
  let db: DatabaseSync;

  beforeEach(() => {
    const created = createApp({
      dbPath: ':memory:',
      serveStaticFiles: false,
    });
    app = created.app;
    db = created.db;
  });

  afterEach(() => {
    db.close();
  });

  it('registers a user without invite code, trims username, sets HttpOnly cookie, and authenticates /me', async () => {
    const res = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: '  icarus_01  ',
        password: 'password123',
      }),
    });

    expect(res.status).toBe(201);
    const setCookieHeader = res.headers.get('set-cookie') ?? '';
    expect(setCookieHeader).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookieHeader).toContain('HttpOnly');
    expect(setCookieHeader).toContain('SameSite=Lax');
    expect(setCookieHeader).toContain('Path=/');

    const body = (await res.json()) as {
      user: { id: number; username: string; createdAt: number };
    };
    expect(body.user.username).toBe('icarus_01');
    expect(typeof body.user.id).toBe('number');
    expect(typeof body.user.createdAt).toBe('number');

    // Verify password is not stored in plaintext and session token is hashed
    const storedUser = db
      .prepare(`SELECT password_hash FROM users WHERE username = ?`)
      .get('icarus_01') as { password_hash: string };
    expect(storedUser.password_hash.startsWith('scrypt$')).toBe(true);
    expect(storedUser.password_hash).not.toContain('password123');

    const cookie = extractSessionCookie(res);
    expect(cookie).not.toBe('');

    const meRes = await app.request('/api/auth/me', {
      headers: { Cookie: cookie },
    });
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as {
      user: { id: number; username: string } | null;
    };
    expect(meBody.user?.username).toBe('icarus_01');
  });

  it('rejects invalid usernames and short passwords with 400', async () => {
    const badUsernameRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ab', password: 'password123' }),
    });
    expect(badUsernameRes.status).toBe(400);
    const badUsernameBody = (await badUsernameRes.json()) as { error: string };
    expect(badUsernameBody.error).toContain('3~24');

    const badCharsRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bad user!', password: 'password123' }),
    });
    expect(badCharsRes.status).toBe(400);

    const shortPwdRes = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'valid_user', password: '123' }),
    });
    expect(shortPwdRes.status).toBe(400);
    const shortPwdBody = (await shortPwdRes.json()) as { error: string };
    expect(shortPwdBody.error).toContain('6');
  });

  it('blocks duplicate username registration with 409', async () => {
    const first = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice-01', password: 'secret123' }),
    });
    expect(first.status).toBe(201);

    const dup = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice-01', password: 'anotherPassword' }),
    });
    expect(dup.status).toBe(409);
    const dupBody = (await dup.json()) as { error: string };
    expect(dupBody.error).toContain('已');
  });

  it('rejects wrong password with 401 and accepts valid login', async () => {
    await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob_ops', password: 'correct-password' }),
    });

    const wrongPwd = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob_ops', password: 'wrong-password' }),
    });
    expect(wrongPwd.status).toBe(401);

    const missingUser = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'nobody', password: 'correct-password' }),
    });
    expect(missingUser.status).toBe(401);

    const okLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob_ops', password: 'correct-password' }),
    });
    expect(okLogin.status).toBe(200);
    const loginBody = (await okLogin.json()) as {
      user: { username: string };
    };
    expect(loginBody.user.username).toBe('bob_ops');

    const cookie = extractSessionCookie(okLogin);
    const meRes = await app.request('/api/auth/me', {
      headers: { Cookie: cookie },
    });
    expect(meRes.status).toBe(200);
    expect(((await meRes.json()) as { user: { username: string } }).user.username).toBe(
      'bob_ops',
    );
  });

  it('invalidates session on logout', async () => {
    const reg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'charlie', password: 'password123' }),
    });
    const cookie = extractSessionCookie(reg);

    const logoutRes = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(logoutRes.status).toBe(200);

    const meAfterLogout = await app.request('/api/auth/me', {
      headers: { Cookie: cookie },
    });
    expect(meAfterLogout.status).toBe(200);
    const meBody = (await meAfterLogout.json()) as { user: unknown };
    expect(meBody.user).toBeNull();
  });

  it('reads/writes user saves and serves read-only neighbor snapshots', async () => {
    // Unauthenticated access should be blocked
    const unauthSave = await app.request('/api/saves/me');
    expect(unauthSave.status).toBe(401);

    // Register Alice and save her snapshot
    const aliceReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'alice_star', password: 'password123' }),
    });
    const aliceCookie = extractSessionCookie(aliceReg);

    const initialSaveRes = await app.request('/api/saves/me', {
      headers: { Cookie: aliceCookie },
    });
    expect(initialSaveRes.status).toBe(200);
    expect(((await initialSaveRes.json()) as { save: unknown }).save).toBeNull();

    const sampleEnvelope = {
      app: 'dsp-studio',
      schemaVersion: 1,
      createdAt: 1700000000000,
      updatedAt: 1700000001000,
      payload: {
        boards: [{ id: 'b-1', code: '01', name: '母星·核心产线', createdAt: 1 }],
        activeBoardId: 'b-1',
        graphs: { 'b-1': { nodes: [], edges: [] } },
      },
    };
    const sampleSummary = {
      boardCount: 1,
      totalPowerMw: 128.4,
    };

    const putRes = await app.request('/api/saves/me', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: aliceCookie,
      },
      body: JSON.stringify({
        envelope: sampleEnvelope,
        summary: sampleSummary,
      }),
    });
    expect(putRes.status).toBe(200);

    const readOwnRes = await app.request('/api/saves/me', {
      headers: { Cookie: aliceCookie },
    });
    expect(readOwnRes.status).toBe(200);
    const readOwnBody = (await readOwnRes.json()) as {
      save: {
        schemaVersion: number;
        envelope: typeof sampleEnvelope;
        summary: typeof sampleSummary;
      };
    };
    expect(readOwnBody.save.schemaVersion).toBe(1);
    expect(readOwnBody.save.envelope.payload.activeBoardId).toBe('b-1');
    expect(readOwnBody.save.summary.totalPowerMw).toBe(128.4);

    // Register Bob and inspect Alice as a read-only neighbor
    const bobReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob_visitor', password: 'password123' }),
    });
    const bobCookie = extractSessionCookie(bobReg);

    const neighborsRes = await app.request('/api/neighbors', {
      headers: { Cookie: bobCookie },
    });
    expect(neighborsRes.status).toBe(200);
    const neighborsBody = (await neighborsRes.json()) as {
      neighbors: Array<{
        username: string;
        hasSave: boolean;
        summary: { totalPowerMw: number };
      }>;
    };
    expect(neighborsBody.neighbors).toHaveLength(1);
    expect(neighborsBody.neighbors[0]?.username).toBe('alice_star');
    expect(neighborsBody.neighbors[0]?.hasSave).toBe(true);
    expect(neighborsBody.neighbors[0]?.summary.totalPowerMw).toBe(128.4);

    const visitRes = await app.request('/api/neighbors/alice_star/save', {
      headers: { Cookie: bobCookie },
    });
    expect(visitRes.status).toBe(200);
    const visitBody = (await visitRes.json()) as {
      owner: { username: string };
      readOnly: boolean;
      save: {
        schemaVersion: number;
        envelope: typeof sampleEnvelope;
        summary: typeof sampleSummary;
      };
    };
    expect(visitBody.readOnly).toBe(true);
    expect(visitBody.owner.username).toBe('alice_star');
    expect(visitBody.save.envelope.app).toBe('dsp-studio');

    const missingNeighbor = await app.request('/api/neighbors/ghost_op/save', {
      headers: { Cookie: bobCookie },
    });
    expect(missingNeighbor.status).toBe(404);
  });

  it('stores rich V1 SaveSummary metrics and serves them to neighbor leaderboard without allowing cross-user writes', async () => {
    const aliceReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'dyson_alice', password: 'password123' }),
    });
    const aliceCookie = extractSessionCookie(aliceReg);

    const bobReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'dyson_bob', password: 'password123' }),
    });
    const bobCookie = extractSessionCookie(bobReg);

    const v1Summary = {
      powerGenMW: 28.5,
      powerReqMW: 19.2,
      solarSails: 1200,
      dysonPowerMW: 43.2,
      blueRate: 60.0,
      redRate: 30.0,
      techUnlocked: 11,
      nodeCount: 42,
      boardCount: 1,
    };

    const saveRes = await app.request('/api/saves/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({
        schemaVersion: 2,
        envelope: {
          app: 'dsp-studio',
          schemaVersion: 2,
          createdAt: 1700000000000,
          updatedAt: 1700000005000,
          payload: {
            boards: [{ id: 'board-mediterranean', code: '01', name: '地中海母星', createdAt: 1 }],
            activeBoardId: 'board-mediterranean',
            graphs: { 'board-mediterranean': { nodes: [], edges: [] } },
          },
        },
        summary: v1Summary,
      }),
    });
    expect(saveRes.status).toBe(200);

    // Bob lists neighbors and sees Alice's V1 summary
    const listRes = await app.request('/api/neighbors', {
      headers: { Cookie: bobCookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      neighbors: Array<{ username: string; summary: typeof v1Summary }>;
    };
    expect(listBody.neighbors[0]?.username).toBe('dyson_alice');
    expect(listBody.neighbors[0]?.summary.solarSails).toBe(1200);
    expect(listBody.neighbors[0]?.summary.techUnlocked).toBe(11);

    // Bob fetches Alice's planet in readOnly mode; attempting PUT on neighbor route is rejected (404/405)
    const visitRes = await app.request('/api/neighbors/dyson_alice/save', {
      headers: { Cookie: bobCookie },
    });
    expect(visitRes.status).toBe(200);
    const visitBody = (await visitRes.json()) as { readOnly: boolean; save: { schemaVersion: number } };
    expect(visitBody.readOnly).toBe(true);
    expect(visitBody.save.schemaVersion).toBe(2);

    const illegalWrite = await app.request('/api/neighbors/dyson_alice/save', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
      body: JSON.stringify({ envelope: {} }),
    });
    expect(illegalWrite.status).toBeGreaterThanOrEqual(400);
  });

  it('applies 002_reset_saves_v3_endgame.sql to clear legacy saves while preserving user accounts and active sessions', async () => {
    // 1. Fresh DB already records 002_reset_saves_v3_endgame.sql in schema_migrations
    const applied = db
      .prepare('SELECT id FROM schema_migrations ORDER BY id ASC')
      .all() as Array<{ id: string }>;
    expect(applied.map((r) => r.id)).toContain('002_reset_saves_v3_endgame.sql');

    // 2. Register a user and store a legacy V2 save snapshot
    const reg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'v3_pioneer', password: 'password123' }),
    });
    expect(reg.status).toBe(201);
    const cookie = extractSessionCookie(reg);

    const putRes = await app.request('/api/saves/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        schemaVersion: 2,
        envelope: {
          app: 'dsp-studio',
          schemaVersion: 2,
          createdAt: 1700000000000,
          updatedAt: 1700000005000,
          payload: {
            boards: [{ id: 'board-mediterranean', code: '01', name: '地中海母星', createdAt: 1 }],
            activeBoardId: 'board-mediterranean',
            graphs: { 'board-mediterranean': { nodes: [], edges: [] } },
          },
        },
        summary: { boardCount: 1, nodeCount: 9 },
      }),
    });
    expect(putRes.status).toBe(200);

    // 3. Simulate upgrading a pre-V3 database by removing 002 from schema_migrations and re-running migrations
    db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(
      '002_reset_saves_v3_endgame.sql',
    );
    const newlyApplied = runMigrations(db);
    expect(newlyApplied).toEqual(['002_reset_saves_v3_endgame.sql']);

    // Saves are cleared
    const saveCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM user_saves')
      .get() as { cnt: number };
    expect(saveCount.cnt).toBe(0);

    // User account and session remain intact
    const userCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM users WHERE username = ?')
      .get('v3_pioneer') as { cnt: number };
    expect(userCount.cnt).toBe(1);

    const meRes = await app.request('/api/auth/me', {
      headers: { Cookie: cookie },
    });
    expect(meRes.status).toBe(200);
    expect(((await meRes.json()) as { user: { username: string } | null }).user?.username).toBe(
      'v3_pioneer',
    );

    const saveAfterRes = await app.request('/api/saves/me', {
      headers: { Cookie: cookie },
    });
    expect(saveAfterRes.status).toBe(200);
    expect(((await saveAfterRes.json()) as { save: unknown }).save).toBeNull();
  });

  it('rejects malformed save envelopes with 400 and oversized save payloads (>12 MiB) with 413', async () => {
    const reg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'save_guard', password: 'password123' }),
    });
    expect(reg.status).toBe(201);
    const cookie = extractSessionCookie(reg);

    // Wrong app identifier -> 400
    const badApp = await app.request('/api/saves/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        schemaVersion: 2,
        envelope: {
          app: 'other-app',
          schemaVersion: 2,
          payload: {
            boards: [{ id: 'b1' }],
            graphs: { b1: { nodes: [], edges: [] } },
          },
        },
      }),
    });
    expect(badApp.status).toBe(400);

    // Empty boards -> 400
    const emptyBoards = await app.request('/api/saves/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        schemaVersion: 2,
        envelope: {
          app: 'dsp-studio',
          schemaVersion: 2,
          payload: {
            boards: [],
            graphs: {},
          },
        },
      }),
    });
    expect(emptyBoards.status).toBe(400);

    // Array graphs -> 400
    const badGraphs = await app.request('/api/saves/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        schemaVersion: 2,
        envelope: {
          app: 'dsp-studio',
          schemaVersion: 2,
          payload: {
            boards: [{ id: 'b1' }],
            graphs: [],
          },
        },
      }),
    });
    expect(badGraphs.status).toBe(400);

    // Oversized Content-Length -> 413
    const oversizedHeader = await app.request('/api/saves/me', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(12 * 1024 * 1024 + 1),
        Cookie: cookie,
      },
      body: '{}',
    });
    expect(oversizedHeader.status).toBe(413);

    // Oversized raw body (>12 MiB) without Content-Length -> 413
    const oversizedBody = await app.request('/api/saves/me', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
      },
      body: 'x'.repeat(12 * 1024 * 1024 + 64),
    });
    expect(oversizedBody.status).toBe(413);
  });

  it('sets Secure cookie only when request is HTTPS or COOKIE_SECURE=true, allowing LAN HTTP in production', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCookieSecure = process.env.COOKIE_SECURE;

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.COOKIE_SECURE;

      // 1. LAN HTTP in production mode must NOT force Secure cookie
      const lanHttpRes = await app.request('http://192.168.1.50:3000/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'lan_user_1', password: 'password123' }),
      });
      expect(lanHttpRes.status).toBe(201);
      expect(lanHttpRes.headers.get('set-cookie') ?? '').not.toContain('Secure');

      // 2. Behind HTTPS reverse proxy (x-forwarded-proto: https) -> Secure cookie enabled
      const proxyHttpsRes = await app.request('http://192.168.1.50:3000/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-proto': 'https',
        },
        body: JSON.stringify({ username: 'lan_user_1', password: 'password123' }),
      });
      expect(proxyHttpsRes.status).toBe(200);
      expect(proxyHttpsRes.headers.get('set-cookie') ?? '').toContain('Secure');

      // 3. Direct HTTPS URL -> Secure cookie enabled
      const directHttpsRes = await app.request('https://dsp.example.local/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'lan_user_1', password: 'password123' }),
      });
      expect(directHttpsRes.status).toBe(200);
      expect(directHttpsRes.headers.get('set-cookie') ?? '').toContain('Secure');

      // 4. COOKIE_SECURE=true forces Secure even over plain HTTP
      process.env.COOKIE_SECURE = 'true';
      const forcedSecureRes = await app.request('http://192.168.1.50:3000/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'lan_user_1', password: 'password123' }),
      });
      expect(forcedSecureRes.status).toBe(200);
      expect(forcedSecureRes.headers.get('set-cookie') ?? '').toContain('Secure');

      // 5. COOKIE_SECURE=false explicitly disables Secure even over HTTPS
      process.env.COOKIE_SECURE = 'false';
      const forcedInsecureRes = await app.request('https://dsp.example.local/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-proto': 'https',
        },
        body: JSON.stringify({ username: 'lan_user_1', password: 'password123' }),
      });
      expect(forcedInsecureRes.status).toBe(200);
      expect(forcedInsecureRes.headers.get('set-cookie') ?? '').not.toContain('Secure');
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
      if (prevCookieSecure === undefined) {
        delete process.env.COOKIE_SECURE;
      } else {
        process.env.COOKIE_SECURE = prevCookieSecure;
      }
    }
  });

  it('supports operator displayName on register/profile update and exposes displayName + homePlanetName in neighbors list and snapshot', async () => {
    const aliceReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'alice_dev',
        displayName: '爱丽丝工程师',
        password: 'password123',
      }),
    });
    expect(aliceReg.status).toBe(201);
    const aliceBody = (await aliceReg.json()) as {
      user: { username: string; displayName: string };
    };
    expect(aliceBody.user.username).toBe('alice_dev');
    expect(aliceBody.user.displayName).toBe('爱丽丝工程师');
    const aliceCookie = extractSessionCookie(aliceReg);

    // Update displayName via PATCH /api/auth/profile
    const badProfile = await app.request('/api/auth/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({ displayName: '   ' }),
    });
    expect(badProfile.status).toBe(400);

    const okProfile = await app.request('/api/auth/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({ displayName: '星际建筑师·Alice' }),
    });
    expect(okProfile.status).toBe(200);
    const okProfileBody = (await okProfile.json()) as {
      user: { username: string; displayName: string };
    };
    expect(okProfileBody.user.displayName).toBe('星际建筑师·Alice');

    // Save Alice's workspace with a custom mother planet name
    const putRes = await app.request('/api/saves/me', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({
        schemaVersion: 2,
        envelope: {
          app: 'dsp-studio',
          schemaVersion: 2,
          createdAt: 1700000000000,
          updatedAt: 1700000005000,
          payload: {
            boards: [
              {
                id: 'board-mediterranean',
                code: '01',
                name: '曙光母星',
                planetSlot: 1,
                createdAt: 1,
              },
            ],
            activeBoardId: 'board-mediterranean',
            graphs: { 'board-mediterranean': { nodes: [], edges: [] } },
          },
        },
        summary: {
          homePlanetName: '曙光母星',
          powerGenMW: 88.5,
          boardCount: 1,
          nodeCount: 20,
        },
      }),
    });
    expect(putRes.status).toBe(200);

    // Register Bob without displayName -> defaults displayName to username
    const bobReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'bob_eng', password: 'password123' }),
    });
    expect(bobReg.status).toBe(201);
    const bobBody = (await bobReg.json()) as {
      user: { username: string; displayName: string };
    };
    expect(bobBody.user.displayName).toBe('bob_eng');
    const bobCookie = extractSessionCookie(bobReg);

    // Bob lists neighbors -> sees Alice's displayName and custom homePlanetName
    const listRes = await app.request('/api/neighbors', {
      headers: { Cookie: bobCookie },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      neighbors: Array<{
        username: string;
        displayName: string;
        homePlanetName: string | null;
      }>;
    };
    expect(listBody.neighbors).toHaveLength(1);
    expect(listBody.neighbors[0]?.username).toBe('alice_dev');
    expect(listBody.neighbors[0]?.displayName).toBe('星际建筑师·Alice');
    expect(listBody.neighbors[0]?.homePlanetName).toBe('曙光母星');

    // Bob fetches Alice's save -> owner includes displayName and homePlanetName
    const visitRes = await app.request('/api/neighbors/alice_dev/save', {
      headers: { Cookie: bobCookie },
    });
    expect(visitRes.status).toBe(200);
    const visitBody = (await visitRes.json()) as {
      owner: {
        username: string;
        displayName: string;
        homePlanetName: string | null;
      };
    };
    expect(visitBody.owner.displayName).toBe('星际建筑师·Alice');
    expect(visitBody.owner.homePlanetName).toBe('曙光母星');
  });

  it('supports multiple cloud save slots per user with full CRUD and strict cross-user isolation', async () => {
    const aliceReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'slot_alice', password: 'password123' }),
    });
    const aliceCookie = extractSessionCookie(aliceReg);

    const bobReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'slot_bob', password: 'password123' }),
    });
    const bobCookie = extractSessionCookie(bobReg);

    const makeEnvelope = (planetName: string) => ({
      app: 'dsp-studio',
      schemaVersion: 2,
      createdAt: 1700000000000,
      updatedAt: 1700000005000,
      payload: {
        boards: [
          {
            id: 'board-mediterranean',
            code: '01',
            name: planetName,
            planetSlot: 1,
            createdAt: 1,
          },
        ],
        activeBoardId: 'board-mediterranean',
        graphs: { 'board-mediterranean': { nodes: [], edges: [] } },
      },
    });

    // Empty initially
    const initialList = await app.request('/api/saves/slots', {
      headers: { Cookie: aliceCookie },
    });
    expect(initialList.status).toBe(200);
    expect(((await initialList.json()) as { slots: unknown[] }).slots).toEqual([]);

    // Create two distinct save slots for Alice
    const slot1Res = await app.request('/api/saves/slots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({
        name: '蓝糖开局存档',
        schemaVersion: 2,
        envelope: makeEnvelope('起点星'),
        summary: { homePlanetName: '起点星', powerGenMW: 12.5, nodeCount: 18, boardCount: 1 },
      }),
    });
    expect(slot1Res.status).toBe(201);
    const slot1 = ((await slot1Res.json()) as { slot: { id: number; name: string } }).slot;
    expect(slot1.name).toBe('蓝糖开局存档');

    const slot2Res = await app.request('/api/saves/slots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({
        name: '戴森球终局存档',
        schemaVersion: 2,
        envelope: makeEnvelope('太阳城'),
        summary: { homePlanetName: '太阳城', powerGenMW: 520, nodeCount: 160, boardCount: 4 },
      }),
    });
    expect(slot2Res.status).toBe(201);
    const slot2 = ((await slot2Res.json()) as { slot: { id: number; name: string } }).slot;

    // List returns both slots for Alice, none for Bob
    const aliceList = (await (
      await app.request('/api/saves/slots', { headers: { Cookie: aliceCookie } })
    ).json()) as { slots: Array<{ id: number; name: string }> };
    expect(aliceList.slots).toHaveLength(2);

    const bobList = (await (
      await app.request('/api/saves/slots', { headers: { Cookie: bobCookie } })
    ).json()) as { slots: unknown[] };
    expect(bobList.slots).toHaveLength(0);

    // Bob cannot read, overwrite, rename, or delete Alice's slots
    expect(
      (await app.request(`/api/saves/slots/${slot1.id}`, { headers: { Cookie: bobCookie } })).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/saves/slots/${slot1.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Cookie: bobCookie },
          body: JSON.stringify({ name: 'hacked' }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/saves/slots/${slot1.id}`, {
          method: 'DELETE',
          headers: { Cookie: bobCookie },
        })
      ).status,
    ).toBe(404);

    // Alice reads full slot1 envelope
    const detailRes = await app.request(`/api/saves/slots/${slot1.id}`, {
      headers: { Cookie: aliceCookie },
    });
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      slot: {
        id: number;
        name: string;
        envelope: { payload: { boards: Array<{ name: string }> } };
      };
    };
    expect(detailBody.slot.envelope.payload.boards[0]?.name).toBe('起点星');

    // Alice renames slot1
    const renameRes = await app.request(`/api/saves/slots/${slot1.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({ name: '蓝红糖稳定版' }),
    });
    expect(renameRes.status).toBe(200);
    expect(((await renameRes.json()) as { slot: { name: string } }).slot.name).toBe(
      '蓝红糖稳定版',
    );

    // Alice overwrites slot1 with updated factory
    const overwriteRes = await app.request(`/api/saves/slots/${slot1.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: aliceCookie },
      body: JSON.stringify({
        schemaVersion: 2,
        envelope: makeEnvelope('新纪元母星'),
        summary: { homePlanetName: '新纪元母星', powerGenMW: 99, nodeCount: 60, boardCount: 2 },
      }),
    });
    expect(overwriteRes.status).toBe(200);
    const afterOverwrite = (await (
      await app.request(`/api/saves/slots/${slot1.id}`, { headers: { Cookie: aliceCookie } })
    ).json()) as {
      slot: {
        name: string;
        envelope: { payload: { boards: Array<{ name: string }> } };
        summary: { powerGenMW: number };
      };
    };
    expect(afterOverwrite.slot.name).toBe('蓝红糖稳定版');
    expect(afterOverwrite.slot.envelope.payload.boards[0]?.name).toBe('新纪元母星');
    expect(afterOverwrite.slot.summary.powerGenMW).toBe(99);

    // Alice deletes slot2
    const deleteRes = await app.request(`/api/saves/slots/${slot2.id}`, {
      method: 'DELETE',
      headers: { Cookie: aliceCookie },
    });
    expect(deleteRes.status).toBe(200);

    const remainingList = (await (
      await app.request('/api/saves/slots', { headers: { Cookie: aliceCookie } })
    ).json()) as { slots: Array<{ id: number }> };
    expect(remainingList.slots.map((s) => s.id)).toEqual([slot1.id]);
  });
});
