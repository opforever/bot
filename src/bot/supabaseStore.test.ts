import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  banMemberFromConfessions,
  createPoll,
  fileReport,
  submitConfession,
  submitReply,
  votePoll,
} from './engine';
import {
  ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
  ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID,
  ROBLOXISTAN_GUILD_ID,
  createInitialSeedState,
} from './seed';
import {
  SUPABASE_TABLES,
  SupabaseStore,
  getSupabaseConfigFromEnv,
  loadInitialBotState,
  migratePersistedState,
} from './supabaseStore';
import type { BotState } from './types';

interface MockSupabaseServer {
  baseUrl: string;
  tables: Map<string, Map<string, Record<string, unknown>>>;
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
  const missingTables = new Set<string>();
  const requestLog: Array<{ method: string; path: string }> = [];

  const mockState: MockSupabaseServer = {
    baseUrl: '',
    tables,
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

    const voteRes = votePoll(state, {
      pollId: pollRes.data!.id,
      userId: 'member-1',
      optionId: pollRes.data!.options[0].id,
    });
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
