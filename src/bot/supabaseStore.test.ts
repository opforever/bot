import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  AUDIT_EXEMPT_AUTHOR_ID,
  banMemberFromConfessions,
  createPoll,
  fileReport,
  submitConfession,
  submitReply,
  updateSettings,
  upsertGuildMembersDirectory,
  votePoll,
} from './engine';
import {
  ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
  ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID,
  ROBLOXISTAN_GUILD_ID,
  createInitialSeedState,
} from './seed';
import express from 'express';
import { createMediaProxyHandler } from './mediaProxy';
import {
  DEFAULT_STORAGE_BUCKET,
  SUPABASE_TABLES,
  SupabaseStore,
  getSupabaseConfigFromEnv,
  isAllowedRemoteMediaUrl,
  loadInitialBotState,
  migratePersistedState,
  sanitizeMediaContentType,
  validateStorageObjectPath,
} from './supabaseStore';
import type { BotState } from './types';

interface MockStorageObject {
  bucket: string;
  objectPath: string;
  contentType: string;
  data: Buffer;
}

interface MockSupabaseServer {
  baseUrl: string;
  tables: Map<string, Map<string, Record<string, unknown>>>;
  buckets: Map<string, { id: string; name: string; public: boolean; file_size_limit?: number }>;
  objects: Map<string, MockStorageObject>;
  missingTables: Set<string>;
  requestLog: Array<{ method: string; path: string }>;
  delayMs: number;
  close: () => Promise<void>;
}

