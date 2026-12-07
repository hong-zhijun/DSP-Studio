import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import type { AppEnv } from './auth.ts';
import { createDatabase } from './db.ts';
import { createAuthRoutes } from './routes/auth.ts';
import { createNeighborsRoutes } from './routes/neighbors.ts';
import { createSavesRoutes } from './routes/saves.ts';

export interface CreateAppOptions {
  db?: DatabaseSync;
  dbPath?: string;
  serveStaticFiles?: boolean;
  distDir?: string;
}

export function createApp(options: CreateAppOptions = {}): {
  app: Hono<AppEnv>;
  db: DatabaseSync;
} {
  const db = options.db ?? createDatabase(options.dbPath);
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    c.set('db', db);
    c.set('user', null);
    await next();
  });

  app.get('/api/health', (c) => {
    return c.json({ ok: true, timestamp: Date.now() }, 200);
  });

  app.route('/api/auth', createAuthRoutes());
  app.route('/api/saves', createSavesRoutes());
  app.route('/api/neighbors', createNeighborsRoutes());

  app.all('/api/*', (c) => {
    return c.json({ error: '请求的接口不存在。' }, 404);
  });

  const distDir = path.resolve(options.distDir ?? './dist');
  const shouldServeStatic =
    options.serveStaticFiles ?? process.env.NODE_ENV === 'production';

  if (shouldServeStatic && fs.existsSync(distDir)) {
    const relativeDist = path.relative(process.cwd(), distDir) || '.';
    app.use('/assets/*', async (c, next) => {
      await next();
      if (c.res.status === 200) {
        c.header('Cache-Control', 'public, max-age=31536000, immutable');
      }
    });
    app.use('/*', async (c, next) => {
      await next();
      const reqPath = c.req.path;
      if (reqPath === '/' || reqPath.endsWith('.html')) {
        c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
        c.header('Pragma', 'no-cache');
        c.header('Expires', '0');
      }
    });
    app.use('/*', serveStatic({ root: relativeDist }));
    app.get('*', (c) => {
      const indexHtmlPath = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexHtmlPath)) {
        return c.text('Frontend dist/index.html not found.', 404);
      }
      c.header('Cache-Control', 'no-cache, no-store, must-revalidate');
      c.header('Pragma', 'no-cache');
      c.header('Expires', '0');
      const html = fs.readFileSync(indexHtmlPath, 'utf-8');
      return c.html(html);
    });
  }

  return { app, db };
}
