import { serve } from '@hono/node-server';
import { createApp } from './app.ts';

if (process.argv.includes('--prod') && !process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}

const isProduction = process.env.NODE_ENV === 'production';
const port = Number(process.env.PORT ?? (isProduction ? 3000 : 3001));
const hostname = process.env.HOST ?? '127.0.0.1';

const { app, db } = createApp({
  serveStaticFiles: isProduction,
});

const server = serve(
  {
    fetch: app.fetch,
    port,
    hostname,
  },
  (info) => {
    console.log(
      `[DSP-STUDIO] API server listening on http://${info.address}:${info.port} (env=${process.env.NODE_ENV ?? 'development'})`,
    );
  },
);

function shutdown(signal: string): void {
  console.log(`[DSP-STUDIO] Received ${signal}, closing server...`);
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore if already closed
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
