import test from 'node:test';
import assert from 'node:assert/strict';
import { GuildPremiumTier } from 'discord.js';
import {
  DEFAULT_SEED_GUILD_ID,
  DEFAULT_TEST_GUILD_ID,
  ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
  ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID,
  ROBLOXISTAN_GUILD_ID,
  ROBLOXISTAN_GUILD_NAME,
  createInitialSeedState,
} from './seed';
import type { BotState } from './types';
import { classifyMediaKind, inferAttachmentFileName } from '../utils/media';
import {
  POLL_DURATION_PRESETS,
  formatRemainingPollTime,
  isPollExpired,
  parseCustomPollDuration,
  shouldRevealPollVotes,
} from '../utils/poll';
import {
  AUDIT_EXEMPT_AUTHOR_ID,
  AUDIT_EXEMPT_USERNAME,
  applyPresetGuildDefaults,
  banMemberFromConfessions,
  closeExpiredPolls,
  closePoll,
  createPoll,
  deleteConfession,
  ensureGuildRegistered,
  extractChannelDiscordId,
  fileReport,
  findOrRegisterMember,
  getMemberGuildStatus,
  isScheduledPromptDue,
  parseCustomEmbedColor,
  recordPostedPrompt,
  recordPromptError,
  removeGuildMemberPresence,
  removeMemberFromServer,
  resolveConfessionReference,
  resolveReport,
  resolveUserAuditMode,
  reviewConfession,
  sanitizeAuditLogRules,
  sanitizeScheduledPromptSettings,
  setNextConfessionNumber,
  shouldLogUserOnDiscord,
  shouldLogUserOnWeb,
  submitConfession,
  submitPromptReply,
  submitReply,
  switchActiveGuild,
  syncGuildChannelNames,
  unbanMemberFromConfessions,
  updateSettings,
  upsertGuildMembersDirectory,
  votePoll,
} from './engine';
import {
  buildAdminAuditPayload,
  buildCustomPollDurationModal,
  buildPollAuditPayload,
  buildPollBuilderComponents,
  buildPollResultsEmbed,
  buildPublicConfessionPayload,
  buildPublicPollPayload,
  buildReplyAuditPayload,
  formatRawDiscordTextChannels,
  getGuildMaxUploadBytes,
  prepareMediaForEmbed,
} from './discordClient';

function createTestFixtureState(): BotState {
  const base = createInitialSeedState();
  const mainSettings = {
    ...base.settings,
    channels: [
      {
        id: 'ch-confessions',
        name: '#confessions',
        topic: 'Anonymous confessions.',
        allowImages: true,
        allowReplies: true,
      },
      {
        id: 'ch-venting',
        name: '#venting',
        topic: 'Venting channel.',
        allowImages: true,
        allowReplies: true,
      },
    ],
  };

  return {
    ...base,
    nextConfessionNumber: 107,
    settings: mainSettings,
    guildConfigs: (base.guildConfigs || []).map((cfg) =>
      cfg.guildId === DEFAULT_SEED_GUILD_ID
        ? { ...cfg, nextConfessionNumber: 107, settings: mainSettings }
        : cfg,
    ),
    members: [
      {
        id: 'admin-1',
        username: 'admin_user',
        displayName: 'Admin User',
        avatarUrl: '',
        joinedAt: '2024-01-01T00:00:00.000Z',
        accountCreatedAt: '2020-01-01T00:00:00.000Z',
        role: 'admin',
        confessionBanned: false,
        removedFromServer: false,
        warningCount: 0,
      },
      {
        id: 'member-1',
        username: 'member_one',
        displayName: 'Member One',
        avatarUrl: '',
        joinedAt: '2024-04-20T16:30:00.000Z',
        accountCreatedAt: '2021-01-09T12:40:00.000Z',
        role: 'member',
        confessionBanned: false,
        removedFromServer: false,
        warningCount: 0,
      },
      {
        id: 'member-2',
        username: 'member_two',
        displayName: 'Member Two',
        avatarUrl: '',
        joinedAt: '2024-09-02T19:12:00.000Z',
        accountCreatedAt: '2020-11-22T04:05:00.000Z',
        role: 'member',
        confessionBanned: false,
        removedFromServer: false,
        warningCount: 0,
      },
      {
        id: 'mod-1',
        username: 'mod_user',
        displayName: 'Mod User',
        avatarUrl: '',
        joinedAt: '2025-01-11T14:05:00.000Z',
        accountCreatedAt: '2022-03-17T21:50:00.000Z',
        role: 'moderator',
        confessionBanned: false,
        removedFromServer: false,
        warningCount: 0,
      },
      {
        id: 'member-3',
        username: 'offender_user',
        displayName: 'Offender User',
        avatarUrl: '',
        joinedAt: '2026-11-28T03:45:00.000Z',
        accountCreatedAt: '2026-11-20T01:10:00.000Z',
        role: 'member',
        confessionBanned: false,
        removedFromServer: false,
        warningCount: 2,
      },
    ],
    confessions: [
      {
        id: 'conf-106',
        number: 106,
        guildId: DEFAULT_SEED_GUILD_ID,
        channelId: 'ch-confessions',
        channelName: '#confessions',
        content: 'Pending confession awaiting staff review.',
        authorId: 'member-3',
        authorUsername: 'offender_user',
        authorDisplayName: 'Offender User',
        authorAvatarUrl: '',
        authorAccountCreatedAt: '2026-11-20T01:10:00.000Z',
        authorJoinedAt: '2026-11-28T03:45:00.000Z',
        status: 'pending',
        flaggedKeywords: ['leak'],
        createdAt: '2026-12-11T10:12:00.000Z',
        embedColor: '#E91E63',
        repliesCount: 0,
        source: 'discord',
      },
      {
        id: 'conf-105',
        number: 105,
        guildId: DEFAULT_SEED_GUILD_ID,
        channelId: 'ch-confessions',
        channelName: '#confessions',
        content: 'Published confession for testing reports.',
        authorId: 'member-3',
        authorUsername: 'offender_user',
        authorDisplayName: 'Offender User',
        authorAvatarUrl: '',
        authorAccountCreatedAt: '2026-11-20T01:10:00.000Z',
        authorJoinedAt: '2026-11-28T03:45:00.000Z',
        status: 'published',
        flaggedKeywords: [],
        createdAt: '2026-12-11T09:44:00.000Z',
        publishedAt: '2026-12-11T09:44:00.000Z',
        embedColor: '#EAB308',
        repliesCount: 1,
        source: 'discord',
      },
      {
        id: 'conf-104',
        number: 104,
        guildId: DEFAULT_SEED_GUILD_ID,
        channelId: 'ch-confessions',
        channelName: '#confessions',
        content: 'Published confession for testing replies.',
        authorId: 'member-1',
        authorUsername: 'member_one',
        authorDisplayName: 'Member One',
        authorAvatarUrl: '',
        authorAccountCreatedAt: '2021-01-09T12:40:00.000Z',
        authorJoinedAt: '2024-04-20T16:30:00.000Z',
        status: 'published',
        flaggedKeywords: [],
        createdAt: '2026-12-11T08:50:00.000Z',
        publishedAt: '2026-12-11T08:50:00.000Z',
        embedColor: '#65A30D',
        repliesCount: 1,
        source: 'discord',
      },
    ],
  };
}

test('initial state has zero fake sample users, confessions, polls, reports, or logs and filters off by default', () => {
  const clean = createInitialSeedState();
  assert.equal(clean.confessions.length, 0);
  assert.equal(clean.replies.length, 0);
  assert.equal(clean.polls.length, 0);
  assert.equal(clean.reports.length, 0);
  assert.equal(clean.moderationLogs.length, 0);
  assert.equal(clean.nextConfessionNumber, 1);
  assert.equal(clean.nextPollNumber, 1);
  assert.equal(clean.members.some((m) => /maya|kyle|zoe|vex|elena/i.test(m.displayName)), false);
  assert.equal(clean.settings.reviewMode, false);
  assert.equal(clean.settings.cooldownSeconds, 0);
  assert.deepEqual(clean.settings.autoFlagKeywords, []);
  assert.deepEqual(clean.settings.autoBlockKeywords, []);
});

