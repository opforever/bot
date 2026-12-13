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
  fileReport,
  removeMemberFromServer,
  resolveReport,
  restoreMemberToServer,
  reviewConfession,
  setNextConfessionNumber,
  submitConfession,
  submitReply,
  switchActiveGuild,
  unbanMemberFromConfessions,
  updateSettings,
  votePoll,
} from './src/bot/engine';
import { createInitialSeedState, DEFAULT_TEST_GUILD_ID } from './src/bot/seed';
import type { BotState, GuildConfigEntry } from './src/bot/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'veilguard-store.json');

function loadPersistedState(): BotState {
  const defaults = createInitialSeedState();
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as BotState;
      if (parsed && parsed.settings && Array.isArray(parsed.confessions)) {
        const legacyFooters = new Set([
          'Anonymous in public · Staff audit logs enabled',
          'Use /confess to post anonymously · /report to alert staff',
        ]);
        const legacyFlagDefaults = ['doxx', 'leak', 'hate', 'raid', 'harass'];
        const legacyBlockDefaults = ['discord.gg/scam', 'free-nitro-claim', 'slur_placeholder'];
        const isLegacyFlag =
          Array.isArray(parsed.settings.autoFlagKeywords) &&
          JSON.stringify(parsed.settings.autoFlagKeywords) === JSON.stringify(legacyFlagDefaults);
        const isLegacyBlock =
          Array.isArray(parsed.settings.autoBlockKeywords) &&
          JSON.stringify(parsed.settings.autoBlockKeywords) === JSON.stringify(legacyBlockDefaults);

        const mergedSettings = {
          ...defaults.settings,
          ...parsed.settings,
          autoFlagKeywords: isLegacyFlag ? [] : (parsed.settings.autoFlagKeywords ?? []),
          autoBlockKeywords: isLegacyBlock ? [] : (parsed.settings.autoBlockKeywords ?? []),
          footerText: legacyFooters.has(parsed.settings.footerText)
            ? ''
            : (parsed.settings.footerText ?? defaults.settings.footerText),
        };
        const activeGuildId = parsed.activeGuildId || mergedSettings.guildId || defaults.settings.guildId;
        const legacySampleConfIds = new Set([
          'conf-101',
          'conf-102',
          'conf-103',
          'conf-104',
          'conf-105',
          'conf-106',
          'conf-test-1',
        ]);
        const legacySampleReplyIds = new Set(['rep-201', 'rep-202', 'rep-203']);
        const legacySamplePollIds = new Set(['poll-1']);
        const legacySampleReportIds = new Set(['rep-case-1']);
        const legacySampleLogIds = new Set(['log-101', 'log-102', 'log-103', 'log-104']);
        const legacySampleMemberIds = new Set([
          '104829103847120896',
          '339184720194857210',
          '482019384756102944',
          '591028374651920384',
          '774920183746501928',
        ]);

        const migratedConfessions = parsed.confessions
          .filter((c) => !legacySampleConfIds.has(c.id))
          .map((c) => ({
            ...c,
            guildId: c.guildId || activeGuildId,
          }));

        let migratedConfigs: GuildConfigEntry[] =
          Array.isArray(parsed.guildConfigs) && parsed.guildConfigs.length > 0
            ? parsed.guildConfigs.map((cfg) => ({
                ...cfg,
                guildName:
                  cfg.guildName === 'Midnight Study Guild'
                    ? 'Main Server'
                    : cfg.guildName === 'Test Lab Server'
                      ? 'Test Server'
                      : cfg.guildName || cfg.settings?.guildName || 'Discord Server',
                settings: {
                  ...defaults.settings,
                  ...cfg.settings,
                  guildId: cfg.guildId,
                  guildName:
                    cfg.settings?.guildName === 'Midnight Study Guild'
                      ? 'Main Server'
                      : cfg.settings?.guildName === 'Test Lab Server'
                        ? 'Test Server'
                        : cfg.guildName || cfg.settings?.guildName || 'Discord Server',
                  autoFlagKeywords: cfg.settings?.autoFlagKeywords ?? [],
                  autoBlockKeywords: cfg.settings?.autoBlockKeywords ?? [],
                },
              }))
            : [
                {
                  guildId: activeGuildId,
                  guildName:
                    mergedSettings.guildName === 'Midnight Study Guild'
                      ? 'Main Server'
                      : mergedSettings.guildName,
                  nextConfessionNumber: parsed.nextConfessionNumber || defaults.nextConfessionNumber,
                  nextPollNumber: parsed.nextPollNumber || defaults.nextPollNumber,
                  settings: {
                    ...mergedSettings,
                    guildId: activeGuildId,
                    guildName:
                      mergedSettings.guildName === 'Midnight Study Guild'
                        ? 'Main Server'
                        : mergedSettings.guildName,
                  },
                },
              ];

        const hasSecondServerAlready = migratedConfigs.length >= 2;
        if (!hasSecondServerAlready && !migratedConfigs.some((g) => g.guildId === DEFAULT_TEST_GUILD_ID)) {
          const testSeedCfg = defaults.guildConfigs?.find((g) => g.guildId === DEFAULT_TEST_GUILD_ID);
          if (testSeedCfg) {
            migratedConfigs = [...migratedConfigs, testSeedCfg];
          }
        }

        const activeConfig = migratedConfigs.find((g) => g.guildId === activeGuildId) || migratedConfigs[0];

        const migratedReplies = (parsed.replies || [])
          .filter((r) => !legacySampleReplyIds.has(r.id))
          .map((r) => ({
            ...r,
            guildId: r.guildId || activeGuildId,
          }));
        const migratedPolls = (parsed.polls || [])
          .filter((p) => !legacySamplePollIds.has(p.id))
          .map((p) => ({
            ...p,
            guildId: p.guildId || activeGuildId,
            voteVisibility: p.voteVisibility || ('during' as const),
          }));
        const migratedReports = (parsed.reports || [])
          .filter((r) => !legacySampleReportIds.has(r.id))
          .map((r) => ({
            ...r,
            guildId: r.guildId || activeGuildId,
          }));
        const migratedLogs = (parsed.moderationLogs || [])
          .filter((l) => !legacySampleLogIds.has(l.id))
          .map((l) => ({
            ...l,
            guildId: l.guildId || activeGuildId,
          }));

        const referencedAuthorIds = new Set<string>([
          ...migratedConfessions.map((c) => c.authorId),
          ...migratedReplies.map((r) => r.authorId),
          ...migratedPolls.map((p) => p.authorId),
          ...migratedReports.map((r) => r.reporterId),
        ]);
        const filteredMembers = (parsed.members || []).filter(
          (m) => !legacySampleMemberIds.has(m.id) || referencedAuthorIds.has(m.id),
        );
        const migratedMembers = filteredMembers.length > 0 ? filteredMembers : defaults.members;

        return {
          ...parsed,
          activeGuildId: activeConfig.guildId,
          guildConfigs: migratedConfigs,
          settings: activeConfig.settings,
          nextConfessionNumber:
            migratedConfessions.length === 0 && parsed.nextConfessionNumber === 107
              ? 1
              : activeConfig.nextConfessionNumber,
          nextPollNumber:
            migratedPolls.length === 0 && parsed.nextPollNumber === 3
              ? 1
              : activeConfig.nextPollNumber,
          members: migratedMembers,
          confessions: migratedConfessions,
          replies: migratedReplies,
          polls: migratedPolls,
          reports: migratedReports,
          moderationLogs: migratedLogs,
        };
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
  let state: BotState = loadPersistedState();

  const updateState = (next: BotState) => {
    state = next;
    savePersistedState(state);
  };

  const discordBot = await startDiscordBot({
    getState: () => state,
    setState: updateState,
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
    const result = updateSettings(state, settings, actorId, undefined, targetGuildId);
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
    updateState(fresh);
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
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[VeilGuard] Server running on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('[VeilGuard] Fatal startup error:', err);
  process.exit(1);
});
