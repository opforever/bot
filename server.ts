import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { createVeilGuardApp } from './src/serverApp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function bootstrap() {
  const runtime = await createVeilGuardApp({ serverless: false });
  const { app, shutdown } = runtime;

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[VeilGuard] Server running on http://localhost:${PORT}`);
  });

  const handleSignal = async () => {
    await shutdown();
    server.close(() => {
      process.exit(0);
    });
  };
  process.once('SIGINT', () => void handleSignal());
  process.once('SIGTERM', () => void handleSignal());
}

bootstrap().catch((err) => {
  console.error('[VeilGuard] Fatal startup error:', err);
  process.exit(1);
});