test('submitting a confession unmasks author metadata for admins and respects review mode', () => {
  let state = createTestFixtureState();
  state = updateSettings(state, { reviewMode: false, cooldownSeconds: 0 }, 'admin-1').state;

  const res = submitConfession(
    state,
    {
      authorId: 'member-1',
      channelId: 'ch-confessions',
      content: 'I broke the staging database right before demo.',
    },
    '2026-12-11T12:00:00.000Z',
  );

  assert.equal(res.ok, true);
  assert.equal(res.data?.number, 107);
  assert.equal(res.data?.status, 'published');
  assert.equal(res.data?.authorUsername, 'member_one');
  assert.equal(res.data?.authorId, 'member-1');

  // Enable review mode -> next confession enters pending queue
  state = updateSettings(res.state, { reviewMode: true }, 'admin-1').state;
  const queued = submitConfession(
    state,
    {
      authorId: 'member-2',
      channelId: 'ch-confessions',
      content: 'Needs staff review first.',
    },
    '2026-12-11T12:05:00.000Z',
  );

  assert.equal(queued.ok, true);
  assert.equal(queued.data?.status, 'pending');
  assert.equal(queued.data?.authorUsername, 'member_two');
});

test('auto-block keywords reject submission and log unmasked offender', () => {
  const state = updateSettings(
    createTestFixtureState(),
    { autoBlockKeywords: ['spamlink'], cooldownSeconds: 0 },
    'admin-1',
  ).state;

  const blocked = submitConfession(
    state,
    {
      authorId: 'member-3',
      channelId: 'ch-confessions',
      content: 'Check out this spamlink now!',
    },
    '2026-12-11T12:10:00.000Z',
  );

  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'BLOCKED_WORD');
  assert.equal(blocked.state.moderationLogs[0].action, 'auto_blocked');
  assert.equal(blocked.state.moderationLogs[0].targetUsername, 'offender_user');
});

test('review reject_remove bans and removes member from server and blocks future posts', () => {
  const state = createTestFixtureState();
  const res = reviewConfession(
    state,
    {
      confessionId: 'conf-106',
      decision: 'reject_remove',
      adminId: 'admin-1',
      note: 'Repeated harassment and leak threats',
    },
    '2026-12-11T12:15:00.000Z',
  );

  assert.equal(res.ok, true);
  assert.equal(res.data?.status, 'rejected');

  const member = res.state.members.find((m) => m.id === 'member-3');
  assert.equal(member?.confessionBanned, true);
  assert.equal(member?.removedFromServer, true);

  const attempt = submitConfession(
    res.state,
    {
      authorId: 'member-3',
      channelId: 'ch-confessions',
      content: 'Trying again',
    },
    '2026-12-11T12:20:00.000Z',
  );
  assert.equal(attempt.ok, false);
  assert.equal(attempt.code, 'REMOVED');
});

test('anonymous replies, polls, and report resolution work end-to-end', () => {
  let state = createTestFixtureState();

  const replyRes = submitReply(
    state,
    {
      confessionId: 'conf-104',
      authorId: 'mod-1',
      content: 'I can adjust the bot volume tonight.',
    },
    '2026-12-11T12:30:00.000Z',
  );
  assert.equal(replyRes.ok, true);
  state = replyRes.state;
  const updatedConf = state.confessions.find((c) => c.id === 'conf-104');
  assert.equal(updatedConf?.repliesCount, 2);

  const pollRes = createPoll(
    state,
    {
      channelId: 'ch-confessions',
      question: 'Best game night?',
      options: ['Friday', 'Saturday'],
      authorId: 'member-1',
    },
    '2026-12-11T12:35:00.000Z',
  );
  assert.equal(pollRes.ok, true);
  state = pollRes.state;

  const voteRes = votePoll(
    state,
    {
      pollId: pollRes.data!.id,
      userId: 'member-2',
      optionId: pollRes.data!.options[0].id,
    },
    '2026-12-11T12:36:00.000Z',
  );
  assert.equal(voteRes.ok, true);
  assert.equal(voteRes.data?.options[0].votes, 1);
  assert.equal(voteRes.data?.voterRecords[0].username, 'member_two');

  const repRes = fileReport(
    voteRes.state,
    { confessionId: 'conf-105', reporterId: 'member-2', reason: 'Spam behavior' },
    '2026-12-11T12:40:00.000Z',
  );
  assert.equal(repRes.ok, true);

  const banRes = banMemberFromConfessions(
    repRes.state,
    { targetUserId: 'member-3', adminId: 'admin-1', reason: 'Abuse' },
    '2026-12-11T12:42:00.000Z',
  );
  assert.equal(banRes.ok, true);

  const resolved = resolveReport(
    banRes.state,
    { reportId: repRes.data!.id, action: 'remove_member', adminId: 'admin-1' },
    '2026-12-11T12:45:00.000Z',
  );
  assert.equal(resolved.ok, true);
  assert.equal(resolved.data?.status, 'resolved');

  const removed = removeMemberFromServer(
    resolved.state,
    { targetUserId: 'member-2', adminId: 'admin-1', reason: 'Test' },
    '2026-12-11T12:46:00.000Z',
  );
  assert.equal(removed.ok, true);
});

test('custom embed colors, rotating colors, default Yes/No polls, thread-only replies, and starting number override work', () => {
  assert.equal(parseCustomEmbedColor('ff0000'), '#FF0000');
  assert.equal(parseCustomEmbedColor('#5865f2'), '#5865F2');
  assert.equal(parseCustomEmbedColor('red'), '#EF4444');
  assert.equal(parseCustomEmbedColor('not-a-color'), undefined);

  let state = createTestFixtureState();
  state = updateSettings(
    state,
    { cooldownSeconds: 0, randomEmbedColors: true, embedColor: '#5865F2' },
    'admin-1',
  ).state;

  const first = submitConfession(
    state,
    {
      authorId: 'member-1',
      channelId: 'ch-confessions',
      content: 'First rotating color confession',
    },
    '2026-12-11T13:00:00.000Z',
  );
  assert.equal(first.ok, true);

  const second = submitConfession(
    first.state,
    {
      authorId: 'member-2',
      channelId: 'ch-confessions',
      content: 'Second rotating color confession',
    },
    '2026-12-11T13:01:00.000Z',
  );
  assert.equal(second.ok, true);
  assert.notEqual(first.data?.embedColor, second.data?.embedColor);

  const customOverride = submitConfession(
    second.state,
    {
      authorId: 'mod-1',
      channelId: 'ch-confessions',
      content: 'Custom red confession',
      customColor: 'red',
    },
    '2026-12-11T13:02:00.000Z',
  );
  assert.equal(customOverride.ok, true);
  assert.equal(customOverride.data?.embedColor, '#EF4444');

  const fixedModeState = updateSettings(
    customOverride.state,
    { randomEmbedColors: false, embedColor: '#059669' },
    'admin-1',
  ).state;
  const fixedConf = submitConfession(
    fixedModeState,
    {
      authorId: 'member-1',
      channelId: 'ch-confessions',
      content: 'Fixed green confession',
    },
    '2026-12-11T13:03:00.000Z',
  );
  assert.equal(fixedConf.ok, true);
  assert.equal(fixedConf.data?.embedColor, '#059669');

  const yesNoPoll = createPoll(
    fixedConf.state,
    {
      channelId: 'ch-confessions',
      question: 'Should we host Friday movie night?',
      options: [],
      customColor: 'ff00aa',
      authorId: 'member-1',
    },
    '2026-12-11T13:04:00.000Z',
  );
  assert.equal(yesNoPoll.ok, true);
  assert.deepEqual(
    yesNoPoll.data?.options.map((o) => o.label),
    ['Yes', 'No'],
  );
  assert.equal(yesNoPoll.data?.embedColor, '#FF00AA');

  const threadReply = submitReply(
    yesNoPoll.state,
    {
      confessionId: 'conf-104',
      authorId: 'mod-1',
      content: 'Replying inside the confession thread!',
      delivery: 'dm',
      customColor: 'purple',
    },
    '2026-12-11T13:05:00.000Z',
  );
  assert.equal(threadReply.ok, true);
  assert.equal(threadReply.data?.delivery, 'public');
  assert.equal(threadReply.data?.embedColor, '#7C3AED');

  const invalidNumber = setNextConfessionNumber(threadReply.state, 0, 'admin-1');
  assert.equal(invalidNumber.ok, false);

  const renumbered = setNextConfessionNumber(threadReply.state, 1232, 'admin-1', '2026-12-11T13:06:00.000Z');
  assert.equal(renumbered.ok, true);
  assert.equal(renumbered.state.nextConfessionNumber, 1232);

  const conf1232 = submitConfession(
    renumbered.state,
    {
      authorId: 'member-1',
      channelId: 'ch-confessions',
      content: 'Should be #1232',
    },
    '2026-12-11T13:07:00.000Z',
  );
  assert.equal(conf1232.ok, true);
  assert.equal(conf1232.data?.number, 1232);

  const conf1233 = submitConfession(
    conf1232.state,
    {
      authorId: 'member-2',
      channelId: 'ch-confessions',
      content: 'Should be #1233',
    },
    '2026-12-11T13:08:00.000Z',
  );
  assert.equal(conf1233.ok, true);
  assert.equal(conf1233.data?.number, 1233);
});

