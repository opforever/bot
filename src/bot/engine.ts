import {
  DEFAULT_POLL_DURATION_SECONDS,
  MAX_POLL_DURATION_SECONDS,
  MAX_POLL_OPTIONS,
  MIN_POLL_DURATION_SECONDS,
  formatDurationLabel,
  isPollExpired,
} from '../utils/poll.js';
import {
  ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
  ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID,
  ROBLOXISTAN_GUILD_ID,
  ROBLOXISTAN_GUILD_NAME,
} from './seed.js';
import type {
  AuditLogRule,
  BotSettings,
  BotState,
  Confession,
  ConfessionChannel,
  ConfessionReply,
  DiscordTextChannelInfo,
  EngineResult,
  GuildConfigEntry,
  GuildMember,
  GuildRestrictionState,
  ModerationLog,
  Poll,
  PollVoteVisibility,
  PostedPromptRecord,
  PromptSpiceLevel,
  Report,
  ScheduledPromptSettings,
  UserAuditLogMode,
} from './types.js';

export const AUDIT_EXEMPT_AUTHOR_ID = 'audit-exempt';
export const AUDIT_EXEMPT_USERNAME = 'hidden';
export const AUDIT_EXEMPT_DISPLAY_NAME = 'Anonymous (Audit Exempt)';
export const VALID_USER_AUDIT_MODES: ReadonlySet<UserAuditLogMode> = new Set([
  'both',
  'discord_only',
  'web_only',
  'none',
]);

export function normalizeAuditUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export function sanitizeAuditLogRules(
  rawRules: unknown,
  nowIso: string = new Date().toISOString(),
): AuditLogRule[] {
  if (!Array.isArray(rawRules)) return [];
  const deduped = new Map<string, AuditLogRule>();
  for (const item of rawRules.slice(0, 250)) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Partial<AuditLogRule>;
    const mode: UserAuditLogMode = VALID_USER_AUDIT_MODES.has(raw.mode as UserAuditLogMode)
      ? (raw.mode as UserAuditLogMode)
      : 'both';
    const rawUserId = typeof raw.userId === 'string' ? raw.userId.trim() : '';
    const userId = rawUserId && rawUserId.length <= 64 ? rawUserId : undefined;
    const rawUsername = typeof raw.username === 'string' ? normalizeAuditUsername(raw.username) : '';
    const username = rawUsername.slice(0, 64);
    if (!userId && !username) continue;

    const displayName =
      typeof raw.displayName === 'string' && raw.displayName.trim()
        ? raw.displayName.trim().slice(0, 80)
        : undefined;
    const dedupeKey = userId ? `id:${userId}` : `name:${username}`;
    const createdAt =
      typeof raw.createdAt === 'string' && raw.createdAt.trim() ? raw.createdAt : nowIso;
    const updatedAt =
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt : nowIso;
    const id =
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim().slice(0, 80)
        : `rule-${userId || username}`;

    deduped.set(dedupeKey, {
      id,
      ...(userId ? { userId } : {}),
      username: username || userId || 'unknown',
      ...(displayName ? { displayName } : {}),
      mode,
      createdAt,
      updatedAt,
    });
  }
  return Array.from(deduped.values());
}

export function resolveUserAuditMode(
  settings: Pick<BotSettings, 'auditLogRules'> | undefined,
  user: { id?: string | null; username?: string | null },
): UserAuditLogMode {
  const rules = settings?.auditLogRules;
  if (!rules || rules.length === 0) return 'both';

  const targetId = user.id?.trim();
  if (targetId) {
    const byId = rules.find((r) => r.userId && r.userId.trim() === targetId);
    if (byId && VALID_USER_AUDIT_MODES.has(byId.mode)) {
      return byId.mode;
    }
  }

  const targetUsername = user.username ? normalizeAuditUsername(user.username) : '';
  if (targetUsername) {
    const byName = rules.find(
      (r) => r.username && normalizeAuditUsername(r.username) === targetUsername,
    );
    if (byName && VALID_USER_AUDIT_MODES.has(byName.mode)) {
      return byName.mode;
    }
  }

  return 'both';
}

export function shouldLogUserOnWeb(mode: UserAuditLogMode): boolean {
  return mode === 'both' || mode === 'web_only';
}

export function shouldLogUserOnDiscord(mode: UserAuditLogMode): boolean {
  return mode === 'both' || mode === 'discord_only';
}

