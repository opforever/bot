import { applyPresetGuildDefaults, getNormalizedGuildConfigs } from './engine';
import {
  DEFAULT_TEST_GUILD_ID,
  ROBLOXISTAN_GUILD_ID,
  createInitialSeedState,
} from './seed';
import type {
  BotState,
  Confession,
  ConfessionReply,
  GuildConfigEntry,
  GuildMember,
  ModerationLog,
  Poll,
  Report,
} from './types';

export const SUPABASE_TABLES = [
  'veilguard_state',
  'veilguard_guilds',
  'veilguard_members',
  'veilguard_confessions',
  'veilguard_replies',
  'veilguard_polls',
  'veilguard_reports',
  'veilguard_moderation_logs',
] as const;

export type SupabaseTableName = (typeof SUPABASE_TABLES)[number];

export interface SupabaseConfig {
  url: string;
  serviceRoleKey: string;
  stateId: string;
}

export type FetchLike = typeof globalThis.fetch;

export interface SupabaseSchemaCheckResult {
  ok: boolean;
  missingTables: string[];
  error?: string;
}

export interface SupabaseStoreOptions extends SupabaseConfig {
  fetchImpl?: FetchLike;
}

function stripOuterQuotes(value?: string): string {
  const trimmed = value?.trim() || '';
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function getSupabaseConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): SupabaseConfig | null {
  const rawUrl = stripOuterQuotes(env.SUPABASE_URL);
  const rawKey = stripOuterQuotes(env.SUPABASE_SERVICE_ROLE_KEY);
  if (!rawUrl || !rawKey) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('SUPABASE_URL is not a valid URL.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('SUPABASE_URL must use https:// (or http:// for local Supabase CLI).');
  }

  const cleanPathname = parsed.pathname.replace(/\/+$/, '').replace(/\/rest\/v1$/i, '');

  return {
    url: parsed.origin + cleanPathname,
    serviceRoleKey: rawKey,
    stateId: stripOuterQuotes(env.SUPABASE_STATE_ID) || 'default',
  };
}