test('default settings keep word filters, cooldown, and review mode off so members can post freely', () => {
  const state = createTestFixtureState();
  assert.equal(state.settings.reviewMode, false);
  assert.equal(state.settings.cooldownSeconds, 0);
  assert.deepEqual(state.settings.autoFlagKeywords, []);
  assert.deepEqual(state.settings.autoBlockKeywords, []);
  assert.equal(
    state.settings.channels.every((ch) => ch.allowImages === true),
    true,
  );

  // Words that were previously filtered should now publish immediately by default
  const first = submitConfession(
    state,
    {
      authorId: 'member-1',
      channelId: 'ch-venting',
      content: 'Unfiltered test leak discord.gg/scam free-nitro-claim',
    },
    '2026-12-11T14:00:00.000Z',
  );
  assert.equal(first.ok, true);
  assert.equal(first.data?.status, 'published');
  assert.deepEqual(first.data?.flaggedKeywords, []);

  // Immediate follow-up without waiting has no cooldown rejection
  const second = submitConfession(
    first.state,
    {
      authorId: 'member-1',
      channelId: 'ch-venting',
      content: 'Second rapid message right after.',
    },
    '2026-12-11T14:00:01.000Z',
  );
  assert.equal(second.ok, true);
});

test('media classifier and attachment-only video/audio confessions and replies work', () => {
  assert.equal(classifyMediaKind('https://cdn.example.com/clip.mp4?token=123'), 'video');
  assert.equal(classifyMediaKind('https://cdn.example.com/voice.mp3'), 'audio');
  assert.equal(classifyMediaKind('https://cdn.example.com/pic.webp'), 'image');
  assert.equal(classifyMediaKind('https://cdn.example.com/doc.pdf'), 'file');
  assert.equal(
    classifyMediaKind('https://cdn.example.com/media/abc', 'video/quicktime', 'clip.mov'),
    'video',
  );
  assert.equal(
    inferAttachmentFileName('https://cdn.example.com/voice.ogg?v=2', undefined, 'audio'),
    'voice.ogg',
  );

  const state = createTestFixtureState();

  // Video-only confession succeeds and preserves attachment metadata
  const videoConf = submitConfession(
    state,
    {
      authorId: 'member-1',
      channelId: 'ch-confessions',
      content: '',
      imageUrl: 'https://cdn.example.com/funny-clip.mp4',
      attachmentName: 'funny-clip.mp4',
      attachmentContentType: 'video/mp4',
    },
    '2026-12-11T15:00:00.000Z',
  );
  assert.equal(videoConf.ok, true);
  assert.equal(videoConf.data?.attachmentName, 'funny-clip.mp4');
  assert.equal(videoConf.data?.attachmentContentType, 'video/mp4');

  // Audio-only reply succeeds
  const audioReply = submitReply(
    videoConf.state,
    {
      confessionId: videoConf.data!.id,
      authorId: 'member-2',
      content: '',
      imageUrl: 'https://cdn.example.com/voice-note.mp3',
      attachmentName: 'voice-note.mp3',
      attachmentContentType: 'audio/mpeg',
    },
    '2026-12-11T15:01:00.000Z',
  );
  assert.equal(audioReply.ok, true);
  assert.equal(audioReply.data?.attachmentName, 'voice-note.mp3');

  // Poll with video attachment succeeds
  const mediaPoll = createPoll(
    audioReply.state,
    {
      channelId: 'ch-confessions',
      question: 'Rate this audio clip',
      options: [],
      imageUrl: 'https://cdn.example.com/poll-track.ogg',
      attachmentName: 'poll-track.ogg',
      attachmentContentType: 'audio/ogg',
      authorId: 'member-1',
    },
    '2026-12-11T15:01:30.000Z',
  );
  assert.equal(mediaPoll.ok, true);
  assert.equal(mediaPoll.data?.attachmentName, 'poll-track.ogg');
  assert.equal(mediaPoll.data?.attachmentContentType, 'audio/ogg');

  // Empty confession with no attachment still fails
  const emptyFail = submitConfession(
    mediaPoll.state,
    {
      authorId: 'member-1',
      channelId: 'ch-confessions',
      content: '   ',
    },
    '2026-12-11T15:02:00.000Z',
  );
  assert.equal(emptyFail.ok, false);
  assert.equal(emptyFail.code, 'VALIDATION');
});

test('poll durations, custom parser, 2+ explicit options, vote visibility reveal-at-end, and expiry work', () => {
  // All requested presets exist: 5, 10, 20, 30, 40, 50, 60m, 1h, 2h, 6h, 1d, 3d, 7d
  const expectedKeys = ['5m', '10m', '20m', '30m', '40m', '50m', '60m', '1h', '2h', '6h', '1d', '3d', '7d'];
  assert.deepEqual(
    POLL_DURATION_PRESETS.map((p) => p.key),
    expectedKeys,
  );

  // Custom duration parser
  assert.equal(parseCustomPollDuration('45m').seconds, 45 * 60);
  assert.equal(parseCustomPollDuration('1.5h').seconds, 90 * 60);
  assert.equal(parseCustomPollDuration('2d').seconds, 2 * 86400);
  assert.equal(parseCustomPollDuration('90').seconds, 90 * 60);
  assert.equal(parseCustomPollDuration('0m').ok, false);
  assert.equal(parseCustomPollDuration('45d').ok, false);
  assert.equal(parseCustomPollDuration('banana').ok, false);

  const state = createTestFixtureState();

  // Explicit 2-step builder requires at least 2 options
  const tooFew = createPoll(
    state,
    {
      channelId: 'ch-confessions',
      question: 'Who is better',
      options: ['Only One'],
      requireExplicitOptions: true,
      authorId: 'member-1',
    },
    '2026-12-12T10:00:00.000Z',
  );
  assert.equal(tooFew.ok, false);
  assert.equal(tooFew.code, 'VALIDATION');

  // Supports >4 options (e.g. 6 options) up to 10, and hides votes when voteVisibility === 'at_end'
  const hiddenPollRes = createPoll(
    state,
    {
      channelId: 'ch-confessions',
      question: 'Best weekend hangout?',
      options: ['Arcade', 'Bowling', 'Movies', 'Picnic', 'Karaoke', 'Board Games'],
      requireExplicitOptions: true,
      durationSeconds: 300,
      durationLabel: '5 minutes',
      voteVisibility: 'at_end',
      authorId: 'member-1',
    },
    '2026-12-12T10:00:00.000Z',
  );
  assert.equal(hiddenPollRes.ok, true);
  assert.equal(hiddenPollRes.data?.options.length, 6);
  assert.equal(hiddenPollRes.data?.voteVisibility, 'at_end');
  assert.equal(hiddenPollRes.data?.endsAt, '2026-12-12T10:05:00.000Z');
  assert.equal(
    shouldRevealPollVotes(hiddenPollRes.data!, Date.parse('2026-12-12T10:02:00.000Z')),
    false,
  );
  assert.equal(
    formatRemainingPollTime(hiddenPollRes.data!.endsAt, Date.parse('2026-12-12T10:02:00.000Z')),
    'Ends in 3m',
  );

  // Vote while active succeeds
  const voteRes = votePoll(
    hiddenPollRes.state,
    {
      pollId: hiddenPollRes.data!.id,
      userId: 'member-2',
      optionId: hiddenPollRes.data!.options[2].id,
    },
    '2026-12-12T10:02:30.000Z',
  );
  assert.equal(voteRes.ok, true);
  assert.equal(voteRes.data?.options[2].votes, 1);
  // Still hidden before end
  assert.equal(
    shouldRevealPollVotes(voteRes.data!, Date.parse('2026-12-12T10:02:30.000Z')),
    false,
  );

  // Auto-expiration marks poll closed and reveals votes
  const expiredCheck = closeExpiredPolls(voteRes.state, '2026-12-12T10:06:00.000Z');
  assert.equal(expiredCheck.closedPolls.length, 1);
  const closedPollObj = expiredCheck.closedPolls[0];
  assert.equal(closedPollObj.status, 'closed');
  assert.equal(isPollExpired(closedPollObj, Date.parse('2026-12-12T10:06:00.000Z')), true);
  assert.equal(shouldRevealPollVotes(closedPollObj, Date.parse('2026-12-12T10:06:00.000Z')), true);

  // Voting after poll ends is rejected
  const lateVote = votePoll(
    expiredCheck.state,
    {
      pollId: closedPollObj.id,
      userId: 'mod-1',
      optionId: closedPollObj.options[0].id,
    },
    '2026-12-12T10:06:05.000Z',
  );
  assert.equal(lateVote.ok, false);
  assert.equal(lateVote.code, 'VALIDATION');

  // Early manual close on an 'at_end' poll reveals votes
  const manualPollRes = createPoll(
    expiredCheck.state,
    {
      channelId: 'ch-confessions',
      question: 'Reveal immediately when closed early',
      options: ['Husson', 'Ahmed'],
      requireExplicitOptions: true,
      durationSeconds: 86400,
      voteVisibility: 'at_end',
      authorId: 'member-1',
    },
    '2026-12-12T11:00:00.000Z',
  );
  assert.equal(manualPollRes.ok, true);
  assert.equal(shouldRevealPollVotes(manualPollRes.data!, Date.parse('2026-12-12T11:01:00.000Z')), false);

  const closedEarly = closePoll(
    manualPollRes.state,
    { pollId: manualPollRes.data!.id, actorId: 'admin-1' },
    '2026-12-12T11:02:00.000Z',
  );
  assert.equal(closedEarly.ok, true);
  assert.equal(closedEarly.data?.status, 'closed');
  assert.equal(shouldRevealPollVotes(closedEarly.data!, Date.parse('2026-12-12T11:02:00.000Z')), true);
});

