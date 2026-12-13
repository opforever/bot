import type { IncomingMessage, ServerResponse } from 'node:http';
import { getInitializedApp } from '../src/serverApp.js';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const { app } = await getInitializedApp({ serverless: true });
    await new Promise<void>((resolve, reject) => {
      res.once('finish', () => resolve());
      res.once('close', () => resolve());
      app(req as any, res as any, (err?: unknown) => {
        if (err) reject(err);
        else resolve();
      });
    });
  } catch (err) {
    console.error('[VeilGuard] Vercel serverless handler error:', err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : 'Internal server error',
        }),
      );
    }
  }
}
