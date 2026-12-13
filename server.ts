import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { startDiscordBot } from './src/bot/discordClient';
import {
  banMemberFromConfessions,
  closeExpiredPolls,
  closePoll,
  createPoll,
  deleteConfession,
  ensureGuildRegistered,
  extractChannelDiscordId,
  fileReport,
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
} from './src/bot/engine';
import { createInitialSeedState } from './src/bot/seed';
import { createMediaProxyHandler } from './src/bot/mediaProxy';
import {
  SupabaseStore,
  getSupabaseConfigFromEnv,
  loadInitialBotState,
  migratePersistedState,
} from './src/bot/supabaseStore';
import type { BotState, DiscordTextChannelInfo } from './src/bot/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'veilguard-store.json');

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

function savePersistedState(next: BotState): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf-8');
  fs.renameSync(tmpPath, STORE_PATH);
}

async function bootstrap() {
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

  if (supabaseStore && activeStorageMode === 'supabase') {
    const bucketRes = await supabaseStore.ensureMediaBucket();
    if (bucketRes.ok) {
      console.log(`[Supabase Storage] Private bucket "${supabaseStore.getStorageBucket()}" ready.`);
    } else {
      console.warn(`[Supabase Storage] Bucket check warning: ${bucketRes.error}`);
    }
  }

  const updateState = (next: BotState, options?: { forceFullSync?: boolean }) => {
    state = next;
    savePersistedState(state);
    if (supabaseStore && activeStorageMode === 'supabase') {
      void supabaseStore.enqueueSync(state, { forceFull: options?.forceFullSync }).catch((err) => {
        console.error('[Supabase] Background sync failed:', err instanceof Error ? err.message : err);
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

  const syncPollExpirations = async () => {
    const expiredCheck = closeExpiredPolls(state);
    if (expiredCheck.closedPolls.length > 0) {
      updateState(expiredCheck.state);
      await discordBot.syncClosedPolls(expiredCheck.closedPolls);
    }
  };

  const pollExpiryTimer = setInterval(() => {
    void syncPollExpirations();
  }, 30_000);
  pollExpiryTimer.unref();

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    const runtime = discordBot.getStatus();
    const tokenConfigured = Boolean(process.env.DISCORD_BOT_TOKEN?.trim());
    const gatewayStalled = tokenConfigured && !runtime.discordConnected && process.uptime() > 90;
    res.status(gatewayStalled ? 503 : 200).json({ ok: !gatewayStalled, runtime });
  });

  app.get(
    '/api/media/storage/*',
    createMediaProxyHandler({
      getSupabaseStore: () => supabaseStore,
      getStorageMode: () => activeStorageMode,
    }),
  );

  app.get('/api/state', async (_req, res) => {
    await syncPollExpirations();
    res.json({
      state,
      runtime: discordBot.getStatus(),
    });
  });

  app.post('/api/guilds/switch', (req, res) => {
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
    res.json({ ok: true, guild: result.data, state: result.state });
  });

  app.get('/api/guilds/:guildId/channels', async (req, res) => {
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
      }
      res.json({
        ok: true,
        source: 'discord',
        channels: discordRes.channels,
        state,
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
      state,
    });
  });

  app.get('/api/guilds/:guildId/members', (req, res) => {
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
    const guildId = req.params.guildId?.trim();
    if (!guildId || guildId.length > 64) {
      res.status(400).json({ ok: false, error: 'Valid guildId is required.' });
      return;
    }
    const syncRes = await discordBot.syncGuildMembers(guildId, { force: true });
    const members = state.members.filter(
      (m) => !m.guildIds || m.guildIds.length === 0 || m.guildIds.includes(guildId),
    );
    res.json({
      ...syncRes,
      members,
      state,
    });
  });

  app.post('/api/guilds', (req, res) => {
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
    res.json({ ok: true, guild: reg.entry, state: switched.state });
  });

  app.post('/api/confessions', (req, res) => {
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
      res.status(400).json({ ok: false, error: result.error, code: result.code, state: result.state });
      return;
    }
    if (result.data?.auditExcludedFromWeb) {
      const simMember = result.state.members.find((m) => m.id === authorId);
      if (simMember) {
        void discordBot.notifySimulatorConfessionAudit(result.data, {
          id: simMember.id,
          username: simMember.username,
          displayName: simMember.displayName,
          accountCreatedAt: simMember.accountCreatedAt,
          joinedAt: simMember.joinedAt,
        });
      }
    }
    res.json({ ok: true, confession: result.data, state: result.state });
  });

  app.post('/api/confessions/:id/review', async (req, res) => {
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
    res.json({ ok: true, confession: result.data, state: result.state, discordNotice });
  });

  app.delete('/api/confessions/:id', async (req, res) => {
    const { adminId, reason } = req.body || {};
    const result = deleteConfession(state, {
      confessionId: req.params.id,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
      reason: typeof reason === 'string' ? reason : undefined,
    });
    updateState(result.state);
    if (!result.ok || !result.data) {
      res.status(404).json({ ok: false, error: result.error });
      return;
    }
    await discordBot.markConfessionRemovedInGuild(result.data);
    res.json({ ok: true, confession: result.data, state: result.state });
  });

  app.post('/api/confessions/:id/replies', (req, res) => {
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
      res.status(400).json({ ok: false, error: result.error, code: result.code, state: result.state });
      return;
    }
    if (result.data?.auditExcludedFromWeb) {
      const simMember = result.state.members.find((m) => m.id === authorId);
      const targetConf = result.state.confessions.find((c) => c.id === req.params.id);
      if (simMember && targetConf) {
        void discordBot.notifySimulatorReplyAudit(result.data, targetConf, {
          id: simMember.id,
          username: simMember.username,
          displayName: simMember.displayName,
          accountCreatedAt: simMember.accountCreatedAt,
          joinedAt: simMember.joinedAt,
        });
      }
    }
    res.json({ ok: true, reply: result.data, state: result.state });
  });

  app.post('/api/polls', (req, res) => {
    const {
      guildId,
      channelId,
      question,
      options,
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
      !Array.isArray(options) ||
      typeof authorId !== 'string'
    ) {
      res.status(400).json({ ok: false, error: 'Invalid poll parameters.' });
      return;
    }
    const result = createPoll(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      channelId,
      question,
      options: options.map(String),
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
      res.status(400).json({ ok: false, error: result.error, state: result.state });
      return;
    }
    if (result.data?.auditExcludedFromWeb) {
      const simMember = result.state.members.find((m) => m.id === authorId);
      if (simMember) {
        void discordBot.notifySimulatorPollAudit(result.data, {
          id: simMember.id,
          username: simMember.username,
          displayName: simMember.displayName,
          accountCreatedAt: simMember.accountCreatedAt,
          joinedAt: simMember.joinedAt,
        });
      }
    }
    res.json({ ok: true, poll: result.data, state: result.state });
  });

  app.post('/api/polls/:id/vote', (req, res) => {
    const { userId, optionId } = req.body || {};
    if (typeof userId !== 'string' || typeof optionId !== 'string') {
      res.status(400).json({ ok: false, error: 'userId and optionId are required.' });
      return;
    }
    const result = votePoll(state, { pollId: req.params.id, userId, optionId });
    updateState(result.state);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error, state: result.state });
      return;
    }
    res.json({ ok: true, poll: result.data, state: result.state });
  });

  app.post('/api/polls/:id/close', async (req, res) => {
    const { actorId } = req.body || {};
    const result = closePoll(state, {
      pollId: req.params.id,
      actorId: typeof actorId === 'string' ? actorId : '104829103847120896',
    });
    updateState(result.state);
    if (!result.ok || !result.data) {
      res.status(404).json({ ok: false, error: result.error });
      return;
    }
    await discordBot.syncClosedPolls([result.data]);
    res.json({ ok: true, poll: result.data, state: result.state });
  });

  app.post('/api/reports', (req, res) => {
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
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, report: result.data, state: result.state });
  });

  app.post('/api/reports/:id/resolve', async (req, res) => {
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
    res.json({ ok: true, report: result.data, state: result.state });
  });

  app.post('/api/members/:id/ban', (req, res) => {
    const { guildId, adminId, reason } = req.body || {};
    const result = banMemberFromConfessions(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      targetUserId: req.params.id,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
      reason: typeof reason === 'string' ? reason : undefined,
    });
    updateState(result.state);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, member: result.data, state: result.state });
  });

  app.post('/api/members/:id/unban', (req, res) => {
    const { guildId, adminId } = req.body || {};
    const result = unbanMemberFromConfessions(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      targetUserId: req.params.id,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
    });
    updateState(result.state);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, member: result.data, state: result.state });
  });

  app.post('/api/members/:id/remove', async (req, res) => {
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
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    const kickRes = await discordBot.kickGuildMember(
      req.params.id,
      reason || 'Removed by administrator',
      resolvedGuildId,
    );
    res.json({ ok: true, member: result.data, state: result.state, discordNotice: kickRes.note });
  });

  app.post('/api/members/:id/restore', (req, res) => {
    const { guildId, adminId } = req.body || {};
    const result = restoreMemberToServer(state, {
      guildId: typeof guildId === 'string' ? guildId : undefined,
      targetUserId: req.params.id,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
    });
    updateState(result.state);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, member: result.data, state: result.state });
  });

  app.patch('/api/settings', (req, res) => {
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
    res.json({ ok: true, settings: updatedState.settings, state: updatedState });
  });

  app.post('/api/reset-demo', (_req, res) => {
    const fresh = createInitialSeedState();
    updateState(fresh, { forceFullSync: true });
    res.json({ ok: true, state: fresh });
  });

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

  const shutdown = async () => {
    if (supabaseStore) {
      await supabaseStore.flush().catch(() => {});
    }
    server.close(() => {
      process.exit(0);
    });
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
}

bootstrap().catch((err) => {
  console.error('[VeilGuard] Fatal startup error:', err);
  process.exit(1);
});