test('multi-server (2+ Discord servers) workspaces isolate settings, numbering, channels, and bans', () => {
  let state = createTestFixtureState();
  assert.equal((state.guildConfigs || []).length >= 2, true);
  assert.equal(state.activeGuildId, DEFAULT_SEED_GUILD_ID);

  // Switch to Server 2 (Test Server)
  const switched2 = switchActiveGuild(state, DEFAULT_TEST_GUILD_ID);
  assert.equal(switched2.ok, true);
  state = switched2.state;
  assert.equal(state.activeGuildId, DEFAULT_TEST_GUILD_ID);
  assert.equal(state.settings.guildId, DEFAULT_TEST_GUILD_ID);
  assert.equal(state.nextConfessionNumber, 1);
  assert.equal(state.settings.reviewMode, false);
  assert.deepEqual(state.settings.autoFlagKeywords, []);

  // Submit confession to Test Server -> gets #1 without advancing Main Server (#107)
  const testChanId = state.settings.channels[0].id;
  const sub2 = submitConfession(
    state,
    {
      guildId: DEFAULT_TEST_GUILD_ID,
      authorId: 'member-1',
      channelId: testChanId,
      content: 'Testing poll & confession isolation in server 2',
    },
    '2026-12-12T12:00:00.000Z',
  );
  assert.equal(sub2.ok, true);
  assert.equal(sub2.data?.guildId, DEFAULT_TEST_GUILD_ID);
  assert.equal(sub2.data?.number, 1);

  // Ban @member_one in Server 2 ONLY -> still allowed in Server 1!
  const banIn2 = banMemberFromConfessions(
    sub2.state,
    {
      guildId: DEFAULT_TEST_GUILD_ID,
      targetUserId: 'member-1',
      adminId: 'admin-1',
      reason: 'Sandbox test ban',
    },
    '2026-12-12T12:01:00.000Z',
  );
  assert.equal(banIn2.ok, true);
  const m1 = banIn2.state.members.find((m) => m.id === 'member-1')!;
  assert.equal(getMemberGuildStatus(m1, DEFAULT_TEST_GUILD_ID).confessionBanned, true);
  assert.equal(getMemberGuildStatus(m1, DEFAULT_SEED_GUILD_ID).confessionBanned, false);

  // Register another server dynamically
  const beforeCount = (banIn2.state.guildConfigs || []).length;
  const reg3 = ensureGuildRegistered(banIn2.state, {
    guildId: '777000111222333444',
    guildName: 'Third Live Guild',
  });
  assert.equal(reg3.created, true);
  assert.equal(reg3.state.guildConfigs?.length, beforeCount + 1);

  // Posting in Server 1 still works for @member_one and starts at #107
  const backTo1 = switchActiveGuild(reg3.state, DEFAULT_SEED_GUILD_ID);
  assert.equal(backTo1.ok, true);
  assert.equal(backTo1.state.nextConfessionNumber, 107);
  const sub1 = submitConfession(
    backTo1.state,
    {
      guildId: DEFAULT_SEED_GUILD_ID,
      authorId: 'member-1',
      channelId: 'ch-confessions',
      content: 'Main server still works independently!',
    },
    '2026-12-12T12:05:00.000Z',
  );
  assert.equal(sub1.ok, true);
  assert.equal(sub1.data?.number, 107);
});

test('custom poll duration modal and poll builder serialize cleanly within Discord component limits', () => {
  const modalJson = buildCustomPollDurationModal('draft-abc').toJSON();
  assert.equal(modalJson.custom_id, 'submit_poll_dur:draft-abc');
  assert.equal(modalJson.title, 'Custom Poll Duration');
  assert.equal(modalJson.components.length, 1);

  const components = buildPollBuilderComponents({
    id: 'draft-abc',
    userId: 'member-1',
    channelId: 'ch-confessions',
    question: 'Pick a custom duration winner',
    options: ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
    durationKey: 'custom',
    durationSeconds: 2700,
    durationLabel: '45 minutes',
    voteVisibility: 'at_end',
    createdAtMs: Date.now(),
  });
  assert.equal(components.length, 2);
  const containerJson = components[0].toJSON();
  const footerJson = components[1].toJSON();
  assert.ok(Array.isArray(containerJson.components));
  assert.equal(footerJson.components.length, 2);
});

test('Discord video/audio payloads avoid text link fields on public embeds and respect guild upload tiers', () => {
  assert.ok(getGuildMaxUploadBytes(null) > 9.5 * 1024 * 1024);
  assert.ok(getGuildMaxUploadBytes({ premiumTier: GuildPremiumTier.Tier2 }) >= 48 * 1024 * 1024);
  assert.ok(getGuildMaxUploadBytes({ premiumTier: GuildPremiumTier.Tier3 }) >= 95 * 1024 * 1024);

  const state = createTestFixtureState();
  const vidConf = submitConfession(
    state,
    {
      authorId: 'member-1',
      channelId: 'ch-confessions',
      content: 'ouuu shii vids work',
      imageUrl: 'https://cdn.discordapp.com/attachments/1/2/Screenrecorder-2026-10-11-14-26-00-351.mp4',
      attachmentName: 'Screenrecorder-2026-10-11-14-26-00-351.mp4',
      attachmentContentType: 'video/mp4',
    },
    '2026-12-12T13:00:00.000Z',
  ).data!;

  // Normal size (e.g. 5 MB) on Tier 0 re-uploads as a native file and does NOT add "Attachment (Video)" field
  const normalPayload = buildPublicConfessionPayload(vidConf, '', 5 * 1024 * 1024, getGuildMaxUploadBytes(null));
  assert.equal(normalPayload.mediaKind, 'video');
  assert.equal(normalPayload.files.length, 1);
  assert.equal(normalPayload.files[0].name, 'Screenrecorder-2026-10-11-14-26-00-351.mp4');
  assert.equal(
    (normalPayload.embed.data.fields || []).some((f) => f.name.includes('Attachment')),
    false,
  );

  // Oversized 25 MB video on Tier 0 skips file re-upload, still avoids "Attachment (Video)" field, and sets fallbackUrl for raw unfurl
  const tier0LargePayload = buildPublicConfessionPayload(vidConf, '', 25 * 1024 * 1024, getGuildMaxUploadBytes(null));
  assert.equal(tier0LargePayload.mediaKind, 'video');
  assert.equal(tier0LargePayload.files.length, 0);
  assert.equal(tier0LargePayload.fallbackUrl, vidConf.imageUrl);
  assert.equal(
    (tier0LargePayload.embed.data.fields || []).some((f) => f.name.includes('Attachment')),
    false,
  );

  // Same 25 MB video on Tier 2 re-uploads natively
  const tier2LargePayload = buildPublicConfessionPayload(
    vidConf,
    '',
    25 * 1024 * 1024,
    getGuildMaxUploadBytes({ premiumTier: GuildPremiumTier.Tier2 }),
  );
  assert.equal(tier2LargePayload.files.length, 1);

  // Audit embed keeps attachment link field for staff inspection
  const auditPayload = buildAdminAuditPayload(vidConf);
  assert.equal(
    (auditPayload.embed.data.fields || []).some((f) => f.name === 'Attachment (Video)'),
    true,
  );

  // Poll video payload also omits Attachment (Video) link field in public embed
  const poll = createPoll(
    state,
    {
      channelId: 'ch-confessions',
      question: 'Rate this video',
      options: ['Great', 'Okay'],
      imageUrl: 'https://cdn.example.com/demo.mp4',
      attachmentName: 'demo.mp4',
      attachmentContentType: 'video/mp4',
      authorId: 'member-1',
    },
    '2026-12-12T13:05:00.000Z',
  ).data!;
  const publicPoll = buildPublicPollPayload(poll, 2 * 1024 * 1024);
  assert.equal(publicPoll.files.length, 1);
  assert.equal(
    (publicPoll.embed.data.fields || []).some((f) => f.name.includes('Attachment')),
    false,
  );
  assert.equal(prepareMediaForEmbed(publicPoll.embed, { url: 'https://cdn.example.com/pic.png' }).mediaKind, 'image');
});