async function startMockSupabaseServer(
  expectedServiceKey = 'test-service-role-key',
): Promise<MockSupabaseServer> {
  const tables = new Map<string, Map<string, Record<string, unknown>>>();
  for (const name of SUPABASE_TABLES) {
    tables.set(name, new Map());
  }
  const buckets = new Map<string, { id: string; name: string; public: boolean; file_size_limit?: number }>();
  const objects = new Map<string, MockStorageObject>();
  const missingTables = new Set<string>();
  const requestLog: Array<{ method: string; path: string }> = [];

  const mockState: MockSupabaseServer = {
    baseUrl: '',
    tables,
    buckets,
    objects,
    missingTables,
    requestLog,
    delayMs: 0,
    close: async () => {},
  };

  const server = http.createServer(async (req, res) => {
    if (mockState.delayMs > 0) {
      await new Promise((r) => setTimeout(r, mockState.delayMs));
    }

    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    mockState.requestLog.push({ method: req.method || 'GET', path: reqUrl.pathname });

    const apiKey = req.headers['apikey'];
    const authHeader = req.headers['authorization'];
    if (apiKey !== expectedServiceKey || authHeader !== `Bearer ${expectedServiceKey}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Invalid API key' }));
      return;
    }

    // Storage bucket lookup: GET /storage/v1/bucket/:id
    const bucketGetMatch = reqUrl.pathname.match(/^\/storage\/v1\/bucket\/([^/]+)$/);
    if (bucketGetMatch && req.method === 'GET') {
      const bucketId = decodeURIComponent(bucketGetMatch[1]);
      const found = buckets.get(bucketId);
      if (!found) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Bucket not found', message: 'Bucket not found' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(found));
      return;
    }

    // Storage bucket create: POST /storage/v1/bucket
    if (reqUrl.pathname === '/storage/v1/bucket' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
        id: string;
        name: string;
        public: boolean;
        file_size_limit?: number;
      };
      if (buckets.has(body.id)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Duplicate', message: 'Bucket already exists' }));
        return;
      }
      buckets.set(body.id, body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ name: body.name }));
      return;
    }

    // Storage authenticated download: GET /storage/v1/object/authenticated/:bucket/*
    const objGetMatch = reqUrl.pathname.match(/^\/storage\/v1\/object\/authenticated\/([^/]+)\/(.+)$/);
    if (objGetMatch && req.method === 'GET') {
      const bucketId = decodeURIComponent(objGetMatch[1]);
      const objectPath = decodeURIComponent(objGetMatch[2]);
      const obj = objects.get(`${bucketId}/${objectPath}`);
      if (!obj) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Object not found', message: 'Object not found' }));
        return;
      }
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      if (rangeHeader && /^bytes=\d+-\d*$/i.test(rangeHeader)) {
        const [startStr, endStr] = rangeHeader.replace(/^bytes=/i, '').split('-');
        const start = Number.parseInt(startStr, 10);
        const end = endStr ? Math.min(obj.data.length - 1, Number.parseInt(endStr, 10)) : obj.data.length - 1;
        if (start >= 0 && start <= end && start < obj.data.length) {
          const slice = obj.data.subarray(start, end + 1);
          res.writeHead(206, {
            'Content-Type': obj.contentType,
            'Content-Length': String(slice.length),
            'Content-Range': `bytes ${start}-${end}/${obj.data.length}`,
            'Accept-Ranges': 'bytes',
          });
          res.end(slice);
          return;
        }
      }
      res.writeHead(200, {
        'Content-Type': obj.contentType,
        'Content-Length': String(obj.data.length),
        'Accept-Ranges': 'bytes',
      });
      res.end(obj.data);
      return;
    }

    // Storage upload: POST /storage/v1/object/:bucket/*
    const objPostMatch = reqUrl.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
    if (objPostMatch && req.method === 'POST') {
      const bucketId = decodeURIComponent(objPostMatch[1]);
      const objectPath = decodeURIComponent(objPostMatch[2]);
      if (!buckets.has(bucketId)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Bucket not found', message: 'Bucket not found' }));
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const buf = Buffer.concat(chunks);
      const contentType = String(req.headers['content-type'] || 'application/octet-stream');
      objects.set(`${bucketId}/${objectPath}`, {
        bucket: bucketId,
        objectPath,
        contentType,
        data: buf,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ Key: `${bucketId}/${objectPath}` }));
      return;
    }

    const match = reqUrl.pathname.match(/^\/rest\/v1\/([a-z0-9_]+)$/i);
    if (!match) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Not found' }));
      return;
    }

    const tableName = match[1];
    if (missingTables.has(tableName) || !tables.has(tableName)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          code: 'PGRST205',
          message: `Could not find the table 'public.${tableName}' in the schema cache`,
        }),
      );
      return;
    }

    const tableMap = tables.get(tableName)!;

    if (req.method === 'GET') {
      let rows = Array.from(tableMap.values());
      const idFilter = reqUrl.searchParams.get('id');
      if (idFilter && idFilter.startsWith('eq.')) {
        const targetId = idFilter.slice(3);
        rows = rows.filter((r) => String(r.id) === targetId);
      }
      const limitParam = reqUrl.searchParams.get('limit');
      if (limitParam !== null) {
        const lim = Number(limitParam);
        if (Number.isFinite(lim)) {
          rows = rows.slice(0, lim);
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(rows));
      return;
    }

    if (req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const rawBody = Buffer.concat(chunks).toString('utf-8');
      const incoming = JSON.parse(rawBody) as Array<Record<string, unknown>>;
      const conflictCol = reqUrl.searchParams.get('on_conflict') || 'id';
      for (const row of incoming) {
        const key = String(row[conflictCol]);
        tableMap.set(key, row);
      }
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end('');
      return;
    }

    if (req.method === 'DELETE') {
      for (const [paramName, paramValue] of reqUrl.searchParams.entries()) {
        if (paramValue.startsWith('eq.')) {
          const targetVal = paramValue.slice(3);
          for (const [k, row] of tableMap.entries()) {
            if (String(row[paramName]) === targetVal) {
              tableMap.delete(k);
            }
          }
        } else if (paramValue.startsWith('in.(') && paramValue.endsWith(')')) {
          const inner = paramValue.slice(4, -1);
          const targets = new Set(
            inner
              .split(',')
              .map((part) => decodeURIComponent(part.replace(/^"|"$/g, ''))),
          );
          for (const [k, row] of tableMap.entries()) {
            if (targets.has(String(row[paramName]))) {
              tableMap.delete(k);
            }
          }
        }
      }
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(405);
    res.end();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  mockState.baseUrl = `http://127.0.0.1:${addr.port}`;
  mockState.close = () =>
    new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });

  return mockState;
}

test('getSupabaseConfigFromEnv validates required keys, URL syntax, and trailing slashes', () => {
  assert.equal(getSupabaseConfigFromEnv({}), null);
  assert.equal(
    getSupabaseConfigFromEnv({ SUPABASE_URL: 'https://demo.supabase.co' }),
    null,
  );
  assert.throws(
    () =>
      getSupabaseConfigFromEnv({
        SUPABASE_URL: 'not-a-valid-url',
        SUPABASE_SERVICE_ROLE_KEY: 'secret',
      }),
    /not a valid URL/i,
  );
  assert.throws(
    () =>
      getSupabaseConfigFromEnv({
        SUPABASE_URL: 'ftp://demo.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'secret',
      }),
    /https:\/\//i,
  );

  const valid = getSupabaseConfigFromEnv({
    SUPABASE_URL: 'https://demo-proj.supabase.co///',
    SUPABASE_SERVICE_ROLE_KEY: '  srv_key_123  ',
    SUPABASE_STATE_ID: 'prod-bot',
  });
  assert.deepEqual(valid, {
    url: 'https://demo-proj.supabase.co',
    serviceRoleKey: 'srv_key_123',
    stateId: 'prod-bot',
  });

  const withRestSuffix = getSupabaseConfigFromEnv({
    SUPABASE_URL: '"https://demo-proj.supabase.co/rest/v1/"',
    SUPABASE_SERVICE_ROLE_KEY: '"srv_key_123"',
  });
  assert.deepEqual(withRestSuffix, {
    url: 'https://demo-proj.supabase.co',
    serviceRoleKey: 'srv_key_123',
    stateId: 'default',
  });
});

test('supabase/schema.sql defines all 8 required tables with Row Level Security enabled', () => {
  const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf-8');

  for (const table of SUPABASE_TABLES) {
    assert.ok(
      sql.includes(`create table if not exists public.${table}`),
      `Missing table definition for ${table}`,
    );
    assert.ok(
      sql.includes(`alter table public.${table} enable row level security`),
      `Missing RLS statement for ${table}`,
    );
  }
});

test('SupabaseStore verifies schema, runs read/write/delete probe, and detects missing tables or bad keys', async () => {
  const srv = await startMockSupabaseServer('good-key');
  try {
    const badKeyStore = new SupabaseStore({
      url: srv.baseUrl,
      serviceRoleKey: 'wrong-key',
      stateId: 'default',
    });
    const authRes = await badKeyStore.verifySchema();
    assert.equal(authRes.ok, false);
    assert.match(authRes.error || '', /authentication failed/i);

    srv.missingTables.add('veilguard_polls');
    const store = new SupabaseStore({
      url: srv.baseUrl,
      serviceRoleKey: 'good-key',
      stateId: 'default',
    });
    const missingRes = await store.verifySchema();
    assert.equal(missingRes.ok, false);
    assert.deepEqual(missingRes.missingTables, ['veilguard_polls']);

    srv.missingTables.clear();
    const selfTest = await store.runConnectionSelfTest();
    assert.equal(selfTest.schema.ok, true);
    assert.equal(selfTest.wroteAndCleanedProbe, true);
    // Probe row must be cleaned up and not remain in veilguard_state
    assert.equal(srv.tables.get('veilguard_state')!.size, 0);
  } finally {
    await srv.close();
  }
});

test('loadInitialBotState seeds empty Supabase, hydrates existing snapshots, and safely falls back on errors', async () => {
  const srv = await startMockSupabaseServer('key-123');
  try {
    const store = new SupabaseStore({
      url: srv.baseUrl,
      serviceRoleKey: 'key-123',
      stateId: 'default',
    });

    let localBackup = createInitialSeedState();
    srv.requestLog.length = 0;
    const firstBoot = await loadInitialBotState({
      supabaseStore: store,
      loadLocalState: () => localBackup,
      saveLocalState: (s) => {
        localBackup = s;
      },
    });
    assert.equal(firstBoot.storageMode, 'supabase');
    // Startup self-test automatically performs GET schema checks, POST probe, GET probe, and DELETE probe
    assert.ok(srv.requestLog.some((r) => r.method === 'DELETE' && r.path === '/rest/v1/veilguard_state'));
    assert.equal(srv.tables.get('veilguard_state')!.size, 1);
    assert.equal(srv.tables.get('veilguard_guilds')!.size, 3);
    assert.ok(srv.tables.get('veilguard_guilds')!.has(ROBLOXISTAN_GUILD_ID));

    // Simulate legacy snapshot stored in Supabase without Robloxistan
    const legacyState = createInitialSeedState();
    legacyState.guildConfigs = (legacyState.guildConfigs || []).filter(
      (g) => g.guildId !== ROBLOXISTAN_GUILD_ID,
    );
    srv.tables.get('veilguard_state')!.set('default', {
      id: 'default',
      active_guild_id: legacyState.activeGuildId,
      state: legacyState,
    });

    const rebootStore = new SupabaseStore({
      url: srv.baseUrl,
      serviceRoleKey: 'key-123',
      stateId: 'default',
    });
    const secondBoot = await loadInitialBotState({
      supabaseStore: rebootStore,
      loadLocalState: () => createInitialSeedState(),
      saveLocalState: (s) => {
        localBackup = s;
      },
    });
    assert.equal(secondBoot.storageMode, 'supabase');
    const robloxistan = secondBoot.state.guildConfigs?.find(
      (g) => g.guildId === ROBLOXISTAN_GUILD_ID,
    );
    assert.ok(robloxistan);
    assert.equal(
      robloxistan.settings.channels[0].discordChannelId,
      ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
    );
    assert.equal(robloxistan.settings.modLogChannelId, ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID);

    // Bad credentials fall back cleanly to local_file without throwing
    const badStore = new SupabaseStore({
      url: srv.baseUrl,
      serviceRoleKey: 'invalid-key',
      stateId: 'default',
    });
    const fallbackBoot = await loadInitialBotState({
      supabaseStore: badStore,
      loadLocalState: () => localBackup,
      saveLocalState: () => {},
    });
    assert.equal(fallbackBoot.storageMode, 'local_file');
    assert.ok(fallbackBoot.notice);
  } finally {
    await srv.close();
  }
});

test('SupabaseStore syncs confessions, replies, polls, reports, members, logs, coalesces concurrent writes, and deletes removed rows', async () => {
  const srv = await startMockSupabaseServer('sync-key');
  try {
    const store = new SupabaseStore({
      url: srv.baseUrl,
      serviceRoleKey: 'sync-key',
      stateId: 'default',
    });

    let state = createInitialSeedState();
    state = {
      ...state,
      members: [
        ...state.members,
        {
          id: 'member-1',
          username: 'member_one',
          displayName: 'Member One',
          avatarUrl: '',
          joinedAt: '2026-12-01T00:00:00.000Z',
          accountCreatedAt: '2025-01-01T00:00:00.000Z',
          role: 'member',
          confessionBanned: false,
          removedFromServer: false,
          warningCount: 0,
        },
      ],
    };

    await store.enqueueSync(state);

    // Mutate rapidly in sequence with slight network latency to verify write coalescing & ordering
    srv.delayMs = 15;
    const confRes = submitConfession(
      state,
      {
        guildId: ROBLOXISTAN_GUILD_ID,
        authorId: 'member-1',
        channelId: `ch-${ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID}`,
        content: 'Testing full Supabase confession sync',
      },
      '2026-12-13T01:00:00.000Z',
    );
    assert.equal(confRes.ok, true);
    state = confRes.state;
    const p1 = store.enqueueSync(state);

    const repRes = submitReply(
      state,
      {
        guildId: ROBLOXISTAN_GUILD_ID,
        confessionId: confRes.data!.id,
        authorId: 'member-1',
        content: 'Thread reply synced to Supabase',
      },
      '2026-12-13T01:01:00.000Z',
    );
    assert.equal(repRes.ok, true);
    state = repRes.state;
    const p2 = store.enqueueSync(state);

    const pollRes = createPoll(
      state,
      {
        guildId: ROBLOXISTAN_GUILD_ID,
        channelId: `ch-${ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID}`,
        question: 'Does Supabase sync work?',
        options: ['Yes', 'Definitely'],
        requireExplicitOptions: true,
        authorId: 'member-1',
      },
      '2026-12-13T01:02:00.000Z',
    );
    assert.equal(pollRes.ok, true);
    state = pollRes.state;
    const p3 = store.enqueueSync(state);

    const voteRes = votePoll(
      state,
      {
        pollId: pollRes.data!.id,
        userId: 'member-1',
        optionId: pollRes.data!.options[0].id,
      },
      '2026-12-13T01:02:30.000Z',
    );
    assert.equal(voteRes.ok, true);
    state = voteRes.state;
    const p4 = store.enqueueSync(state);

    const reportRes = fileReport(
      state,
      {
        guildId: ROBLOXISTAN_GUILD_ID,
        confessionId: confRes.data!.id,
        reporterId: 'member-1',
        reason: 'Integration test report',
      },
      '2026-12-13T01:03:00.000Z',
    );
    assert.equal(reportRes.ok, true);
    state = reportRes.state;

    const banRes = banMemberFromConfessions(
      state,
      {
        guildId: ROBLOXISTAN_GUILD_ID,
        targetUserId: 'member-1',
        adminId: 'server-admin',
        reason: 'Test ban sync',
      },
      '2026-12-13T01:04:00.000Z',
    );
    assert.equal(banRes.ok, true);
    state = banRes.state;
    const p5 = store.enqueueSync(state);

    await Promise.all([p1, p2, p3, p4, p5]);
    srv.delayMs = 0;

    // Verify every relational table + snapshot received exact data
    assert.equal(srv.tables.get('veilguard_confessions')!.size, 1);
    assert.equal(srv.tables.get('veilguard_replies')!.size, 1);
    assert.equal(srv.tables.get('veilguard_polls')!.size, 1);
    assert.equal(srv.tables.get('veilguard_reports')!.size, 1);
    assert.equal(srv.tables.get('veilguard_members')!.size, 2);
    assert.equal(srv.tables.get('veilguard_moderation_logs')!.size, state.moderationLogs.length);

    const storedSnap = srv.tables.get('veilguard_state')!.get('default')?.state as BotState;
    assert.equal(storedSnap.confessions.length, 1);
    assert.equal(storedSnap.polls[0].voterRecords.length, 1);

    // Now test full state reset / deletion propagation
    const fresh = createInitialSeedState();
    await store.enqueueSync(fresh, { forceFull: true });
    assert.equal(srv.tables.get('veilguard_confessions')!.size, 0);
    assert.equal(srv.tables.get('veilguard_replies')!.size, 0);
    assert.equal(srv.tables.get('veilguard_polls')!.size, 0);
    assert.equal(srv.tables.get('veilguard_reports')!.size, 0);
    assert.equal(srv.tables.get('veilguard_moderation_logs')!.size, 0);
    assert.equal(srv.tables.get('veilguard_members')!.size, 1);

    // Ensure migratePersistedState preserves Robloxistan on clean snapshot
    const migrated = migratePersistedState(fresh);
    assert.equal(migrated.migrated, false);
  } finally {
    await srv.close();
  }
});

test('getSupabaseConfigFromEnv parses optional SUPABASE_STORAGE_BUCKET and schema.sql defines private bucket', () => {
  const withBucket = getSupabaseConfigFromEnv({
    SUPABASE_URL: 'https://demo-proj.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'srv_key_123',
    SUPABASE_STORAGE_BUCKET: 'custom-media-bucket',
  });
  assert.deepEqual(withBucket, {
    url: 'https://demo-proj.supabase.co',
    serviceRoleKey: 'srv_key_123',
    stateId: 'default',
    storageBucket: 'custom-media-bucket',
  });

  const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf-8');
  assert.match(sql, /insert into storage\.buckets/i);
  assert.ok(sql.includes(DEFAULT_STORAGE_BUCKET));
});

test('SSRF allowlist, path validation, and MIME sanitization enforce security boundaries', () => {
  assert.equal(isAllowedRemoteMediaUrl('https://cdn.discordapp.com/attachments/1/2/photo.png').ok, true);
  assert.equal(isAllowedRemoteMediaUrl('https://media.discordapp.net/attachments/1/2/clip.mp4').ok, true);

  assert.equal(isAllowedRemoteMediaUrl('http://cdn.discordapp.com/a.png').ok, false);
  assert.equal(isAllowedRemoteMediaUrl('https://user:pass@cdn.discordapp.com/a.png').ok, false);
  assert.equal(isAllowedRemoteMediaUrl('https://evil.example.com/payload.png').ok, false);
  assert.equal(isAllowedRemoteMediaUrl('https://127.0.0.1/secret').ok, false);
  assert.equal(isAllowedRemoteMediaUrl('https://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(isAllowedRemoteMediaUrl('https://10.0.0.5/internal').ok, false);
  assert.equal(isAllowedRemoteMediaUrl('https://localhost/admin').ok, false);
  assert.equal(isAllowedRemoteMediaUrl('https://[::1]/admin').ok, false);

  assert.equal(
    validateStorageObjectPath('1394693679096004668/confessions/conf-1/photo.png'),
    '1394693679096004668/confessions/conf-1/photo.png',
  );
  assert.equal(validateStorageObjectPath('../secret'), null);
  assert.equal(validateStorageObjectPath('guild/../secret'), null);
  assert.equal(validateStorageObjectPath('guild/%2e%2e/secret'), null);
  assert.equal(validateStorageObjectPath('guild/confessions/..%2Fsecret'), null);
  assert.equal(validateStorageObjectPath('guild\\secret'), null);
  assert.equal(validateStorageObjectPath('guild//secret'), null);
  assert.equal(validateStorageObjectPath('guild/.hidden'), null);
  assert.equal(validateStorageObjectPath('guild/a\0b.png'), null);

  assert.equal(sanitizeMediaContentType('image/png; charset=utf-8'), 'image/png');
  assert.equal(sanitizeMediaContentType('video/mp4'), 'video/mp4');
  assert.equal(sanitizeMediaContentType('audio/mpeg'), 'audio/mpeg');
  assert.equal(sanitizeMediaContentType('text/html'), 'application/octet-stream');
  assert.equal(sanitizeMediaContentType('image/svg+xml'), 'application/octet-stream');
  assert.equal(sanitizeMediaContentType('application/javascript'), 'application/octet-stream');
  assert.equal(sanitizeMediaContentType(''), 'application/octet-stream');
});

test('SupabaseStore auto-provisions private media bucket, mirrors image/video/audio, blocks SSRF redirects and oversize files, and serves via Express Range proxy', async () => {
  const srv = await startMockSupabaseServer('media-key');

  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const mp4Bytes = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'utf-8');
  const mp3Bytes = Buffer.from('ID3-fake-audio-stream-bytes', 'utf-8');
  const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf-8');

  const cdnServer = http.createServer((req, res) => {
    const reqPath = (req.url || '/').split('?')[0];
    if (reqPath === '/photo.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(pngBytes);
      return;
    }
    if (reqPath === '/video.mp4') {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      res.end(mp4Bytes);
      return;
    }
    if (reqPath === '/voice.mp3') {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      res.end(mp3Bytes);
      return;
    }
    if (reqPath === '/vector.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      res.end(svgBytes);
      return;
    }
    if (reqPath === '/redirect-ssrf') {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' });
      res.end();
      return;
    }
    if (reqPath === '/huge.mp4') {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      res.end(Buffer.alloc(2048, 0xaa));
      return;
    }
    res.writeHead(404);
    res.end('missing');
  });

  await new Promise<void>((resolve) => cdnServer.listen(0, '127.0.0.1', () => resolve()));
  const cdnAddr = cdnServer.address();
  assert.ok(cdnAddr && typeof cdnAddr === 'object');
  const cdnBase = `http://127.0.0.1:${cdnAddr.port}`;

  let activeMode: 'supabase' | 'local_file' = 'supabase';
  let activeStore: SupabaseStore | null = new SupabaseStore({
    url: srv.baseUrl,
    serviceRoleKey: 'media-key',
    stateId: 'default',
  });

  const app = express();
  app.get(
    '/api/media/storage/*',
    createMediaProxyHandler({
      getSupabaseStore: () => activeStore,
      getStorageMode: () => activeMode,
    }),
  );
  const proxyServer = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => proxyServer.once('listening', () => resolve()));
  const proxyAddr = proxyServer.address();
  assert.ok(proxyAddr && typeof proxyAddr === 'object');
  const proxyBase = `http://127.0.0.1:${proxyAddr.port}`;

  try {
    // Bucket auto-creates as private (public: false) on first ensureMediaBucket() call
    assert.equal(srv.buckets.has(DEFAULT_STORAGE_BUCKET), false);
    const ensure1 = await activeStore.ensureMediaBucket();
    assert.deepEqual(ensure1, { ok: true, created: true });
    assert.equal(srv.buckets.get(DEFAULT_STORAGE_BUCKET)?.public, false);

    // Second call skips duplicate creation
    const ensure2 = await activeStore.ensureMediaBucket();
    assert.deepEqual(ensure2, { ok: true, created: false });

    // Mirror image, video, and audio
    const imgRes = await activeStore.mirrorRemoteMediaToStorage({
      url: `${cdnBase}/photo.png`,
      guildId: ROBLOXISTAN_GUILD_ID,
      category: 'confessions',
      itemId: 'conf-img',
      fileName: 'photo.png',
      allowedHosts: ['127.0.0.1'],
      allowInsecureForTest: true,
    });
    assert.equal(imgRes.ok, true);
    assert.ok(imgRes.ok);
    assert.equal(imgRes.proxyUrl, `/api/media/storage/${ROBLOXISTAN_GUILD_ID}/confessions/conf-img/photo.png`);

    const vidRes = await activeStore.mirrorRemoteMediaToStorage({
      url: `${cdnBase}/video.mp4`,
      guildId: ROBLOXISTAN_GUILD_ID,
      category: 'replies',
      itemId: 'rep-vid',
      fileName: 'clip.mp4',
      allowedHosts: ['127.0.0.1'],
      allowInsecureForTest: true,
    });
    assert.equal(vidRes.ok, true);
    assert.ok(vidRes.ok);

    const audRes = await activeStore.mirrorRemoteMediaToStorage({
      url: `${cdnBase}/voice.mp3`,
      guildId: ROBLOXISTAN_GUILD_ID,
      category: 'polls',
      itemId: 'poll-aud',
      fileName: 'voice.mp3',
      allowedHosts: ['127.0.0.1'],
      allowInsecureForTest: true,
    });
    assert.equal(audRes.ok, true);
    assert.ok(audRes.ok);

    // Unsafe SVG MIME is neutralized to application/octet-stream
    const svgRes = await activeStore.mirrorRemoteMediaToStorage({
      url: `${cdnBase}/vector.svg`,
      guildId: ROBLOXISTAN_GUILD_ID,
      category: 'confessions',
      itemId: 'conf-svg',
      fileName: 'vector.svg',
      allowedHosts: ['127.0.0.1'],
      allowInsecureForTest: true,
    });
    assert.equal(svgRes.ok, true);
    assert.ok(svgRes.ok);
    assert.equal(svgRes.contentType, 'application/octet-stream');

    // SSRF redirect and oversize media are rejected
    const ssrfRedirect = await activeStore.mirrorRemoteMediaToStorage({
      url: `${cdnBase}/redirect-ssrf`,
      guildId: ROBLOXISTAN_GUILD_ID,
      category: 'confessions',
      itemId: 'conf-ssrf',
      allowedHosts: ['127.0.0.1'],
      allowInsecureForTest: true,
    });
    assert.equal(ssrfRedirect.ok, false);
    if (!ssrfRedirect.ok) {
      assert.match(ssrfRedirect.error, /redirect/i);
    }

    const tooLarge = await activeStore.mirrorRemoteMediaToStorage({
      url: `${cdnBase}/huge.mp4`,
      guildId: ROBLOXISTAN_GUILD_ID,
      category: 'confessions',
      itemId: 'conf-big',
      maxBytes: 512,
      allowedHosts: ['127.0.0.1'],
      allowInsecureForTest: true,
    });
    assert.equal(tooLarge.ok, false);
    if (!tooLarge.ok) {
      assert.match(tooLarge.error, /maximum allowed size/i);
    }

    // Stream full PNG + Range MP4 + audio + neutralized SVG through live Express media proxy
    const proxiedImg = await fetch(`${proxyBase}${imgRes.proxyUrl}`);
    assert.equal(proxiedImg.status, 200);
    assert.equal(proxiedImg.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(proxiedImg.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await proxiedImg.arrayBuffer()), pngBytes);

    const proxiedVidRange = await fetch(`${proxyBase}${vidRes.proxyUrl}`, {
      headers: { Range: 'bytes=0-3' },
    });
    assert.equal(proxiedVidRange.status, 206);
    assert.equal(proxiedVidRange.headers.get('content-range'), `bytes 0-3/${mp4Bytes.length}`);
    assert.equal(proxiedVidRange.headers.get('content-type'), 'video/mp4');
    assert.equal(await proxiedVidRange.text(), '0123');

    const proxiedAud = await fetch(`${proxyBase}${audRes.proxyUrl}`);
    assert.equal(proxiedAud.status, 200);
    assert.equal(proxiedAud.headers.get('content-type'), 'audio/mpeg');
    assert.deepEqual(Buffer.from(await proxiedAud.arrayBuffer()), mp3Bytes);

    const proxiedSvg = await fetch(`${proxyBase}${svgRes.proxyUrl}`);
    assert.equal(proxiedSvg.status, 200);
    assert.equal(proxiedSvg.headers.get('content-type'), 'application/octet-stream');
    assert.match(proxiedSvg.headers.get('content-disposition') || '', /^attachment;/);

    // Path traversal and missing object checks
    const traversal = await fetch(`${proxyBase}/api/media/storage/..%2Fsecret`);
    assert.equal(traversal.status, 400);

    const missing = await fetch(`${proxyBase}/api/media/storage/${ROBLOXISTAN_GUILD_ID}/confessions/x/missing.png`);
    assert.equal(missing.status, 404);

    // Local file fallback returns 503 for storage proxy
    activeMode = 'local_file';
    const disabledRes = await fetch(`${proxyBase}${imgRes.proxyUrl}`);
    assert.equal(disabledRes.status, 503);
  } finally {
    await new Promise<void>((resolve) => proxyServer.close(() => resolve()));
    await new Promise<void>((resolve) => cdnServer.close(() => resolve()));
    await srv.close();
  }
});

test('SupabaseStore persists auditLogRules, cached guild members, and exempt confessions without exposing author identity', async () => {
  const srv = await startMockSupabaseServer('rules-key');
  try {
    const store = new SupabaseStore({
      url: srv.baseUrl,
      serviceRoleKey: 'rules-key',
      stateId: 'default',
    });

    let state = createInitialSeedState();
    state = upsertGuildMembersDirectory(state, ROBLOXISTAN_GUILD_ID, [
      { id: '777000111222333444', username: 'secret_vip', displayName: 'Secret VIP' },
      { id: '777000111222333555', username: 'regular_member', displayName: 'Regular Member' },
    ]).state;
    state = updateSettings(
      state,
      {
        auditLogRules: [
          {
            id: 'rule-777000111222333444',
            userId: '777000111222333444',
            username: 'secret_vip',
            displayName: 'Secret VIP',
            mode: 'none',
            createdAt: '2026-12-13T10:00:00.000Z',
            updatedAt: '2026-12-13T10:00:00.000Z',
          },
        ],
      },
      '104829103847120896',
      '2026-12-13T10:00:00.000Z',
      ROBLOXISTAN_GUILD_ID,
    ).state;

    const confChannelId = state.guildConfigs!.find((g) => g.guildId === ROBLOXISTAN_GUILD_ID)!.settings.channels[0].id;
    const vipConf = submitConfession(state, {
      guildId: ROBLOXISTAN_GUILD_ID,
      authorId: '777000111222333444',
      channelId: confChannelId,
      content: 'Unlogged VIP confession',
    });
    assert.equal(vipConf.ok, true);
    state = vipConf.state;

    const regConf = submitConfession(state, {
      guildId: ROBLOXISTAN_GUILD_ID,
      authorId: '777000111222333555',
      channelId: confChannelId,
      content: 'Normal logged confession',
    });
    assert.equal(regConf.ok, true);
    state = regConf.state;

    await store.enqueueSync(state, { forceFull: true });
    await store.flush();

    // Ensure no Supabase confession row contains the exempt user's ID
    const confTable = srv.tables.get('veilguard_confessions')!;
    const storedVipRow = confTable.get(vipConf.data!.id);
    assert.ok(storedVipRow);
    assert.equal(storedVipRow.author_id, AUDIT_EXEMPT_AUTHOR_ID);
    assert.equal(storedVipRow.author_username, 'hidden');

    // Load back into fresh runtime and verify rules, members, and confessions remain intact
    const reloaded = await store.loadSnapshot();
    assert.ok(reloaded);
    const migrated = migratePersistedState(reloaded).state;
    const robloxCfg = migrated.guildConfigs?.find((g) => g.guildId === ROBLOXISTAN_GUILD_ID);
    assert.ok(robloxCfg);
    assert.equal(robloxCfg.settings.auditLogRules?.length, 1);
    assert.equal(robloxCfg.settings.auditLogRules?.[0].mode, 'none');
    assert.equal(robloxCfg.settings.auditLogRules?.[0].username, 'secret_vip');
    assert.equal(
      migrated.members.some((m) => m.id === '777000111222333444' && m.guildIds?.includes(ROBLOXISTAN_GUILD_ID)),
      true,
    );
    const reloadedVipConf = migrated.confessions.find((c) => c.id === vipConf.data!.id)!;
    assert.equal(reloadedVipConf.auditExcludedFromWeb, true);
    assert.equal(reloadedVipConf.authorId, AUDIT_EXEMPT_AUTHOR_ID);
    const reloadedRegConf = migrated.confessions.find((c) => c.id === regConf.data!.id)!;
    assert.equal(reloadedRegConf.authorId, '777000111222333555');
  } finally {
    await srv.close();
  }
});

test('migratePersistedState preserves real poll-1 and conf-101..106 records while removing legacy demo seed records', () => {
  const base = createInitialSeedState();
  const nowIso = '2026-12-19T13:46:00.000Z';

  // Real Poll #1 (id: "poll-1") created by a real Discord user must survive reload/migration
  const realPollRes = createPoll(
    {
      ...base,
      members: [
        {
          id: '888000111222333444',
          username: 'real_user',
          displayName: 'Real User',
          avatarUrl: '',
          joinedAt: nowIso,
          accountCreatedAt: nowIso,
          role: 'member',
          confessionBanned: false,
          removedFromServer: false,
          warningCount: 0,
        },
      ],
    },
    {
      guildId: ROBLOXISTAN_GUILD_ID,
      channelId: `ch-${ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID}`,
      question: 'Real poll #1?',
      options: ['Option A', 'Option B'],
      requireExplicitOptions: true,
      authorId: '888000111222333444',
      source: 'discord',
    },
    nowIso,
  );
  assert.equal(realPollRes.ok, true);
  assert.equal(realPollRes.data?.id, 'poll-1');

  // Real Confession #101 (id: "conf-101") by a real Discord user
  const realConf = {
    id: 'conf-101',
    number: 101,
    guildId: ROBLOXISTAN_GUILD_ID,
    channelId: `ch-${ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID}`,
    channelName: '#confessions',
    content: 'Real confession #101',
    authorId: '888000111222333444',
    authorUsername: 'real_user',
    authorDisplayName: 'Real User',
    authorAvatarUrl: '',
    authorAccountCreatedAt: nowIso,
    authorJoinedAt: nowIso,
    status: 'published' as const,
    flaggedKeywords: [],
    createdAt: nowIso,
    embedColor: '#5865F2',
    repliesCount: 0,
    source: 'discord' as const,
  };

  // Legacy demo poll (id: "poll-1") created by legacy demo author ID should still be stripped
  const legacyDemoPoll = {
    ...realPollRes.data!,
    authorId: '104829103847120896',
  };

  const migratedReal = migratePersistedState({
    ...realPollRes.state,
    confessions: [realConf],
  }).state;
  assert.equal(migratedReal.polls.some((p) => p.id === 'poll-1'), true);
  assert.equal(migratedReal.confessions.some((c) => c.id === 'conf-101'), true);

  // Audit-exempt real poll-1 must also survive
  const migratedExempt = migratePersistedState({
    ...realPollRes.state,
    polls: [{ ...realPollRes.data!, authorId: AUDIT_EXEMPT_AUTHOR_ID }],
  }).state;
  assert.equal(migratedExempt.polls.some((p) => p.id === 'poll-1'), true);

  // Old demo poll-1 from legacy seed member is still cleaned up
  const migratedLegacy = migratePersistedState({
    ...realPollRes.state,
    polls: [legacyDemoPoll],
  }).state;
  assert.equal(migratedLegacy.polls.length, 0);
});


