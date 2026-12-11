import type {
  BotSettings,
  BotState,
  Confession,
  ConfessionReply,
  EngineResult,
  GuildMember,
  ModerationLog,
  Poll,
  Report,
} from './types';

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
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
): { valid: boolean; error?: string; blockedHits: string[]; flaggedHits: string[] } {
  const trimmed = content.trim();
  if (!trimmed) {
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
): number {
  const cooldown = state.settings.cooldownSeconds;
  if (cooldown <= 0) return 0;

  const userConfessions = state.confessions.filter((c) => c.authorId === authorId);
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

export function findOrRegisterMember(
  state: BotState,
  memberInput: Partial<GuildMember> & { id: string; username: string },
  nowIso: string,
): { state: BotState; member: GuildMember } {
  const existing = state.members.find((m) => m.id === memberInput.id);
  if (existing) {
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
  };
  return {
    state: { ...state, members: [...state.members, created] },
    member: created,
  };
}

export interface SubmitConfessionInput {
  authorId: string;
  channelId: string;
  content: string;
  imageUrl?: string;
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
  const member = prevState.members.find((m) => m.id === input.authorId);
  if (!member) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found in server directory.', state: prevState };
  }
  if (member.removedFromServer) {
    return {
      ok: false,
      code: 'REMOVED',
      error: `Member @${member.username} was removed from the server and cannot submit confessions.`,
      state: prevState,
    };
  }
  if (member.confessionBanned) {
    return {
      ok: false,
      code: 'BANNED',
      error: `You are banned from submitting confessions${member.banReason ? ` (${member.banReason})` : ''}.`,
      state: prevState,
    };
  }

  const channel = prevState.settings.channels.find((c) => c.id === input.channelId);
  if (!channel) {
    return { ok: false, code: 'NOT_FOUND', error: 'Selected confession channel does not exist.', state: prevState };
  }

  const cleanImage = input.imageUrl?.trim() || undefined;
  if (cleanImage && (!prevState.settings.allowImages || !channel.allowImages)) {
    return {
      ok: false,
      code: 'DISABLED',
      error: `Image attachments are disabled in ${channel.name}.`,
      state: prevState,
    };
  }

  const remainingCooldown = getCooldownRemainingSeconds(prevState, member.id, Date.parse(nowIso));
  if (remainingCooldown > 0) {
    return {
      ok: false,
      code: 'COOLDOWN',
      error: `Slowmode active: wait ${remainingCooldown}s before sending another confession.`,
      state: prevState,
    };
  }

  const filterCheck = checkContentFilters(input.content, prevState.settings);
  if (!filterCheck.valid) {
    if (filterCheck.blockedHits.length > 0) {
      const blockedLog: ModerationLog = {
        id: makeId('log'),
        action: 'auto_blocked',
        actorId: member.id,
        actorUsername: member.username,
        targetUserId: member.id,
        targetUsername: member.username,
        summary: `Auto-blocked confession attempt by @${member.username}`,
        details: `Matched blocked terms (${filterCheck.blockedHits.join(', ')}) in ${channel.name}: "${input.content.trim().slice(0, 140)}"`,
        createdAt: nowIso,
      };
      const updatedMembers = prevState.members.map((m) =>
        m.id === member.id ? { ...m, warningCount: m.warningCount + 1 } : m,
      );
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

  const confessionNumber = prevState.nextConfessionNumber;
  const needsReview = prevState.settings.reviewMode || filterCheck.flaggedHits.length > 0;
  const status = needsReview ? 'pending' : 'published';
  const parsedCustom = parseCustomEmbedColor(input.customColor);
  const chosenColor = parsedCustom
    ? parsedCustom
    : prevState.settings.randomEmbedColors
      ? VIBRANT_EMBED_COLORS[confessionNumber % VIBRANT_EMBED_COLORS.length]
      : prevState.settings.embedColor;

  const baseId = `conf-${confessionNumber}`;
  const uniqueId = prevState.confessions.some((c) => c.id === baseId) ? makeId(baseId) : baseId;

  const newConfession: Confession = {
    id: uniqueId,
    number: confessionNumber,
    guildId: prevState.settings.guildId,
    channelId: channel.id,
    channelName: channel.name,
    content: input.content.trim(),
    imageUrl: cleanImage,
    authorId: member.id,
    authorUsername: member.username,
    authorDisplayName: member.displayName,
    authorAvatarUrl: member.avatarUrl,
    authorAccountCreatedAt: member.accountCreatedAt,
    authorJoinedAt: member.joinedAt,
    status,
    flaggedKeywords: filterCheck.flaggedHits,
    createdAt: nowIso,
    publishedAt: status === 'published' ? nowIso : undefined,
    embedColor: chosenColor,
    repliesCount: 0,
    discordMessageId: input.discordMessageId,
    discordChannelId: input.discordChannelId,
    source: input.source || 'simulator',
  };

  const flagNote =
    filterCheck.flaggedHits.length > 0
      ? ` (flagged: ${filterCheck.flaggedHits.join(', ')})`
      : '';
  const logEntry: ModerationLog = {
    id: makeId('log'),
    action: 'confession_submitted',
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
  };

  return {
    ok: true,
    data: newConfession,
    state: {
      ...prevState,
      nextConfessionNumber: confessionNumber + 1,
      confessions: [newConfession, ...prevState.confessions],
      moderationLogs: [logEntry, ...prevState.moderationLogs],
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
    if (input.decision === 'reject_remove' && c.authorId === confession.authorId && c.status === 'pending') {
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

  let updatedMembers = prevState.members;
  const newLogs: ModerationLog[] = [
    {
      id: makeId('log'),
      action: input.decision === 'approve' ? 'confession_approved' : 'confession_rejected',
      actorId: input.adminId,
      actorUsername: adminName,
      targetUserId: confession.authorId,
      targetUsername: confession.authorUsername,
      targetConfessionNumber: confession.number,
      summary:
        input.decision === 'approve'
          ? `Approved Confession #${confession.number} by @${confession.authorUsername}`
          : `Rejected Confession #${confession.number} by @${confession.authorUsername}`,
      details: input.note?.trim() || `Reviewed by @${adminName}`,
      createdAt: nowIso,
    },
  ];

  if (input.decision === 'reject_ban' || input.decision === 'reject_remove') {
    const reason = input.note?.trim() || `Violated rules in Confession #${confession.number}`;
    updatedMembers = updatedMembers.map((m) => {
      if (m.id !== confession.authorId) return m;
      return {
        ...m,
        confessionBanned: true,
        banReason: reason,
        bannedAt: m.bannedAt || nowIso,
        removedFromServer: input.decision === 'reject_remove' ? true : m.removedFromServer,
        removedReason: input.decision === 'reject_remove' ? reason : m.removedReason,
        removedAt: input.decision === 'reject_remove' ? nowIso : m.removedAt,
        warningCount: m.warningCount + 1,
      };
    });

    newLogs.unshift({
      id: makeId('log'),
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

export function deleteConfession(
  prevState: BotState,
  input: { confessionId: string; adminId: string; reason?: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<Confession> {
  const target = prevState.confessions.find((c) => c.id === input.confessionId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Confession not found.', state: prevState };
  }
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';

  const updatedConfessions = prevState.confessions.map((c) =>
    c.id === target.id
      ? {
          ...c,
          status: 'deleted' as const,
          reviewedBy: adminName,
          reviewedAt: nowIso,
          reviewNote: input.reason?.trim() || 'Deleted by moderator',
        }
      : c,
  );

  const logEntry: ModerationLog = {
    id: makeId('log'),
    action: 'confession_deleted',
    actorId: input.adminId,
    actorUsername: adminName,
    targetUserId: target.authorId,
    targetUsername: target.authorUsername,
    targetConfessionNumber: target.number,
    summary: `Deleted Confession #${target.number} (author: @${target.authorUsername})`,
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
    confessionId: string;
    authorId: string;
    content: string;
    imageUrl?: string;
    customColor?: string;
    delivery?: 'public' | 'dm';
    source?: 'discord' | 'simulator';
  },
  nowIso: string = new Date().toISOString(),
): EngineResult<ConfessionReply> {
  if (!prevState.settings.allowReplies) {
    return { ok: false, code: 'DISABLED', error: 'Anonymous replies are currently disabled.', state: prevState };
  }

  const member = prevState.members.find((m) => m.id === input.authorId);
  if (!member) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  if (member.removedFromServer) {
    return { ok: false, code: 'REMOVED', error: 'Removed members cannot post replies.', state: prevState };
  }
  if (member.confessionBanned) {
    return { ok: false, code: 'BANNED', error: 'Confession-banned members cannot post replies.', state: prevState };
  }

  const confession = prevState.confessions.find((c) => c.id === input.confessionId);
  if (!confession || confession.status !== 'published') {
    return { ok: false, code: 'NOT_FOUND', error: 'Published confession not found.', state: prevState };
  }

  const channel = prevState.settings.channels.find((c) => c.id === confession.channelId);
  if (channel && !channel.allowReplies) {
    return {
      ok: false,
      code: 'DISABLED',
      error: `Anonymous replies are disabled in ${channel.name}.`,
      state: prevState,
    };
  }

  const filterCheck = checkContentFilters(input.content, prevState.settings);
  if (!filterCheck.valid) {
    return {
      ok: false,
      code: filterCheck.blockedHits.length > 0 ? 'BLOCKED_WORD' : 'VALIDATION',
      error: filterCheck.error,
      state: prevState,
    };
  }

  const cleanImage = input.imageUrl?.trim() || undefined;
  const parsedColor = parseCustomEmbedColor(input.customColor) || confession.embedColor;

  const reply: ConfessionReply = {
    id: makeId('rep'),
    confessionId: confession.id,
    confessionNumber: confession.number,
    content: input.content.trim(),
    imageUrl: cleanImage,
    embedColor: parsedColor,
    delivery: 'public',
    authorId: member.id,
    authorUsername: member.username,
    authorDisplayName: member.displayName,
    authorAvatarUrl: member.avatarUrl,
    status: 'published',
    flaggedKeywords: filterCheck.flaggedHits,
    createdAt: nowIso,
    source: input.source || 'simulator',
  };

  const updatedConfessions = prevState.confessions.map((c) =>
    c.id === confession.id ? { ...c, repliesCount: c.repliesCount + 1 } : c,
  );

  const logEntry: ModerationLog = {
    id: makeId('log'),
    action: 'reply_submitted',
    actorId: member.id,
    actorUsername: member.username,
    targetUserId: member.id,
    targetUsername: member.username,
    targetConfessionNumber: confession.number,
    summary: `Anonymous thread reply added to Confession #${confession.number} by @${member.username}`,
    details: `"${reply.content.slice(0, 120)}"`,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: reply,
    state: {
      ...prevState,
      confessions: updatedConfessions,
      replies: [reply, ...prevState.replies],
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

export function createPoll(
  prevState: BotState,
  input: {
    channelId: string;
    question: string;
    options?: string[];
    imageUrl?: string;
    customColor?: string;
    allowMultiple?: boolean;
    authorId: string;
    source?: 'discord' | 'simulator';
  },
  nowIso: string = new Date().toISOString(),
): EngineResult<Poll> {
  if (!prevState.settings.allowPolls) {
    return { ok: false, code: 'DISABLED', error: 'Anonymous polls are disabled.', state: prevState };
  }
  const member = prevState.members.find((m) => m.id === input.authorId);
  if (!member || member.removedFromServer || member.confessionBanned) {
    return { ok: false, code: 'BANNED', error: 'You are not permitted to create polls.', state: prevState };
  }
  const channel = prevState.settings.channels.find((c) => c.id === input.channelId);
  if (!channel) {
    return { ok: false, code: 'NOT_FOUND', error: 'Channel not found.', state: prevState };
  }
  const question = input.question.trim();
  const providedOptions = (input.options || []).map((o) => o.trim()).filter((o) => o.length > 0);
  const cleanOptions = providedOptions.length === 0 ? ['Yes', 'No'] : providedOptions;
  if (!question) {
    return { ok: false, code: 'VALIDATION', error: 'Poll question cannot be empty.', state: prevState };
  }
  if (cleanOptions.length < 2 || cleanOptions.length > 5) {
    return { ok: false, code: 'VALIDATION', error: 'Polls require between 2 and 5 options.', state: prevState };
  }

  const pollNumber = prevState.nextPollNumber;
  const parsedColor = parseCustomEmbedColor(input.customColor) || '#5865F2';
  const cleanImage = input.imageUrl?.trim() || undefined;
  const poll: Poll = {
    id: `poll-${pollNumber}`,
    number: pollNumber,
    channelId: channel.id,
    channelName: channel.name,
    question,
    imageUrl: cleanImage,
    embedColor: parsedColor,
    options: cleanOptions.map((label, idx) => ({
      id: `opt-${pollNumber}-${idx + 1}`,
      label,
      votes: 0,
    })),
    voterRecords: [],
    allowMultiple: Boolean(input.allowMultiple),
    status: 'active',
    authorId: member.id,
    authorUsername: member.username,
    createdAt: nowIso,
    source: input.source || 'simulator',
  };

  const logEntry: ModerationLog = {
    id: makeId('log'),
    action: 'poll_created',
    actorId: member.id,
    actorUsername: member.username,
    targetUserId: member.id,
    targetUsername: member.username,
    summary: `Anonymous Poll #${pollNumber} created in ${channel.name} by @${member.username}`,
    details: question,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: poll,
    state: {
      ...prevState,
      nextPollNumber: pollNumber + 1,
      polls: [poll, ...prevState.polls],
      moderationLogs: [logEntry, ...prevState.moderationLogs],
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
  if (poll.status !== 'active') {
    return { ok: false, code: 'VALIDATION', error: 'This poll is closed.', state: prevState };
  }
  const member = prevState.members.find((m) => m.id === input.userId);
  if (!member || member.removedFromServer) {
    return { ok: false, code: 'REMOVED', error: 'Member cannot vote.', state: prevState };
  }
  const targetOption = poll.options.find((o) => o.id === input.optionId);
  if (!targetOption) {
    return { ok: false, code: 'NOT_FOUND', error: 'Poll option not found.', state: prevState };
  }

  let nextVoterRecords = [...poll.voterRecords];
  let nextOptions = poll.options.map((o) => ({ ...o }));

  if (!poll.allowMultiple) {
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
  };

  return {
    ok: true,
    data: updatedPoll,
    state: {
      ...prevState,
      polls: prevState.polls.map((p) => (p.id === poll.id ? updatedPoll : p)),
    },
  };
}

export function fileReport(
  prevState: BotState,
  input: { confessionId: string; reporterId: string; reason: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<Report> {
  const confession = prevState.confessions.find((c) => c.id === input.confessionId);
  if (!confession) {
    return { ok: false, code: 'NOT_FOUND', error: 'Confession not found.', state: prevState };
  }
  const reporter = prevState.members.find((m) => m.id === input.reporterId);
  if (!reporter || reporter.removedFromServer) {
    return { ok: false, code: 'NOT_FOUND', error: 'Reporting member not found.', state: prevState };
  }
  const reason = input.reason.trim();
  if (!reason) {
    return { ok: false, code: 'VALIDATION', error: 'Please provide a reason for the report.', state: prevState };
  }

  const report: Report = {
    id: makeId('repcase'),
    confessionId: confession.id,
    confessionNumber: confession.number,
    reporterId: reporter.id,
    reporterUsername: reporter.username,
    reason,
    status: 'open',
    createdAt: nowIso,
  };

  const logEntry: ModerationLog = {
    id: makeId('log'),
    action: 'report_filed',
    actorId: reporter.id,
    actorUsername: reporter.username,
    targetUserId: confession.authorId,
    targetUsername: confession.authorUsername,
    targetConfessionNumber: confession.number,
    summary: `Report filed against Confession #${confession.number} (author: @${confession.authorUsername})`,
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
          { targetUserId: targetConf.authorId, adminId: input.adminId, reason: report.reason },
          nowIso,
        ).state;
      } else {
        nextState = removeMemberFromServer(
          nextState,
          { targetUserId: targetConf.authorId, adminId: input.adminId, reason: report.reason },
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
  input: { targetUserId: string; adminId: string; reason?: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<GuildMember> {
  const target = prevState.members.find((m) => m.id === input.targetUserId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';
  const reason = input.reason?.trim() || 'Banned from submitting confessions by moderator';

  const updatedMember: GuildMember = {
    ...target,
    confessionBanned: true,
    banReason: reason,
    bannedAt: nowIso,
    warningCount: target.warningCount + 1,
  };

  const logEntry: ModerationLog = {
    id: makeId('log'),
    action: 'confess_banned',
    actorId: input.adminId,
    actorUsername: adminName,
    targetUserId: target.id,
    targetUsername: target.username,
    summary: `Banned @${target.username} from confessions`,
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
  input: { targetUserId: string; adminId: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<GuildMember> {
  const target = prevState.members.find((m) => m.id === input.targetUserId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';

  const updatedMember: GuildMember = {
    ...target,
    confessionBanned: false,
    banReason: undefined,
    bannedAt: undefined,
  };

  const logEntry: ModerationLog = {
    id: makeId('log'),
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
  input: { targetUserId: string; adminId: string; reason?: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<GuildMember> {
  const target = prevState.members.find((m) => m.id === input.targetUserId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  if (target.role === 'admin') {
    return { ok: false, code: 'VALIDATION', error: 'Cannot remove a server administrator.', state: prevState };
  }
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';
  const reason = input.reason?.trim() || 'Removed from server for inappropriate confessions';

  const updatedMember: GuildMember = {
    ...target,
    confessionBanned: true,
    removedFromServer: true,
    banReason: reason,
    bannedAt: target.bannedAt || nowIso,
    removedReason: reason,
    removedAt: nowIso,
  };

  const updatedConfessions = prevState.confessions.map((c) =>
    c.authorId === target.id && c.status === 'pending'
      ? { ...c, status: 'rejected' as const, reviewedBy: adminName, reviewedAt: nowIso, reviewNote: reason }
      : c,
  );

  const logEntry: ModerationLog = {
    id: makeId('log'),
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
  input: { targetUserId: string; adminId: string },
  nowIso: string = new Date().toISOString(),
): EngineResult<GuildMember> {
  const target = prevState.members.find((m) => m.id === input.targetUserId);
  if (!target) {
    return { ok: false, code: 'NOT_FOUND', error: 'Member not found.', state: prevState };
  }
  const admin = prevState.members.find((m) => m.id === input.adminId);
  const adminName = admin?.username || 'admin';

  const updatedMember: GuildMember = {
    ...target,
    removedFromServer: false,
    confessionBanned: false,
    removedReason: undefined,
    removedAt: undefined,
    banReason: undefined,
    bannedAt: undefined,
  };

  const logEntry: ModerationLog = {
    id: makeId('log'),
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
): EngineResult<BotSettings> {
  const nextSettings: BotSettings = {
    ...prevState.settings,
    ...partial,
    channels: partial.channels && partial.channels.length > 0 ? partial.channels : prevState.settings.channels,
  };

  const admin = prevState.members.find((m) => m.id === adminId);
  const adminName = admin?.username || 'admin';

  const logEntry: ModerationLog = {
    id: makeId('log'),
    action: 'settings_updated',
    actorId: adminId,
    actorUsername: adminName,
    summary: `Server configuration updated by @${adminName}`,
    details: `Review mode: ${nextSettings.reviewMode ? 'On' : 'Off'} · Channels: ${nextSettings.channels.length} · Cooldown: ${nextSettings.cooldownSeconds}s`,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: nextSettings,
    state: {
      ...prevState,
      settings: nextSettings,
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

export function setNextConfessionNumber(
  prevState: BotState,
  nextNumber: number,
  adminId: string,
  nowIso: string = new Date().toISOString(),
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

  const admin = prevState.members.find((m) => m.id === adminId);
  const adminName = admin?.username || 'admin';

  const logEntry: ModerationLog = {
    id: makeId('log'),
    action: 'settings_updated',
    actorId: adminId,
    actorUsername: adminName,
    summary: `Next confession number set to #${cleanNum} by @${adminName}`,
    details: `Confession counter changed from #${prevState.nextConfessionNumber} to #${cleanNum}`,
    createdAt: nowIso,
  };

  return {
    ok: true,
    data: cleanNum,
    state: {
      ...prevState,
      nextConfessionNumber: cleanNum,
      moderationLogs: [logEntry, ...prevState.moderationLogs],
    },
  };
}

