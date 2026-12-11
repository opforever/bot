import type { BotRuntimeStatus, BotSettings, BotState } from '../bot/types';

export interface StateResponse {
  state: BotState;
  runtime: BotRuntimeStatus;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Request failed');
  }
  return data as T;
}

export const botApi = {
  getState: () => requestJson<StateResponse>('/api/state'),

  submitConfession: (payload: {
    authorId: string;
    channelId: string;
    content: string;
    imageUrl?: string;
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
    options?: { imageUrl?: string; customColor?: string; delivery?: 'public' | 'dm' },
  ) =>
    requestJson<{ ok: boolean; state: BotState }>(
      `/api/confessions/${encodeURIComponent(confessionId)}/replies`,
      {
        method: 'POST',
        body: JSON.stringify({ authorId, content, ...options }),
      },
    ),

  createPoll: (payload: {
    channelId: string;
    question: string;
    options: string[];
    allowMultiple: boolean;
    imageUrl?: string;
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

  fileReport: (confessionId: string, reporterId: string, reason: string) =>
    requestJson<{ ok: boolean; state: BotState }>('/api/reports', {
      method: 'POST',
      body: JSON.stringify({ confessionId, reporterId, reason }),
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

  banMember: (memberId: string, adminId: string, reason?: string) =>
    requestJson<{ ok: boolean; state: BotState }>(`/api/members/${encodeURIComponent(memberId)}/ban`, {
      method: 'POST',
      body: JSON.stringify({ adminId, reason }),
    }),

  unbanMember: (memberId: string, adminId: string) =>
    requestJson<{ ok: boolean; state: BotState }>(`/api/members/${encodeURIComponent(memberId)}/unban`, {
      method: 'POST',
      body: JSON.stringify({ adminId }),
    }),

  removeMember: (memberId: string, adminId: string, reason?: string) =>
    requestJson<{ ok: boolean; state: BotState; discordNotice?: string }>(
      `/api/members/${encodeURIComponent(memberId)}/remove`,
      {
        method: 'POST',
        body: JSON.stringify({ adminId, reason }),
      },
    ),

  restoreMember: (memberId: string, adminId: string) =>
    requestJson<{ ok: boolean; state: BotState }>(
      `/api/members/${encodeURIComponent(memberId)}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({ adminId }),
      },
    ),

  updateSettings: (
    settings: Partial<BotSettings>,
    adminId: string,
    nextConfessionNumber?: number,
  ) =>
    requestJson<{ ok: boolean; state: BotState }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ settings, adminId, nextConfessionNumber }),
    }),

  resetDemo: () =>
    requestJson<{ ok: boolean; state: BotState }>('/api/reset-demo', {
      method: 'POST',
    }),
};
