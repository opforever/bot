import type { IncomingMessage, ServerResponse } from 'node:http';
import { getInitializedApp } from '../src/app';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const { app } = await getInitializedApp({ serverless: true });
  return app(req as any, res as any);
}
