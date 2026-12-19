import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { waitUntil } from '@vercel/functions';
import { startDiscordBot, type DiscordBotHandle } from './bot/discordClient.js';
import {
  banMemberFromConfessions,
  closeExpiredPolls,
  closePoll,
  createPoll,
  deleteConfession,
  ensureGuildRegistered,
  extractChannelDiscordId,
  fileReport,
  isScheduledPromptDue,
  recordPostedPrompt,
  recordPromptError,
  removeMemberFromServer,
  resolveGuildContext,
  resolveReport,
  restoreMemberToServer,
  reviewConfession,
  sanitizeAuditLogRules,
  setNextConfessionNumber,
  submitConfession,
  submitReply,
  switchActiveGuild,
  syncGuildChannelNames,
  unbanMemberFromConfessions,
  updateSettings,
  votePoll,
} from './bot/engine.js';
import {
  DEFAULT_TOKENHARBOR_MODEL,
  generateConfessionPrompt,
  isTokenHarborConfigured,
} from './bot/promptGenerator.js';
import { createMediaProxyHandler } from './bot/mediaProxy.js';
import { createInitialSeedState } from './bot/seed.js';
import {
  SupabaseStore,
  getSupabaseConfigFromEnv,
  loadInitialBotState,
  migratePersistedState,
} from './bot/supabaseStore.js';
import type { BotState, DiscordTextChannelInfo, PostedPromptRecord } from './bot/types.js';
import {
  checkLoginRateLimit,
  clearFailedLogins,
  extractBearerToken,
  hashAdminPassword,
  issueAdminSessionToken,
  recordFailedLogin,
  resolveAdminAuthConfig,
  stripSensitiveStateFields,
  verifyAdminCredential,
  verifyAdminSessionToken,
} from './bot/adminAuth.js';

export interface VeilGuardRuntime {
  app: express.Express;
  discordBot: DiscordBotHandle;
  supabaseStore: SupabaseStore | null;
  flushPersistence: () => Promise<void>;
  shutdown: () => Promise<void>;
}

const isServerlessRuntime = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

function resolveDataDir(): string {
  if (isServerlessRuntime) {
    return path.join(os.tmpdir(), 'veilguard-data');
  }
  return path.resolve(process.cwd(), 'data');
}

const DATA_DIR = resolveDataDir();
const STORE_PATH = path.join(DATA_DIR, 'veilguard-store.json');

function savePersistedState(next: BotState): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf-8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    if (!isServerlessRuntime) {
      console.warn('[Confessions] Failed saving local store:', err);
    }
  }
}

function loadLocalPersistedState(): BotState {
  const defaults = createInitialSeedState();
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as BotState;
      if (parsed && parsed.settings && Array.isArray(parsed.confessions)) {
        const result = migratePersistedState(parsed);
        if (result.migrated) {
          savePersistedState(result.state);
        }
        return result.state;
      }
    }
  } catch (err) {
    console.warn('[Confessions] Failed reading store, initializing fresh seed:', err);
  }
  savePersistedState(defaults);
  return defaults;
}

