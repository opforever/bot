import type {
  BotRuntimeStatus,
  BotSettings,
  BotState,
  DiscordTextChannelInfo,
  GuildConfigEntry,
  GuildMember,
  PollVoteVisibility,
  PostedPromptRecord,
} from '../bot/types';

export interface PromptRuntimeStatus {
  configured: boolean;
  model: string;
}

export interface StateResponse {
  state: BotState;
  runtime: BotRuntimeStatus;
  promptRuntime?: PromptRuntimeStatus;
}

export interface AuthStatusResponse {
  ok: boolean;
  authenticated: boolean;
  needsSetup: boolean;
}

let inMemoryAuthToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) || {}),
  };
  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }
  const res = await fetch(url, {
    ...options,
    headers,
  });
  const data = await res.json();
  if (res.status === 401) {
    inMemoryAuthToken = null;
    unauthorizedHandler?.();
  }
  if (!res.ok) {
    throw new Error(data?.error || 'Request failed');
  }
  return data as T;
}

export const botApi = {
  getAuthStatus: () => requestJson<AuthStatusResponse>('/api/auth/status'),

  setupAdminPassword: (password: string) =>
    requestJson<{ ok: boolean; token: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  login: (password: string) =>
    requestJson<{ ok: boolean; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  logout: () =>
    requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  getState: () => requestJson<StateResponse>('/api/state'),

  switchGuild: (guildId: string) =>
    requestJson<{ ok: boolean; guild: GuildConfigEntry; state: BotState }>('/api/guilds/switch', {
      method: 'POST',
      body: JSON.stringify({ guildId }),
    }),

  getGuildChannels: (guildId: string) =>
    requestJson<{
      ok: boolean;
      source: 'discord' | 'configured';
      channels: DiscordTextChannelInfo[];
      state?: BotState;
    }>(`/api/guilds/${encodeURIComponent(guildId)}/channels`),

  getGuildMembers: (guildId: string) =>
    requestJson<{
      ok: boolean;
      members: GuildMember[];
      syncInfo: {
        lastSyncedAt: string | null;
        cooldownRemainingSec: number;
        cachedCount: number;
      };
    }>(`/api/guilds/${encodeURIComponent(guildId)}/members`),

  syncGuildMembers: (guildId: string) =>
    requestJson<{
      ok: boolean;
      source: 'discord' | 'cache' | 'cooldown' | 'unavailable';
      addedCount: number;
      updatedCount: number;
      totalMembers: number;
      cached: boolean;
      cooldownRemainingSec: number;
      lastSyncedAt: string | null;
      notice: string;
      members: GuildMember[];
      state: BotState;
    }>(`/api/guilds/${encodeURIComponent(guildId)}/members/sync`, {
      method: 'POST',
    }),

  addGuild: (guildName: string, guildId?: string) =>
    requestJson<{ ok: boolean; guild: GuildConfigEntry; state: BotState }>('/api/guilds', {
      method: 'POST',
      body: JSON.stringify({ guildName, guildId }),
    }),

  submitConfession: (payload: {
    guildId?: string;
    authorId: string;
    channelId: string;
    content: string;
    imageUrl?: string;
    attachmentName?: string;
    attachmentContentType?: string;
    customColor?: string;
  }) =>
    requestJson<{ ok: boolean; state: BotState }>('/api/confessions', {
      method: 'POST',
      body: JSON.stringify({ ...payload, source: 'simulator' }),
    }),

  reviewConfession: (
    confessionId: string,
    payload: {
      decision: 'approve' | 'reject' | 'reject_ban' | 'reject_remove';
      adminId: string;
      note?: string;
    },
  ) =>
    requestJson<{ ok: boolean; state: BotState; discordNotice?: string }>(
      `/api/confessions/${encodeURIComponent(confessionId)}/review`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  deleteConfession: (confessionId: string, adminId: string, reason?: string) =>
    requestJson<{ ok: boolean; state: BotState }>(
      `/api/confessions/${encodeURIComponent(confessionId)}`,
      {
        method: 'DELETE',
        body: JSON.stringify({ adminId, reason }),
      },
    ),

  submitReply: (
    confessionId: string,
    authorId: string,
    content: string,
    options?: {
      guildId?: string;
      imageUrl?: string;
      attachmentName?: string;
      attachmentContentType?: string;
      customColor?: string;
      delivery?: 'public' | 'dm';
    },
  ) =>
    requestJson<{ ok: boolean; state: BotState }>(
      `/api/confessions/${encodeURIComponent(confessionId)}/replies`,
      {
        method: 'POST',
        body: JSON.stringify({ authorId, content, ...options }),
      },
    ),

  createPoll: (payload: {
    guildId?: string;
    channelId: string;
    question: string;
    options: string[];
    requireExplicitOptions?: boolean;
    allowMultiple: boolean;
    durationSeconds?: number;
    durationLabel?: string;
    voteVisibility?: PollVoteVisibility;
    imageUrl?: string;
    attachmentName?: string;
    attachmentContentType?: string;
    customColor?: string;
    authorId: string;
  }) =>
    requestJson<{ ok: boolean; state: BotState }>('/api/polls', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  votePoll: (pollId: string, userId: string, optionId: string) =>
    requestJson<{ ok: boolean; state: BotState }>(`/api/polls/${encodeURIComponent(pollId)}/vote`, {
      method: 'POST',
      body: JSON.stringify({ userId, optionId }),
    }),

  closePoll: (pollId: string, actorId: string) =>
    requestJson<{ ok: boolean; state: BotState }>(`/api/polls/${encodeURIComponent(pollId)}/close`, {
      method: 'POST',
      body: JSON.stringify({ actorId }),
    }),

  fileReport: (confessionId: string, reporterId: string, reason: string, guildId?: string) =>
    requestJson<{ ok: boolean; state: BotState }>('/api/reports', {
      method: 'POST',
      body: JSON.stringify({ guildId, confessionId, reporterId, reason }),
    }),

  resolveReport: (
    reportId: string,
    action: 'dismiss' | 'delete_confession' | 'ban_author' | 'remove_member',
    adminId: string,
  ) =>
    requestJson<{ ok: boolean; state: BotState }>(
      `/api/reports/${encodeURIComponent(reportId)}/resolve`,
      {
        method: 'POST',
        body: JSON.stringify({ action, adminId }),
      },
    ),

  banMember: (memberId: string, adminId: string, reason?: string, guildId?: string) =>
    requestJson<{ ok: boolean; state: BotState }>(`/api/members/${encodeURIComponent(memberId)}/ban`, {
      method: 'POST',
      body: JSON.stringify({ guildId, adminId, reason }),
    }),

  unbanMember: (memberId: string, adminId: string, guildId?: string) =>
    requestJson<{ ok: boolean; state: BotState }>(`/api/members/${encodeURIComponent(memberId)}/unban`, {
      method: 'POST',
      body: JSON.stringify({ guildId, adminId }),
    }),

  removeMember: (memberId: string, adminId: string, reason?: string, guildId?: string) =>
    requestJson<{ ok: boolean; state: BotState; discordNotice?: string }>(
      `/api/members/${encodeURIComponent(memberId)}/remove`,
      {
        method: 'POST',
        body: JSON.stringify({ guildId, adminId, reason }),
      },
    ),

  restoreMember: (memberId: string, adminId: string, guildId?: string) =>
    requestJson<{ ok: boolean; state: BotState }>(
      `/api/members/${encodeURIComponent(memberId)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({ guildId, adminId }),
      },
    ),

  updateSettings: (
    settings: Partial<BotSettings>,
    adminId: string,
    nextConfessionNumber?: number,
    guildId?: string,
  ) =>
    requestJson<{ ok: boolean; state: BotState }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ guildId, settings, adminId, nextConfessionNumber }),
    }),

  syncSlashCommands: () =>
    requestJson<{
      ok: boolean;
      scope: 'guild' | 'global' | 'none';
      guildCount: number;
      commandCount: number;
      error?: string;
    }>('/api/discord/sync-commands', {
      method: 'POST',
    }),

  triggerScheduledPrompt: (guildId?: string) =>
    requestJson<{ ok: boolean; prompt: PostedPromptRecord; state: BotState }>('/api/prompts/trigger', {
      method: 'POST',
      body: JSON.stringify({ guildId }),
    }),

  resetDemo: () =>
    requestJson<{ ok: boolean; state: BotState }>('/api/reset-demo', {
      method: 'POST',
    }),
};