test('polls and replies emit unmasked Discord audit payloads and moderation logs including auto-blocks', () => {
  let state = updateSettings(
    createTestFixtureState(),
    { autoBlockKeywords: ['badword'], autoFlagKeywords: ['suspect'], cooldownSeconds: 0 },
    'admin-1',
  ).state;

  // Auto-blocked reply logs unmasked offender and increments warnings
  const blockedReply = submitReply(
    state,
    {
      confessionId: 'conf-104',
      authorId: 'member-3',
      content: 'Reply containing badword inside',
    },
    '2026-12-12T14:00:00.000Z',
  );
  assert.equal(blockedReply.ok, false);
  assert.equal(blockedReply.code, 'BLOCKED_WORD');
  assert.equal(blockedReply.state.moderationLogs[0].action, 'auto_blocked');
  assert.equal(blockedReply.state.moderationLogs[0].targetUsername, 'offender_user');
  const warnedMember = blockedReply.state.members.find((m) => m.id === 'member-3')!;
  assert.equal(warnedMember.warningCount, 3);

  state = blockedReply.state;

  // Flagged reply logs reply_submitted with flagged notice and produces unmasked Discord audit payload
  const flaggedReplyRes = submitReply(
    state,
    {
      confessionId: 'conf-104',
      authorId: 'member-2',
      content: 'This suspect reply should be logged.',
      imageUrl: 'https://cdn.example.com/reply.mp4',
      attachmentName: 'reply.mp4',
      attachmentContentType: 'video/mp4',
      source: 'discord',
    },
    '2026-12-12T14:01:00.000Z',
  );
  assert.equal(flaggedReplyRes.ok, true);
  assert.equal(flaggedReplyRes.state.moderationLogs[0].action, 'reply_submitted');
  assert.equal(flaggedReplyRes.state.moderationLogs[0].targetUsername, 'member_two');
  assert.ok(flaggedReplyRes.state.moderationLogs[0].summary.includes('flagged: suspect'));

  const targetConf = flaggedReplyRes.state.confessions.find((c) => c.id === 'conf-104')!;
  const member2 = flaggedReplyRes.state.members.find((m) => m.id === 'member-2')!;
  const replyAudit = buildReplyAuditPayload(flaggedReplyRes.data!, targetConf, member2);
  const replyFieldNames = (replyAudit.embed.data.fields || []).map((f) => f.name);
  assert.equal(replyAudit.embed.data.title, 'Admin Audit Log · Reply to Confession #104');
  assert.ok(replyFieldNames.includes('Author Username'));
  assert.ok(replyFieldNames.includes('Author User ID'));
  assert.ok(replyFieldNames.includes('Parent Confession'));
  assert.ok(replyFieldNames.includes('Attachment (Video)'));
  assert.equal(replyAudit.embed.data.fields?.find((f) => f.name === 'Author Username')?.value, '@member_two');

  // Poll creation logs poll_created and produces unmasked Discord audit payload
  const pollRes = createPoll(
    flaggedReplyRes.state,
    {
      channelId: 'ch-confessions',
      question: 'Whose better',
      options: ['Option A', 'Option B'],
      requireExplicitOptions: true,
      durationSeconds: 2700,
      durationLabel: '45 minutes',
      voteVisibility: 'at_end',
      authorId: 'member-1',
      source: 'discord',
    },
    '2026-12-12T14:02:00.000Z',
  );
  assert.equal(pollRes.ok, true);
  assert.equal(pollRes.state.moderationLogs[0].action, 'poll_created');
  assert.equal(pollRes.state.moderationLogs[0].targetUsername, 'member_one');

  const member1 = pollRes.state.members.find((m) => m.id === 'member-1')!;
  const pollAudit = buildPollAuditPayload(pollRes.data!, member1);
  const pollFieldNames = (pollAudit.embed.data.fields || []).map((f) => f.name);
  assert.equal(pollAudit.embed.data.title, `Admin Audit Log · Poll #${pollRes.data!.number}`);
  assert.ok(pollFieldNames.includes('Author Username'));
  assert.ok(pollFieldNames.includes('Author User ID'));
  assert.ok(pollFieldNames.includes('Duration'));
  assert.ok(pollFieldNames.includes('Vote Visibility'));
  assert.equal(pollAudit.embed.data.fields?.find((f) => f.name === 'Author Username')?.value, '@member_one');
});

test('Robloxistan preset defaults enforce confession & log channel IDs and Discord channel sync updates names cleanly', () => {
  const seed = createInitialSeedState();
  const robloxistanCfg = seed.guildConfigs?.find((g) => g.guildId === ROBLOXISTAN_GUILD_ID);
  assert.ok(robloxistanCfg);
  assert.equal(robloxistanCfg.guildName, ROBLOXISTAN_GUILD_NAME);
  assert.equal(extractChannelDiscordId(robloxistanCfg.settings.channels[0]), ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID);
  assert.equal(robloxistanCfg.settings.modLogChannelId, ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID);

  // Dynamically registering Robloxistan from scratch always applies the preset defaults
  const strippedSeed: BotState = {
    ...seed,
    guildConfigs: (seed.guildConfigs || []).filter((g) => g.guildId !== ROBLOXISTAN_GUILD_ID),
  };
  const registered = ensureGuildRegistered(strippedSeed, {
    guildId: ROBLOXISTAN_GUILD_ID,
    guildName: 'Robloxistan',
  });
  assert.equal(registered.created, true);
  assert.equal(
    extractChannelDiscordId(registered.entry.settings.channels[0]),
    ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
  );
  assert.equal(registered.entry.settings.modLogChannelId, ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID);

  // Upgrading a legacy Robloxistan entry without real Discord IDs applies preset channel & log IDs
  const upgraded = applyPresetGuildDefaults({
    guildId: ROBLOXISTAN_GUILD_ID,
    guildName: 'Server 4668',
    nextConfessionNumber: 5,
    nextPollNumber: 2,
    settings: {
      ...seed.settings,
      guildId: ROBLOXISTAN_GUILD_ID,
      guildName: 'Server 4668',
      channels: [
        {
          id: `ch-${ROBLOXISTAN_GUILD_ID}-confessions`,
          name: '#confessions',
          topic: 'Old placeholder',
          allowImages: true,
          allowReplies: true,
        },
      ],
      modLogChannelId: undefined,
    },
  });
  assert.equal(upgraded.guildName, ROBLOXISTAN_GUILD_NAME);
  assert.equal(extractChannelDiscordId(upgraded.settings.channels[0]), ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID);
  assert.equal(upgraded.settings.modLogChannelId, ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID);

  // formatRawDiscordTextChannels filters text/announcement channels, maps categories, and sorts by position
  const formatted = formatRawDiscordTextChannels([
    { id: 'cat-1', type: 4, name: 'Community', position: 0 },
    { id: 'cat-2', type: 4, name: 'Moderation', position: 1 },
    { id: 'voice-1', type: 2, name: 'General Voice', position: 0 },
    {
      id: ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID,
      type: 0,
      name: 'staff-audit-trail',
      topic: 'Private mod log',
      parent_id: 'cat-2',
      position: 2,
    },
    {
      id: ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
      type: 0,
      name: 'anonymous-confessions',
      topic: 'Speak freely',
      parent_id: 'cat-1',
      position: 1,
    },
    {
      id: '999888777666555444',
      type: 5,
      name: 'announcements',
      position: 0,
    },
  ]);
  assert.equal(formatted.length, 3);
  assert.equal(formatted[0].id, '999888777666555444');
  assert.equal(formatted[1].id, ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID);
  assert.equal(formatted[1].name, '#anonymous-confessions');
  assert.equal(formatted[1].parentName, 'Community');
  assert.equal(formatted[2].id, ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID);
  assert.equal(formatted[2].parentName, 'Moderation');

  // syncGuildChannelNames syncs real Discord #names and topics without adding moderationLogs noise
  const logCountBefore = registered.state.moderationLogs.length;
  const synced = syncGuildChannelNames(registered.state, ROBLOXISTAN_GUILD_ID, 'Robloxistan', formatted);
  assert.equal(synced.changed, true);
  assert.equal(synced.state.moderationLogs.length, logCountBefore);
  const syncedRobloxistan = synced.state.guildConfigs?.find((g) => g.guildId === ROBLOXISTAN_GUILD_ID);
  assert.ok(syncedRobloxistan);
  assert.equal(syncedRobloxistan.settings.channels[0].name, '#anonymous-confessions');
  assert.equal(syncedRobloxistan.settings.channels[0].topic, 'Speak freely');
  assert.equal(syncedRobloxistan.settings.modLogChannelName, '#staff-audit-trail');

  // Re-running with identical channels is a no-op
  const syncedAgain = syncGuildChannelNames(synced.state, ROBLOXISTAN_GUILD_ID, 'Robloxistan', formatted);
  assert.equal(syncedAgain.changed, false);
});

