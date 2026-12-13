import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import {
  type SupabaseStore,
  sanitizeMediaContentType,
  validateStorageObjectPath,
} from './supabaseStore.js';

export function createMediaProxyHandler(options: {
  getSupabaseStore: () => SupabaseStore | null;
  getStorageMode?: () => 'supabase' | 'local_file';
}) {
  return async (req: Request, res: Response): Promise<void> => {
    const rawOriginal = (req.originalUrl || req.url || '').split('?')[0];
    const prefix = '/api/media/storage/';
    const rawSubpath = rawOriginal.startsWith(prefix)
      ? rawOriginal.slice(prefix.length)
      : (req.params as Record<string, string>)[0] || '';

    const cleanPath = validateStorageObjectPath(rawSubpath);
    if (!cleanPath) {
      res.status(400).json({ ok: false, error: 'Invalid media storage path.' });
      return;
    }

    const store = options.getSupabaseStore();
    const mode = options.getStorageMode ? options.getStorageMode() : 'supabase';
    if (!store || mode !== 'supabase') {
      res.status(503).json({ ok: false, error: 'Media storage is not configured.' });
      return;
    }

    try {
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const upstream = await store.fetchMediaObject(cleanPath, rangeHeader);
      if (!upstream) {
        res.status(400).json({ ok: false, error: 'Invalid media storage path.' });
        return;
      }

      if (upstream.status === 404 || upstream.status === 400) {
        res.status(404).json({ ok: false, error: 'Media object not found.' });
        return;
      }

      if (!upstream.ok && upstream.status !== 206) {
        res.status(502).json({ ok: false, error: 'Unable to fetch media object from storage.' });
        return;
      }

      const safeType = sanitizeMediaContentType(upstream.headers.get('content-type') || undefined);
      res.status(upstream.status === 206 ? 206 : 200);
      res.setHeader('Content-Type', safeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');

      const contentLength = upstream.headers.get('content-length');
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) {
        res.setHeader('Content-Range', contentRange);
      }

      if (safeType === 'application/octet-stream') {
        const fileName = cleanPath.split('/').pop() || 'attachment.bin';
        res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '')}"`);
      }

      if (!upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.destroy();
        }
      });
      res.on('close', () => {
        if (!nodeStream.destroyed) {
          nodeStream.destroy();
        }
      });
      nodeStream.pipe(res);
    } catch (err) {
      console.warn('[Media Proxy] Error streaming object:', err instanceof Error ? err.message : err);
      if (!res.headersSent) {
        res.status(502).json({ ok: false, error: 'Media storage proxy error.' });
      }
    }
  };
}