function hashAnonymousPollVoter(pollId: string, userId: string): string {
  const input = `vg-anon-vote:${pollId}:${userId}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + ((i + 1) << 3);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `anon-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function extractChannelDiscordId(
  channel?: Pick<ConfessionChannel, 'id' | 'discordChannelId'> | null,
): string | undefined {
  if (!channel) return undefined;
  if (channel.discordChannelId && /^\d{15,22}$/.test(channel.discordChannelId.trim())) {
    return channel.discordChannelId.trim();
  }
  const match = channel.id.match(/^ch-(\d{15,22})$/);
  return match ? match[1] : undefined;
}

function buildDefaultGuildConfig(guildId: string, guildName: string): GuildConfigEntry {
  const isRobloxistan = guildId === ROBLOXISTAN_GUILD_ID;
  const resolvedName =
    isRobloxistan && (!guildName || guildName.startsWith('Server '))
      ? ROBLOXISTAN_GUILD_NAME
      : guildName;
  const defaultChannel: ConfessionChannel = isRobloxistan
    ? {
        id: `ch-${ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID}`,
        discordChannelId: ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
        name: '#confessions',
        topic: 'Anonymous community confessions. Moderated 24/7 by server staff.',
        allowImages: true,
        allowReplies: true,
      }
    : {
        id: `ch-${guildId}-confessions`,
        name: '#confessions',
        topic: 'Anonymous community confessions. Moderated 24/7 by server staff.',
        allowImages: true,
        allowReplies: true,
      };

  return {
    guildId,
    guildName: resolvedName,
    nextConfessionNumber: 1,
    nextPollNumber: 1,
    settings: {
      guildId,
      guildName: resolvedName,
      channels: [defaultChannel],
      ...(isRobloxistan ? { modLogChannelId: ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID } : {}),
      modLogChannelName: '#mod-audit-logs',
      reviewMode: false,
      autoFlagKeywords: [],
      autoBlockKeywords: [],
      cooldownSeconds: 0,
      embedColor: '#5865F2',
      randomEmbedColors: true,
      footerText: '',
      notifyUsersOfAuditLogs: true,
      allowImages: true,
      allowReplies: true,
      allowPolls: true,
      maxConfessionLength: 1800,
    },
  };
}

export function applyPresetGuildDefaults(entry: GuildConfigEntry): GuildConfigEntry {
  if (entry.guildId !== ROBLOXISTAN_GUILD_ID) {
    return entry;
  }
  const resolvedGuildName =
    entry.guildName && !entry.guildName.startsWith('Server ')
      ? entry.guildName
      : ROBLOXISTAN_GUILD_NAME;
  const currentChannels = entry.settings.channels || [];
  const hasRealDiscordChannel = currentChannels.some((c) => Boolean(extractChannelDiscordId(c)));
  let nextChannels = currentChannels;
  if (currentChannels.length === 0) {
    nextChannels = [
      {
        id: `ch-${ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID}`,
        discordChannelId: ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
        name: '#confessions',
        topic: 'Anonymous community confessions. Moderated 24/7 by server staff.',
        allowImages: true,
        allowReplies: true,
      },
    ];
  } else if (!hasRealDiscordChannel) {
    nextChannels = currentChannels.map((c, idx) =>
      idx === 0
        ? {
            ...c,
            id: `ch-${ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID}`,
            discordChannelId: ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
          }
        : c,
    );
  }
  const nextModLogChannelId =
    entry.settings.modLogChannelId && /^\d{15,22}$/.test(entry.settings.modLogChannelId.trim())
      ? entry.settings.modLogChannelId.trim()
      : ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID;

  if (
    resolvedGuildName === entry.guildName &&
    entry.settings.guildName === resolvedGuildName &&
    entry.settings.guildId === ROBLOXISTAN_GUILD_ID &&
    nextChannels === currentChannels &&
    entry.settings.modLogChannelId === nextModLogChannelId
  ) {
    return entry;
  }

  return {
    ...entry,
    guildName: resolvedGuildName,
    settings: {
      ...entry.settings,
      guildId: ROBLOXISTAN_GUILD_ID,
      guildName: resolvedGuildName,
      channels: nextChannels,
      modLogChannelId: nextModLogChannelId,
    },
  };
}

export function getNormalizedGuildConfigs(state: BotState): GuildConfigEntry[] {
  const primaryId = state.activeGuildId || state.settings.guildId;
  if (state.guildConfigs && state.guildConfigs.length > 0) {
    return state.guildConfigs.map((g) =>
      g.guildId === primaryId
        ? {
            ...g,
            guildName: state.settings.guildName || g.guildName,
            nextConfessionNumber: state.nextConfessionNumber,
            nextPollNumber: state.nextPollNumber,
            settings: state.settings,
          }
        : g,
    );
  }
  return [
    {
      guildId: state.settings.guildId,
      guildName: state.settings.guildName,
      nextConfessionNumber: state.nextConfessionNumber,
      nextPollNumber: state.nextPollNumber,
      settings: state.settings,
    },
  ];
}

export function resolveGuildContext(
  state: BotState,
  guildId?: string,
  fallbackGuildName?: string,
): { configs: GuildConfigEntry[]; target: GuildConfigEntry; activeGuildId: string } {
  const activeGuildId = state.activeGuildId || state.settings.guildId;
  const targetGuildId = guildId || activeGuildId;
  const configs = getNormalizedGuildConfigs(state);
  const found = configs.find((g) => g.guildId === targetGuildId);
  if (found) {
    return { configs, target: found, activeGuildId };
  }
  const created = buildDefaultGuildConfig(targetGuildId, fallbackGuildName || `Server ${targetGuildId.slice(-4)}`);
  return { configs: [...configs, created], target: created, activeGuildId };
}

function commitGuildEntry(
  state: BotState,
  configs: GuildConfigEntry[],
  updatedTarget: GuildConfigEntry,
): BotState {
  const activeGuildId = state.activeGuildId || state.settings.guildId;
  const nextConfigs = configs.some((g) => g.guildId === updatedTarget.guildId)
    ? configs.map((g) => (g.guildId === updatedTarget.guildId ? updatedTarget : g))
    : [...configs, updatedTarget];

  const isActive = updatedTarget.guildId === activeGuildId;
  return {
    ...state,
    activeGuildId,
    guildConfigs: nextConfigs,
    ...(isActive
      ? {
          settings: updatedTarget.settings,
          nextConfessionNumber: updatedTarget.nextConfessionNumber,
          nextPollNumber: updatedTarget.nextPollNumber,
        }
      : {}),
  };
}

export function getMemberGuildStatus(
  member: GuildMember,
  guildId: string,
  primaryGuildId?: string,
): GuildRestrictionState {
  if (member.guildRestrictions?.[guildId]) {
    return member.guildRestrictions[guildId];
  }
  const hasPerGuildRecords =
    Boolean(member.guildRestrictions) && Object.keys(member.guildRestrictions || {}).length > 0;
  if (!hasPerGuildRecords && (!primaryGuildId || guildId === primaryGuildId)) {
    return {
      confessionBanned: member.confessionBanned,
      removedFromServer: member.removedFromServer,
      banReason: member.banReason,
      bannedAt: member.bannedAt,
      removedReason: member.removedReason,
      removedAt: member.removedAt,
      warningCount: member.warningCount,
    };
  }
  return {
    confessionBanned: false,
    removedFromServer: false,
    warningCount: 0,
  };
}

export function ensureGuildRegistered(
  prevState: BotState,
  guild: { guildId: string; guildName: string },
  _nowIso: string = new Date().toISOString(),
): { state: BotState; entry: GuildConfigEntry; created: boolean } {
  const configs = getNormalizedGuildConfigs(prevState);
  const existing = configs.find((g) => g.guildId === guild.guildId);
  if (existing) {
    const withPresets = applyPresetGuildDefaults(existing);
    const nextGuildName = guild.guildName || withPresets.guildName;
    const presetChanged = withPresets !== existing || nextGuildName !== existing.guildName;
    if (presetChanged) {
      const updated: GuildConfigEntry = {
        ...withPresets,
        guildName: nextGuildName,
        settings: { ...withPresets.settings, guildName: nextGuildName },
      };
      return { state: commitGuildEntry(prevState, configs, updated), entry: updated, created: false };
    }
    return {
      state: {
        ...prevState,
        activeGuildId: prevState.activeGuildId || prevState.settings.guildId,
        guildConfigs: configs,
      },
      entry: existing,
      created: false,
    };
  }

  const createdEntry = applyPresetGuildDefaults(buildDefaultGuildConfig(guild.guildId, guild.guildName));
  const nextState = commitGuildEntry(prevState, configs, createdEntry);
  return { state: nextState, entry: createdEntry, created: true };
}

export function syncGuildChannelNames(
  prevState: BotState,
  guildId: string,
  guildName: string | undefined,
  fetchedChannels: DiscordTextChannelInfo[],
): { state: BotState; changed: boolean } {
  if (fetchedChannels.length === 0) {
    return { state: prevState, changed: false };
  }
  const { configs, target } = resolveGuildContext(prevState, guildId, guildName);
  const baseEntry = applyPresetGuildDefaults(target);
  const byId = new Map(fetchedChannels.map((c) => [c.id, c]));
  const byName = new Map(fetchedChannels.map((c) => [c.rawName.toLowerCase(), c]));

  let changed = baseEntry !== target;
  const nextGuildName = guildName?.trim() || baseEntry.guildName;
  if (nextGuildName !== baseEntry.guildName) {
    changed = true;
  }

  const nextChannels = baseEntry.settings.channels.map((ch) => {
    const discId = extractChannelDiscordId(ch);
    const cleanName = ch.name.replace(/^#/, '').toLowerCase();
    const match = (discId ? byId.get(discId) : undefined) || byName.get(cleanName);
    if (!match) return ch;
    const nextName = match.name.startsWith('#') ? match.name : `#${match.rawName}`;
    const nextTopic = match.topic || ch.topic;
    if (ch.name !== nextName || ch.discordChannelId !== match.id || ch.topic !== nextTopic) {
      changed = true;
      return {
        ...ch,
        discordChannelId: match.id,
        name: nextName,
        topic: nextTopic,
      };
    }
    return ch;
  });

  let nextModLogId = baseEntry.settings.modLogChannelId;
  let nextModLogName = baseEntry.settings.modLogChannelName;
  const cleanModLogName = nextModLogName.replace(/^#/, '').toLowerCase();
  const modMatch =
    (nextModLogId ? byId.get(nextModLogId) : undefined) || byName.get(cleanModLogName);
  if (modMatch) {
    const formatted = modMatch.name.startsWith('#') ? modMatch.name : `#${modMatch.rawName}`;
    if (nextModLogId !== modMatch.id || nextModLogName !== formatted) {
      nextModLogId = modMatch.id;
      nextModLogName = formatted;
      changed = true;
    }
  }

  if (!changed) {
    return { state: prevState, changed: false };
  }

  const updatedEntry: GuildConfigEntry = {
    ...baseEntry,
    guildName: nextGuildName,
    settings: {
      ...baseEntry.settings,
      guildName: nextGuildName,
      channels: nextChannels,
      modLogChannelId: nextModLogId,
      modLogChannelName: nextModLogName,
    },
  };

  return {
    state: commitGuildEntry(prevState, configs, updatedEntry),
    changed: true,
  };
}

export function switchActiveGuild(
  prevState: BotState,
  guildId: string,
): EngineResult<GuildConfigEntry> {
  const configs = getNormalizedGuildConfigs(prevState);
  const target = configs.find((g) => g.guildId === guildId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Server workspace not found.', state: prevState };
  }
  const previousPrimary = prevState.activeGuildId || prevState.settings.guildId;
  const syncedMembers = prevState.members.map((m) => {
    const status = getMemberGuildStatus(m, target.guildId, previousPrimary);
    return {
      ...m,
      confessionBanned: status.confessionBanned,
      removedFromServer: status.removedFromServer,
      banReason: status.banReason,
      bannedAt: status.bannedAt,
      removedReason: status.removedReason,
      removedAt: status.removedAt,
      warningCount: status.warningCount,
    };
  });

  return {
    ok: true,
    data: target,
    state: {
      ...prevState,
      activeGuildId: target.guildId,
      guildConfigs: configs,
      settings: target.settings,
      nextConfessionNumber: target.nextConfessionNumber,
      nextPollNumber: target.nextPollNumber,
      members: syncedMembers,
    },
  };
}

const NAMED_EMBED_COLORS: Record<string, string> = {
  red: '#EF4444',
  crimson: '#DC2626',
  rose: '#F43F5E',
  pink: '#E91E63',
  magenta: '#EC4899',
  purple: '#7C3AED',
  violet: '#8B5CF6',
  indigo: '#6366F1',
  blurple: '#5865F2',
  blue: '#2563EB',
  sky: '#0EA5E9',
  cyan: '#06B6D4',
  teal: '#14B8A6',
  green: '#22C55E',
  lime: '#65A30D',
  emerald: '#10B981',
  yellow: '#EAB308',
  gold: '#F59E0B',
  orange: '#F97316',
  white: '#F8FAFC',
  black: '#0F172A',
  gray: '#64748B',
  grey: '#64748B',
};

export function parseCustomEmbedColor(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (NAMED_EMBED_COLORS[trimmed]) {
    return NAMED_EMBED_COLORS[trimmed];
  }
  const hexMatch = trimmed.match(/^#?([0-9a-f]{6})$/i);
  if (hexMatch) {
    return `#${hexMatch[1].toUpperCase()}`;
  }
  return undefined;
}

export function checkContentFilters(
  content: string,
  settings: BotSettings,
  allowEmptyWithAttachment = false,
): { valid: boolean; error?: string; blockedHits: string[]; flaggedHits: string[] } {
  const trimmed = content.trim();
  if (!trimmed) {
    if (allowEmptyWithAttachment) {
      return { valid: true, blockedHits: [], flaggedHits: [] };
    }
    return { valid: false, error: 'Confession message cannot be empty.', blockedHits: [], flaggedHits: [] };
  }
  if (trimmed.length > settings.maxConfessionLength) {
    return {
      valid: false,
      error: `Message exceeds the maximum length of ${settings.maxConfessionLength} characters.`,
      blockedHits: [],
      flaggedHits: [],
    };
  }

  const lower = trimmed.toLowerCase();
  const blockedHits = settings.autoBlockKeywords.filter((kw) => {
    const clean = kw.trim().toLowerCase();
    return clean.length > 0 && lower.includes(clean);
  });

  const flaggedHits = settings.autoFlagKeywords.filter((kw) => {
    const clean = kw.trim().toLowerCase();
    return clean.length > 0 && lower.includes(clean);
  });

  if (blockedHits.length > 0) {
    return {
      valid: false,
      error: `Message blocked by server auto-filter (matched: ${blockedHits.join(', ')}). This attempt has been logged for administrators.`,
      blockedHits,
      flaggedHits,
    };
  }

  return { valid: true, blockedHits: [], flaggedHits };
}

export function getCooldownRemainingSeconds(
  state: BotState,
  authorId: string,
  nowMs: number,
  guildId?: string,
): number {
  const { target } = resolveGuildContext(state, guildId);
  const cooldown = target.settings.cooldownSeconds;
  if (cooldown <= 0) return 0;

  const userConfessions = state.confessions.filter(
    (c) => c.authorId === authorId && (!guildId || c.guildId === target.guildId),
  );
  if (userConfessions.length === 0) return 0;

  let latestMs = 0;
  for (const item of userConfessions) {
    const t = Date.parse(item.createdAt);
    if (!Number.isNaN(t) && t > latestMs) {
      latestMs = t;
    }
  }

  const elapsedSec = (nowMs - latestMs) / 1000;
  if (elapsedSec < cooldown) {
    return Math.ceil(cooldown - elapsedSec);
  }
  return 0;
}

export interface IncomingGuildMemberSnapshot {
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  joinedAt?: string;
  accountCreatedAt?: string;
  isBot?: boolean;
}

export function upsertGuildMembersDirectory(
  prevState: BotState,
  guildId: string,
  incomingMembers: IncomingGuildMemberSnapshot[],
  nowIso: string = new Date().toISOString(),
): { state: BotState; addedCount: number; updatedCount: number; changed: boolean } {
  const nonBotMembers = incomingMembers.filter((m) => m && m.id && m.username && !m.isBot);
  if (nonBotMembers.length === 0) {
    return { state: prevState, addedCount: 0, updatedCount: 0, changed: false };
  }

  const nextMembers = [...prevState.members];
  const indexById = new Map<string, number>();
  nextMembers.forEach((m, idx) => indexById.set(m.id, idx));

  let addedCount = 0;
  let updatedCount = 0;
  let changed = false;

  for (const incoming of nonBotMembers) {
    const cleanDisplay = incoming.displayName?.trim() || incoming.username;
    const cleanAvatar = incoming.avatarUrl?.trim() || '';
    const existingIdx = indexById.get(incoming.id);

    if (existingIdx === undefined) {
      const created: GuildMember = {
        id: incoming.id,
        username: incoming.username,
        displayName: cleanDisplay,
        avatarUrl: cleanAvatar || '/src/assets/images/bot_emblem_1797013150888.jpg',
        joinedAt: incoming.joinedAt || nowIso,
        accountCreatedAt: incoming.accountCreatedAt || nowIso,
        role: 'member',
        confessionBanned: false,
        removedFromServer: false,
        warningCount: 0,
        guildIds: [guildId],
      };
      indexById.set(created.id, nextMembers.length);
      nextMembers.push(created);
      addedCount += 1;
      changed = true;
      continue;
    }

    const existing = nextMembers[existingIdx];
    const hasGuild = Boolean(existing.guildIds?.includes(guildId));
    const nextGuildIds = hasGuild ? existing.guildIds : [...(existing.guildIds || []), guildId];
    const nextAvatar = cleanAvatar || existing.avatarUrl;
    const nextJoinedAt = existing.joinedAt || incoming.joinedAt || nowIso;
    const nextCreatedAt = existing.accountCreatedAt || incoming.accountCreatedAt || nowIso;

    if (
      existing.username !== incoming.username ||
      existing.displayName !== cleanDisplay ||
      existing.avatarUrl !== nextAvatar ||
      !hasGuild ||
      existing.joinedAt !== nextJoinedAt ||
      existing.accountCreatedAt !== nextCreatedAt
    ) {
      nextMembers[existingIdx] = {
        ...existing,
        username: incoming.username,
        displayName: cleanDisplay,
        avatarUrl: nextAvatar,
        joinedAt: nextJoinedAt,
        accountCreatedAt: nextCreatedAt,
        guildIds: nextGuildIds,
      };
      updatedCount += 1;
      changed = true;
    }
  }

  if (!changed) {
    return { state: prevState, addedCount: 0, updatedCount: 0, changed: false };
  }

  return {
    state: {
      ...prevState,
      members: nextMembers,
    },
    addedCount,
    updatedCount,
    changed: true,
  };
}

export function removeGuildMemberPresence(
  prevState: BotState,
  guildId: string,
  userId: string,
): { state: BotState; changed: boolean } {
  const existing = prevState.members.find((m) => m.id === userId);
  if (!existing || !existing.guildIds?.includes(guildId)) {
    return { state: prevState, changed: false };
  }
  const nextGuildIds = existing.guildIds.filter((id) => id !== guildId);
  const nextMembers = prevState.members.map((m) =>
    m.id === userId ? { ...m, guildIds: nextGuildIds } : m,
  );
  return {
    state: {
      ...prevState,
      members: nextMembers,
    },
    changed: true,
  };
}

export function findOrRegisterMember(
  state: BotState,
  memberInput: Partial<GuildMember> & { id: string; username: string; guildId?: string },
  nowIso: string,
): { state: BotState; member: GuildMember } {
  const targetGuildId = memberInput.guildId || state.activeGuildId || state.settings.guildId;
  const existing = state.members.find((m) => m.id === memberInput.id);
  if (existing) {
    const hasGuild = existing.guildIds?.includes(targetGuildId);
    const nextUsername = memberInput.username || existing.username;
    const nextDisplay = memberInput.displayName || existing.displayName;
    const nextAvatar = memberInput.avatarUrl || existing.avatarUrl;
    if (
      (targetGuildId && !hasGuild) ||
      nextUsername !== existing.username ||
      nextDisplay !== existing.displayName ||
      nextAvatar !== existing.avatarUrl
    ) {
      const updatedMember: GuildMember = {
        ...existing,
        username: nextUsername,
        displayName: nextDisplay,
        avatarUrl: nextAvatar,
        ...(targetGuildId && !hasGuild
          ? { guildIds: [...(existing.guildIds || []), targetGuildId] }
          : {}),
      };
      return {
        state: {
          ...state,
          members: state.members.map((m) => (m.id === existing.id ? updatedMember : m)),
        },
        member: updatedMember,
      };
    }
    return { state, member: existing };
  }
  const created: GuildMember = {
    id: memberInput.id,
    username: memberInput.username,
    displayName: memberInput.displayName || memberInput.username,
    avatarUrl: memberInput.avatarUrl || '/src/assets/images/bot_emblem_1797013150888.jpg',
    joinedAt: memberInput.joinedAt || nowIso,
    accountCreatedAt: memberInput.accountCreatedAt || nowIso,
    role: memberInput.role || 'member',
    confessionBanned: false,
    removedFromServer: false,
    warningCount: 0,
    guildIds: targetGuildId ? [targetGuildId] : undefined,
  };
  return {
    state: { ...state, members: [...state.members, created] },
    member: created,
  };
}

export interface SubmitConfessionInput {
  guildId?: string;
  authorId: string;
  channelId: string;
  content: string;
  imageUrl?: string;
  attachmentName?: string;
  attachmentContentType?: string;
  customColor?: string;
  source?: 'discord' | 'simulator';
  discordMessageId?: string;
  discordChannelId?: string;
}

export function submitConfession(
  prevState: BotState,
  input: SubmitConfessionInput,
  nowIso: string = new Date().toISOString(),
): EngineResult<Confession> {
  const { configs, target: targetGuild, activeGuildId } = resolveGuildContext(prevState, input.guildId);
  const member = prevState.members.find((m) => m.id === input.authorId);
  if (!member) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found in server directory.', state: prevState };
  }
  const memberStatus = getMemberGuildStatus(member, targetGuild.guildId, activeGuildId);
  if (memberStatus.removedFromServer) {
    return {
      ok: false,
      code: 'REMOVED',
      error: `Member @${member.username} was removed from the server and cannot submit confessions.`,
      state: prevState,
    };
  }
  if (memberStatus.confessionBanned) {
    return {
      ok: false,
      code: 'BANNED',
      error: `You are banned from submitting confessions${memberStatus.banReason ? ` (${memberStatus.banReason})` : ''}.`,
      state: prevState,
    };
  }

  const channel = targetGuild.settings.channels.find((c) => c.id === input.channelId);
  if (!channel) {
    return { ok: false, code: 'NOT_FOUND', error: 'Selected confession channel does not exist.', state: prevState };
  }

  const cleanImage = input.imageUrl?.trim() || undefined;
  if (cleanImage && (!targetGuild.settings.allowImages || !channel.allowImages)) {
    return {
      ok: false,
      code: 'DISABLED',
      error: `Media attachments are disabled in ${channel.name}.`,
      state: prevState,
    };
  }

  const remainingCooldown = getCooldownRemainingSeconds(
    prevState,
    member.id,
    Date.parse(nowIso),
    targetGuild.guildId,
  );
  if (remainingCooldown > 0) {
    return {
      ok: false,
      code: 'COOLDOWN',
      error: `Slowmode active: wait ${remainingCooldown}s before sending another confession.`,
      state: prevState,
    };
  }

  const auditMode = resolveUserAuditMode(targetGuild.settings, member);
  const logOnWeb = shouldLogUserOnWeb(auditMode);

  const filterCheck = checkContentFilters(input.content, targetGuild.settings, Boolean(cleanImage));
  if (!filterCheck.valid) {
    if (filterCheck.blockedHits.length > 0) {
      const updatedMembers = prevState.members.map((m) => {
        if (m.id !== member.id) return m;
        const nextStatus: GuildRestrictionState = {
          ...memberStatus,
          warningCount: memberStatus.warningCount + 1,
        };
        return {
          ...m,
          ...(targetGuild.guildId === activeGuildId ? { warningCount: nextStatus.warningCount } : {}),
          guildRestrictions: {
            ...(m.guildRestrictions || {}),
            [targetGuild.guildId]: nextStatus,
          },
        };
      });
      if (!logOnWeb) {
        return {
          ok: false,
          code: 'BLOCKED_WORD',
          error: filterCheck.error,
          state: {
            ...prevState,
            members: updatedMembers,
          },
        };
      }
      const blockedLog: ModerationLog = {
        id: makeId('log'),
        guildId: targetGuild.guildId,
        action: 'auto_blocked',
        actorId: member.id,
        actorUsername: member.username,
        targetUserId: member.id,
        targetUsername: member.username,
        summary: `Auto-blocked confession attempt by @${member.username}`,
        details: `Matched blocked terms (${filterCheck.blockedHits.join(', ')}) in ${channel.name}: "${input.content.trim().slice(0, 140)}"`,
        createdAt: nowIso,
      };
      return {
        ok: false,
        code: 'BLOCKED_WORD',
        error: filterCheck.error,
        state: {
          ...prevState,
          members: updatedMembers,
          moderationLogs: [blockedLog, ...prevState.moderationLogs],
        },
      };
    }
    return { ok: false, code: 'VALIDATION', error: filterCheck.error, state: prevState };
  }

  const VIBRANT_EMBED_COLORS = [
    '#E91E63',
    '#2563EB',
    '#7C3AED',
    '#65A30D',
    '#EAB308',
    '#5865F2',
  ];

  const confessionNumber = targetGuild.nextConfessionNumber;
  const needsReview = targetGuild.settings.reviewMode || filterCheck.flaggedHits.length > 0;
  const status = needsReview ? 'pending' : 'published';
  const parsedCustom = parseCustomEmbedColor(input.customColor);
  const chosenColor = parsedCustom
    ? parsedCustom
    : targetGuild.settings.randomEmbedColors
      ? VIBRANT_EMBED_COLORS[confessionNumber % VIBRANT_EMBED_COLORS.length]
      : targetGuild.settings.embedColor;

  const baseId = `conf-${confessionNumber}`;
  const uniqueId = prevState.confessions.some((c) => c.id === baseId) ? makeId(baseId) : baseId;

  const newConfession: Confession = {
    id: uniqueId,
    number: confessionNumber,
    guildId: targetGuild.guildId,
    channelId: channel.id,
    channelName: channel.name,
    content: input.content.trim(),
    imageUrl: cleanImage,
    attachmentName: cleanImage ? input.attachmentName?.trim() || undefined : undefined,
    attachmentContentType: cleanImage ? input.attachmentContentType?.trim() || undefined : undefined,
    authorId: logOnWeb ? member.id : AUDIT_EXEMPT_AUTHOR_ID,
    authorUsername: logOnWeb ? member.username : AUDIT_EXEMPT_USERNAME,
    authorDisplayName: logOnWeb ? member.displayName : AUDIT_EXEMPT_DISPLAY_NAME,
    authorAvatarUrl: logOnWeb ? member.avatarUrl : '',
    authorAccountCreatedAt: logOnWeb ? member.accountCreatedAt : '1970-01-01T00:00:00.000Z',
    authorJoinedAt: logOnWeb ? member.joinedAt : '1970-01-01T00:00:00.000Z',
    status,
    flaggedKeywords: filterCheck.flaggedHits,
    createdAt: nowIso,
    publishedAt: status === 'published' ? nowIso : undefined,
    embedColor: chosenColor,
    repliesCount: 0,
    discordMessageId: input.discordMessageId,
    discordChannelId: input.discordChannelId,
    ...(logOnWeb ? {} : { auditExcludedFromWeb: true }),
    source: input.source || 'simulator',
  };

  const flagNote =
    filterCheck.flaggedHits.length > 0
      ? ` (flagged: ${filterCheck.flaggedHits.join(', ')})`
      : '';
  const nextModerationLogs = logOnWeb
    ? [
        {
          id: makeId('log'),
          guildId: targetGuild.guildId,
          action: 'confession_submitted' as const,
          actorId: member.id,
          actorUsername: member.username,
          targetUserId: member.id,
          targetUsername: member.username,
          targetConfessionNumber: confessionNumber,
          summary:
            status === 'pending'
              ? `Confession #${confessionNumber} queued for review${flagNote}`
              : `Confession #${confessionNumber} published to ${channel.name}`,
          details: `Author @${member.username} (${member.id}) · ${channel.name}`,
          createdAt: nowIso,
        },
        ...prevState.moderationLogs,
      ]
    : prevState.moderationLogs;

  const updatedGuildEntry: GuildConfigEntry = {
    ...targetGuild,
    nextConfessionNumber: confessionNumber + 1,
  };
  const stateWithGuild = commitGuildEntry(prevState, configs, updatedGuildEntry);

  return {
    ok: true,
    data: newConfession,
    state: {
      ...stateWithGuild,
      confessions: [newConfession, ...prevState.confessions],
      moderationLogs: nextModerationLogs,
    },
  };
}

export function reviewConfession(
  prevState: BotState,
  input: {
    confessionId: string;
    decision: 'approve' | 'reject' | 'reject_ban' | 'reject_remove';
    adminId: string;
    note?: string;
  },
  nowIso: string = new Date().toISOString(),
): EngineResult<Confession> {
  const confession = prevState.confessions.find((c) => c.id === input.confessionId);
  if (!confession) {
    return { ok: false, code: 'NOT_FOUND', error: 'Confession not found.', state: prevState };
  }
  const activeGuildId = prevState.activeGuildId || prevState.settings.guildId;
  const targetGuildId = confession.guildId || activeGuildId;
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';

  const nextStatus = input.decision === 'approve' ? 'published' : 'rejected';
  const updatedConfessions = prevState.confessions.map((c) => {
    if (c.id === confession.id) {
      return {
        ...c,
        status: nextStatus as Confession['status'],
        publishedAt: input.decision === 'approve' ? nowIso : c.publishedAt,
        reviewedBy: adminName,
        reviewedAt: nowIso,
        reviewNote: input.note?.trim() || undefined,
      };
    }
    if (
      input.decision === 'reject_remove' &&
      c.authorId === confession.authorId &&
      c.guildId === targetGuildId &&
      c.status === 'pending'
    ) {
      return {
        ...c,
        status: 'rejected' as Confession['status'],
        reviewedBy: adminName,
        reviewedAt: nowIso,
        reviewNote: 'Auto-rejected on member server removal',
      };
    }
    return c;
  });

  const isAuthorHiddenOnWeb =
    Boolean(confession.auditExcludedFromWeb) || confession.authorId === AUDIT_EXEMPT_AUTHOR_ID;

  let updatedMembers = prevState.members;
  const newLogs: ModerationLog[] = [
    {
      id: makeId('log'),
      guildId: targetGuildId,
      action: input.decision === 'approve' ? 'confession_approved' : 'confession_rejected',
      actorId: input.adminId,
      actorUsername: adminName,
      ...(isAuthorHiddenOnWeb
        ? {}
        : {
            targetUserId: confession.authorId,
            targetUsername: confession.authorUsername,
          }),
      targetConfessionNumber: confession.number,
      summary: isAuthorHiddenOnWeb
        ? input.decision === 'approve'
          ? `Approved Confession #${confession.number}`
          : `Rejected Confession #${confession.number}`
        : input.decision === 'approve'
          ? `Approved Confession #${confession.number} by @${confession.authorUsername}`
          : `Rejected Confession #${confession.number} by @${confession.authorUsername}`,
      details: input.note?.trim() || `Reviewed by @${adminName}`,
      createdAt: nowIso,
    },
  ];

  if (!isAuthorHiddenOnWeb && (input.decision === 'reject_ban' || input.decision === 'reject_remove')) {
    const reason = input.note?.trim() || `Violated rules in Confession #${confession.number}`;
    updatedMembers = updatedMembers.map((m) => {
      if (m.id !== confession.authorId) return m;
      const currStatus = getMemberGuildStatus(m, targetGuildId, activeGuildId);
      const nextRestriction: GuildRestrictionState = {
        ...currStatus,
        confessionBanned: true,
        banReason: reason,
        bannedAt: currStatus.bannedAt || nowIso,
        bannedConfessionNumber: confession.number,
        bannedConfessionContent: confession.content || '[Media confession]',
        bannedConfessionChannelId: confession.discordChannelId,
        bannedConfessionMessageId: confession.discordMessageId,
        removedFromServer:
          input.decision === 'reject_remove' ? true : currStatus.removedFromServer,
        removedReason:
          input.decision === 'reject_remove' ? reason : currStatus.removedReason,
        removedAt: input.decision === 'reject_remove' ? nowIso : currStatus.removedAt,
        warningCount: currStatus.warningCount + 1,
      };
      return {
        ...m,
        ...(targetGuildId === activeGuildId
          ? {
              confessionBanned: nextRestriction.confessionBanned,
              banReason: nextRestriction.banReason,
              bannedAt: nextRestriction.bannedAt,
              bannedConfessionNumber: nextRestriction.bannedConfessionNumber,
              bannedConfessionContent: nextRestriction.bannedConfessionContent,
              bannedConfessionChannelId: nextRestriction.bannedConfessionChannelId,
              bannedConfessionMessageId: nextRestriction.bannedConfessionMessageId,
              removedFromServer: nextRestriction.removedFromServer,
              removedReason: nextRestriction.removedReason,
              removedAt: nextRestriction.removedAt,
              warningCount: nextRestriction.warningCount,
            }
          : {}),
        guildRestrictions: {
          ...(m.guildRestrictions || {}),
          [targetGuildId]: nextRestriction,
        },
      };
    });

    newLogs.unshift({
      id: makeId('log'),
      guildId: targetGuildId,
      action: input.decision === 'reject_remove' ? 'member_removed' : 'confess_banned',
      actorId: input.adminId,
      actorUsername: adminName,
      targetUserId: confession.authorId,
      targetUsername: confession.authorUsername,
      targetConfessionNumber: confession.number,
      summary:
        input.decision === 'reject_remove'
          ? `Removed @${confession.authorUsername} from server after Confession #${confession.number}`
          : `Confession-banned @${confession.authorUsername} after Confession #${confession.number}`,
      details: reason,
      createdAt: nowIso,
    });
  }

  const updatedTarget = updatedConfessions.find((c) => c.id === confession.id)!;

  return {
    ok: true,
    data: updatedTarget,
    state: {
      ...prevState,
      members: updatedMembers,
      confessions: updatedConfessions,
      moderationLogs: [...newLogs, ...prevState.moderationLogs],
    },
  };
}

export function resolveConfessionReference(
  state: BotState,
  guildId: string | undefined,
  rawRef: string,
): Confession | undefined {
  const trimmed = rawRef.trim();
  if (!trimmed) return undefined;

  const guildConfessions = state.confessions.filter((c) => !guildId || c.guildId === guildId);

  const linkMatch = trimmed.match(
    /^https?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(\d+)\/(\d+)\/(\d+)/i,
  );
  if (linkMatch) {
    const [, linkGuildId, linkChannelId, linkMessageId] = linkMatch;
    if (guildId && linkGuildId !== guildId) {
      return undefined;
    }
    return guildConfessions.find(
      (c) =>
        c.discordMessageId === linkMessageId &&
        (!c.discordChannelId || c.discordChannelId === linkChannelId),
    );
  }

  const numberOrSnowflakeMatch = trimmed.match(/^(?:confession\s*#?|#)?(\d+)$/i);
  if (numberOrSnowflakeMatch) {
    const rawDigits = numberOrSnowflakeMatch[1];
    if (rawDigits.length >= 16) {
      const byMessageId = guildConfessions.find((c) => c.discordMessageId === rawDigits);
      if (byMessageId) return byMessageId;
    }
    const num = Number.parseInt(rawDigits, 10);
    if (!Number.isNaN(num) && Number.isSafeInteger(num)) {
      return guildConfessions.find((c) => c.number === num);
    }
  }

  return undefined;
}

export function deleteConfession(
  prevState: BotState,
  input: {
    confessionId: string;
    adminId: string;
    reason?: string;
    deletedBy?: 'moderator' | 'author';
  },
  nowIso: string = new Date().toISOString(),
): EngineResult<Confession> {
  const target = prevState.confessions.find((c) => c.id === input.confessionId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Confession not found.', state: prevState };
  }
  const targetGuildId = target.guildId || prevState.activeGuildId || prevState.settings.guildId;
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';
  const deletedBy = input.deletedBy === 'author' ? 'author' : 'moderator';
  const isAuthorHiddenOnWeb =
    Boolean(target.auditExcludedFromWeb) || target.authorId === AUDIT_EXEMPT_AUTHOR_ID;

  const updatedConfessions = prevState.confessions.map((c) =>
    c.id === target.id
      ? {
          ...c,
          status: 'deleted' as const,
          reviewedBy: adminName,
          reviewedAt: nowIso,
          reviewNote:
            input.reason?.trim() ||
            (deletedBy === 'author' ? 'Deleted by author' : 'Deleted by moderator'),
        }
      : c,
  );

  const logEntry: ModerationLog = {
    id: makeId('log'),
    guildId: targetGuildId,
    action: 'confession_deleted',
    actorId: input.adminId,
    actorUsername: adminName,
    ...(isAuthorHiddenOnWeb
      ? {}
      : {
          targetUserId: target.authorId,
          targetUsername: target.authorUsername,
        }),
    targetConfessionNumber: target.number,
    summary: isAuthorHiddenOnWeb
      ? `Deleted Confession #${target.number}`
      : `Deleted Confession #${target.number} (author: @${target.authorUsername})`,
    details: input.reason?.trim() || `Removed from ${target.channelName}`,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: updatedConfessions.find((c) => c.id === target.id)!,
    state: {
      ...prevState,
      confessions: updatedConfessions,
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

export function submitReply(
  prevState: BotState,
  input: {
    guildId?: string;
    confessionId: string;
    authorId: string;
    content: string;
    imageUrl?: string;
    attachmentName?: string;
    attachmentContentType?: string;
    customColor?: string;
    delivery?: 'public' | 'dm';
    source?: 'discord' | 'simulator';
  },
  nowIso: string = new Date().toISOString(),
): EngineResult<ConfessionReply> {
  const confession = prevState.confessions.find((c) => c.id === input.confessionId);
  if (!confession || confession.status !== 'published') {
    return { ok: false, code: 'NOT_FOUND', error: 'Published confession not found.', state: prevState };
  }
  const { target: targetGuild, activeGuildId } = resolveGuildContext(
    prevState,
    input.guildId || confession.guildId,
  );

  if (!targetGuild.settings.allowReplies) {
    return { ok: false, code: 'DISABLED', error: 'Anonymous replies are currently disabled.', state: prevState };
  }

  const member = prevState.members.find((m) => m.id === input.authorId);
  if (!member) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  const memberStatus = getMemberGuildStatus(member, targetGuild.guildId, activeGuildId);
  if (memberStatus.removedFromServer) {
    return { ok: false, code: 'REMOVED', error: 'Removed members cannot post replies.', state: prevState };
  }
  if (memberStatus.confessionBanned) {
    return { ok: false, code: 'BANNED', error: 'Confession-banned members cannot post replies.', state: prevState };
  }

  const channel = targetGuild.settings.channels.find((c) => c.id === confession.channelId);
  if (channel && !channel.allowReplies) {
    return {
      ok: false,
      code: 'DISABLED',
      error: `Anonymous replies are disabled in ${channel.name}.`,
      state: prevState,
    };
  }

  const cleanImage = input.imageUrl?.trim() || undefined;
  const auditMode = resolveUserAuditMode(targetGuild.settings, member);
  const logOnWeb = shouldLogUserOnWeb(auditMode);

  const filterCheck = checkContentFilters(input.content, targetGuild.settings, Boolean(cleanImage));
  if (!filterCheck.valid) {
    if (filterCheck.blockedHits.length > 0) {
      const updatedMembers = prevState.members.map((m) => {
        if (m.id !== member.id) return m;
        const nextStatus: GuildRestrictionState = {
          ...memberStatus,
          warningCount: memberStatus.warningCount + 1,
        };
        return {
          ...m,
          ...(targetGuild.guildId === activeGuildId ? { warningCount: nextStatus.warningCount } : {}),
          guildRestrictions: {
            ...(m.guildRestrictions || {}),
            [targetGuild.guildId]: nextStatus,
          },
        };
      });
      if (!logOnWeb) {
        return {
          ok: false,
          code: 'BLOCKED_WORD',
          error: filterCheck.error,
          state: {
            ...prevState,
            members: updatedMembers,
          },
        };
      }
      const blockedLog: ModerationLog = {
        id: makeId('log'),
        guildId: targetGuild.guildId,
        action: 'auto_blocked',
        actorId: member.id,
        actorUsername: member.username,
        targetUserId: member.id,
        targetUsername: member.username,
        targetConfessionNumber: confession.number,
        summary: `Auto-blocked reply attempt on Confession #${confession.number} by @${member.username}`,
        details: `Matched blocked terms (${filterCheck.blockedHits.join(', ')}): "${input.content.trim().slice(0, 140)}"`,
        createdAt: nowIso,
      };
      return {
        ok: false,
        code: 'BLOCKED_WORD',
        error: filterCheck.error,
        state: {
          ...prevState,
          members: updatedMembers,
          moderationLogs: [blockedLog, ...prevState.moderationLogs],
        },
      };
    }
    return {
      ok: false,
      code: 'VALIDATION',
      error: filterCheck.error,
      state: prevState,
    };
  }

  const parsedColor = parseCustomEmbedColor(input.customColor) || confession.embedColor;

  const reply: ConfessionReply = {
    id: makeId('rep'),
    guildId: targetGuild.guildId,
    confessionId: confession.id,
    confessionNumber: confession.number,
    content: input.content.trim(),
    imageUrl: cleanImage,
    attachmentName: cleanImage ? input.attachmentName?.trim() || undefined : undefined,
    attachmentContentType: cleanImage ? input.attachmentContentType?.trim() || undefined : undefined,
    embedColor: parsedColor,
    delivery: 'public',
    authorId: logOnWeb ? member.id : AUDIT_EXEMPT_AUTHOR_ID,
    authorUsername: logOnWeb ? member.username : AUDIT_EXEMPT_USERNAME,
    authorDisplayName: logOnWeb ? member.displayName : AUDIT_EXEMPT_DISPLAY_NAME,
    authorAvatarUrl: logOnWeb ? member.avatarUrl : '',
    status: 'published',
    flaggedKeywords: filterCheck.flaggedHits,
    createdAt: nowIso,
    ...(logOnWeb ? {} : { auditExcludedFromWeb: true }),
    source: input.source || 'simulator',
  };

  const updatedConfessions = prevState.confessions.map((c) =>
    c.id === confession.id ? { ...c, repliesCount: c.repliesCount + 1 } : c,
  );

  const flagNote =
    filterCheck.flaggedHits.length > 0
      ? ` (flagged: ${filterCheck.flaggedHits.join(', ')})`
      : '';
  const logDetails = reply.content
    ? `"${reply.content.slice(0, 120)}"${reply.attachmentName ? ` · Attachment: ${reply.attachmentName}` : ''}`
    : `Media attachment (${reply.attachmentName || 'file'})`;
  const nextModerationLogs = logOnWeb
    ? [
        {
          id: makeId('log'),
          guildId: targetGuild.guildId,
          action: 'reply_submitted' as const,
          actorId: member.id,
          actorUsername: member.username,
          targetUserId: member.id,
          targetUsername: member.username,
          targetConfessionNumber: confession.number,
          summary: `Anonymous thread reply added to Confession #${confession.number} by @${member.username}${flagNote}`,
          details: logDetails,
          createdAt: nowIso,
        },
        ...prevState.moderationLogs,
      ]
    : prevState.moderationLogs;

  return {
    ok: true,
    data: reply,
    state: {
      ...prevState,
      confessions: updatedConfessions,
      replies: [reply, ...prevState.replies],
      moderationLogs: nextModerationLogs,
    },
  };
}

export function createPoll(
  prevState: BotState,
  input: {
    guildId?: string;
    channelId: string;
    question: string;
    options?: string[];
    requireExplicitOptions?: boolean;
    imageUrl?: string;
    attachmentName?: string;
    attachmentContentType?: string;
    customColor?: string;
    allowMultiple?: boolean;
    durationSeconds?: number;
    durationLabel?: string;
    voteVisibility?: PollVoteVisibility;
    authorId: string;
    source?: 'discord' | 'simulator';
  },
  nowIso: string = new Date().toISOString(),
): EngineResult<Poll> {
  const { configs, target: targetGuild, activeGuildId } = resolveGuildContext(prevState, input.guildId);
  if (!targetGuild.settings.allowPolls) {
    return { ok: false, code: 'DISABLED', error: 'Anonymous polls are disabled.', state: prevState };
  }
  const member = prevState.members.find((m) => m.id === input.authorId);
  if (!member) {
    return { ok: false, code: 'BANNED', error: 'You are not permitted to create polls.', state: prevState };
  }
  const memberStatus = getMemberGuildStatus(member, targetGuild.guildId, activeGuildId);
  if (memberStatus.removedFromServer || memberStatus.confessionBanned) {
    return { ok: false, code: 'BANNED', error: 'You are not permitted to create polls.', state: prevState };
  }
  const channel = targetGuild.settings.channels.find((c) => c.id === input.channelId);
  if (!channel) {
    return { ok: false, code: 'NOT_FOUND', error: 'Channel not found.', state: prevState };
  }
  const question = input.question.trim();
  const providedOptions = (input.options || []).map((o) => o.trim()).filter((o) => o.length > 0);
  if (input.requireExplicitOptions && providedOptions.length < 2) {
    return { ok: false, code: 'VALIDATION', error: 'Add at least 2 options to submit a poll.', state: prevState };
  }
  const cleanOptions = providedOptions.length === 0 ? ['Yes', 'No'] : providedOptions;
  if (!question) {
    return { ok: false, code: 'VALIDATION', error: 'Poll question cannot be empty.', state: prevState };
  }
  if (cleanOptions.length < 2 || cleanOptions.length > MAX_POLL_OPTIONS) {
    return {
      ok: false,
      code: 'VALIDATION',
      error: `Polls require between 2 and ${MAX_POLL_OPTIONS} options.`,
      state: prevState,
    };
  }

  const rawDuration =
    typeof input.durationSeconds === 'number' && Number.isFinite(input.durationSeconds)
      ? Math.round(input.durationSeconds)
      : DEFAULT_POLL_DURATION_SECONDS;
  const durationSeconds = Math.min(
    MAX_POLL_DURATION_SECONDS,
    Math.max(MIN_POLL_DURATION_SECONDS, rawDuration),
  );
  const durationLabel = input.durationLabel?.trim() || formatDurationLabel(durationSeconds);
  const createdMs = Date.parse(nowIso);
  const endsAt = Number.isNaN(createdMs)
    ? undefined
    : new Date(createdMs + durationSeconds * 1000).toISOString();
  const voteVisibility: PollVoteVisibility =
    input.voteVisibility === 'at_end' ? 'at_end' : 'during';

  const pollNumber = targetGuild.nextPollNumber;
  const basePollId = `poll-${pollNumber}`;
  const uniquePollId = prevState.polls.some((p) => p.id === basePollId) ? makeId(basePollId) : basePollId;
  const parsedColor = parseCustomEmbedColor(input.customColor) || '#5865F2';
  const cleanImage = input.imageUrl?.trim() || undefined;
  const auditMode = resolveUserAuditMode(targetGuild.settings, member);
  const logOnWeb = shouldLogUserOnWeb(auditMode);

  const poll: Poll = {
    id: uniquePollId,
    guildId: targetGuild.guildId,
    number: pollNumber,
    channelId: channel.id,
    channelName: channel.name,
    question,
    imageUrl: cleanImage,
    attachmentName: cleanImage ? input.attachmentName?.trim() || undefined : undefined,
    attachmentContentType: cleanImage ? input.attachmentContentType?.trim() || undefined : undefined,
    embedColor: parsedColor,
    options: cleanOptions.map((label, idx) => ({
      id: `opt-${uniquePollId}-${idx + 1}`,
      label,
      votes: 0,
    })),
    voterRecords: [],
    allowMultiple: Boolean(input.allowMultiple),
    voteVisibility,
    durationSeconds,
    durationLabel,
    endsAt,
    status: 'active',
    authorId: logOnWeb ? member.id : AUDIT_EXEMPT_AUTHOR_ID,
    authorUsername: logOnWeb ? member.username : AUDIT_EXEMPT_USERNAME,
    ...(logOnWeb ? {} : { auditExcludedFromWeb: true }),
    createdAt: nowIso,
    source: input.source || 'simulator',
  };

  const nextModerationLogs = logOnWeb
    ? [
        {
          id: makeId('log'),
          guildId: targetGuild.guildId,
          action: 'poll_created' as const,
          actorId: member.id,
          actorUsername: member.username,
          targetUserId: member.id,
          targetUsername: member.username,
          summary: `Anonymous Poll #${pollNumber} created in ${channel.name} by @${member.username}`,
          details: `${question} · Ends in ${durationLabel} · ${voteVisibility === 'at_end' ? 'Reveal votes at end' : 'Show votes during poll'}`,
          createdAt: nowIso,
        },
        ...prevState.moderationLogs,
      ]
    : prevState.moderationLogs;

  const updatedGuildEntry: GuildConfigEntry = {
    ...targetGuild,
    nextPollNumber: pollNumber + 1,
  };
  const stateWithGuild = commitGuildEntry(prevState, configs, updatedGuildEntry);

  return {
    ok: true,
    data: poll,
    state: {
      ...stateWithGuild,
      polls: [poll, ...prevState.polls],
      moderationLogs: nextModerationLogs,
    },
  };
}

export function votePoll(
  prevState: BotState,
  input: { pollId: string; userId: string; optionId: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<Poll> {
  const poll = prevState.polls.find((p) => p.id === input.pollId);
  if (!poll) {
    return { ok: false, code: 'NOT_FOUND', error: 'Poll not found.', state: prevState };
  }
  const nowMs = Date.parse(nowIso);
  if (isPollExpired(poll, Number.isNaN(nowMs) ? Date.now() : nowMs)) {
    const expiredState =
      poll.status === 'active'
        ? {
            ...prevState,
            polls: prevState.polls.map((p) =>
              p.id === poll.id
                ? { ...p, status: 'closed' as const, closedAt: nowIso, resultsPending: true }
                : p,
            ),
          }
        : prevState;
    return { ok: false, code: 'VALIDATION', error: 'This poll has ended.', state: expiredState };
  }
  const activeGuildId = prevState.activeGuildId || prevState.settings.guildId;
  const pollGuildId = poll.guildId || activeGuildId;
  const member = prevState.members.find((m) => m.id === input.userId);
  if (!member || getMemberGuildStatus(member, pollGuildId, activeGuildId).removedFromServer) {
    return { ok: false, code: 'REMOVED', error: 'Member cannot vote.', state: prevState };
  }
  const targetOption = poll.options.find((o) => o.id === input.optionId);
  if (!targetOption) {
    return { ok: false, code: 'NOT_FOUND', error: 'Poll option not found.', state: prevState };
  }

  const targetGuildSettings = resolveGuildContext(prevState, pollGuildId).target.settings;
  const auditMode = resolveUserAuditMode(targetGuildSettings, member);
  const logOnWeb = shouldLogUserOnWeb(auditMode);

  let nextVoterRecords = [...poll.voterRecords];
  let nextAnonHashes = [...(poll.anonymousVoterHashes || [])];
  let nextOptions = poll.options.map((o) => ({ ...o }));

  if (!logOnWeb) {
    const voterHash = hashAnonymousPollVoter(poll.id, member.id);
    nextVoterRecords = nextVoterRecords.filter((v) => v.userId !== member.id);

    if (!poll.allowMultiple) {
      const existingAnon = nextAnonHashes.find((v) => v.hash === voterHash);
      if (existingAnon) {
        if (existingAnon.optionId === input.optionId) {
          return { ok: true, data: poll, state: prevState };
        }
        nextOptions = nextOptions.map((o) =>
          o.id === existingAnon.optionId ? { ...o, votes: Math.max(0, o.votes - 1) } : o,
        );
        nextAnonHashes = nextAnonHashes.filter((v) => v.hash !== voterHash);
      }
      nextOptions = nextOptions.map((o) => (o.id === input.optionId ? { ...o, votes: o.votes + 1 } : o));
      nextAnonHashes.push({ hash: voterHash, optionId: input.optionId });
    } else {
      const alreadyPicked = nextAnonHashes.find(
        (v) => v.hash === voterHash && v.optionId === input.optionId,
      );
      if (alreadyPicked) {
        nextOptions = nextOptions.map((o) =>
          o.id === input.optionId ? { ...o, votes: Math.max(0, o.votes - 1) } : o,
        );
        nextAnonHashes = nextAnonHashes.filter(
          (v) => !(v.hash === voterHash && v.optionId === input.optionId),
        );
      } else {
        nextOptions = nextOptions.map((o) => (o.id === input.optionId ? { ...o, votes: o.votes + 1 } : o));
        nextAnonHashes.push({ hash: voterHash, optionId: input.optionId });
      }
    }
  } else if (!poll.allowMultiple) {
    const existingVote = nextVoterRecords.find((v) => v.userId === member.id);
    if (existingVote) {
      if (existingVote.optionId === input.optionId) {
        return { ok: true, data: poll, state: prevState };
      }
      nextOptions = nextOptions.map((o) =>
        o.id === existingVote.optionId ? { ...o, votes: Math.max(0, o.votes - 1) } : o,
      );
      nextVoterRecords = nextVoterRecords.filter((v) => v.userId !== member.id);
    }
    nextOptions = nextOptions.map((o) => (o.id === input.optionId ? { ...o, votes: o.votes + 1 } : o));
    nextVoterRecords.push({
      userId: member.id,
      username: member.username,
      optionId: input.optionId,
      votedAt: nowIso,
    });
  } else {
    const alreadyPicked = nextVoterRecords.find(
      (v) => v.userId === member.id && v.optionId === input.optionId,
    );
    if (alreadyPicked) {
      nextOptions = nextOptions.map((o) =>
        o.id === input.optionId ? { ...o, votes: Math.max(0, o.votes - 1) } : o,
      );
      nextVoterRecords = nextVoterRecords.filter(
        (v) => !(v.userId === member.id && v.optionId === input.optionId),
      );
    } else {
      nextOptions = nextOptions.map((o) => (o.id === input.optionId ? { ...o, votes: o.votes + 1 } : o));
      nextVoterRecords.push({
        userId: member.id,
        username: member.username,
        optionId: input.optionId,
        votedAt: nowIso,
      });
    }
  }

  const updatedPoll: Poll = {
    ...poll,
    options: nextOptions,
    voterRecords: nextVoterRecords,
    ...(nextAnonHashes.length > 0 ? { anonymousVoterHashes: nextAnonHashes } : {}),
  };
  if (nextAnonHashes.length === 0 && 'anonymousVoterHashes' in updatedPoll) {
    delete updatedPoll.anonymousVoterHashes;
  }

  return {
    ok: true,
    data: updatedPoll,
    state: {
      ...prevState,
      polls: prevState.polls.map((p) => (p.id === poll.id ? updatedPoll : p)),
    },
  };
}

export function closePoll(
  prevState: BotState,
  input: { pollId: string; actorId: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<Poll> {
  const poll = prevState.polls.find((p) => p.id === input.pollId);
  if (!poll) {
    return { ok: false, code: 'NOT_FOUND', error: 'Poll not found.', state: prevState };
  }
  const closedPoll: Poll = {
    ...poll,
    status: 'closed',
    closedAt: poll.closedAt || nowIso,
    ...(poll.resultsPostedAt ? {} : { resultsPending: true }),
  };
  return {
    ok: true,
    data: closedPoll,
    state: {
      ...prevState,
      polls: prevState.polls.map((p) => (p.id === poll.id ? closedPoll : p)),
    },
  };
}

export function closeExpiredPolls(
  prevState: BotState,
  nowIso: string = new Date().toISOString(),
): { state: BotState; closedPolls: Poll[] } {
  const parsedNow = Date.parse(nowIso);
  const nowMs = Number.isNaN(parsedNow) ? Date.now() : parsedNow;
  const closedPolls: Poll[] = [];
  let changed = false;

  const updatedPolls = prevState.polls.map((poll) => {
    if (poll.status === 'active' && isPollExpired(poll, nowMs)) {
      changed = true;
      const closed: Poll = {
        ...poll,
        status: 'closed',
        closedAt: nowIso,
        ...(poll.resultsPostedAt ? {} : { resultsPending: true }),
      };
      closedPolls.push(closed);
      return closed;
    }
    return poll;
  });

  if (!changed) {
    return { state: prevState, closedPolls: [] };
  }

  return {
    state: {
      ...prevState,
      polls: updatedPolls,
    },
    closedPolls,
  };
}

export function fileReport(
  prevState: BotState,
  input: { guildId?: string; confessionId: string; reporterId: string; reason: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<Report> {
  const confession = prevState.confessions.find((c) => c.id === input.confessionId);
  if (!confession) {
    return { ok: false, code: 'NOT_FOUND', error: 'Confession not found.', state: prevState };
  }
  const activeGuildId = prevState.activeGuildId || prevState.settings.guildId;
  const targetGuildId = input.guildId || confession.guildId || activeGuildId;
  const reporter = prevState.members.find((m) => m.id === input.reporterId);
  if (!reporter || getMemberGuildStatus(reporter, targetGuildId, activeGuildId).removedFromServer) {
    return { ok: false, code: 'NOT_FOUND', error: 'Reporting member not found.', state: prevState };
  }
  const reason = input.reason.trim();
  if (!reason) {
    return { ok: false, code: 'VALIDATION', error: 'Please provide a reason for the report.', state: prevState };
  }

  const report: Report = {
    id: makeId('repcase'),
    guildId: targetGuildId,
    confessionId: confession.id,
    confessionNumber: confession.number,
    reporterId: reporter.id,
    reporterUsername: reporter.username,
    reason,
    status: 'open',
    createdAt: nowIso,
  };

  const isAuthorHiddenOnWeb =
    Boolean(confession.auditExcludedFromWeb) || confession.authorId === AUDIT_EXEMPT_AUTHOR_ID;

  const logEntry: ModerationLog = {
    id: makeId('log'),
    guildId: targetGuildId,
    action: 'report_filed',
    actorId: reporter.id,
    actorUsername: reporter.username,
    ...(isAuthorHiddenOnWeb
      ? {}
      : {
          targetUserId: confession.authorId,
          targetUsername: confession.authorUsername,
        }),
    targetConfessionNumber: confession.number,
    summary: isAuthorHiddenOnWeb
      ? `Report filed against Confession #${confession.number}`
      : `Report filed against Confession #${confession.number} (author: @${confession.authorUsername})`,
    details: reason,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: report,
    state: {
      ...prevState,
      reports: [report, ...prevState.reports],
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

export function resolveReport(
  prevState: BotState,
  input: {
    reportId: string;
    action: 'dismiss' | 'delete_confession' | 'ban_author' | 'remove_member';
    adminId: string;
  },
  nowIso: string = new Date().toISOString(),
): EngineResult<Report> {
  const report = prevState.reports.find((r) => r.id === input.reportId);
  if (!report) {
    return { ok: false, code: 'NOT_FOUND', error: 'Report not found.', state: prevState };
  }
  const targetGuildId =
    report.guildId || prevState.activeGuildId || prevState.settings.guildId;
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';

  let nextState = prevState;
  if (input.action === 'delete_confession') {
    nextState = deleteConfession(
      nextState,
      { confessionId: report.confessionId, adminId: input.adminId, reason: `Resolved report: ${report.reason}` },
      nowIso,
    ).state;
  } else if (input.action === 'ban_author' || input.action === 'remove_member') {
    const targetConf = nextState.confessions.find((c) => c.id === report.confessionId);
    nextState = deleteConfession(
      nextState,
      { confessionId: report.confessionId, adminId: input.adminId, reason: `Removed via report: ${report.reason}` },
      nowIso,
    ).state;
    if (targetConf) {
      if (input.action === 'ban_author') {
        nextState = banMemberFromConfessions(
          nextState,
          {
            guildId: targetConf.guildId || targetGuildId,
            targetUserId: targetConf.authorId,
            adminId: input.adminId,
            reason: report.reason,
            confession: {
              number: targetConf.number,
              content: targetConf.content || '[Media confession]',
              discordChannelId: targetConf.discordChannelId,
              discordMessageId: targetConf.discordMessageId,
            },
          },
          nowIso,
        ).state;
      } else {
        nextState = removeMemberFromServer(
          nextState,
          {
            guildId: targetConf.guildId || targetGuildId,
            targetUserId: targetConf.authorId,
            adminId: input.adminId,
            reason: report.reason,
          },
          nowIso,
        ).state;
      }
    }
  }

  const nextStatus = input.action === 'dismiss' ? 'dismissed' : 'resolved';
  const updatedReport: Report = {
    ...report,
    status: nextStatus,
    resolvedBy: adminName,
    resolutionAction: input.action,
    resolvedAt: nowIso,
  };

  const logEntry: ModerationLog = {
    id: makeId('log'),
    guildId: targetGuildId,
    action: 'report_resolved',
    actorId: input.adminId,
    actorUsername: adminName,
    targetConfessionNumber: report.confessionNumber,
    summary: `Report on Confession #${report.confessionNumber} ${nextStatus} (${input.action.replace('_', ' ')})`,
    details: report.reason,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: updatedReport,
    state: {
      ...nextState,
      reports: nextState.reports.map((r) => (r.id === report.id ? updatedReport : r)),
      moderationLogs: [logEntry, ...nextState.moderationLogs],
    },
  };
}

export function banMemberFromConfessions(
  prevState: BotState,
  input: {
    guildId?: string;
    targetUserId: string;
    adminId: string;
    reason?: string;
    confession?: {
      number: number;
      content: string;
      discordChannelId?: string;
      discordMessageId?: string;
    };
  },
  nowIso: string = new Date().toISOString(),
): EngineResult<GuildMember> {
  const target = prevState.members.find((m) => m.id === input.targetUserId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  const activeGuildId = prevState.activeGuildId || prevState.settings.guildId;
  const targetGuildId = input.guildId || activeGuildId;
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';
  const reason = input.reason?.trim() || 'Banned from submitting confessions by moderator';
  const prevStatus = getMemberGuildStatus(target, targetGuildId, activeGuildId);

  const trimmedConfContent = input.confession?.content?.trim();
  const storedConfContent = input.confession
    ? trimmedConfContent
      ? trimmedConfContent.slice(0, 300)
      : '[Media confession]'
    : undefined;

  const nextRestriction: GuildRestrictionState = {
    ...prevStatus,
    confessionBanned: true,
    banReason: reason,
    bannedAt: nowIso,
    bannedConfessionNumber: input.confession?.number,
    bannedConfessionContent: storedConfContent,
    bannedConfessionChannelId: input.confession?.discordChannelId,
    bannedConfessionMessageId: input.confession?.discordMessageId,
    warningCount: prevStatus.warningCount + 1,
  };

  const updatedMember: GuildMember = {
    ...target,
    ...(targetGuildId === activeGuildId
      ? {
          confessionBanned: true,
          banReason: reason,
          bannedAt: nowIso,
          bannedConfessionNumber: nextRestriction.bannedConfessionNumber,
          bannedConfessionContent: nextRestriction.bannedConfessionContent,
          bannedConfessionChannelId: nextRestriction.bannedConfessionChannelId,
          bannedConfessionMessageId: nextRestriction.bannedConfessionMessageId,
          warningCount: nextRestriction.warningCount,
        }
      : {}),
    guildRestrictions: {
      ...(target.guildRestrictions || {}),
      [targetGuildId]: nextRestriction,
    },
  };

  const logEntry: ModerationLog = {
    id: makeId('log'),
    guildId: targetGuildId,
    action: 'confess_banned',
    actorId: input.adminId,
    actorUsername: adminName,
    targetUserId: target.id,
    targetUsername: target.username,
    ...(input.confession ? { targetConfessionNumber: input.confession.number } : {}),
    summary: input.confession
      ? `Banned @${target.username} from confessions (Confession #${input.confession.number})`
      : `Banned @${target.username} from confessions`,
    details: reason,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: updatedMember,
    state: {
      ...prevState,
      members: prevState.members.map((m) => (m.id === target.id ? updatedMember : m)),
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

export function unbanMemberFromConfessions(
  prevState: BotState,
  input: { guildId?: string; targetUserId: string; adminId: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<GuildMember> {
  const target = prevState.members.find((m) => m.id === input.targetUserId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  const activeGuildId = prevState.activeGuildId || prevState.settings.guildId;
  const targetGuildId = input.guildId || activeGuildId;
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';
  const prevStatus = getMemberGuildStatus(target, targetGuildId, activeGuildId);

  const nextRestriction: GuildRestrictionState = {
    ...prevStatus,
    confessionBanned: false,
    banReason: undefined,
    bannedAt: undefined,
    bannedConfessionNumber: undefined,
    bannedConfessionContent: undefined,
    bannedConfessionChannelId: undefined,
    bannedConfessionMessageId: undefined,
  };

  const updatedMember: GuildMember = {
    ...target,
    ...(targetGuildId === activeGuildId
      ? {
          confessionBanned: false,
          banReason: undefined,
          bannedAt: undefined,
          bannedConfessionNumber: undefined,
          bannedConfessionContent: undefined,
          bannedConfessionChannelId: undefined,
          bannedConfessionMessageId: undefined,
        }
      : {}),
    guildRestrictions: {
      ...(target.guildRestrictions || {}),
      [targetGuildId]: nextRestriction,
    },
  };

  const logEntry: ModerationLog = {
    id: makeId('log'),
    guildId: targetGuildId,
    action: 'confess_unbanned',
    actorId: input.adminId,
    actorUsername: adminName,
    targetUserId: target.id,
    targetUsername: target.username,
    summary: `Unbanned @${target.username} from confessions`,
    details: `Restored confession permissions by @${adminName}`,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: updatedMember,
    state: {
      ...prevState,
      members: prevState.members.map((m) => (m.id === target.id ? updatedMember : m)),
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

export function removeMemberFromServer(
  prevState: BotState,
  input: { guildId?: string; targetUserId: string; adminId: string; reason?: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<GuildMember> {
  const target = prevState.members.find((m) => m.id === input.targetUserId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  if (target.role === 'admin') {
    return { ok: false, code: 'VALIDATION', error: 'Cannot remove a server administrator.', state: prevState };
  }
  const activeGuildId = prevState.activeGuildId || prevState.settings.guildId;
  const targetGuildId = input.guildId || activeGuildId;
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';
  const reason = input.reason?.trim() || 'Removed from server for inappropriate confessions';
  const prevStatus = getMemberGuildStatus(target, targetGuildId, activeGuildId);

  const nextRestriction: GuildRestrictionState = {
    ...prevStatus,
    confessionBanned: true,
    removedFromServer: true,
    banReason: reason,
    bannedAt: prevStatus.bannedAt || nowIso,
    removedReason: reason,
    removedAt: nowIso,
  };

  const updatedMember: GuildMember = {
    ...target,
    ...(targetGuildId === activeGuildId
      ? {
          confessionBanned: true,
          removedFromServer: true,
          banReason: reason,
          bannedAt: nextRestriction.bannedAt,
          removedReason: reason,
          removedAt: nowIso,
        }
      : {}),
    guildRestrictions: {
      ...(target.guildRestrictions || {}),
      [targetGuildId]: nextRestriction,
    },
  };

  const updatedConfessions = prevState.confessions.map((c) =>
    c.authorId === target.id && c.guildId === targetGuildId && c.status === 'pending'
      ? { ...c, status: 'rejected' as const, reviewedBy: adminName, reviewedAt: nowIso, reviewNote: reason }
      : c,
  );

  const logEntry: ModerationLog = {
    id: makeId('log'),
    guildId: targetGuildId,
    action: 'member_removed',
    actorId: input.adminId,
    actorUsername: adminName,
    targetUserId: target.id,
    targetUsername: target.username,
    summary: `Removed @${target.username} from server`,
    details: reason,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: updatedMember,
    state: {
      ...prevState,
      members: prevState.members.map((m) => (m.id === target.id ? updatedMember : m)),
      confessions: updatedConfessions,
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

export function restoreMemberToServer(
  prevState: BotState,
  input: { guildId?: string; targetUserId: string; adminId: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<GuildMember> {
  const target = prevState.members.find((m) => m.id === input.targetUserId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  const activeGuildId = prevState.activeGuildId || prevState.settings.guildId;
  const targetGuildId = input.guildId || activeGuildId;
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';
  const prevStatus = getMemberGuildStatus(target, targetGuildId, activeGuildId);

  const nextRestriction: GuildRestrictionState = {
    ...prevStatus,
    removedFromServer: false,
    confessionBanned: false,
    removedReason: undefined,
    removedAt: undefined,
    banReason: undefined,
    bannedAt: undefined,
  };

  const updatedMember: GuildMember = {
    ...target,
    ...(targetGuildId === activeGuildId
      ? {
          removedFromServer: false,
          confessionBanned: false,
          removedReason: undefined,
          removedAt: undefined,
          banReason: undefined,
          bannedAt: undefined,
        }
      : {}),
    guildRestrictions: {
      ...(target.guildRestrictions || {}),
      [targetGuildId]: nextRestriction,
    },
  };

  const logEntry: ModerationLog = {
    id: makeId('log'),
    guildId: targetGuildId,
    action: 'member_restored',
    actorId: input.adminId,
    actorUsername: adminName,
    targetUserId: target.id,
    targetUsername: target.username,
    summary: `Restored @${target.username} server access`,
    details: `Restored by @${adminName}`,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: updatedMember,
    state: {
      ...prevState,
      members: prevState.members.map((m) => (m.id === target.id ? updatedMember : m)),
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

export function updateSettings(
  prevState: BotState,
  partial: Partial<BotSettings>,
  adminId: string,
  nowIso: string = new Date().toISOString(),
  guildId?: string,
): EngineResult<BotSettings> {
  const { configs, target: targetGuild } = resolveGuildContext(
    prevState,
    guildId || partial.guildId,
    partial.guildName,
  );
  const sanitizedRules =
    partial.auditLogRules !== undefined
      ? sanitizeAuditLogRules(partial.auditLogRules, nowIso)
      : targetGuild.settings.auditLogRules;

  const sanitizedPrompts =
    partial.scheduledPrompts !== undefined
      ? sanitizeScheduledPromptSettings(
          partial.scheduledPrompts,
          targetGuild.settings.scheduledPrompts,
          nowIso,
        )
      : targetGuild.settings.scheduledPrompts;

  const nextSettings: BotSettings = {
    ...targetGuild.settings,
    ...partial,
    guildId: targetGuild.guildId,
    channels:
      partial.channels && partial.channels.length > 0
        ? partial.channels
        : targetGuild.settings.channels,
    ...(sanitizedRules !== undefined ? { auditLogRules: sanitizedRules } : {}),
    ...(sanitizedPrompts !== undefined ? { scheduledPrompts: sanitizedPrompts } : {}),
  };

  const admin = prevState.members.find((m) => m.id === adminId);
  const adminName = admin?.username || 'admin';

  const logEntry: ModerationLog = {
    id: makeId('log'),
    guildId: targetGuild.guildId,
    action: 'settings_updated',
    actorId: adminId,
    actorUsername: adminName,
    summary: `Server configuration updated by @${adminName}`,
    details: `Review mode: ${nextSettings.reviewMode ? 'On' : 'Off'} · Channels: ${nextSettings.channels.length} · Cooldown: ${nextSettings.cooldownSeconds}s`,
    createdAt: nowIso,
  };

  const updatedGuildEntry: GuildConfigEntry = {
    ...targetGuild,
    guildName: nextSettings.guildName,
    settings: nextSettings,
  };
  const nextState = commitGuildEntry(prevState, configs, updatedGuildEntry);

  return {
    ok: true,
    data: nextSettings,
    state: {
      ...nextState,
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

export function setNextConfessionNumber(
  prevState: BotState,
  nextNumber: number,
  adminId: string,
  nowIso: string = new Date().toISOString(),
  guildId?: string,
): EngineResult<number> {
  const cleanNum = Math.floor(Number(nextNumber));
  if (!Number.isFinite(cleanNum) || cleanNum < 1) {
    return {
      ok: false,
      code: 'VALIDATION',
      error: 'Starting confession number must be a positive whole number (1 or greater).',
      state: prevState,
    };
  }

  const { configs, target: targetGuild } = resolveGuildContext(prevState, guildId);
  const admin = prevState.members.find((m) => m.id === adminId);
  const adminName = admin?.username || 'admin';

  const logEntry: ModerationLog = {
    id: makeId('log'),
    guildId: targetGuild.guildId,
    action: 'settings_updated',
    actorId: adminId,
    actorUsername: adminName,
    summary: `Next confession number set to #${cleanNum} by @${adminName}`,
    details: `Confession counter changed from #${targetGuild.nextConfessionNumber} to #${cleanNum}`,
    createdAt: nowIso,
  };

  const updatedGuildEntry: GuildConfigEntry = {
    ...targetGuild,
    nextConfessionNumber: cleanNum,
  };
  const nextState = commitGuildEntry(prevState, configs, updatedGuildEntry);

  return {
    ok: true,
    data: cleanNum,
    state: {
      ...nextState,
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

export const MIN_PROMPT_INTERVAL_MINUTES = 15;
export const MAX_PROMPT_INTERVAL_MINUTES = 10_080; // 7 days
export const DEFAULT_PROMPT_INTERVAL_MINUTES = 60; // hourly
export const VALID_PROMPT_SPICE_LEVELS: ReadonlySet<PromptSpiceLevel> = new Set([
  'mixed',
  'normal',
  'pg13',
  'nsfw',
]);

export function sanitizeScheduledPromptSettings(
  raw: Partial<ScheduledPromptSettings> | undefined,
  previous?: ScheduledPromptSettings,
  nowIso: string = new Date().toISOString(),
): ScheduledPromptSettings {
  const enabled = typeof raw?.enabled === 'boolean' ? raw.enabled : Boolean(previous?.enabled);
  const rawInterval = Number(raw?.intervalMinutes ?? previous?.intervalMinutes ?? DEFAULT_PROMPT_INTERVAL_MINUTES);
  const intervalMinutes = Number.isFinite(rawInterval)
    ? Math.max(MIN_PROMPT_INTERVAL_MINUTES, Math.min(MAX_PROMPT_INTERVAL_MINUTES, Math.round(rawInterval)))
    : DEFAULT_PROMPT_INTERVAL_MINUTES;
  const rawSpice = raw?.spiceLevel ?? previous?.spiceLevel ?? 'mixed';
  const spiceLevel: PromptSpiceLevel = VALID_PROMPT_SPICE_LEVELS.has(rawSpice) ? rawSpice : 'mixed';
  const channelId =
    raw && 'channelId' in raw
      ? raw.channelId?.trim() || undefined
      : previous?.channelId;
  const channelName =
    raw && 'channelName' in raw
      ? raw.channelName?.trim() || undefined
      : previous?.channelName;
  const lastPostedAt = raw?.lastPostedAt ?? previous?.lastPostedAt;
  const lastError =
    raw && 'lastError' in raw
      ? raw.lastError
      : enabled
        ? previous?.lastError
        : undefined;

  const nowMs = Date.parse(nowIso) || Date.now();
  const intervalChanged =
    previous !== undefined && previous.intervalMinutes !== intervalMinutes;
  const justEnabled = Boolean(enabled) && !previous?.enabled;

  let nextPostAt: string | undefined;
  if (enabled) {
    if (raw?.nextPostAt && !intervalChanged && !justEnabled) {
      nextPostAt = raw.nextPostAt;
    } else if (!justEnabled && !intervalChanged && previous?.nextPostAt) {
      nextPostAt = previous.nextPostAt;
    } else if (lastPostedAt) {
      const baseMs = Date.parse(lastPostedAt);
      if (!Number.isNaN(baseMs)) {
        const candidateMs = baseMs + intervalMinutes * 60_000;
        nextPostAt = new Date(Math.max(candidateMs, nowMs)).toISOString();
      } else {
        nextPostAt = new Date(nowMs + intervalMinutes * 60_000).toISOString();
      }
    } else {
      nextPostAt = new Date(nowMs + intervalMinutes * 60_000).toISOString();
    }
  } else {
    nextPostAt = undefined;
  }

  return {
    enabled,
    intervalMinutes,
    ...(channelId ? { channelId } : {}),
    ...(channelName ? { channelName } : {}),
    spiceLevel,
    ...(lastPostedAt ? { lastPostedAt } : {}),
    ...(nextPostAt ? { nextPostAt } : {}),
    ...(lastError ? { lastError } : {}),
  };
}

export function isScheduledPromptDue(
  settings: ScheduledPromptSettings | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!settings || !settings.enabled) return false;
  if (!settings.nextPostAt) return true;
  const nextMs = Date.parse(settings.nextPostAt);
  if (Number.isNaN(nextMs)) return true;
  return nextMs <= nowMs;
}

export function recordPostedPrompt(
  prevState: BotState,
  input: {
    id?: string;
    guildId: string;
    question: string;
    spiceTag: 'normal' | 'pg13' | 'nsfw';
    channelId: string;
    channelName: string;
    discordChannelId?: string;
    discordMessageId?: string;
    discordThreadId?: string;
    model: string;
  },
  nowIso: string = new Date().toISOString(),
): { state: BotState; prompt: PostedPromptRecord } {
  const { configs, target: targetGuild } = resolveGuildContext(prevState, input.guildId);
  const number = Math.max(1, targetGuild.nextPromptNumber ?? 1);
  const prompt: PostedPromptRecord = {
    id: input.id?.trim() || makeId('prompt'),
    guildId: targetGuild.guildId,
    number,
    question: input.question.trim(),
    spiceTag: input.spiceTag,
    channelId: input.channelId,
    channelName: input.channelName,
    ...(input.discordChannelId ? { discordChannelId: input.discordChannelId } : {}),
    ...(input.discordMessageId ? { discordMessageId: input.discordMessageId } : {}),
    ...(input.discordThreadId ? { discordThreadId: input.discordThreadId } : {}),
    repliesCount: 0,
    createdAt: nowIso,
    model: input.model,
  };

  const prevPromptCfg = targetGuild.settings.scheduledPrompts;
  const intervalMinutes = prevPromptCfg?.intervalMinutes ?? DEFAULT_PROMPT_INTERVAL_MINUTES;
  const nowMs = Date.parse(nowIso) || Date.now();
  const nextPromptCfg: ScheduledPromptSettings = {
    enabled: prevPromptCfg?.enabled ?? false,
    intervalMinutes,
    ...(prevPromptCfg?.channelId ? { channelId: prevPromptCfg.channelId } : {}),
    ...(prevPromptCfg?.channelName ? { channelName: prevPromptCfg.channelName } : {}),
    spiceLevel: prevPromptCfg?.spiceLevel ?? 'mixed',
    lastPostedAt: nowIso,
    ...(prevPromptCfg?.enabled
      ? { nextPostAt: new Date(nowMs + intervalMinutes * 60_000).toISOString() }
      : {}),
  };

  const updatedGuildEntry: GuildConfigEntry = {
    ...targetGuild,
    nextPromptNumber: number + 1,
    settings: {
      ...targetGuild.settings,
      scheduledPrompts: nextPromptCfg,
    },
  };

  const nextState = commitGuildEntry(prevState, configs, updatedGuildEntry);

  const existingPrompts = nextState.postedPrompts || [];
  const otherGuildPrompts = existingPrompts.filter((p) => p.guildId !== targetGuild.guildId);
  const sameGuildPrompts = existingPrompts.filter((p) => p.guildId === targetGuild.guildId);
  const cappedPrompts = [prompt, ...sameGuildPrompts.slice(0, 149), ...otherGuildPrompts];

  const logEntry: ModerationLog = {
    id: makeId('log'),
    guildId: targetGuild.guildId,
    action: 'prompt_posted',
    actorId: 'system',
    actorUsername: 'scheduled-prompt',
    summary: `Posted scheduled question #${prompt.number} (${prompt.spiceTag.toUpperCase()}) in ${prompt.channelName}`,
    details: prompt.question.slice(0, 180),
    createdAt: nowIso,
  };

  return {
    prompt,
    state: {
      ...nextState,
      postedPrompts: cappedPrompts,
      moderationLogs: [logEntry, ...nextState.moderationLogs],
    },
  };
}

export function recordPromptError(
  prevState: BotState,
  guildId: string,
  errorMessage: string,
  nowIso: string = new Date().toISOString(),
  backoffMinutes = 5,
): BotState {
  const { configs, target: targetGuild } = resolveGuildContext(prevState, guildId);
  const prevPromptCfg = targetGuild.settings.scheduledPrompts;
  if (!prevPromptCfg) return prevState;
  const nowMs = Date.parse(nowIso) || Date.now();
  const nextPromptCfg: ScheduledPromptSettings = {
    ...prevPromptCfg,
    lastError: errorMessage.slice(0, 260),
    ...(prevPromptCfg.enabled
      ? { nextPostAt: new Date(nowMs + backoffMinutes * 60_000).toISOString() }
      : {}),
  };
  return commitGuildEntry(prevState, configs, {
    ...targetGuild,
    settings: {
      ...targetGuild.settings,
      scheduledPrompts: nextPromptCfg,
    },
  });
}

export function updatePromptDiscordMeta(
  prevState: BotState,
  promptId: string,
  meta: { discordChannelId?: string; discordMessageId?: string; discordThreadId?: string },
): BotState {
  const prompts = prevState.postedPrompts || [];
  let changed = false;
  const updated = prompts.map((p) => {
    if (p.id !== promptId) return p;
    changed = true;
    return {
      ...p,
      ...(meta.discordChannelId ? { discordChannelId: meta.discordChannelId } : {}),
      ...(meta.discordMessageId ? { discordMessageId: meta.discordMessageId } : {}),
      ...(meta.discordThreadId ? { discordThreadId: meta.discordThreadId } : {}),
    };
  });
  return changed ? { ...prevState, postedPrompts: updated } : prevState;
}

export function submitPromptReply(
  prevState: BotState,
  input: {
    guildId?: string;
    promptId: string;
    authorId: string;
    content: string;
    imageUrl?: string;
    attachmentName?: string;
    attachmentContentType?: string;
    customColor?: string;
    source?: 'discord' | 'simulator';
  },
  nowIso: string = new Date().toISOString(),
): EngineResult<{ reply: ConfessionReply; prompt: PostedPromptRecord }> {
  const prompt = (prevState.postedPrompts || []).find((p) => p.id === input.promptId);
  if (!prompt) {
    return { ok: false, code: 'NOT_FOUND', error: 'Question prompt not found.', state: prevState };
  }
  const { target: targetGuild, activeGuildId } = resolveGuildContext(
    prevState,
    input.guildId || prompt.guildId,
  );
  if (!targetGuild.settings.allowReplies) {
    return { ok: false, code: 'DISABLED', error: 'Anonymous replies are currently disabled.', state: prevState };
  }

  const member = prevState.members.find((m) => m.id === input.authorId);
  if (!member) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  const memberStatus = getMemberGuildStatus(member, targetGuild.guildId, activeGuildId);
  if (memberStatus.removedFromServer) {
    return { ok: false, code: 'REMOVED', error: 'Removed members cannot post replies.', state: prevState };
  }
  if (memberStatus.confessionBanned) {
    return { ok: false, code: 'BANNED', error: 'Confession-banned members cannot post replies.', state: prevState };
  }

  const cleanImage = input.imageUrl?.trim() || undefined;
  const auditMode = resolveUserAuditMode(targetGuild.settings, member);
  const logOnWeb = shouldLogUserOnWeb(auditMode);

  const filterCheck = checkContentFilters(input.content, targetGuild.settings, Boolean(cleanImage));
  if (!filterCheck.valid) {
    if (filterCheck.blockedHits.length > 0) {
      const updatedMembers = prevState.members.map((m) => {
        if (m.id !== member.id) return m;
        const nextStatus: GuildRestrictionState = {
          ...memberStatus,
          warningCount: memberStatus.warningCount + 1,
        };
        return {
          ...m,
          ...(targetGuild.guildId === activeGuildId ? { warningCount: nextStatus.warningCount } : {}),
          guildRestrictions: {
            ...(m.guildRestrictions || {}),
            [targetGuild.guildId]: nextStatus,
          },
        };
      });
      if (!logOnWeb) {
        return {
          ok: false,
          code: 'BLOCKED_WORD',
          error: filterCheck.error,
          state: { ...prevState, members: updatedMembers },
        };
      }
      const blockedLog: ModerationLog = {
        id: makeId('log'),
        guildId: targetGuild.guildId,
        action: 'auto_blocked',
        actorId: member.id,
        actorUsername: member.username,
        targetUserId: member.id,
        targetUsername: member.username,
        summary: `Auto-blocked reply attempt on Question #${prompt.number} by @${member.username}`,
        details: `Matched blocked terms (${filterCheck.blockedHits.join(', ')}): "${input.content.trim().slice(0, 140)}"`,
        createdAt: nowIso,
      };
      return {
        ok: false,
        code: 'BLOCKED_WORD',
        error: filterCheck.error,
        state: {
          ...prevState,
          members: updatedMembers,
          moderationLogs: [blockedLog, ...prevState.moderationLogs],
        },
      };
    }
    return { ok: false, code: 'VALIDATION', error: filterCheck.error, state: prevState };
  }

  const parsedColor =
    parseCustomEmbedColor(input.customColor) ||
    (prompt.spiceTag === 'nsfw' ? '#E11D48' : prompt.spiceTag === 'pg13' ? '#EC4899' : '#5865F2');

  const reply: ConfessionReply = {
    id: makeId('prep'),
    guildId: targetGuild.guildId,
    confessionId: prompt.id,
    confessionNumber: prompt.number,
    content: input.content.trim(),
    imageUrl: cleanImage,
    attachmentName: cleanImage ? input.attachmentName?.trim() || undefined : undefined,
    attachmentContentType: cleanImage ? input.attachmentContentType?.trim() || undefined : undefined,
    embedColor: parsedColor,
    delivery: 'public',
    authorId: logOnWeb ? member.id : AUDIT_EXEMPT_AUTHOR_ID,
    authorUsername: logOnWeb ? member.username : AUDIT_EXEMPT_USERNAME,
    authorDisplayName: logOnWeb ? member.displayName : AUDIT_EXEMPT_DISPLAY_NAME,
    authorAvatarUrl: logOnWeb ? member.avatarUrl : '',
    status: 'published',
    flaggedKeywords: filterCheck.flaggedHits,
    createdAt: nowIso,
    ...(logOnWeb ? {} : { auditExcludedFromWeb: true }),
    source: input.source || 'discord',
  };

  const updatedPrompt: PostedPromptRecord = {
    ...prompt,
    repliesCount: prompt.repliesCount + 1,
  };
  const updatedPrompts = (prevState.postedPrompts || []).map((p) =>
    p.id === prompt.id ? updatedPrompt : p,
  );

  const flagNote =
    filterCheck.flaggedHits.length > 0
      ? ` (flagged: ${filterCheck.flaggedHits.join(', ')})`
      : '';
  const logDetails = reply.content
    ? `"${reply.content.slice(0, 120)}"${reply.attachmentName ? ` · Attachment: ${reply.attachmentName}` : ''}`
    : `Media attachment (${reply.attachmentName || 'file'})`;
  const nextModerationLogs = logOnWeb
    ? [
        {
          id: makeId('log'),
          guildId: targetGuild.guildId,
          action: 'reply_submitted' as const,
          actorId: member.id,
          actorUsername: member.username,
          targetUserId: member.id,
          targetUsername: member.username,
          summary: `Anonymous reply posted on Question #${prompt.number} by @${member.username}${flagNote}`,
          details: logDetails,
          createdAt: nowIso,
        },
        ...prevState.moderationLogs,
      ]
    : prevState.moderationLogs;

  return {
    ok: true,
    data: { reply, prompt: updatedPrompt },
    state: {
      ...prevState,
      postedPrompts: updatedPrompts,
      replies: [reply, ...prevState.replies],
      moderationLogs: nextModerationLogs,
    },
  };
}