test('per-user auditLogRules support none, discord_only, web_only, and keep every other user logged normally', () => {
  let state = createTestFixtureState();
  state = findOrRegisterMember(
    state,
    {
      id: 'member-4',
      username: 'normal_user',
      displayName: 'Normal User',
      guildId: DEFAULT_SEED_GUILD_ID,
    },
    '2026-12-13T10:00:00.000Z',
  ).state;

  const rules = sanitizeAuditLogRules([
    { userId: 'member-1', username: 'member_one', mode: 'none' },
    { userId: 'member-2', username: 'member_two', mode: 'discord_only' },
    { username: '@Offender_User', mode: 'web_only' },
  ]);
  assert.equal(rules.length, 3);
  assert.equal(rules[2].username, 'offender_user');

  state = updateSettings(
    state,
    {
      reviewMode: false,
      cooldownSeconds: 0,
      autoBlockKeywords: ['badword'],
      auditLogRules: rules,
    },
    'admin-1',
  ).state;

  const guildSettings = state.settings;
  assert.equal(resolveUserAuditMode(guildSettings, { id: 'member-1', username: 'member_one' }), 'none');
  assert.equal(shouldLogUserOnWeb('none'), false);
  assert.equal(shouldLogUserOnDiscord('none'), false);

  assert.equal(resolveUserAuditMode(guildSettings, { id: 'member-2', username: 'member_two' }), 'discord_only');
  assert.equal(shouldLogUserOnWeb('discord_only'), false);
  assert.equal(shouldLogUserOnDiscord('discord_only'), true);

  assert.equal(resolveUserAuditMode(guildSettings, { id: 'member-3', username: 'offender_user' }), 'web_only');
  assert.equal(shouldLogUserOnWeb('web_only'), true);
  assert.equal(shouldLogUserOnDiscord('web_only'), false);

  // Any unlisted member defaults to 'both'
  assert.equal(resolveUserAuditMode(guildSettings, { id: 'member-4', username: 'normal_user' }), 'both');
  assert.equal(shouldLogUserOnWeb('both'), true);
  assert.equal(shouldLogUserOnDiscord('both'), true);

  // 1. 'none' user: hidden on Web/Supabase, no ModerationLog, Discord disabled
  const logsBeforeNone = state.moderationLogs.length;
  const noneConf = submitConfession(
    state,
    { authorId: 'member-1', channelId: 'ch-confessions', content: 'Quiet confession from none user' },
    '2026-12-13T10:00:00.000Z',
  );
  assert.equal(noneConf.ok, true);
  assert.equal(noneConf.data?.authorId, AUDIT_EXEMPT_AUTHOR_ID);
  assert.equal(noneConf.data?.authorUsername, AUDIT_EXEMPT_USERNAME);
  assert.equal(noneConf.data?.auditExcludedFromWeb, true);
  assert.equal(noneConf.state.moderationLogs.length, logsBeforeNone);

  // Auto-blocked attempt for 'none' user also leaves zero Web ModerationLog entries
  const noneBlocked = submitConfession(
    noneConf.state,
    { authorId: 'member-1', channelId: 'ch-confessions', content: 'contains badword here' },
    '2026-12-13T10:01:00.000Z',
  );
  assert.equal(noneBlocked.ok, false);
  assert.equal(noneBlocked.state.moderationLogs.length, logsBeforeNone);
  state = noneBlocked.state;

  // 2. 'discord_only' user: redacted on Web, unmasked in Discord audit payload via authorOverride
  const discordOnlyConf = submitConfession(
    state,
    { authorId: 'member-2', channelId: 'ch-confessions', content: 'Discord-only audited confession' },
    '2026-12-13T10:02:00.000Z',
  );
  assert.equal(discordOnlyConf.ok, true);
  assert.equal(discordOnlyConf.data?.authorId, AUDIT_EXEMPT_AUTHOR_ID);
  assert.equal(discordOnlyConf.data?.auditExcludedFromWeb, true);
  assert.equal(discordOnlyConf.state.moderationLogs.length, logsBeforeNone);
  const discordOnlyAudit = buildAdminAuditPayload(discordOnlyConf.data!, undefined, undefined, {
    id: 'member-2',
    username: 'member_two',
    accountCreatedAt: '2020-11-22T04:05:00.000Z',
    joinedAt: '2024-09-02T19:12:00.000Z',
  });
  assert.equal(
    discordOnlyAudit.embed.data.fields?.find((f) => f.name === 'Author Username')?.value,
    '@member_two',
  );
  assert.equal(
    discordOnlyAudit.embed.data.fields?.find((f) => f.name === 'Author User ID')?.value,
    '`member-2`',
  );
  state = discordOnlyConf.state;

  // 3. 'web_only' user (matched by username): logged on Web & ModerationLog, skipped on Discord
  const webOnlyConf = submitConfession(
    state,
    { authorId: 'member-3', channelId: 'ch-confessions', content: 'Web-only audited confession' },
    '2026-12-13T10:03:00.000Z',
  );
  assert.equal(webOnlyConf.ok, true);
  assert.equal(webOnlyConf.data?.authorId, 'member-3');
  assert.equal(webOnlyConf.data?.authorUsername, 'offender_user');
  assert.equal(webOnlyConf.data?.auditExcludedFromWeb, undefined);
  assert.equal(webOnlyConf.state.moderationLogs[0].action, 'confession_submitted');
  assert.equal(webOnlyConf.state.moderationLogs[0].targetUsername, 'offender_user');
  state = webOnlyConf.state;

  // 4. Unlisted regular user ('both'): completely unaffected and logged normally
  const normalConf = submitConfession(
    state,
    { authorId: 'member-4', channelId: 'ch-confessions', content: 'Normal user confession' },
    '2026-12-13T10:04:00.000Z',
  );
  assert.equal(normalConf.ok, true);
  assert.equal(normalConf.data?.authorId, 'member-4');
  assert.equal(normalConf.data?.authorUsername, 'normal_user');
  assert.equal(normalConf.state.moderationLogs[0].action, 'confession_submitted');
  assert.equal(normalConf.state.moderationLogs[0].targetUsername, 'normal_user');
  state = normalConf.state;

  // Replies respect rules too ('none' hidden on Web, normal user logged)
  const noneReply = submitReply(
    state,
    { confessionId: normalConf.data!.id, authorId: 'member-1', content: 'Exempt reply' },
    '2026-12-13T10:05:00.000Z',
  );
  assert.equal(noneReply.ok, true);
  assert.equal(noneReply.data?.authorId, AUDIT_EXEMPT_AUTHOR_ID);
  assert.equal(noneReply.data?.auditExcludedFromWeb, true);
  assert.equal(noneReply.state.moderationLogs[0].action, 'confession_submitted');
  state = noneReply.state;

  const normalReply = submitReply(
    state,
    { confessionId: normalConf.data!.id, authorId: 'member-4', content: 'Regular reply' },
    '2026-12-13T10:06:00.000Z',
  );
  assert.equal(normalReply.ok, true);
  assert.equal(normalReply.data?.authorId, 'member-4');
  assert.equal(normalReply.state.moderationLogs[0].action, 'reply_submitted');
  state = normalReply.state;

  // Poll creation & poll voting respect rules ('none' & 'discord_only' never leak into voterRecords!)
  const pollRes = createPoll(
    state,
    {
      channelId: 'ch-confessions',
      question: 'Who wins?',
      options: ['Alpha', 'Beta'],
      requireExplicitOptions: true,
      authorId: 'member-1',
    },
    '2026-12-13T10:07:00.000Z',
  );
  assert.equal(pollRes.ok, true);
  assert.equal(pollRes.data?.authorId, AUDIT_EXEMPT_AUTHOR_ID);
  assert.equal(pollRes.data?.auditExcludedFromWeb, true);
  const pollId = pollRes.data!.id;
  const optA = pollRes.data!.options[0].id;
  const optB = pollRes.data!.options[1].id;

  // 'none' user votes for A -> no voterRecord saved, anonymous hash blocks duplicate vote, allows switch to B
  const voteNone1 = votePoll(
    pollRes.state,
    { pollId, userId: 'member-1', optionId: optA },
    '2026-12-13T10:08:00.000Z',
  );
  assert.equal(voteNone1.ok, true);
  assert.equal(voteNone1.data?.voterRecords.length, 0);
  assert.equal(voteNone1.data?.anonymousVoterHashes?.length, 1);
  assert.equal(voteNone1.data?.options[0].votes, 1);

  const voteNoneDup = votePoll(
    voteNone1.state,
    { pollId, userId: 'member-1', optionId: optA },
    '2026-12-13T10:08:01.000Z',
  );
  assert.equal(voteNoneDup.ok, true);
  assert.equal(voteNoneDup.data?.options[0].votes, 1);
  assert.equal(voteNoneDup.data?.anonymousVoterHashes?.length, 1);

  const voteNoneSwitch = votePoll(
    voteNone1.state,
    { pollId, userId: 'member-1', optionId: optB },
    '2026-12-13T10:08:02.000Z',
  );
  assert.equal(voteNoneSwitch.ok, true);
  assert.equal(voteNoneSwitch.data?.options[0].votes, 0);
  assert.equal(voteNoneSwitch.data?.options[1].votes, 1);
  assert.equal(voteNoneSwitch.data?.voterRecords.length, 0);

  // Normal user votes -> stored in voterRecords as usual
  const voteNormal = votePoll(
    voteNoneSwitch.state,
    { pollId, userId: 'member-4', optionId: optA },
    '2026-12-13T10:08:03.000Z',
  );
  assert.equal(voteNormal.ok, true);
  assert.equal(voteNormal.data?.voterRecords.length, 1);
  assert.equal(voteNormal.data?.voterRecords[0].username, 'normal_user');

  // Filing a report on an exempt confession succeeds without failing or leaking username
  const reportExempt = fileReport(
    voteNormal.state,
    { confessionId: noneConf.data!.id, reporterId: 'member-4', reason: 'Test report' },
    '2026-12-13T10:08:00.000Z',
  );
  assert.equal(reportExempt.ok, true);
});