export function migratePersistedState(parsed: BotState): { state: BotState; migrated: boolean } {
  const defaults = createInitialSeedState();

  const legacyFooters = new Set([
    'Anonymous in public · Staff audit logs enabled',
    'Use /confess to post anonymously · /report to alert staff',
  ]);
  const legacyFlagDefaults = ['doxx', 'leak', 'hate', 'raid', 'harass'];
  const legacyBlockDefaults = ['discord.gg/scam', 'free-nitro-claim', 'slur_placeholder'];
  const isLegacyFlag =
    Array.isArray(parsed.settings?.autoFlagKeywords) &&
    JSON.stringify(parsed.settings.autoFlagKeywords) === JSON.stringify(legacyFlagDefaults);
  const isLegacyBlock =
    Array.isArray(parsed.settings?.autoBlockKeywords) &&
    JSON.stringify(parsed.settings.autoBlockKeywords) === JSON.stringify(legacyBlockDefaults);

  const mergedSettings = {
    ...defaults.settings,
    ...parsed.settings,
    autoFlagKeywords: isLegacyFlag ? [] : (parsed.settings?.autoFlagKeywords ?? []),
    autoBlockKeywords: isLegacyBlock ? [] : (parsed.settings?.autoBlockKeywords ?? []),
    footerText: legacyFooters.has(parsed.settings?.footerText)
      ? ''
      : (parsed.settings?.footerText ?? defaults.settings.footerText),
  };
  const activeGuildId =
    parsed.activeGuildId || mergedSettings.guildId || defaults.settings.guildId;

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

  const migratedConfessions = (parsed.confessions || [])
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

  const hadRobloxistan = (parsed.guildConfigs || []).some((g) => g.guildId === ROBLOXISTAN_GUILD_ID);
  if (!migratedConfigs.some((g) => g.guildId === ROBLOXISTAN_GUILD_ID)) {
    const robloxistanSeedCfg = defaults.guildConfigs?.find(
      (g) => g.guildId === ROBLOXISTAN_GUILD_ID,
    );
    if (robloxistanSeedCfg) {
      migratedConfigs = [...migratedConfigs, robloxistanSeedCfg];
    }
  }

  let presetUpgraded = false;
  migratedConfigs = migratedConfigs.map((cfg) => {
    const next = applyPresetGuildDefaults(cfg);
    if (next !== cfg) presetUpgraded = true;
    return next;
  });

  const activeConfig =
    migratedConfigs.find((g) => g.guildId === activeGuildId) || migratedConfigs[0];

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

  const state: BotState = {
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

  return {
    state,
    migrated: !hadRobloxistan || presetUpgraded,
  };
}

function mapGuildRow(entry: GuildConfigEntry, nowIso: string) {
  return {
    guild_id: entry.guildId,
    guild_name: entry.guildName,
    next_confession_number: entry.nextConfessionNumber,
    next_poll_number: entry.nextPollNumber,
    mod_log_channel_id: entry.settings.modLogChannelId ?? null,
    mod_log_channel_name: entry.settings.modLogChannelName,
    review_mode: entry.settings.reviewMode,
    settings: entry.settings,
    updated_at: nowIso,
  };
}

function mapMemberRow(m: GuildMember, nowIso: string) {
  return {
    id: m.id,
    username: m.username,
    display_name: m.displayName,
    avatar_url: m.avatarUrl || '',
    role: m.role,
    confession_banned: m.confessionBanned,
    removed_from_server: m.removedFromServer,
    warning_count: m.warningCount,
    guild_ids: m.guildIds ?? [],
    guild_restrictions: m.guildRestrictions ?? {},
    joined_at: m.joinedAt,
    account_created_at: m.accountCreatedAt,
    updated_at: nowIso,
  };
}

function mapConfessionRow(c: Confession) {
  return {
    id: c.id,
    guild_id: c.guildId,
    number: c.number,
    channel_id: c.channelId,
    channel_name: c.channelName,
    content: c.content,
    image_url: c.imageUrl ?? null,
    attachment_name: c.attachmentName ?? null,
    attachment_content_type: c.attachmentContentType ?? null,
    author_id: c.authorId,
    author_username: c.authorUsername,
    author_display_name: c.authorDisplayName,
    status: c.status,
    flagged_keywords: c.flaggedKeywords ?? [],
    embed_color: c.embedColor,
    replies_count: c.repliesCount,
    discord_message_id: c.discordMessageId ?? null,
    discord_channel_id: c.discordChannelId ?? null,
    discord_thread_id: c.discordThreadId ?? null,
    source: c.source,
    reviewed_by: c.reviewedBy ?? null,
    reviewed_at: c.reviewedAt ?? null,
    review_note: c.reviewNote ?? null,
    created_at: c.createdAt,
    published_at: c.publishedAt ?? null,
  };
}

function mapReplyRow(r: ConfessionReply) {
  return {
    id: r.id,
    guild_id: r.guildId ?? null,
    confession_id: r.confessionId,
    confession_number: r.confessionNumber,
    content: r.content,
    image_url: r.imageUrl ?? null,
    attachment_name: r.attachmentName ?? null,
    attachment_content_type: r.attachmentContentType ?? null,
    embed_color: r.embedColor ?? null,
    delivery: r.delivery ?? 'public',
    author_id: r.authorId,
    author_username: r.authorUsername,
    author_display_name: r.authorDisplayName,
    status: r.status,
    flagged_keywords: r.flaggedKeywords ?? [],
    source: r.source,
    created_at: r.createdAt,
  };
}

function mapPollRow(p: Poll) {
  return {
    id: p.id,
    guild_id: p.guildId ?? null,
    number: p.number,
    channel_id: p.channelId,
    channel_name: p.channelName,
    question: p.question,
    image_url: p.imageUrl ?? null,
    attachment_name: p.attachmentName ?? null,
    attachment_content_type: p.attachmentContentType ?? null,
    embed_color: p.embedColor ?? null,
    options: p.options ?? [],
    voter_records: p.voterRecords ?? [],
    allow_multiple: p.allowMultiple,
    vote_visibility: p.voteVisibility,
    duration_seconds: p.durationSeconds ?? null,
    duration_label: p.durationLabel ?? null,
    ends_at: p.endsAt ?? null,
    closed_at: p.closedAt ?? null,
    discord_message_id: p.discordMessageId ?? null,
    discord_channel_id: p.discordChannelId ?? null,
    status: p.status,
    author_id: p.authorId,
    author_username: p.authorUsername,
    source: p.source,
    created_at: p.createdAt,
  };
}

function mapReportRow(r: Report) {
  return {
    id: r.id,
    guild_id: r.guildId ?? null,
    confession_id: r.confessionId,
    confession_number: r.confessionNumber,
    reporter_id: r.reporterId,
    reporter_username: r.reporterUsername,
    reason: r.reason,
    status: r.status,
    resolved_by: r.resolvedBy ?? null,
    resolution_action: r.resolutionAction ?? null,
    created_at: r.createdAt,
    resolved_at: r.resolvedAt ?? null,
  };
}

function mapModerationLogRow(l: ModerationLog) {
  return {
    id: l.id,
    guild_id: l.guildId ?? null,
    action: l.action,
    actor_id: l.actorId,
    actor_username: l.actorUsername,
    target_user_id: l.targetUserId ?? null,
    target_username: l.targetUsername ?? null,
    target_confession_number: l.targetConfessionNumber ?? null,
    summary: l.summary,
    details: l.details,
    created_at: l.createdAt,
  };
}

function diffByKey<T>(
  prevItems: T[],
  nextItems: T[],
  getKey: (item: T) => string,
  forceAll: boolean,
): { upserts: T[]; deletedKeys: string[] } {
  if (forceAll) {
    const nextKeys = new Set(nextItems.map(getKey));
    const deletedKeys = prevItems.map(getKey).filter((k) => !nextKeys.has(k));
    return { upserts: nextItems, deletedKeys };
  }

  const prevByKey = new Map<string, string>();
  for (const item of prevItems) {
    prevByKey.set(getKey(item), JSON.stringify(item));
  }

  const nextKeys = new Set<string>();
  const upserts: T[] = [];
  for (const item of nextItems) {
    const key = getKey(item);
    nextKeys.add(key);
    const serialized = JSON.stringify(item);
    if (prevByKey.get(key) !== serialized) {
      upserts.push(item);
    }
  }

  const deletedKeys: string[] = [];
  for (const key of prevByKey.keys()) {
    if (!nextKeys.has(key)) {
      deletedKeys.push(key);
    }
  }

  return { upserts, deletedKeys };
}

export class SupabaseStore {
  private readonly url: string;
  private readonly serviceRoleKey: string;
  private readonly stateId: string;
  private readonly fetchImpl: FetchLike;

  private lastSyncedState: BotState | null = null;
  private pendingState: { state: BotState; forceFull: boolean } | null = null;
  private activeFlush: Promise<void> | null = null;
  private waitResolvers: Array<{ resolve: () => void; reject: (err: unknown) => void }> = [];

  constructor(options: SupabaseStoreOptions) {
    this.url = options.url.replace(/\/+$/, '').replace(/\/rest\/v1$/i, '');
    this.serviceRoleKey = options.serviceRoleKey;
    this.stateId = options.stateId || 'default';
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      apikey: this.serviceRoleKey,
      Authorization: `Bearer ${this.serviceRoleKey}`,
      'Content-Type': 'application/json',
      ...extra,
    };
  }

  private async request(pathAndQuery: string, init: RequestInit): Promise<Response> {
    const res = await this.fetchImpl(`${this.url}${pathAndQuery}`, {
      ...init,
      headers: this.headers((init.headers as Record<string, string>) || {}),
    });
    return res;
  }

  private async parseErrorMessage(res: Response): Promise<string> {
    try {
      const text = await res.text();
      if (!text) return `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(text) as { message?: string; error?: string; code?: string };
        return parsed.message || parsed.error || `HTTP ${res.status}`;
      } catch {
        return text.slice(0, 220);
      }
    } catch {
      return `HTTP ${res.status}`;
    }
  }

  async verifySchema(): Promise<SupabaseSchemaCheckResult> {
    const missingTables: string[] = [];
    for (const table of SUPABASE_TABLES) {
      const res = await this.request(`/rest/v1/${table}?select=*&limit=0`, {
        method: 'GET',
      });
      if (res.ok) {
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          missingTables: [],
          error: 'Supabase authentication failed. Verify SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
        };
      }
      const msg = await this.parseErrorMessage(res);
      if (/does not exist|not find the table|PGRST205|42P01/i.test(msg)) {
        missingTables.push(table);
      } else if (res.status === 404) {
        return {
          ok: false,
          missingTables,
          error: `Supabase endpoint returned 404 on ${table}. Check that SUPABASE_URL is your base project URL (https://<project-ref>.supabase.co).`,
        };
      } else {
        return {
          ok: false,
          missingTables,
          error: `Supabase check failed on ${table}: ${msg}`,
        };
      }
    }

    if (missingTables.length > 0) {
      return {
        ok: false,
        missingTables,
        error: `Missing Supabase tables (${missingTables.join(', ')}). Run supabase/schema.sql in your Supabase SQL Editor.`,
      };
    }

    return { ok: true, missingTables: [] };
  }

  async loadSnapshot(): Promise<BotState | null> {
    const res = await this.request(
      `/rest/v1/veilguard_state?id=eq.${encodeURIComponent(this.stateId)}&select=state&limit=1`,
      { method: 'GET' },
    );
    if (!res.ok) {
      const msg = await this.parseErrorMessage(res);
      throw new Error(`Failed to load state from Supabase: ${msg}`);
    }
    const rows = (await res.json()) as Array<{ state?: BotState }>;
    if (!Array.isArray(rows) || rows.length === 0 || !rows[0]?.state) {
      return null;
    }
    const loaded = rows[0].state;
    if (!loaded || typeof loaded !== 'object' || !loaded.settings || !Array.isArray(loaded.confessions)) {
      throw new Error('Stored Supabase state snapshot is malformed.');
    }
    this.lastSyncedState = structuredClone(loaded);
    return loaded;
  }

  private async upsertRows(
    table: SupabaseTableName,
    conflictColumn: string,
    rows: Array<Record<string, unknown>>,
  ): Promise<void> {
    if (rows.length === 0) return;
    const chunkSize = 200;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const batch = rows.slice(i, i + chunkSize);
      const res = await this.request(
        `/rest/v1/${table}?on_conflict=${encodeURIComponent(conflictColumn)}`,
        {
          method: 'POST',
          headers: {
            Prefer: 'resolution=merge-duplicates,return=minimal',
          },
          body: JSON.stringify(batch),
        },
      );
      if (!res.ok) {
        const msg = await this.parseErrorMessage(res);
        throw new Error(`Supabase upsert failed on ${table}: ${msg}`);
      }
    }
  }

  private async deleteRows(
    table: SupabaseTableName,
    keyColumn: string,
    keys: string[],
  ): Promise<void> {
    if (keys.length === 0) return;
    const chunkSize = 100;
    for (let i = 0; i < keys.length; i += chunkSize) {
      const batch = keys.slice(i, i + chunkSize);
      const encodedList = batch
        .map((k) => `"${encodeURIComponent(k.replace(/"/g, ''))}"`)
        .join(',');
      const res = await this.request(
        `/rest/v1/${table}?${encodeURIComponent(keyColumn)}=in.(${encodedList})`,
        {
          method: 'DELETE',
          headers: {
            Prefer: 'return=minimal',
          },
        },
      );
      if (!res.ok) {
        const msg = await this.parseErrorMessage(res);
        throw new Error(`Supabase delete failed on ${table}: ${msg}`);
      }
    }
  }

  private async writeStateOnce(nextState: BotState, forceFull: boolean): Promise<void> {
    const nowIso = new Date().toISOString();
    const prev = this.lastSyncedState;
    const fullSync = forceFull || prev === null;

    const prevGuilds = prev ? getNormalizedGuildConfigs(prev) : [];
    const nextGuilds = getNormalizedGuildConfigs(nextState);

    const guildDiff = diffByKey(prevGuilds, nextGuilds, (g) => g.guildId, fullSync);
    const memberDiff = diffByKey(prev?.members || [], nextState.members, (m) => m.id, fullSync);
    const confessionDiff = diffByKey(
      prev?.confessions || [],
      nextState.confessions,
      (c) => c.id,
      fullSync,
    );
    const replyDiff = diffByKey(prev?.replies || [], nextState.replies, (r) => r.id, fullSync);
    const pollDiff = diffByKey(prev?.polls || [], nextState.polls, (p) => p.id, fullSync);
    const reportDiff = diffByKey(prev?.reports || [], nextState.reports, (r) => r.id, fullSync);
    const logDiff = diffByKey(
      prev?.moderationLogs || [],
      nextState.moderationLogs,
      (l) => l.id,
      fullSync,
    );

    await this.deleteRows('veilguard_replies', 'id', replyDiff.deletedKeys);
    await this.deleteRows('veilguard_polls', 'id', pollDiff.deletedKeys);
    await this.deleteRows('veilguard_reports', 'id', reportDiff.deletedKeys);
    await this.deleteRows('veilguard_confessions', 'id', confessionDiff.deletedKeys);
    await this.deleteRows('veilguard_moderation_logs', 'id', logDiff.deletedKeys);
    await this.deleteRows('veilguard_members', 'id', memberDiff.deletedKeys);
    await this.deleteRows('veilguard_guilds', 'guild_id', guildDiff.deletedKeys);

    await this.upsertRows(
      'veilguard_guilds',
      'guild_id',
      guildDiff.upserts.map((g) => mapGuildRow(g, nowIso)),
    );
    await this.upsertRows(
      'veilguard_members',
      'id',
      memberDiff.upserts.map((m) => mapMemberRow(m, nowIso)),
    );
    await this.upsertRows(
      'veilguard_confessions',
      'id',
      confessionDiff.upserts.map(mapConfessionRow),
    );
    await this.upsertRows('veilguard_replies', 'id', replyDiff.upserts.map(mapReplyRow));
    await this.upsertRows('veilguard_polls', 'id', pollDiff.upserts.map(mapPollRow));
    await this.upsertRows('veilguard_reports', 'id', reportDiff.upserts.map(mapReportRow));
    await this.upsertRows(
      'veilguard_moderation_logs',
      'id',
      logDiff.upserts.map(mapModerationLogRow),
    );

    await this.upsertRows('veilguard_state', 'id', [
      {
        id: this.stateId,
        active_guild_id: nextState.activeGuildId || nextState.settings.guildId,
        state: nextState,
        updated_at: nowIso,
      },
    ]);

    this.lastSyncedState = structuredClone(nextState);
    const totalChanged =
      guildDiff.upserts.length +
      memberDiff.upserts.length +
      confessionDiff.upserts.length +
      replyDiff.upserts.length +
      pollDiff.upserts.length +
      reportDiff.upserts.length +
      logDiff.upserts.length;
    console.log(
      `[Supabase] Synced state snapshot (${totalChanged} relational row${totalChanged === 1 ? '' : 's'} updated).`,
    );
  }

  getSafeUrl(): string {
    return this.url;
  }

  enqueueSync(nextState: BotState, options?: { forceFull?: boolean }): Promise<void> {
    const snapshot = structuredClone(nextState);
    const nextForceFull = Boolean(options?.forceFull || this.pendingState?.forceFull);
    this.pendingState = { state: snapshot, forceFull: nextForceFull };

    const waitPromise = new Promise<void>((resolve, reject) => {
      this.waitResolvers.push({ resolve, reject });
    });

    if (!this.activeFlush) {
      this.activeFlush = this.drainQueue();
    }

    return waitPromise;
  }

  private async drainQueue(): Promise<void> {
    while (this.pendingState) {
      const current = this.pendingState;
      const resolversForBatch = this.waitResolvers.splice(0, this.waitResolvers.length);
      this.pendingState = null;

      try {
        await this.writeStateOnce(current.state, current.forceFull);
        for (const r of resolversForBatch) {
          r.resolve();
        }
      } catch (err) {
        for (const r of resolversForBatch) {
          r.reject(err);
        }
      }
    }
    this.activeFlush = null;
  }

  async flush(): Promise<void> {
    if (this.activeFlush) {
      await this.activeFlush;
    }
  }

  async runConnectionSelfTest(): Promise<{
    schema: SupabaseSchemaCheckResult;
    wroteAndCleanedProbe: boolean;
  }> {
    const schema = await this.verifySchema();
    if (!schema.ok) {
      return { schema, wroteAndCleanedProbe: false };
    }

    const probeId = `__probe_${Date.now()}`;
    const probeRes = await this.request('/rest/v1/veilguard_state?on_conflict=id', {
      method: 'POST',
      headers: {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify([
        {
          id: probeId,
          active_guild_id: 'probe',
          state: { probe: true, testedAt: new Date().toISOString() },
          updated_at: new Date().toISOString(),
        },
      ]),
    });
    if (!probeRes.ok) {
      const msg = await this.parseErrorMessage(probeRes);
      throw new Error(`Supabase write probe failed: ${msg}`);
    }

    const readRes = await this.request(
      `/rest/v1/veilguard_state?id=eq.${encodeURIComponent(probeId)}&select=id&limit=1`,
      { method: 'GET' },
    );
    if (!readRes.ok) {
      const msg = await this.parseErrorMessage(readRes);
      throw new Error(`Supabase read probe failed: ${msg}`);
    }
    const rows = (await readRes.json()) as Array<{ id?: string }>;
    if (!Array.isArray(rows) || rows[0]?.id !== probeId) {
      throw new Error('Supabase read probe did not return the written test row.');
    }

    const delRes = await this.request(
      `/rest/v1/veilguard_state?id=eq.${encodeURIComponent(probeId)}`,
      {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      },
    );
    if (!delRes.ok) {
      const msg = await this.parseErrorMessage(delRes);
      throw new Error(`Supabase cleanup probe failed: ${msg}`);
    }

    return { schema, wroteAndCleanedProbe: true };
  }
}

