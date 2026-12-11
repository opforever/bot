import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialSeedState } from './seed';
import {
  banMemberFromConfessions,
  createPoll,
  fileReport,
  parseCustomEmbedColor,
  removeMemberFromServer,
  resolveReport,
  reviewConfession,
  setNextConfessionNumber,
  submitConfession,
  submitReply,
  updateSettings,
  votePoll,
} from './engine';

test('submitting a confession unmasks author metadata for admins and respects review mode', () => {
  let state = createInitialSeedState();
  state = updateSettings(state, { reviewMode: false, cooldownSeconds: 0 }, '104829103847120896').state;

  const res = submitConfession(
    state,
    {
      authorId: '339184720194857210',
      channelId: 'ch-confessions',
      content: 'I broke the staging database right before demo.',
    },
    '2026-12-11T12:00:00.000Z',
  );

  assert.equal(res.ok, true);
  assert.equal(res.data?.number, 107);
  assert.equal(res.data?.status, 'published');
  assert.equal(res.data?.authorUsername, 'maya_chen');
  assert.equal(res.data?.authorId, '339184720194857210');

  // Enable review mode -> next confession enters pending queue
  state = updateSettings(res.state, { reviewMode: true }, '104829103847120896').state;
  const queued = submitConfession(
    state,
    {
      authorId: '482019384756102944',
      channelId: 'ch-confessions',
      content: 'Needs staff review first.',
    },
    '2026-12-11T12:05:00.000Z',
  );

  assert.equal(queued.ok, true);
  assert.equal(queued.data?.status, 'pending');
  assert.equal(queued.data?.authorUsername, 'kyle_dev');
});

test('auto-block keywords reject submission and log unmasked offender', () => {
  const state = updateSettings(
    createInitialSeedState(),
    { autoBlockKeywords: ['spamlink'], cooldownSeconds: 0 },
    '104829103847120896',
  ).state;

  const blocked = submitConfession(
    state,
    {
      authorId: '774920183746501928',
      channelId: 'ch-confessions',
      content: 'Check out this spamlink now!',
    },
    '2026-12-11T12:10:00.000Z',
  );

  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'BLOCKED_WORD');
  assert.equal(blocked.state.moderationLogs[0].action, 'auto_blocked');
  assert.equal(blocked.state.moderationLogs[0].targetUsername, 'vex_throwaway');
});

test('review reject_remove bans and removes member from server and blocks future posts', () => {
  const state = createInitialSeedState();
  const res = reviewConfession(
    state,
    {
      confessionId: 'conf-106',
      decision: 'reject_remove',
      adminId: '104829103847120896',
      note: 'Repeated harassment and leak threats',
    },
    '2026-12-11T12:15:00.000Z',
  );

  assert.equal(res.ok, true);
  assert.equal(res.data?.status, 'rejected');

  const member = res.state.members.find((m) => m.id === '774920183746501928');
  assert.equal(member?.confessionBanned, true);
  assert.equal(member?.removedFromServer, true);

  const attempt = submitConfession(
    res.state,
    {
      authorId: '774920183746501928',
      channelId: 'ch-confessions',
      content: 'Trying again',
    },
    '2026-12-11T12:20:00.000Z',
  );
  assert.equal(attempt.ok, false);
  assert.equal(attempt.code, 'REMOVED');
});

test('anonymous replies, polls, and report resolution work end-to-end', () => {
  let state = createInitialSeedState();

  const replyRes = submitReply(
    state,
    {
      confessionId: 'conf-104',
      authorId: '591028374651920384',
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
      authorId: '339184720194857210',
    },
    '2026-12-11T12:35:00.000Z',
  );
  assert.equal(pollRes.ok, true);
  state = pollRes.state;

  const voteRes = votePoll(
    state,
    {
      pollId: pollRes.data!.id,
      userId: '482019384756102944',
      optionId: pollRes.data!.options[0].id,
    },
    '2026-12-11T12:36:00.000Z',
  );
  assert.equal(voteRes.ok, true);
  assert.equal(voteRes.data?.options[0].votes, 1);
  assert.equal(voteRes.data?.voterRecords[0].username, 'kyle_dev');

  const repRes = fileReport(
    voteRes.state,
    { confessionId: 'conf-105', reporterId: '482019384756102944', reason: 'Spam behavior' },
    '2026-12-11T12:40:00.000Z',
  );
  assert.equal(repRes.ok, true);

  const banRes = banMemberFromConfessions(
    repRes.state,
    { targetUserId: '774920183746501928', adminId: '104829103847120896', reason: 'Abuse' },
    '2026-12-11T12:42:00.000Z',
  );
  assert.equal(banRes.ok, true);

  const resolved = resolveReport(
    banRes.state,
    { reportId: repRes.data!.id, action: 'remove_member', adminId: '104829103847120896' },
    '2026-12-11T12:45:00.000Z',
  );
  assert.equal(resolved.ok, true);
  assert.equal(resolved.data?.status, 'resolved');

  const removed = removeMemberFromServer(
    resolved.state,
    { targetUserId: '482019384756102944', adminId: '104829103847120896', reason: 'Test' },
    '2026-12-11T12:46:00.000Z',
  );
  assert.equal(removed.ok, true);
});

test('custom embed colors, rotating colors, default Yes/No polls, thread-only replies, and starting number override work', () => {
  assert.equal(parseCustomEmbedColor('ff0000'), '#FF0000');
  assert.equal(parseCustomEmbedColor('#5865f2'), '#5865F2');
  assert.equal(parseCustomEmbedColor('red'), '#EF4444');
  assert.equal(parseCustomEmbedColor('not-a-color'), undefined);

  let state = createInitialSeedState();
  state = updateSettings(
    state,
    { cooldownSeconds: 0, randomEmbedColors: true, embedColor: '#5865F2' },
    '104829103847120896',
  ).state;

  const first = submitConfession(
    state,
    {
      authorId: '339184720194857210',
      channelId: 'ch-confessions',
      content: 'First rotating color confession',
    },
    '2026-12-11T13:00:00.000Z',
  );
  assert.equal(first.ok, true);

  const second = submitConfession(
    first.state,
    {
      authorId: '482019384756102944',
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
      authorId: '591028374651920384',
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
    '104829103847120896',
  ).state;
  const fixedConf = submitConfession(
    fixedModeState,
    {
      authorId: '339184720194857210',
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
      authorId: '339184720194857210',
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
      authorId: '591028374651920384',
      content: 'Replying inside the confession thread!',
      delivery: 'dm',
      customColor: 'purple',
    },
    '2026-12-11T13:05:00.000Z',
  );
  assert.equal(threadReply.ok, true);
  assert.equal(threadReply.data?.delivery, 'public');
  assert.equal(threadReply.data?.embedColor, '#7C3AED');

  const invalidNumber = setNextConfessionNumber(threadReply.state, 0, '104829103847120896');
  assert.equal(invalidNumber.ok, false);

  const renumbered = setNextConfessionNumber(threadReply.state, 1232, '104829103847120896', '2026-12-11T13:06:00.000Z');
  assert.equal(renumbered.ok, true);
  assert.equal(renumbered.state.nextConfessionNumber, 1232);

  const conf1232 = submitConfession(
    renumbered.state,
    {
      authorId: '339184720194857210',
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
      authorId: '482019384756102944',
      channelId: 'ch-confessions',
      content: 'Should be #1233',
    },
    '2026-12-11T13:08:00.000Z',
  );
  assert.equal(conf1233.ok, true);
  assert.equal(conf1233.data?.number, 1233);
});