export async function createVeilGuardApp(options?: {
  serverless?: boolean;
}): Promise<VeilGuardRuntime> {
  const serverless = options?.serverless ?? isServerlessRuntime;
  let supabaseStore: SupabaseStore | null = null;
  let activeStorageMode: 'supabase' | 'local_file' = 'local_file';

  try {
    const supabaseConfig = getSupabaseConfigFromEnv(process.env);
    if (supabaseConfig) {
      supabaseStore = new SupabaseStore(supabaseConfig);
    }
  } catch (err) {
    console.warn('[Supabase] Invalid configuration:', err instanceof Error ? err.message : err);
  }

  const hydrated = await loadInitialBotState({
    supabaseStore,
    loadLocalState: loadLocalPersistedState,
    saveLocalState: savePersistedState,
  });
  let state: BotState = hydrated.state;
  activeStorageMode = hydrated.storageMode;
  let lastSnapshotRefreshAt = Date.now();

  if (supabaseStore && activeStorageMode === 'supabase') {
    const bucketRes = await supabaseStore.ensureMediaBucket();
    if (bucketRes.ok) {
      console.log(`[Supabase Storage] Private bucket "${supabaseStore.getStorageBucket()}" ready.`);
    } else {
      console.warn(`[Supabase Storage] Bucket check warning: ${bucketRes.error}`);
    }
  }

  const refreshStateIfServerless = async (force = false) => {
    if (!serverless || !supabaseStore || activeStorageMode !== 'supabase') return;
    if (!force && Date.now() - lastSnapshotRefreshAt < 1_500) return;
    try {
      const latest = await supabaseStore.loadSnapshot();
      if (latest) {
        state = migratePersistedState(latest).state;
      }
      lastSnapshotRefreshAt = Date.now();
    } catch (err) {
      console.warn(
        '[Supabase] Refresh snapshot skipped:',
        err instanceof Error ? err.message : err,
      );
    }
  };

  let pendingSyncPromise: Promise<void> = Promise.resolve();

  const updateState = (next: BotState, syncOptions?: { forceFullSync?: boolean }) => {
    const preservedHash = next.adminPasswordHash ?? state.adminPasswordHash;
    state = preservedHash ? { ...next, adminPasswordHash: preservedHash } : next;
    lastSnapshotRefreshAt = Date.now();
    savePersistedState(state);
    if (supabaseStore && activeStorageMode === 'supabase') {
      pendingSyncPromise = supabaseStore
        .enqueueSync(state, { forceFull: syncOptions?.forceFullSync })
        .catch((err) => {
          console.error('[Supabase] Background sync failed:', err instanceof Error ? err.message : err);
        });
    }
  };

  const flushPersistence = async () => {
    await pendingSyncPromise;
    if (supabaseStore && activeStorageMode === 'supabase') {
      await supabaseStore.flush().catch((err) => {
        console.error('[Supabase] Flush failed:', err instanceof Error ? err.message : err);
      });
    }
  };

  const discordBot = await startDiscordBot({
    getState: () => state,
    setState: updateState,
    mirrorMedia:
      supabaseStore && activeStorageMode === 'supabase'
        ? async (params) => {
            const res = await supabaseStore!.mirrorRemoteMediaToStorage(params);
            if (!res.ok) {
              console.warn(`[Supabase Storage] Media mirror skipped: ${res.error}`);
              return null;
            }
            console.log(
              `[Supabase Storage] Mirrored ${params.category}/${params.itemId} (${res.sizeBytes} bytes) -> ${res.proxyUrl}`,
            );
            return res.proxyUrl;
          }
        : undefined,
  });

  const syncPollExpirations = async (): Promise<number> => {
    const expiredCheck = closeExpiredPolls(state);
    if (expiredCheck.closedPolls.length > 0) {
      updateState(expiredCheck.state);
    }
    const pendingAnnouncements = state.polls.filter(
      (p) => p.status === 'closed' && p.resultsPending === true && !p.resultsPostedAt && !p.resultsMessageId,
    );
    const toSyncMap = new Map<string, typeof pendingAnnouncements[number]>();
    for (const p of expiredCheck.closedPolls) toSyncMap.set(p.id, p);
    for (const p of pendingAnnouncements) toSyncMap.set(p.id, p);
    const toSync = Array.from(toSyncMap.values());
    if (toSync.length > 0) {
      await discordBot.syncClosedPolls(toSync);
      if (serverless) {
        await flushPersistence();
      }
    }
    return expiredCheck.closedPolls.length;
  };

  let promptRunnerBusy = false;

  const triggerPromptForGuild = async (
    targetGuildId: string,
    opts?: { force?: boolean },
  ): Promise<{ ok: boolean; prompt?: PostedPromptRecord; error?: string }> => {
    const guildCfg = resolveGuildContext(state, targetGuildId).target;
    const promptCfg = guildCfg.settings.scheduledPrompts;
    if (!opts?.force && !isScheduledPromptDue(promptCfg)) {
      return { ok: false, error: 'Scheduled prompt is not due yet.' };
    }

    const defaultChan = guildCfg.settings.channels[0];
    const requestedId = promptCfg?.channelId?.trim();
    const matchedChan = requestedId
      ? guildCfg.settings.channels.find(
          (ch) => ch.id === requestedId || extractChannelDiscordId(ch) === requestedId,
        )
      : undefined;
    const targetChanId = matchedChan?.id || requestedId || defaultChan?.id || `ch-${guildCfg.guildId}`;
    const targetChanName =
      matchedChan?.name || promptCfg?.channelName || defaultChan?.name || '#confessions';
    const targetDiscordChanId =
      (matchedChan ? extractChannelDiscordId(matchedChan) : undefined) ||
      (requestedId && /^\d{15,22}$/.test(requestedId) ? requestedId : undefined) ||
      (defaultChan ? extractChannelDiscordId(defaultChan) : undefined);

    const recentQuestions = (state.postedPrompts || [])
      .filter((p) => p.guildId === guildCfg.guildId)
      .slice(0, 150)
      .map((p) => p.question);
    const recentConfessions = state.confessions
      .filter((c) => c.guildId === guildCfg.guildId && c.status === 'published' && c.content.trim().length > 0)
      .slice(0, 100)
      .map((c) => c.content);

    const generated = await generateConfessionPrompt({
      spiceLevel: promptCfg?.spiceLevel || 'mixed',
      recentQuestions,
      recentConfessions,
    });
    if (!generated.ok || !generated.question) {
      const errMsg = generated.error || 'Failed generating prompt question.';
      updateState(recordPromptError(state, guildCfg.guildId, errMsg));
      if (serverless) await flushPersistence();
      return { ok: false, error: errMsg };
    }

    const draftId = `prompt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const draftPrompt: PostedPromptRecord = {
      id: draftId,
      guildId: guildCfg.guildId,
      number: Math.max(1, guildCfg.nextPromptNumber ?? 1),
      question: generated.question,
      spiceTag: generated.spiceTag,
      channelId: targetChanId,
      channelName: targetChanName,
      ...(targetDiscordChanId ? { discordChannelId: targetDiscordChanId } : {}),
      repliesCount: 0,
      createdAt: new Date().toISOString(),
      model: generated.model,
    };

    const sendRes = await discordBot.publishScheduledPrompt(draftPrompt);
    if (!sendRes.ok) {
      const errMsg = sendRes.error || 'Failed posting prompt to Discord.';
      updateState(recordPromptError(state, guildCfg.guildId, errMsg));
      if (serverless) await flushPersistence();
      return { ok: false, error: errMsg };
    }

    const recorded = recordPostedPrompt(state, {
      id: draftId,
      guildId: guildCfg.guildId,
      question: generated.question,
      spiceTag: generated.spiceTag,
      channelId: targetChanId,
      channelName: targetChanName,
      discordChannelId: sendRes.discordChannelId || targetDiscordChanId,
      discordMessageId: sendRes.discordMessageId,
      model: generated.model,
    });
    updateState(recorded.state);
    if (serverless) await flushPersistence();
    return { ok: true, prompt: recorded.prompt };
  };

  const syncScheduledPrompts = async (): Promise<number> => {
    if (promptRunnerBusy) return 0;
    promptRunnerBusy = true;
    let postedCount = 0;
    try {
      const configs =
        state.guildConfigs && state.guildConfigs.length > 0
          ? state.guildConfigs
          : [{ guildId: state.settings.guildId, settings: state.settings }];
      const dueGuildIds = configs
        .filter((cfg) => isScheduledPromptDue(cfg.settings.scheduledPrompts))
        .map((cfg) => cfg.guildId);
      for (const gid of dueGuildIds) {
        try {
          const res = await triggerPromptForGuild(gid);
          if (res.ok) postedCount += 1;
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'Unexpected scheduled prompt error.';
          console.warn(`[ScheduledPrompt] Skipped posting for guild ${gid}: ${errMsg}`);
          updateState(recordPromptError(state, gid, errMsg));
        }
      }
    } finally {
      promptRunnerBusy = false;
    }
    return postedCount;
  };

  let pollExpiryTimer: NodeJS.Timeout | null = null;
  if (!serverless) {
    pollExpiryTimer = setInterval(() => {
      void syncPollExpirations();
      void syncScheduledPrompts();
    }, 30_000);
    pollExpiryTimer.unref();
  }

  const app = express();
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  app.get('/api/health', (_req, res) => {
    const runtime = discordBot.getStatus();
    const tokenConfigured = Boolean(process.env.DISCORD_BOT_TOKEN?.trim());
    const gatewayStalled =
      runtime.mode === 'live_discord' &&
      tokenConfigured &&
      !runtime.discordConnected &&
      !runtime.rateLimitedUntil &&
      process.uptime() > 90;
    res.status(gatewayStalled ? 503 : 200).json({
      ok: !gatewayStalled,
      degraded: Boolean(runtime.rateLimitedUntil),
      runtime,
    });
  });

  app.post('/api/discord/interactions', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
    const interactionType = Number(body?.type);
    const customId = typeof body?.data?.custom_id === 'string' ? body.data.custom_id : '';
    const isInstantModalButton =
      interactionType === 3 &&
      (customId === 'open_confess_modal' || customId === 'open_poll_modal');

    if (interactionType !== 1 && !isInstantModalButton) {
      await refreshStateIfServerless(true);
    }

    const rawBody =
      (req as express.Request & { rawBody?: Buffer }).rawBody ||
      Buffer.from(JSON.stringify(body), 'utf8');
    const signature = req.header('x-signature-ed25519') || undefined;
    const timestamp = req.header('x-signature-timestamp') || undefined;

    const result = await discordBot.handleHttpInteraction({
      signature,
      timestamp,
      rawBody,
      body,
    });

    if (result.backgroundTask) {
      const finalizedTask = result.backgroundTask
        .then(() => flushPersistence())
        .catch((err) => {
          console.error('[VeilGuard] HTTP interaction background task failed:', err);
        });
      if (serverless) {
        try {
          waitUntil(finalizedTask);
        } catch {
          void finalizedTask;
        }
      } else {
        void finalizedTask;
      }
    }

    res.status(result.status).json(result.body);
  });

  app.all('/api/cron/close-polls', async (_req, res) => {
    await refreshStateIfServerless(true);
    const closedCount = await syncPollExpirations();
    const promptsPosted = await syncScheduledPrompts();
    await flushPersistence();
    res.json({ ok: true, closedCount, promptsPosted });
  });

  app.all('/api/cron/scheduled-prompts', async (_req, res) => {
    await refreshStateIfServerless(true);
    const promptsPosted = await syncScheduledPrompts();
    await flushPersistence();
    res.json({ ok: true, promptsPosted });
  });

  app.get(
    '/api/media/storage/*',
    createMediaProxyHandler({
      getSupabaseStore: () => supabaseStore,
      getStorageMode: () => activeStorageMode,
    }),
  );

  const getClientIp = (req: express.Request): string => {
    const fwd = req.header('x-forwarded-for');
    if (fwd) {
      const first = fwd.split(',')[0]?.trim();
      if (first) return first;
    }
    return req.ip || 'unknown';
  };

  app.get('/api/auth/status', async (req, res) => {
    await refreshStateIfServerless();
    const cfg = resolveAdminAuthConfig(state);
    const token = extractBearerToken(req.header('authorization'));
    const authenticated = verifyAdminSessionToken(token, state);
    res.json({
      ok: true,
      authenticated,
      needsSetup: cfg.needsSetup,
    });
  });

  app.post('/api/auth/setup', async (req, res) => {
    await refreshStateIfServerless(true);
    const cfg = resolveAdminAuthConfig(state);
    if (!cfg.needsSetup) {
      res.status(409).json({
        ok: false,
        error: 'Admin password is already configured.',
      });
      return;
    }
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    if (rawPassword.length < 8 || rawPassword.length > 256) {
      res.status(400).json({
        ok: false,
        error: 'Password must be between 8 and 256 characters.',
      });
      return;
    }
    const passwordHash = await hashAdminPassword(rawPassword);
    updateState({ ...state, adminPasswordHash: passwordHash });
    if (serverless) await flushPersistence();
    const token = issueAdminSessionToken(state);
    res.json({ ok: true, token });
  });

  app.post('/api/auth/login', async (req, res) => {
    const clientIp = getClientIp(req);
    const limit = checkLoginRateLimit(clientIp);
    if (!limit.allowed) {
      res.status(429).json({
        ok: false,
        error: `Too many failed attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    await refreshStateIfServerless();
    const cfg = resolveAdminAuthConfig(state);
    if (cfg.needsSetup) {
      res.status(409).json({
        ok: false,
        error: 'Admin password has not been set up yet.',
      });
      return;
    }

    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!rawPassword || rawPassword.length > 256) {
      recordFailedLogin(clientIp);
      res.status(401).json({ ok: false, error: 'Invalid admin password.' });
      return;
    }

    const valid = await verifyAdminCredential(rawPassword, state);
    if (!valid) {
      recordFailedLogin(clientIp);
      res.status(401).json({ ok: false, error: 'Invalid admin password.' });
      return;
    }

    clearFailedLogins(clientIp);
    const token = issueAdminSessionToken(state);
    res.json({ ok: true, token });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.json({ ok: true });
  });

  // Protect all remaining /api/* admin & console routes
  app.use('/api', async (req, res, next) => {
    await refreshStateIfServerless();
    const token = extractBearerToken(req.header('authorization'));
    if (!verifyAdminSessionToken(token, state)) {
      res.status(401).json({
        ok: false,
        error: 'Admin authentication required.',
      });
      return;
    }
    next();
  });

  app.post('/api/discord/sync-commands', async (_req, res) => {
    await refreshStateIfServerless();
    const syncRes = await discordBot.syncSlashCommands();
    res.status(syncRes.ok ? 200 : 400).json(syncRes);
  });

  app.get('/api/state', async (_req, res) => {
    await refreshStateIfServerless();
    await syncPollExpirations();
    res.json({
      state: stripSensitiveStateFields(state),
      runtime: discordBot.getStatus(),
      promptRuntime: {
        configured: isTokenHarborConfigured(),
        model: process.env.TOKENHARBOR_MODEL?.trim() || DEFAULT_TOKENHARBOR_MODEL,
      },
    });
  });

  app.post('/api/prompts/trigger', async (req, res) => {
    await refreshStateIfServerless(true);
    const requestedGuildId =
      typeof req.body?.guildId === 'string' && req.body.guildId.trim()
        ? req.body.guildId.trim()
        : state.activeGuildId || state.settings.guildId;
    const triggerRes = await triggerPromptForGuild(requestedGuildId, { force: true });
    if (!triggerRes.ok) {
      res.status(400).json({
        ok: false,
        error: triggerRes.error || 'Could not post scheduled prompt.',
        state: stripSensitiveStateFields(state),
      });
      return;
    }
    res.json({
      ok: true,
      prompt: triggerRes.prompt,
      state: stripSensitiveStateFields(state),
    });
  });

  app.post('/api/guilds/switch', async (req, res) => {
    await refreshStateIfServerless();
    const { guildId } = req.body || {};
    if (typeof guildId !== 'string' || !guildId.trim()) {
      res.status(400).json({ ok: false, error: 'guildId is required.' });
      return;
    }
    const result = switchActiveGuild(state, guildId.trim());
    if (!result.ok) {
      res.status(404).json({ ok: false, error: result.error });
      return;
    }
    updateState(result.state);
    if (serverless) await flushPersistence();
    res.json({ ok: true, guild: result.data, state: stripSensitiveStateFields(state) });
  });

  app.get('/api/guilds/:guildId/channels', async (req, res) => {
    await refreshStateIfServerless();
    const guildId = req.params.guildId?.trim();
    if (!guildId) {
      res.status(400).json({ ok: false, error: 'guildId is required.' });
      return;
    }

    const discordRes = await discordBot.listGuildTextChannels(guildId);
    if (discordRes.source === 'discord' && discordRes.channels.length > 0) {
      const synced = syncGuildChannelNames(state, guildId, discordRes.guildName, discordRes.channels);
      if (synced.changed) {
        updateState(synced.state);
        if (serverless) await flushPersistence();
      }
      res.json({
        ok: true,
        source: 'discord',
        channels: discordRes.channels,
        state: stripSensitiveStateFields(state),
      });
      return;
    }

    const cfg = resolveGuildContext(state, guildId).target.settings;
    const seenIds = new Set<string>();
    const fallbackChannels: DiscordTextChannelInfo[] = [];
    cfg.channels.forEach((ch, idx) => {
      const id = extractChannelDiscordId(ch) || ch.id;
      const rawName = ch.name.replace(/^#/, '');
      if (!seenIds.has(id)) {
        seenIds.add(id);
        fallbackChannels.push({
          id,
          name: ch.name.startsWith('#') ? ch.name : `#${rawName}`,
          rawName,
          topic: ch.topic || '',
          position: idx,
        });
      }
    });

    const modId = cfg.modLogChannelId || `modlog-${guildId}`;
    const modRaw = cfg.modLogChannelName.replace(/^#/, '');
    if (!seenIds.has(modId) && !fallbackChannels.some((c) => c.rawName.toLowerCase() === modRaw.toLowerCase())) {
      fallbackChannels.push({
        id: modId,
        name: cfg.modLogChannelName.startsWith('#') ? cfg.modLogChannelName : `#${modRaw}`,
        rawName: modRaw,
        topic: 'Staff author audit logs channel',
        position: fallbackChannels.length,
      });
    }

    res.json({
      ok: true,
      source: 'configured',
      channels: fallbackChannels,
      state: stripSensitiveStateFields(state),
    });
  });

  app.get('/api/guilds/:guildId/members', async (req, res) => {
    await refreshStateIfServerless();
    const guildId = req.params.guildId?.trim();
    if (!guildId || guildId.length > 64) {
      res.status(400).json({ ok: false, error: 'Valid guildId is required.' });
      return;
    }
    const members = state.members.filter(
      (m) => !m.guildIds || m.guildIds.length === 0 || m.guildIds.includes(guildId),
    );
    const syncInfo = discordBot.getMemberSyncInfo(guildId);
    res.json({
      ok: true,
      members,
      syncInfo: {
        ...syncInfo,
        cachedCount: members.length,
      },
    });
  });

  app.post('/api/guilds/:guildId/members/sync', async (req, res) => {
    await refreshStateIfServerless();
    const guildId = req.params.guildId?.trim();
    if (!guildId || guildId.length > 64) {
      res.status(400).json({ ok: false, error: 'Valid guildId is required.' });
      return;
    }
    const syncRes = await discordBot.syncGuildMembers(guildId, { force: true });
    if (serverless) await flushPersistence();
    const members = state.members.filter(
      (m) => !m.guildIds || m.guildIds.length === 0 || m.guildIds.includes(guildId),
    );
    res.json({
      ...syncRes,
      members,
      state: stripSensitiveStateFields(state),
    });
  });

  app.post('/api/guilds', async (req, res) => {
    await refreshStateIfServerless();
    const { guildName, guildId } = req.body || {};
    if (typeof guildName !== 'string' || !guildName.trim()) {
      res.status(400).json({ ok: false, error: 'Server name is required.' });
      return;
    }
    const resolvedId =
      typeof guildId === 'string' && guildId.trim().length > 0
        ? guildId.trim()
        : `${Date.now()}${Math.floor(1000 + Math.random() * 9000)}`;
    const reg = ensureGuildRegistered(state, {
      guildId: resolvedId,
      guildName: guildName.trim(),
    });
    const switched = switchActiveGuild(reg.state, reg.entry.guildId);
    updateState(switched.state);
    if (serverless) await flushPersistence();
    res.json({ ok: true, guild: reg.entry, state: stripSensitiveStateFields(switched.state) });
  });

  app.post('/api/confessions', async (req, res) => {
    await refreshStateIfServerless();
    const {
      guildId,
      authorId,
      channelId,
      content,
      imageUrl,
      attachmentName,
      attachmentContentType,
      customColor,
      source,
    } = req.body || {};
    if (typeof authorId !== 'string' || typeof channelId !== 'string' || typeof content !== 'string') {
      res.status(400).json({ ok: false, error: 'authorId, channelId, and content are required.' });
      return;
    }
    const result = submitConfession(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      authorId,
      channelId,
      content,
      imageUrl: typeof imageUrl === 'string' ? imageUrl : undefined,
      attachmentName: typeof attachmentName === 'string' ? attachmentName : undefined,
      attachmentContentType: typeof attachmentContentType === 'string' ? attachmentContentType : undefined,
      customColor: typeof customColor === 'string' ? customColor : undefined,
      source: source === 'discord' ? 'discord' : 'simulator',
    });
    updateState(result.state);
    if (!result.ok) {
      if (serverless) await flushPersistence();
      res.status(400).json({
        ok: false,
        error: result.error,
        code: result.code,
        state: stripSensitiveStateFields(result.state),
      });
      return;
    }
    if (result.data?.auditExcludedFromWeb) {
      const simMember = result.state.members.find((m) => m.id === authorId);
      if (simMember) {
        await discordBot.notifySimulatorConfessionAudit(result.data, {
          id: simMember.id,
          username: simMember.username,
          displayName: simMember.displayName,
          accountCreatedAt: simMember.accountCreatedAt,
          joinedAt: simMember.joinedAt,
        });
      }
    }
    if (serverless) await flushPersistence();
    res.json({
      ok: true,
      confession: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.post('/api/confessions/:id/review', async (req, res) => {
    await refreshStateIfServerless();
    const { decision, adminId, note } = req.body || {};
    const validDecisions = ['approve', 'reject', 'reject_ban', 'reject_remove'];
    if (!validDecisions.includes(decision) || typeof adminId !== 'string') {
      res.status(400).json({ ok: false, error: 'Valid decision and adminId are required.' });
      return;
    }
    const result = reviewConfession(state, {
      confessionId: req.params.id,
      decision,
      adminId,
      note: typeof note === 'string' ? note : undefined,
    });
    updateState(result.state);
    if (!result.ok || !result.data) {
      if (serverless) await flushPersistence();
      res.status(404).json({ ok: false, error: result.error });
      return;
    }
    let discordNotice: string | undefined;
    if (decision === 'approve') {
      await discordBot.publishConfessionToGuild(result.data);
    }
    if (decision === 'reject_remove') {
      const kickRes = await discordBot.kickGuildMember(
        result.data.authorId,
        note || `Removed over Confession #${result.data.number}`,
        result.data.guildId,
      );
      discordNotice = kickRes.note;
    }
    if (serverless) await flushPersistence();
    res.json({
      ok: true,
      confession: result.data,
      state: stripSensitiveStateFields(result.state),
      discordNotice,
    });
  });

  app.delete('/api/confessions/:id', async (req, res) => {
    await refreshStateIfServerless();
    const { adminId, reason } = req.body || {};
    const result = deleteConfession(state, {
      confessionId: req.params.id,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
      reason: typeof reason === 'string' ? reason : undefined,
    });
    updateState(result.state);
    if (!result.ok || !result.data) {
      if (serverless) await flushPersistence();
      res.status(404).json({ ok: false, error: result.error });
      return;
    }
    await discordBot.markConfessionRemovedInGuild(result.data);
    if (serverless) await flushPersistence();
    res.json({
      ok: true,
      confession: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.post('/api/confessions/:id/replies', async (req, res) => {
    await refreshStateIfServerless();
    const { guildId, authorId, content, imageUrl, attachmentName, attachmentContentType, customColor } =
      req.body || {};
    if (typeof authorId !== 'string' || typeof content !== 'string') {
      res.status(400).json({ ok: false, error: 'authorId and content are required.' });
      return;
    }
    const result = submitReply(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      confessionId: req.params.id,
      authorId,
      content,
      imageUrl: typeof imageUrl === 'string' ? imageUrl : undefined,
      attachmentName: typeof attachmentName === 'string' ? attachmentName : undefined,
      attachmentContentType: typeof attachmentContentType === 'string' ? attachmentContentType : undefined,
      customColor: typeof customColor === 'string' ? customColor : undefined,
      delivery: 'public',
      source: 'simulator',
    });
    updateState(result.state);
    if (!result.ok) {
      if (serverless) await flushPersistence();
      res.status(400).json({
        ok: false,
        error: result.error,
        code: result.code,
        state: stripSensitiveStateFields(result.state),
      });
      return;
    }
    if (result.data?.auditExcludedFromWeb) {
      const simMember = result.state.members.find((m) => m.id === authorId);
      const targetConf = result.state.confessions.find((c) => c.id === req.params.id);
      if (simMember && targetConf) {
        await discordBot.notifySimulatorReplyAudit(result.data, targetConf, {
          id: simMember.id,
          username: simMember.username,
          displayName: simMember.displayName,
          accountCreatedAt: simMember.accountCreatedAt,
          joinedAt: simMember.joinedAt,
        });
      }
    }
    if (serverless) await flushPersistence();
    res.json({
      ok: true,
      reply: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.post('/api/polls', async (req, res) => {
    await refreshStateIfServerless();
    const {
      guildId,
      channelId,
      question,
      options: pollOptions,
      requireExplicitOptions,
      allowMultiple,
      durationSeconds,
      durationLabel,
      voteVisibility,
      imageUrl,
      attachmentName,
      attachmentContentType,
      customColor,
      authorId,
    } = req.body || {};
    if (
      typeof channelId !== 'string' ||
      typeof question !== 'string' ||
      !Array.isArray(pollOptions) ||
      typeof authorId !== 'string'
    ) {
      res.status(400).json({ ok: false, error: 'Invalid poll parameters.' });
      return;
    }
    const result = createPoll(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      channelId,
      question,
      options: pollOptions.map(String),
      requireExplicitOptions: Boolean(requireExplicitOptions),
      allowMultiple: Boolean(allowMultiple),
      durationSeconds: typeof durationSeconds === 'number' ? durationSeconds : undefined,
      durationLabel: typeof durationLabel === 'string' ? durationLabel : undefined,
      voteVisibility: voteVisibility === 'at_end' ? 'at_end' : 'during',
      imageUrl: typeof imageUrl === 'string' ? imageUrl : undefined,
      attachmentName: typeof attachmentName === 'string' ? attachmentName : undefined,
      attachmentContentType: typeof attachmentContentType === 'string' ? attachmentContentType : undefined,
      customColor: typeof customColor === 'string' ? customColor : undefined,
      authorId,
      source: 'simulator',
    });
    updateState(result.state);
    if (!result.ok) {
      if (serverless) await flushPersistence();
      res.status(400).json({
        ok: false,
        error: result.error,
        state: stripSensitiveStateFields(result.state),
      });
      return;
    }
    if (result.data?.auditExcludedFromWeb) {
      const simMember = result.state.members.find((m) => m.id === authorId);
      if (simMember) {
        await discordBot.notifySimulatorPollAudit(result.data, {
          id: simMember.id,
          username: simMember.username,
          displayName: simMember.displayName,
          accountCreatedAt: simMember.accountCreatedAt,
          joinedAt: simMember.joinedAt,
        });
      }
    }
    if (serverless) await flushPersistence();
    res.json({
      ok: true,
      poll: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.post('/api/polls/:id/vote', async (req, res) => {
    await refreshStateIfServerless();
    const { userId, optionId } = req.body || {};
    if (typeof userId !== 'string' || typeof optionId !== 'string') {
      res.status(400).json({ ok: false, error: 'userId and optionId are required.' });
      return;
    }
    const result = votePoll(state, { pollId: req.params.id, userId, optionId });
    updateState(result.state);
    if (serverless) await flushPersistence();
    if (!result.ok) {
      res.status(400).json({
        ok: false,
        error: result.error,
        state: stripSensitiveStateFields(result.state),
      });
      return;
    }
    res.json({
      ok: true,
      poll: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.post('/api/polls/:id/close', async (req, res) => {
    await refreshStateIfServerless();
    const { actorId } = req.body || {};
    const result = closePoll(state, {
      pollId: req.params.id,
      actorId: typeof actorId === 'string' ? actorId : '104829103847120896',
    });
    updateState(result.state);
    if (!result.ok || !result.data) {
      if (serverless) await flushPersistence();
      res.status(404).json({ ok: false, error: result.error });
      return;
    }
    await discordBot.syncClosedPolls([result.data]);
    if (serverless) await flushPersistence();
    res.json({
      ok: true,
      poll: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.post('/api/reports', async (req, res) => {
    await refreshStateIfServerless();
    const { guildId, confessionId, reporterId, reason } = req.body || {};
    if (typeof confessionId !== 'string' || typeof reporterId !== 'string' || typeof reason !== 'string') {
      res.status(400).json({ ok: false, error: 'confessionId, reporterId, and reason are required.' });
      return;
    }
    const result = fileReport(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      confessionId,
      reporterId,
      reason,
    });
    updateState(result.state);
    if (serverless) await flushPersistence();
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      report: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.post('/api/reports/:id/resolve', async (req, res) => {
    await refreshStateIfServerless();
    const { action, adminId } = req.body || {};
    if (!['dismiss', 'delete_confession', 'ban_author', 'remove_member'].includes(action)) {
      res.status(400).json({ ok: false, error: 'Invalid report resolution action.' });
      return;
    }
    const targetReport = state.reports.find((r) => r.id === req.params.id);
    const linkedConfession = targetReport
      ? state.confessions.find((c) => c.id === targetReport.confessionId)
      : undefined;

    const result = resolveReport(state, {
      reportId: req.params.id,
      action,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
    });
    updateState(result.state);
    if (!result.ok) {
      if (serverless) await flushPersistence();
      res.status(404).json({ ok: false, error: result.error });
      return;
    }
    if (linkedConfession && ['delete_confession', 'ban_author', 'remove_member'].includes(action)) {
      await discordBot.markConfessionRemovedInGuild(linkedConfession);
    }
    if (action === 'remove_member' && linkedConfession) {
      await discordBot.kickGuildMember(
        linkedConfession.authorId,
        targetReport?.reason || 'Removed via report',
        linkedConfession.guildId,
      );
    }
    if (serverless) await flushPersistence();
    res.json({
      ok: true,
      report: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.post('/api/members/:id/ban', async (req, res) => {
    await refreshStateIfServerless();
    const { guildId, adminId, reason } = req.body || {};
    const result = banMemberFromConfessions(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      targetUserId: req.params.id,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
      reason: typeof reason === 'string' ? reason : undefined,
    });
    updateState(result.state);
    if (serverless) await flushPersistence();
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      member: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.post('/api/members/:id/unban', async (req, res) => {
    await refreshStateIfServerless();
    const { guildId, adminId } = req.body || {};
    const result = unbanMemberFromConfessions(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      targetUserId: req.params.id,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
    });
    updateState(result.state);
    if (serverless) await flushPersistence();
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      member: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.post('/api/members/:id/remove', async (req, res) => {
    await refreshStateIfServerless();
    const { guildId, adminId, reason } = req.body || {};
    const resolvedGuildId = typeof guildId === 'string' ? guildId : state.activeGuildId || state.settings.guildId;
    const result = removeMemberFromServer(state, {
      guildId: resolvedGuildId,
      targetUserId: req.params.id,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
      reason: typeof reason === 'string' ? reason : undefined,
    });
    updateState(result.state);
    if (!result.ok) {
      if (serverless) await flushPersistence();
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    const kickRes = await discordBot.kickGuildMember(
      req.params.id,
      reason || 'Removed by administrator',
      resolvedGuildId,
    );
    if (serverless) await flushPersistence();
    res.json({
      ok: true,
      member: result.data,
      state: stripSensitiveStateFields(result.state),
      discordNotice: kickRes.note,
    });
  });

  app.post('/api/members/:id/restore', async (req, res) => {
    await refreshStateIfServerless();
    const { guildId, adminId } = req.body || {};
    const result = restoreMemberToServer(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      targetUserId: req.params.id,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
    });
    updateState(result.state);
    if (serverless) await flushPersistence();
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      member: result.data,
      state: stripSensitiveStateFields(result.state),
    });
  });

  app.patch('/api/settings', async (req, res) => {
    await refreshStateIfServerless();
    const { guildId, settings, adminId, nextConfessionNumber } = req.body || {};
    if (!settings || typeof settings !== 'object') {
      res.status(400).json({ ok: false, error: 'settings payload is required.' });
      return;
    }
    const actorId = typeof adminId === 'string' ? adminId : '104829103847120896';
    const targetGuildId = typeof guildId === 'string' ? guildId : undefined;
    const sanitizedSettings =
      'auditLogRules' in settings && settings.auditLogRules !== undefined
        ? { ...settings, auditLogRules: sanitizeAuditLogRules(settings.auditLogRules) }
        : settings;
    const result = updateSettings(state, sanitizedSettings, actorId, undefined, targetGuildId);
    let updatedState = result.state;
    if (typeof nextConfessionNumber === 'number' && Number.isFinite(nextConfessionNumber)) {
      const numResult = setNextConfessionNumber(updatedState, nextConfessionNumber, actorId, undefined, targetGuildId);
      if (!numResult.ok) {
        res.status(400).json({ ok: false, error: numResult.error });
        return;
      }
      updatedState = numResult.state;
    }
    updateState(updatedState);
    if (serverless) await flushPersistence();
    res.json({
      ok: true,
      settings: updatedState.settings,
      state: stripSensitiveStateFields(updatedState),
    });
  });

  app.post('/api/reset-demo', async (_req, res) => {
    const fresh = createInitialSeedState();
    updateState(fresh, { forceFullSync: true });
    if (serverless) await flushPersistence();
    res.json({ ok: true, state: stripSensitiveStateFields(state) });
  });

  const shutdown = async () => {
    if (pollExpiryTimer) clearInterval(pollExpiryTimer);
    await flushPersistence();
    await discordBot.stop().catch(() => {});
  };

  return {
    app,
    discordBot,
    supabaseStore,
    flushPersistence,
    shutdown,
  };
}

let cachedRuntimePromise: Promise<VeilGuardRuntime> | null = null;

export function getInitializedApp(options?: { serverless?: boolean }): Promise<VeilGuardRuntime> {
  if (!cachedRuntimePromise) {
    cachedRuntimePromise = createVeilGuardApp(options);
  }
  return cachedRuntimePromise;
}