export async function loadInitialBotState(options: {
  supabaseStore: SupabaseStore | null;
  loadLocalState: () => BotState;
  saveLocalState: (state: BotState) => void;
}): Promise<{ state: BotState; storageMode: 'supabase' | 'local_file'; notice?: string }> {
  const { supabaseStore, loadLocalState, saveLocalState } = options;
  if (!supabaseStore) {
    console.log(
      '[Supabase] Not configured (missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY). Using local JSON store.',
    );
    return { state: loadLocalState(), storageMode: 'local_file' };
  }

  console.log(`[Supabase] Connecting & running startup verification on ${supabaseStore.getSafeUrl()} ...`);

  try {
    const selfTest = await supabaseStore.runConnectionSelfTest();
    if (!selfTest.schema.ok) {
      console.warn(`[Supabase] Startup verification FAILED: ${selfTest.schema.error}`);
      console.warn('[Supabase] Falling back to local JSON store.');
      return {
        state: loadLocalState(),
        storageMode: 'local_file',
        notice: selfTest.schema.error,
      };
    }

    console.log(
      `[Supabase] Schema check PASSED (${SUPABASE_TABLES.length}/${SUPABASE_TABLES.length} tables verified).`,
    );
    if (selfTest.wroteAndCleanedProbe) {
      console.log('[Supabase] Write -> Read -> Cleanup probe PASSED.');
    }

    const remote = await supabaseStore.loadSnapshot();
    if (remote) {
      const migrated = migratePersistedState(remote);
      saveLocalState(migrated.state);
      if (migrated.migrated) {
        await supabaseStore.enqueueSync(migrated.state, { forceFull: true });
      }
      console.log(
        `[Supabase] Connected & hydrated state (${migrated.state.guildConfigs?.length || 1} servers, ${migrated.state.confessions.length} confessions, ${migrated.state.polls.length} polls, ${migrated.state.moderationLogs.length} logs).`,
      );
      console.log('[Supabase] Persistence ACTIVE — live changes will sync automatically.');
      return { state: migrated.state, storageMode: 'supabase' };
    }

    // Fresh Supabase database: seed from local store (or initial seed) and push to Supabase
    const localSeed = loadLocalState();
    await supabaseStore.enqueueSync(localSeed, { forceFull: true });
    console.log(
      `[Supabase] Seeded fresh database (${localSeed.guildConfigs?.length || 1} servers) & persistence ACTIVE.`,
    );
    return { state: localSeed, storageMode: 'supabase' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[Supabase] Startup connection FAILED (${msg}). Falling back to local JSON store.`);
    return {
      state: loadLocalState(),
      storageMode: 'local_file',
      notice: msg,
    };
  }
}
