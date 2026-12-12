import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { startDiscordBot } from './src/bot/discordClient';
import {
  banMemberFromConfessions,
  createPoll,
  deleteConfession,
  fileReport,
  removeMemberFromServer,
  resolveReport,
  restoreMemberToServer,
  reviewConfession,
  setNextConfessionNumber,
  submitConfession,
  submitReply,
  unbanMemberFromConfessions,
  updateSettings,
  votePoll,
} from './src/bot/engine';
import { createInitialSeedState } from './src/bot/seed';
import type { BotState } from './src/bot/types';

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
        const mergedSettings = {
          ...defaults.settings,
          ...parsed.settings,
          footerText: legacyFooters.has(parsed.settings.footerText)
            ? ''
            : (parsed.settings.footerText ?? defaults.settings.footerText),
        };
        const seedColorMap = new Map(defaults.confessions.map((c) => [c.id, c.embedColor]));
        const migratedConfessions = parsed.confessions.map((c) => {
          const seedColor = seedColorMap.get(c.id);
          if (seedColor && c.embedColor === '#5865F2') {
            return { ...c, embedColor: seedColor };
          }
          return c;
        });
        return {
          ...parsed,
          settings: mergedSettings,
          confessions: migratedConfessions,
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

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    const runtime = discordBot.getStatus();
    const tokenConfigured = Boolean(process.env.DISCORD_BOT_TOKEN?.trim());
    const gatewayStalled = tokenConfigured && !runtime.discordConnected && process.uptime() > 90;
    res.status(gatewayStalled ? 503 : 200).json({ ok: !gatewayStalled, runtime });
  });

  app.get('/api/state', (_req, res) => {
    res.json({
      state,
      runtime: discordBot.getStatus(),
    });
  });

  app.post('/api/confessions', (req, res) => {
    const { authorId, channelId, content, imageUrl, customColor, source } = req.body || {};
    if (typeof authorId !== 'string' || typeof channelId !== 'string' || typeof content !== 'string') {
      res.status(400).json({ ok: false, error: 'authorId, channelId, and content are required.' });
      return;
    }
    const result = submitConfession(state, {
      authorId,
      channelId,
      content,
      imageUrl: typeof imageUrl === 'string' ? imageUrl : undefined,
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
    const { authorId, content, imageUrl, customColor, delivery } = req.body || {};
    if (typeof authorId !== 'string' || typeof content !== 'string') {
      res.status(400).json({ ok: false, error: 'authorId and content are required.' });
      return;
    }
    const result = submitReply(state, {
      confessionId: req.params.id,
      authorId,
      content,
      imageUrl: typeof imageUrl === 'string' ? imageUrl : undefined,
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
    const { channelId, question, options, allowMultiple, imageUrl, customColor, authorId } = req.body || {};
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
      channelId,
      question,
      options: options.map(String),
      allowMultiple: Boolean(allowMultiple),
      imageUrl: typeof imageUrl === 'string' ? imageUrl : undefined,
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
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, poll: result.data, state: result.state });
  });

  app.post('/api/reports', (req, res) => {
    const { confessionId, reporterId, reason } = req.body || {};
    if (typeof confessionId !== 'string' || typeof reporterId !== 'string' || typeof reason !== 'string') {
      res.status(400).json({ ok: false, error: 'confessionId, reporterId, and reason are required.' });
      return;
    }
    const result = fileReport(state, { confessionId, reporterId, reason });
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
      await discordBot.kickGuildMember(linkedConfession.authorId, targetReport?.reason || 'Removed via report');
    }
    res.json({ ok: true, report: result.data, state: result.state });
  });

  app.post('/api/members/:id/ban', (req, res) => {
    const { adminId, reason } = req.body || {};
    const result = banMemberFromConfessions(state, {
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
    const { adminId } = req.body || {};
    const result = unbanMemberFromConfessions(state, {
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
    const { adminId, reason } = req.body || {};
    const result = removeMemberFromServer(state, {
      targetUserId: req.params.id,
      adminId: typeof adminId === 'string' ? adminId : '104829103847120896',
      reason: typeof reason === 'string' ? reason : undefined,
    });
    updateState(result.state);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    const kickRes = await discordBot.kickGuildMember(req.params.id, reason || 'Removed by administrator');
    res.json({ ok: true, member: result.data, state: result.state, discordNotice: kickRes.note });
  });

  app.post('/api/members/:id/restore', (req, res) => {
    const { adminId } = req.body || {};
    const result = restoreMemberToServer(state, {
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
    const { settings, adminId, nextConfessionNumber } = req.body || {};
    if (!settings || typeof settings !== 'object') {
      res.status(400).json({ ok: false, error: 'settings payload is required.' });
      return;
    }
    const actorId = typeof adminId === 'string' ? adminId : '104829103847120896';
    const result = updateSettings(state, settings, actorId);
    let updatedState = result.state;
    if (typeof nextConfessionNumber === 'number' && Number.isFinite(nextConfessionNumber)) {
      const numResult = setNextConfessionNumber(updatedState, nextConfessionNumber, actorId);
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