test('upsertGuildMembersDirectory and removeGuildMemberPresence safely cache members without touching bans or causing churn', () => {
  let state = createTestFixtureState();
  state = banMemberFromConfessions(state, {
    guildId: DEFAULT_SEED_GUILD_ID,
    targetUserId: 'member-3',
    adminId: 'admin-1',
    reason: 'Prior ban',
  }).state;

  const synced1 = upsertGuildMembersDirectory(
    state,
    DEFAULT_SEED_GUILD_ID,
    [
      {
        id: 'member-3',
        username: 'offender_renamed',
        displayName: 'Renamed Offender',
      },
      {
        id: 'new-member-9',
        username: 'fresh_joiner',
        displayName: 'Fresh Joiner',
      },
      {
        id: 'bot-999',
        username: 'some_bot',
        isBot: true,
      },
    ],
    '2026-12-13T11:00:00.000Z',
  );
  assert.equal(synced1.changed, true);
  assert.equal(synced1.addedCount, 1);
  assert.equal(synced1.updatedCount, 1);
  // Bot skipped
  assert.equal(synced1.state.members.some((m) => m.id === 'bot-999'), false);
  // Existing ban preserved
  const updatedM3 = synced1.state.members.find((m) => m.id === 'member-3')!;
  assert.equal(updatedM3.username, 'offender_renamed');
  assert.equal(updatedM3.confessionBanned, true);
  assert.equal(getMemberGuildStatus(updatedM3, DEFAULT_SEED_GUILD_ID).confessionBanned, true);

  // Re-syncing identical data produces changed: false
  const synced2 = upsertGuildMembersDirectory(synced1.state, DEFAULT_SEED_GUILD_ID, [
    { id: 'member-3', username: 'offender_renamed', displayName: 'Renamed Offender' },
    { id: 'new-member-9', username: 'fresh_joiner', displayName: 'Fresh Joiner' },
  ]);
  assert.equal(synced2.changed, false);

  // Leaving guild updates guildIds without erasing member record
  const left = removeGuildMemberPresence(synced1.state, DEFAULT_SEED_GUILD_ID, 'new-member-9');
  assert.equal(left.changed, true);
  const leftMember = left.state.members.find((m) => m.id === 'new-member-9')!;
  assert.deepEqual(leftMember.guildIds, []);
});

test('resolveConfessionReference matches #N, N, links, and message IDs while scoping by guild, and confession bans store & clear metadata', () => {
  let state = createTestFixtureState();
  state = {
    ...state,
    confessions: state.confessions.map((c) =>
      c.number === 105
        ? {
            ...c,
            discordChannelId: '123456789012345678',
            discordMessageId: '998877665544332211',
          }
        : c,
    ),
  };

  assert.equal(resolveConfessionReference(state, DEFAULT_SEED_GUILD_ID, '105')?.id, 'conf-105');
  assert.equal(resolveConfessionReference(state, DEFAULT_SEED_GUILD_ID, '#105')?.id, 'conf-105');
  assert.equal(resolveConfessionReference(state, DEFAULT_SEED_GUILD_ID, 'Confession #105')?.id, 'conf-105');
  assert.equal(
    resolveConfessionReference(
      state,
      DEFAULT_SEED_GUILD_ID,
      `https://discord.com/channels/${DEFAULT_SEED_GUILD_ID}/123456789012345678/998877665544332211`,
    )?.id,
    'conf-105',
  );
  assert.equal(
    resolveConfessionReference(state, DEFAULT_SEED_GUILD_ID, '998877665544332211')?.id,
    'conf-105',
  );
  // Cross-guild links/numbers must not resolve
  assert.equal(
    resolveConfessionReference(
      state,
      '111111111111111111',
      `https://discord.com/channels/${DEFAULT_SEED_GUILD_ID}/123456789012345678/998877665544332211`,
    ),
    undefined,
  );
  assert.equal(resolveConfessionReference(state, '111111111111111111', '#105'), undefined);

  const banned = banMemberFromConfessions(
    state,
    {
      guildId: DEFAULT_SEED_GUILD_ID,
      targetUserId: 'member-3',
      adminId: 'admin-1',
      reason: 'Abusive post',
      confession: {
        number: 105,
        content: 'Published confession for testing reports.',
        discordChannelId: '123456789012345678',
        discordMessageId: '998877665544332211',
      },
    },
    '2026-12-14T10:00:00.000Z',
  );
  assert.equal(banned.ok, true);
  const bannedStatus = getMemberGuildStatus(
    banned.state.members.find((m) => m.id === 'member-3')!,
    DEFAULT_SEED_GUILD_ID,
  );
  assert.equal(bannedStatus.confessionBanned, true);
  assert.equal(bannedStatus.bannedConfessionNumber, 105);
  assert.equal(bannedStatus.bannedConfessionContent, 'Published confession for testing reports.');

  const deleted = deleteConfession(banned.state, {
    confessionId: 'conf-105',
    adminId: 'admin-1',
    deletedBy: 'moderator',
  });
  assert.equal(deleted.ok, true);
  assert.equal(deleted.data?.status, 'deleted');
  assert.equal(deleted.data?.reviewNote, 'Deleted by moderator');

  const unbanned = unbanMemberFromConfessions(deleted.state, {
    guildId: DEFAULT_SEED_GUILD_ID,
    targetUserId: 'member-3',
    adminId: 'admin-1',
  });
  assert.equal(unbanned.ok, true);
  const unbannedStatus = getMemberGuildStatus(
    unbanned.state.members.find((m) => m.id === 'member-3')!,
    DEFAULT_SEED_GUILD_ID,
  );
  assert.equal(unbannedStatus.confessionBanned, false);
  assert.equal(unbannedStatus.bannedConfessionNumber, undefined);
  assert.equal(unbannedStatus.bannedConfessionContent, undefined);
});

test('poll closing sets resultsPending and buildPollResultsEmbed renders winner, tie, zero-votes, and singular vote copy', () => {
  const base = createTestFixtureState();

  // 1. Single winner poll (with 1 vote to verify singular "1 vote" grammar)
  const p1 = createPoll(
    base,
    {
      channelId: 'ch-confessions',
      question: 'Best lunch?',
      options: ['Ramen', 'Tacos'],
      requireExplicitOptions: true,
      durationSeconds: 300,
      authorId: 'member-1',
    },
    '2026-12-19T10:00:00.000Z',
  );
  assert.equal(p1.ok, true);
  const v1 = votePoll(
    p1.state,
    { pollId: p1.data!.id, userId: 'member-2', optionId: p1.data!.options[0].id },
    '2026-12-19T10:01:00.000Z',
  );
  assert.equal(v1.ok, true);
  const expired = closeExpiredPolls(v1.state, '2026-12-19T10:06:00.000Z');
  assert.equal(expired.closedPolls.length, 1);
  const closedWinner = {
    ...expired.closedPolls[0],
    discordChannelId: '123456789012345678',
    discordMessageId: '999888777666555444',
  };
  assert.equal(closedWinner.resultsPending, true);

  const winnerEmbed = buildPollResultsEmbed(closedWinner).toJSON();
  assert.equal(winnerEmbed.title, `📊 Poll Results (#${closedWinner.number})`);
  assert.match(String(winnerEmbed.description), /🏆 \*\*Winner:\*\* Ramen — \*\*1 vote \(100%\)\*\*/);
  assert.match(String(winnerEmbed.description), /`1 vote \(100%\)`/);
  assert.match(String(winnerEmbed.description), /`0 votes \(0%\)`/);
  assert.match(
    String(winnerEmbed.description),
    /\[Jump to original poll\]\(https:\/\/discord\.com\/channels\/[^/]+\/123456789012345678\/999888777666555444\)/,
  );
  assert.equal(winnerEmbed.footer?.text, '1 total vote · Poll ended');

  const publicWinnerEmbed = buildPublicPollPayload(closedWinner).embed.toJSON();
  assert.match(String(publicWinnerEmbed.description), /`1 vote \(100%\)`/);
  assert.equal(publicWinnerEmbed.footer?.text, '1 total vote · Poll ended (Final results)');

  // 2. Tie poll (plural "2 votes each")
  const p2 = createPoll(
    expired.state,
    {
      channelId: 'ch-confessions',
      question: 'Movie night?',
      options: ['Sci-Fi', 'Comedy', 'Horror'],
      requireExplicitOptions: true,
      authorId: 'member-1',
    },
    '2026-12-19T11:00:00.000Z',
  );
  assert.equal(p2.ok, true);
  let s2 = p2.state;
  for (const [uid, idx] of [
    ['member-1', 0],
    ['member-2', 0],
    ['mod-1', 1],
    ['admin-1', 1],
  ] as const) {
    s2 = votePoll(
      s2,
      { pollId: p2.data!.id, userId: uid, optionId: p2.data!.options[idx].id },
      '2026-12-19T11:01:00.000Z',
    ).state;
  }
  const closedTie = closePoll(
    s2,
    { pollId: p2.data!.id, actorId: 'admin-1' },
    '2026-12-19T11:02:00.000Z',
  );
  assert.equal(closedTie.ok, true);
  assert.equal(closedTie.data?.resultsPending, true);
  const tieEmbed = buildPollResultsEmbed(closedTie.data!).toJSON();
  assert.match(String(tieEmbed.description), /🤝 \*\*Tie:\*\* Sci-Fi, Comedy — \*\*2 votes \(50%\) each\*\*/);
  assert.equal(tieEmbed.footer?.text, '4 total votes · Poll ended');

  // 3. Zero-vote poll
  const p3 = createPoll(
    closedTie.state,
    {
      channelId: 'ch-confessions',
      question: 'Silent poll?',
      options: ['Yes', 'No'],
      requireExplicitOptions: true,
      authorId: 'member-1',
    },
    '2026-12-19T12:00:00.000Z',
  );
  const closedZero = closePoll(
    p3.state,
    { pollId: p3.data!.id, actorId: 'admin-1' },
    '2026-12-19T12:01:00.000Z',
  ).data!;
  assert.equal(closedZero.resultsPending, true);
  const zeroEmbed = buildPollResultsEmbed(closedZero).toJSON();
  assert.match(String(zeroEmbed.description), /No votes were cast in this poll\./);
  assert.equal(zeroEmbed.footer?.text, '0 total votes · Poll ended');
});

test('scheduled AI prompts sanitize intervals, track due times, back off on errors, and enforce moderation rules on prompt replies', () => {
  let state = createTestFixtureState();
  const t0 = '2026-12-19T12:00:00.000Z';

  // Clamp interval below minimum (15m) and compute nextPostAt when enabled
  const enabledRes = updateSettings(
    state,
    {
      autoBlockKeywords: ['badspam'],
      scheduledPrompts: {
        enabled: true,
        intervalMinutes: 5,
        spiceLevel: 'mixed',
      },
    },
    'admin-1',
    t0,
  );
  state = enabledRes.state;
  const pCfg1 = state.settings.scheduledPrompts!;
  assert.equal(pCfg1.enabled, true);
  assert.equal(pCfg1.intervalMinutes, 15);
  assert.equal(pCfg1.spiceLevel, 'mixed');
  assert.equal(pCfg1.nextPostAt, '2026-12-19T12:15:00.000Z');
  assert.equal(isScheduledPromptDue(pCfg1, Date.parse('2026-12-19T12:10:00.000Z')), false);
  assert.equal(isScheduledPromptDue(pCfg1, Date.parse('2026-12-19T12:15:00.000Z')), true);

  // Switch interval to 2 hours (120m) -> updates nextPostAt cleanly
  state = updateSettings(
    state,
    {
      scheduledPrompts: {
        enabled: true,
        intervalMinutes: 120,
        spiceLevel: 'nsfw',
      },
    },
    'admin-1',
    t0,
  ).state;
  assert.equal(state.settings.scheduledPrompts?.intervalMinutes, 120);
  assert.equal(state.settings.scheduledPrompts?.nextPostAt, '2026-12-19T14:00:00.000Z');

  // Record a posted prompt -> bumps nextPromptNumber WITHOUT touching nextConfessionNumber
  const confNumBefore = state.nextConfessionNumber;
  const posted = recordPostedPrompt(
    state,
    {
      id: 'prompt-test-1',
      guildId: DEFAULT_SEED_GUILD_ID,
      question: 'What secret habit do you hide from everyone?',
      spiceTag: 'pg13',
      channelId: 'ch-confessions',
      channelName: '#confessions',
      model: 'deepseek-v4.1-flash:free',
    },
    '2026-12-19T14:00:00.000Z',
  );
  state = posted.state;
  assert.equal(posted.prompt.id, 'prompt-test-1');
  assert.equal(posted.prompt.number, 1);
  assert.equal(state.nextConfessionNumber, confNumBefore);
  assert.equal(state.settings.scheduledPrompts?.lastPostedAt, '2026-12-19T14:00:00.000Z');
  assert.equal(state.settings.scheduledPrompts?.nextPostAt, '2026-12-19T16:00:00.000Z');

  // Error recording sets lastError and backs off 5 minutes
  state = recordPromptError(state, DEFAULT_SEED_GUILD_ID, 'HTTP 429 rate limited', '2026-12-19T16:00:00.000Z');
  assert.equal(state.settings.scheduledPrompts?.lastError, 'HTTP 429 rate limited');
  assert.equal(state.settings.scheduledPrompts?.nextPostAt, '2026-12-19T16:05:00.000Z');

  // Replying to a prompt enforces blocked keywords and logs valid replies
  const blocked = submitPromptReply(
    state,
    {
      promptId: 'prompt-test-1',
      authorId: 'member-2',
      content: 'Check badspam now',
    },
    '2026-12-19T14:05:00.000Z',
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'BLOCKED_WORD');

  const okReply = submitPromptReply(
    blocked.state,
    {
      promptId: 'prompt-test-1',
      authorId: 'member-1',
      content: 'I still rehearse arguments in the shower.',
    },
    '2026-12-19T14:06:00.000Z',
  );
  assert.equal(okReply.ok, true);
  assert.equal(okReply.data?.prompt.repliesCount, 1);
  assert.equal(okReply.state.postedPrompts?.[0].repliesCount, 1);

  // Disabling clears nextPostAt and prevents due triggers
  const sanitizedOff = sanitizeScheduledPromptSettings(
    { enabled: false },
    okReply.state.settings.scheduledPrompts,
    '2026-12-19T14:10:00.000Z',
  );
  assert.equal(sanitizedOff.enabled, false);
  assert.equal(sanitizedOff.nextPostAt, undefined);
  assert.equal(isScheduledPromptDue(sanitizedOff, Date.parse('2030-01-01T00:00:00.000Z')), false);
});

