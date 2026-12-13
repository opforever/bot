import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Eye,
  Flag,
  Hash,
  Info,
  Lock,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { getMemberGuildStatus } from '../bot/engine';
import { BOT_EMBLEM_URL } from '../bot/seed';
import type { BotState, PollVoteVisibility } from '../bot/types';
import { formatShortTimestamp } from '../utils/formatters';
import {
  DEFAULT_POLL_DURATION_KEY,
  MAX_POLL_OPTIONS,
  POLL_DURATION_PRESETS,
  POLL_VISIBILITY_OPTIONS,
  formatRemainingPollTime,
  getDurationPresetByKey,
  isPollExpired,
  parseCustomPollDuration,
  shouldRevealPollVotes,
} from '../utils/poll';
import { Avatar } from './Avatar';
import { MediaAttachment } from './MediaAttachment';

interface SimulatorViewProps {
  state: BotState;
  onSubmitConfession: (payload: {
    authorId: string;
    channelId: string;
    content: string;
    imageUrl?: string;
    customColor?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onSubmitReply: (
    confessionId: string,
    authorId: string,
    content: string,
    options?: { imageUrl?: string; customColor?: string; delivery?: 'public' | 'dm' },
  ) => Promise<{ ok: boolean; error?: string }>;
  onCreatePoll: (payload: {
    channelId: string;
    question: string;
    options: string[];
    requireExplicitOptions?: boolean;
    allowMultiple: boolean;
    durationSeconds?: number;
    durationLabel?: string;
    voteVisibility?: PollVoteVisibility;
    imageUrl?: string;
    customColor?: string;
    authorId: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onVotePoll: (pollId: string, userId: string, optionId: string) => Promise<void>;
  onClosePoll: (pollId: string, actorId: string) => Promise<void>;
  onFileReport: (
    confessionId: string,
    reporterId: string,
    reason: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onSwitchToAudit: () => void;
}

export function SimulatorView({
  state,
  onSubmitConfession,
  onSubmitReply,
  onCreatePoll,
  onVotePoll,
  onClosePoll,
  onFileReport,
  onSwitchToAudit,
}: SimulatorViewProps) {
  const activeGuildId = state.activeGuildId || state.settings.guildId;
  const [actingUserId, setActingUserId] = useState(
    state.members.find((m) => m.role === 'member')?.id || state.members[0]?.id || '',
  );
  const [activeChannelId, setActiveChannelId] = useState<string>(
    state.settings.channels[0]?.id || `ch-${activeGuildId}-confessions`,
  );
  const [composerMode, setComposerMode] = useState<'confess' | 'poll' | 'report'>('confess');
  const [confessionText, setConfessionText] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [confessCustomColor, setConfessCustomColor] = useState('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [composerDurationKey, setComposerDurationKey] = useState<string>(DEFAULT_POLL_DURATION_KEY);
  const [composerCustomDuration, setComposerCustomDuration] = useState('');
  const [composerVoteVisibility, setComposerVoteVisibility] = useState<PollVoteVisibility>('at_end');

  const [reportConfNumber, setReportConfNumber] = useState('');
  const [reportReason, setReportReason] = useState('');

  const [ephemeralNotice, setEphemeralNotice] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Authentic Discord Modals triggered by the 3 embed action buttons
  const [activeModal, setActiveModal] = useState<
    | { type: 'confess' }
    | { type: 'poll' }
    | {
        type: 'poll_builder';
        channelId: string;
        question: string;
        imageUrl?: string;
        customColor?: string;
      }
    | { type: 'reply'; confessionId: string; confessionNumber: number }
    | null
  >(null);
  const [modalConfessBody, setModalConfessBody] = useState('');
  const [modalConfessAttachment, setModalConfessAttachment] = useState('');
  const [modalConfessColor, setModalConfessColor] = useState('');

  const [modalPollQuestion, setModalPollQuestion] = useState('');
  const [modalPollAttachment, setModalPollAttachment] = useState('');
  const [modalPollColor, setModalPollColor] = useState('');

  // Step 2 Ephemeral Poll Builder State
  const [builderOptions, setBuilderOptions] = useState<string[]>([]);
  const [addingBuilderOption, setAddingBuilderOption] = useState(false);
  const [newBuilderOptionText, setNewBuilderOptionText] = useState('');
  const [builderDurationKey, setBuilderDurationKey] = useState<string>(DEFAULT_POLL_DURATION_KEY);
  const [builderCustomDuration, setBuilderCustomDuration] = useState('');
  const [builderVoteVisibility, setBuilderVoteVisibility] = useState<PollVoteVisibility>('at_end');
  const [builderAllowMultiple, setBuilderAllowMultiple] = useState(false);
  const [builderError, setBuilderError] = useState<string | null>(null);

  const [modalReplyBody, setModalReplyBody] = useState('');
  const [modalReplyAttachment, setModalReplyAttachment] = useState('');
  const [modalReplyColor, setModalReplyColor] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveModal(null);
    setEphemeralNotice(null);
  }, [activeGuildId]);

  useEffect(() => {
    if (
      activeChannelId !== 'mod-audit-logs' &&
      !state.settings.channels.some((c) => c.id === activeChannelId)
    ) {
      setActiveChannelId(state.settings.channels[0]?.id || 'mod-audit-logs');
    }
  }, [activeGuildId, state.settings.channels, activeChannelId]);

  const actingMember = state.members.find((m) => m.id === actingUserId) || state.members[0];
  const isModLogChannel = activeChannelId === 'mod-audit-logs';
  const currentChannel = state.settings.channels.find((c) => c.id === activeChannelId);

  const guildConfessions = useMemo(
    () => state.confessions.filter((c) => (c.guildId || activeGuildId) === activeGuildId),
    [state.confessions, activeGuildId],
  );

  const guildPolls = useMemo(
    () => state.polls.filter((p) => (p.guildId || activeGuildId) === activeGuildId),
    [state.polls, activeGuildId],
  );

  const modLogEntries = useMemo(() => {
    const items: Array<
      | { kind: 'confession'; createdAt: string; confession: (typeof guildConfessions)[number] }
      | { kind: 'poll'; createdAt: string; poll: (typeof guildPolls)[number] }
    > = [
      ...guildConfessions.map((confession) => ({
        kind: 'confession' as const,
        createdAt: confession.createdAt,
        confession,
      })),
      ...guildPolls.map((poll) => ({
        kind: 'poll' as const,
        createdAt: poll.createdAt,
        poll,
      })),
    ];
    return items
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 16)
      .reverse();
  }, [guildConfessions, guildPolls]);

  const channelConfessions = useMemo(() => {
    if (isModLogChannel) return [];
    return guildConfessions
      .filter((c) => c.channelId === activeChannelId && c.status === 'published')
      .slice()
      .reverse();
  }, [guildConfessions, activeChannelId, isModLogChannel]);

  const channelPolls = useMemo(() => {
    if (isModLogChannel) return [];
    return state.polls.filter(
      (p) => (p.guildId || activeGuildId) === activeGuildId && p.channelId === activeChannelId,
    );
  }, [state.polls, activeGuildId, activeChannelId, isModLogChannel]);

  useEffect(() => {
    const el = feedEndRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [
    activeChannelId,
    channelConfessions.length,
    channelPolls.length,
    state.confessions.length,
    state.replies.length,
    state.polls.length,
  ]);

  const handleSendConfession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actingMember) return;
    setSubmitting(true);
    setEphemeralNotice(null);
    try {
      const targetChannelId = isModLogChannel
        ? state.settings.channels[0]?.id || 'ch-confessions'
        : activeChannelId;
      const targetChannelName =
        state.settings.channels.find((c) => c.id === targetChannelId)?.name || '#confessions';
      const res = await onSubmitConfession({
        authorId: actingMember.id,
        channelId: targetChannelId,
        content: confessionText,
        imageUrl: imageUrl.trim() || undefined,
        customColor: confessCustomColor.trim() || undefined,
      });
      if (res.ok) {
        setConfessionText('');
        setImageUrl('');
        setConfessCustomColor('');
        setEphemeralNotice({
          type: 'success',
          text: state.settings.reviewMode
            ? 'Your confession was submitted and queued for staff review.'
            : `Your confession has been added to ${targetChannelName}!`,
        });
      } else {
        setEphemeralNotice({
          type: 'error',
          text: res.error || 'Could not submit confession.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const resolvePollDuration = (
    key: string,
    customValue: string,
  ): { ok: true; seconds: number; label: string } | { ok: false; error: string } => {
    if (key === 'custom') {
      const parsed = parseCustomPollDuration(customValue);
      if (!parsed.ok || !parsed.seconds || !parsed.label) {
        return { ok: false, error: parsed.error || 'Invalid custom poll duration.' };
      }
      return { ok: true, seconds: parsed.seconds, label: parsed.label };
    }
    const preset = getDurationPresetByKey(key) || getDurationPresetByKey(DEFAULT_POLL_DURATION_KEY)!;
    return { ok: true, seconds: preset.seconds, label: preset.label };
  };

  const handleSendPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actingMember) return;
    const durationRes = resolvePollDuration(composerDurationKey, composerCustomDuration);
    if (!durationRes.ok) {
      setEphemeralNotice({ type: 'error', text: durationRes.error });
      return;
    }
    setSubmitting(true);
    setEphemeralNotice(null);
    try {
      const targetChannelId = isModLogChannel
        ? state.settings.channels[0]?.id || `ch-${activeGuildId}-confessions`
        : activeChannelId;
      const cleanOpts = pollOptions.map((o) => o.trim()).filter(Boolean);
      const res = await onCreatePoll({
        channelId: targetChannelId,
        question: pollQuestion,
        options: cleanOpts,
        requireExplicitOptions: true,
        allowMultiple,
        durationSeconds: durationRes.seconds,
        durationLabel: durationRes.label,
        voteVisibility: composerVoteVisibility,
        authorId: actingMember.id,
      });
      if (res.ok) {
        setPollQuestion('');
        setPollOptions(['', '']);
        setComposerDurationKey(DEFAULT_POLL_DURATION_KEY);
        setComposerCustomDuration('');
        setComposerVoteVisibility('at_end');
        setEphemeralNotice({
          type: 'success',
          text: `Anonymous poll posted (ends in ${durationRes.label}).`,
        });
      } else {
        setEphemeralNotice({
          type: 'error',
          text: res.error || 'Could not create poll.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actingMember) return;
    const num = Number.parseInt(reportConfNumber.replace('#', '').trim(), 10);
    const target = guildConfessions.find((c) => c.number === num);
    if (!target) {
      setEphemeralNotice({
        type: 'error',
        text: `Confession #${reportConfNumber || '?'} not found in ${state.settings.guildName}.`,
      });
      return;
    }
    setSubmitting(true);
    setEphemeralNotice(null);
    try {
      const res = await onFileReport(target.id, actingMember.id, reportReason);
      if (res.ok) {
        setReportConfNumber('');
        setReportReason('');
        setEphemeralNotice({
          type: 'success',
          text: `Report filed for Confession #${target.number}. Moderators have been notified.`,
        });
      } else {
        setEphemeralNotice({
          type: 'error',
          text: res.error || 'Could not submit report.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckLogs = () => {
    setEphemeralNotice({
      type: 'info',
      text: 'Only you can see this (/checklogs): Transparency Notice: Public channels keep confessions anonymous to members, admins, only you know about your confession.',
    });
  };

  return (
    <div className="space-y-5">
      {/* Acting Member Bar */}
      <div className="bg-[#131722] border border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3 flex-wrap">
          <label htmlFor="acting-member-select" className="text-xs font-semibold text-slate-300">
            Simulate Acting Discord Member:
          </label>
          <select
            id="acting-member-select"
            value={actingUserId}
            onChange={(e) => {
              setActingUserId(e.target.value);
              setEphemeralNotice(null);
            }}
            className="px-3 py-1.5 text-sm bg-[#0B0E14] border border-slate-700 rounded-lg font-medium text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {state.members.map((m) => {
              const memberStatus = getMemberGuildStatus(m, activeGuildId, activeGuildId);
              return (
                <option key={m.id} value={m.id}>
                  @{m.username} ({m.displayName})
                  {memberStatus.removedFromServer
                    ? ' — Removed'
                    : memberStatus.confessionBanned
                      ? ' — Confess-Banned'
                      : ''}
                </option>
              );
            })}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCheckLogs}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Info className="h-3.5 w-3.5" />
            Run /checklogs
          </button>
          <button
            type="button"
            onClick={onSwitchToAudit}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-300 bg-indigo-500/15 border border-indigo-500/30 hover:bg-indigo-500/25 rounded-lg transition-colors whitespace-nowrap"
          >
            <Eye className="h-3.5 w-3.5" />
            View Unmasked in Admin Audit
          </button>
        </div>
      </div>

      {/* Discord Client Frame */}
      <div className="rounded-xl overflow-hidden border border-slate-800 bg-[#313338] text-slate-100 grid grid-cols-1 lg:grid-cols-12 min-h-[620px]">
        {/* Discord Channel Sidebar */}
        <div className="lg:col-span-3 bg-[#2B2D31] border-b lg:border-b-0 lg:border-r border-[#1E1F22] flex flex-col">
          <div className="px-4 h-12 border-b border-[#1E1F22] flex items-center justify-between">
            <span className="font-display font-bold text-sm text-white truncate">
              {state.settings.guildName}
            </span>
          </div>

          <div className="p-2.5 space-y-4 flex-1">
            <div>
              <div className="px-2 pb-1.5 text-[11px] font-semibold tracking-wide text-[#949BA4]">
                CONFESSION CHANNELS
              </div>
              <div className="space-y-0.5">
                {state.settings.channels.map((ch) => {
                  const active = activeChannelId === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => setActiveChannelId(ch.id)}
                      className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-sm transition-colors ${
                        active
                          ? 'bg-[#404249] text-white font-medium'
                          : 'text-[#949BA4] hover:text-[#DBDEE1] hover:bg-[#35373C]'
                      }`}
                    >
                      <Hash className="h-4 w-4 shrink-0 text-[#80848E]" />
                      <span className="truncate">{ch.name.replace(/^#/, '')}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="px-2 pb-1.5 text-[11px] font-semibold tracking-wide text-[#949BA4]">
                STAFF ONLY (UNMASKED)
              </div>
              <button
                type="button"
                onClick={() => setActiveChannelId('mod-audit-logs')}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-sm transition-colors ${
                  isModLogChannel
                    ? 'bg-[#404249] text-white font-medium'
                    : 'text-[#949BA4] hover:text-[#DBDEE1] hover:bg-[#35373C]'
                }`}
              >
                <Lock className="h-4 w-4 shrink-0 text-[#80848E]" />
                <span className="truncate">
                  {state.settings.modLogChannelName.replace(/^#/, '')}
                </span>
              </button>
            </div>
          </div>

          {actingMember && (
            <div className="px-3 py-2.5 bg-[#232428] flex items-center gap-2.5">
              <Avatar src={actingMember.avatarUrl} name={actingMember.displayName} size="sm" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white truncate">
                  {actingMember.displayName}
                </div>
                <div className="text-[11px] text-[#949BA4] font-mono truncate">
                  @{actingMember.username}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Discord Channel Feed + Slash Command Composer */}
        <div className="lg:col-span-9 flex flex-col bg-[#313338]">
          {/* Channel Header */}
          <div className="px-5 h-12 border-b border-[#1E1F22] flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 min-w-0">
              {isModLogChannel ? (
                <Lock className="h-4 w-4 text-[#80848E] shrink-0" />
              ) : (
                <Hash className="h-4 w-4 text-[#80848E] shrink-0" />
              )}
              <span className="font-semibold text-sm text-white truncate">
                {isModLogChannel
                  ? state.settings.modLogChannelName.replace(/^#/, '')
                  : currentChannel?.name.replace(/^#/, '')}
              </span>
              <span className="hidden sm:inline text-xs text-[#949BA4] truncate">
                {isModLogChannel
                  ? 'Private staff feed — reveals every confession author immediately'
                  : currentChannel?.topic}
              </span>
            </div>
          </div>

          {/* Messages Feed */}
          <div ref={feedEndRef} className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[430px]">
            {isModLogChannel ? (
              modLogEntries.length === 0 ? (
                <div className="text-center py-12 text-sm text-[#949BA4]">
                  No confessions, replies, or polls logged in {state.settings.guildName} yet.
                </div>
              ) : (
                modLogEntries.map((entry) => {
                  if (entry.kind === 'poll') {
                    const poll = entry.poll;
                    return (
                      <div key={`log-poll-${poll.id}`} className="flex items-start gap-3.5">
                        <img
                          src={BOT_EMBLEM_URL}
                          alt="Confessions Bot"
                          referrerPolicy="no-referrer"
                          className="h-9 w-9 rounded-full object-cover shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-semibold text-white">Confessions</span>
                            <span className="bg-[#5865F2] text-white text-[10px] font-semibold px-1.5 py-0.5 rounded">
                              APP
                            </span>
                            <span className="text-[#949BA4] font-mono tabular-nums">
                              {formatShortTimestamp(poll.createdAt)}
                            </span>
                          </div>
                          <div className="bg-[#2B2D31] rounded-md overflow-hidden flex max-w-xl border border-[#1E1F22]">
                            <div className="w-1 shrink-0 bg-[#0F172A]" />
                            <div className="p-3.5 space-y-2 text-xs flex-1 min-w-0">
                              <div className="font-semibold text-white">
                                Admin Audit · Poll #{poll.number} ({poll.status.toUpperCase()})
                              </div>
                              <p className="text-[#DBDEE1] font-medium leading-relaxed break-words">
                                {poll.question}
                              </p>
                              <div className="text-[11px] text-[#B5BAC1] space-y-0.5">
                                {poll.options.map((opt, idx) => (
                                  <div key={opt.id}>
                                    {idx + 1}. {opt.label} ({opt.votes} votes)
                                  </div>
                                ))}
                              </div>
                              {poll.imageUrl && (
                                <MediaAttachment
                                  url={poll.imageUrl}
                                  fileName={poll.attachmentName}
                                  contentType={poll.attachmentContentType}
                                  alt={`Log attachment for poll #${poll.number}`}
                                  variant="dark"
                                  compact
                                />
                              )}
                              <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px] text-[#B5BAC1]">
                                <div>Author: @{poll.authorUsername}</div>
                                <div>ID: {poll.authorId}</div>
                                <div>Channel: {poll.channelName}</div>
                                <div>Duration: {poll.durationLabel || '1 day'}</div>
                              </div>
                              {poll.voterRecords.length > 0 && (
                                <div className="pt-2 border-t border-[#3F4147] space-y-1">
                                  <div className="text-[11px] font-semibold text-[#949BA4]">
                                    Votes Logged ({poll.voterRecords.length})
                                  </div>
                                  {poll.voterRecords.map((vr, idx) => {
                                    const pickedOpt = poll.options.find((o) => o.id === vr.optionId);
                                    return (
                                      <div
                                        key={`${vr.userId}-${vr.optionId}-${idx}`}
                                        className="font-mono text-[11px] text-[#B5BAC1]"
                                      >
                                        @{vr.username} ({vr.userId}) → {pickedOpt?.label || vr.optionId}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const conf = entry.confession;
                  const confReplies = state.replies
                    .filter((r) => r.confessionId === conf.id && r.status === 'published')
                    .slice()
                    .reverse();
                  return (
                    <div key={`log-conf-${conf.id}`} className="flex items-start gap-3.5">
                      <img
                        src={BOT_EMBLEM_URL}
                        alt="Confessions Bot"
                        referrerPolicy="no-referrer"
                        className="h-9 w-9 rounded-full object-cover shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-white">Confessions</span>
                          <span className="bg-[#5865F2] text-white text-[10px] font-semibold px-1.5 py-0.5 rounded">
                            APP
                          </span>
                          <span className="text-[#949BA4] font-mono tabular-nums">
                            {formatShortTimestamp(conf.createdAt)}
                          </span>
                        </div>
                        <div className="bg-[#2B2D31] rounded-md overflow-hidden flex max-w-xl border border-[#1E1F22]">
                          <div
                            className="w-1 shrink-0"
                            style={{
                              backgroundColor:
                                conf.flaggedKeywords.length > 0 ? '#D97706' : '#0F172A',
                            }}
                          />
                          <div className="p-3.5 space-y-2 text-xs flex-1 min-w-0">
                            <div className="font-semibold text-white">
                              Admin Audit · Confession #{conf.number} ({conf.status.toUpperCase()})
                            </div>
                            {conf.content.trim() ? (
                              <p className="text-[#DBDEE1] leading-relaxed whitespace-pre-wrap break-words">
                                {conf.content}
                              </p>
                            ) : (
                              <p className="text-[#949BA4] italic">[Media attachment only]</p>
                            )}
                            {conf.imageUrl && (
                              <MediaAttachment
                                url={conf.imageUrl}
                                fileName={conf.attachmentName}
                                contentType={conf.attachmentContentType}
                                alt={`Log attachment for confession #${conf.number}`}
                                variant="dark"
                                compact
                              />
                            )}
                            <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px] text-[#B5BAC1]">
                              <div>Author: @{conf.authorUsername}</div>
                              <div>ID: {conf.authorId}</div>
                              <div>Channel: {conf.channelName}</div>
                              <div>
                                Flags:{' '}
                                {conf.flaggedKeywords.length > 0
                                  ? conf.flaggedKeywords.join(', ')
                                  : 'None'}
                              </div>
                            </div>
                            {confReplies.length > 0 && (
                              <div className="pt-2 border-t border-[#3F4147] space-y-2">
                                <div className="text-[11px] font-semibold text-[#949BA4]">
                                  Thread Replies Logged ({confReplies.length})
                                </div>
                                {confReplies.map((rep) => (
                                  <div
                                    key={rep.id}
                                    className="bg-[#1E1F22]/70 rounded p-2 space-y-1 text-[11px]"
                                  >
                                    <div className="font-mono text-[#B5BAC1]">
                                      @{rep.authorUsername} ({rep.authorId})
                                    </div>
                                    {rep.content.trim() && (
                                      <p className="text-[#DBDEE1] whitespace-pre-wrap break-words">
                                        {rep.content}
                                      </p>
                                    )}
                                    {rep.imageUrl && (
                                      <MediaAttachment
                                        url={rep.imageUrl}
                                        fileName={rep.attachmentName}
                                        contentType={rep.attachmentContentType}
                                        alt="Logged reply attachment"
                                        variant="dark"
                                        compact
                                      />
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )
            ) : (
              <>
                {channelConfessions.length === 0 && channelPolls.length === 0 && (
                  <div className="text-center py-10 space-y-4">
                    <p className="text-sm text-[#949BA4]">
                      No published confessions or polls in this channel yet. Use `/confess` below or click a button to start!
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setModalConfessBody('');
                          setModalConfessAttachment('');
                          setModalConfessColor('');
                          setActiveModal({ type: 'confess' });
                        }}
                        className="px-3.5 py-1.5 rounded bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-medium transition-colors"
                      >
                        Submit Confession Anonymously
                      </button>
                      {state.settings.allowPolls && (
                        <button
                          type="button"
                          onClick={() => {
                            setModalPollQuestion('');
                            setModalPollAttachment('');
                            setModalPollColor('');
                            setActiveModal({ type: 'poll' });
                          }}
                          className="px-3.5 py-1.5 rounded bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-medium transition-colors"
                        >
                          Create a Poll Anonymously
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {channelConfessions.map((conf, idx) => {
                  const isLatestInChannel = idx === channelConfessions.length - 1;
                  const replies = state.replies
                    .filter((r) => r.confessionId === conf.id && r.status === 'published')
                    .slice()
                    .reverse();
                  return (
                    <div key={conf.id} className="flex items-start gap-3.5">
                      <img
                        src={BOT_EMBLEM_URL}
                        alt="Confessions Bot"
                        referrerPolicy="no-referrer"
                        className="h-9 w-9 rounded-full object-cover shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-white">Confessions</span>
                          <span className="bg-[#5865F2] text-white text-[10px] font-semibold px-1.5 py-0.5 rounded">
                            APP
                          </span>
                          <span className="text-[#949BA4] font-mono tabular-nums">
                            {formatShortTimestamp(conf.createdAt)}
                          </span>
                        </div>

                        {/* Exact Confessions Bot Embed Format */}
                        <div className="bg-[#2B2D31] rounded-md overflow-hidden flex max-w-xl">
                          <div
                            className="w-1 shrink-0"
                            style={{
                              backgroundColor: conf.embedColor || state.settings.embedColor,
                            }}
                          />
                          <div className="p-3.5 space-y-1.5 flex-1 min-w-0">
                            <div className="text-sm font-bold text-white">
                              Anonymous Confession (#{conf.number})
                            </div>
                            {conf.content.trim() && (
                              <p className="text-sm text-[#DBDEE1] leading-relaxed whitespace-pre-wrap break-words">
                                "{conf.content}"
                              </p>
                            )}
                            {conf.imageUrl && (
                              <MediaAttachment
                                url={conf.imageUrl}
                                fileName={conf.attachmentName}
                                contentType={conf.attachmentContentType}
                                alt={`Confession #${conf.number} media`}
                                variant="dark"
                              />
                            )}
                            {state.settings.footerText.trim() && (
                              <div className="text-[11px] text-[#949BA4] pt-1">
                                {state.settings.footerText}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Exact 3 Discord Action Buttons on Latest Confession (No Report button) */}
                        {isLatestInChannel && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setModalConfessBody('');
                                setModalConfessAttachment('');
                                setModalConfessColor('');
                                setActiveModal({ type: 'confess' });
                              }}
                              className="px-3.5 py-1.5 rounded bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-medium transition-colors"
                            >
                              Submit Confession Anonymously
                            </button>

                            {state.settings.allowPolls && (
                              <button
                                type="button"
                                onClick={() => {
                                  setModalPollQuestion('');
                                  setModalPollAttachment('');
                                  setModalPollColor('');
                                  setActiveModal({ type: 'poll' });
                                }}
                                className="px-3.5 py-1.5 rounded bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-medium transition-colors"
                              >
                                Create a Poll Anonymously
                              </button>
                            )}

                            {state.settings.allowReplies && (
                              <button
                                type="button"
                                onClick={() => {
                                  setModalReplyBody('');
                                  setModalReplyAttachment('');
                                  setModalReplyColor('');
                                  setActiveModal({
                                    type: 'reply',
                                    confessionId: conf.id,
                                    confessionNumber: conf.number,
                                  });
                                }}
                                className="px-3.5 py-1.5 rounded bg-[#4E5058] hover:bg-[#6D6F78] text-white text-xs font-medium transition-colors"
                              >
                                Reply to Confession Anonymously
                              </button>
                            )}
                          </div>
                        )}

                        {/* Thread Replies */}
                        {replies.length > 0 && (
                          <div className="pl-4 border-l-2 border-[#4E5058] space-y-2 pt-1">
                            {replies.map((rep, rIdx) => (
                              <div
                                key={rep.id}
                                className="text-xs text-[#DBDEE1] space-y-1 bg-[#2B2D31]/70 rounded p-2.5 max-w-lg border-l-2"
                                style={{ borderLeftColor: rep.embedColor || '#5865F2' }}
                              >
                                <div className="text-[#949BA4] font-medium flex items-center gap-2 flex-wrap">
                                  <span>{`Thread · Anonymous Reply #${rIdx + 1}`}</span>
                                  <span>·</span>
                                  <span className="font-mono tabular-nums">
                                    {formatShortTimestamp(rep.createdAt)}
                                  </span>
                                </div>
                                {rep.content.trim() && (
                                  <p className="whitespace-pre-wrap break-words">{rep.content}</p>
                                )}
                                {rep.imageUrl && (
                                  <MediaAttachment
                                    url={rep.imageUrl}
                                    fileName={rep.attachmentName}
                                    contentType={rep.attachmentContentType}
                                    alt="Reply attachment"
                                    variant="dark"
                                    compact
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Active & Closed Anonymous Polls */}
                {channelPolls.map((poll) => {
                  const totalVotes = poll.options.reduce((sum, o) => sum + o.votes, 0);
                  const expired = isPollExpired(poll);
                  const revealVotes = shouldRevealPollVotes(poll);
                  const userVotes = actingMember
                    ? poll.voterRecords
                        .filter((v) => v.userId === actingMember.id)
                        .map((v) => v.optionId)
                    : [];
                  return (
                    <div key={poll.id} className="flex items-start gap-3.5">
                      <img
                        src={BOT_EMBLEM_URL}
                        alt="Confessions Bot"
                        referrerPolicy="no-referrer"
                        className="h-9 w-9 rounded-full object-cover shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-semibold text-white">Confessions</span>
                          <span className="bg-[#5865F2] text-white text-[10px] font-semibold px-1.5 py-0.5 rounded">
                            APP
                          </span>
                          <span className="text-[#949BA4] font-mono tabular-nums">
                            Anonymous Poll #{poll.number}
                          </span>
                          <span className="text-[#949BA4]">·</span>
                          <span className="text-[11px] text-[#B5BAC1]">
                            {expired ? 'Poll ended' : formatRemainingPollTime(poll.endsAt)}
                          </span>
                        </div>
                        <div className="bg-[#2B2D31] rounded-md overflow-hidden flex max-w-xl border border-[#1E1F22]">
                          <div
                            className="w-1 shrink-0"
                            style={{ backgroundColor: poll.embedColor || '#5865F2' }}
                          />
                          <div className="p-4 flex-1 space-y-3 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                                <BarChart3 className="h-4 w-4 text-[#5865F2] shrink-0" />
                                <span>{poll.question}</span>
                              </div>
                              <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-[#1E1F22] text-[#B5BAC1] whitespace-nowrap shrink-0">
                                {poll.voteVisibility === 'at_end'
                                  ? expired
                                    ? 'Final Results'
                                    : 'Hidden until end'
                                  : 'Live votes'}
                              </span>
                            </div>
                            {poll.imageUrl && (
                              <MediaAttachment
                                url={poll.imageUrl}
                                fileName={poll.attachmentName}
                                contentType={poll.attachmentContentType}
                                alt={`Poll #${poll.number} media`}
                                variant="dark"
                              />
                            )}
                            <div className="space-y-2">
                              {poll.options.map((opt) => {
                                const pct =
                                  totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
                                const picked = userVotes.includes(opt.id);
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    disabled={expired}
                                    onClick={() =>
                                      actingMember && onVotePoll(poll.id, actingMember.id, opt.id)
                                    }
                                    className={`w-full text-left p-2.5 rounded border transition-colors ${
                                      picked
                                        ? 'border-[#5865F2] bg-[#5865F2]/20'
                                        : 'border-[#3F4147] bg-[#383A40] hover:bg-[#404249]'
                                    } ${expired ? 'cursor-default opacity-90' : ''}`}
                                  >
                                    <div className="flex items-center justify-between text-xs text-white mb-1">
                                      <span className="font-medium">
                                        {opt.label}
                                        {picked ? ' ✓' : ''}
                                      </span>
                                      <span className="font-mono tabular-nums text-[#B5BAC1]">
                                        {revealVotes
                                          ? `${opt.votes} (${pct}%)`
                                          : 'Votes hidden until poll ends'}
                                      </span>
                                    </div>
                                    {revealVotes && (
                                      <div className="h-1.5 bg-[#1E1F22] rounded overflow-hidden">
                                        <div
                                          className="h-full bg-[#5865F2]"
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#949BA4] font-mono tabular-nums">
                              <span>
                                {revealVotes
                                  ? `${totalVotes} total votes`
                                  : `${totalVotes} ${totalVotes === 1 ? 'vote cast' : 'votes cast'} · Results reveal at end`}
                                {poll.durationLabel ? ` · ${poll.durationLabel}` : ''}
                              </span>
                              {!expired && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    actingMember && onClosePoll(poll.id, actingMember.id)
                                  }
                                  className="font-sans text-[11px] font-medium px-2.5 py-1 rounded bg-[#4E5058] hover:bg-[#6D6F78] text-white transition-colors"
                                >
                                  End Poll Now
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {channelConfessions.length === 0 && channelPolls.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setModalConfessBody('');
                        setModalConfessAttachment('');
                        setModalConfessColor('');
                        setActiveModal({ type: 'confess' });
                      }}
                      className="px-3.5 py-1.5 rounded bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-medium transition-colors"
                    >
                      Submit Confession Anonymously
                    </button>
                    {state.settings.allowPolls && (
                      <button
                        type="button"
                        onClick={() => {
                          setModalPollQuestion('');
                          setModalPollAttachment('');
                          setModalPollColor('');
                          setActiveModal({ type: 'poll' });
                        }}
                        className="px-3.5 py-1.5 rounded bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-medium transition-colors"
                      >
                        Create a Poll Anonymously
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Ephemeral Bot Response Banner */}
          {ephemeralNotice && (
            <div
              className={`mx-5 mb-2 px-3.5 py-2.5 rounded-lg text-xs flex items-center justify-between gap-3 border ${
                ephemeralNotice.type === 'error'
                  ? 'bg-rose-950/70 border-rose-700 text-rose-200'
                  : ephemeralNotice.type === 'info'
                    ? 'bg-indigo-950/70 border-indigo-700 text-indigo-200'
                    : 'bg-emerald-950/70 border-emerald-700 text-emerald-200'
              }`}
              role="status"
            >
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>{ephemeralNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setEphemeralNotice(null)}
                aria-label="Dismiss bot notice"
                className="p-0.5 hover:opacity-80"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Slash Command Composer */}
          <div className="p-4 border-t border-[#1E1F22] bg-[#2B2D31] space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1 bg-[#1E1F22] p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setComposerMode('confess')}
                  className={`px-3 py-1 text-xs font-mono font-medium rounded ${
                    composerMode === 'confess'
                      ? 'bg-[#5865F2] text-white'
                      : 'text-[#949BA4] hover:text-white'
                  }`}
                >
                  /confess
                </button>
                <button
                  type="button"
                  onClick={() => setComposerMode('poll')}
                  className={`px-3 py-1 text-xs font-mono font-medium rounded ${
                    composerMode === 'poll'
                      ? 'bg-[#5865F2] text-white'
                      : 'text-[#949BA4] hover:text-white'
                  }`}
                >
                  /poll
                </button>
                <button
                  type="button"
                  onClick={() => setComposerMode('report')}
                  className={`px-3 py-1 text-xs font-mono font-medium rounded ${
                    composerMode === 'report'
                      ? 'bg-[#5865F2] text-white'
                      : 'text-[#949BA4] hover:text-white'
                  }`}
                >
                  /report
                </button>
              </div>
              <span className="text-[11px] text-[#949BA4]">
                Posting as <span className="font-mono text-white">@{actingMember?.username}</span>
              </span>
            </div>

            {composerMode === 'confess' && (
              <form onSubmit={handleSendConfession} className="space-y-2.5">
                <div className="flex flex-col sm:flex-row gap-2">
                  <label htmlFor="sim-confess-input" className="sr-only">
                    Confession message
                  </label>
                  <input
                    id="sim-confess-input"
                    type="text"
                    value={confessionText}
                    onChange={(e) => setConfessionText(e.target.value)}
                    placeholder={`Message ${isModLogChannel ? state.settings.channels[0]?.name : currentChannel?.name}...`}
                    className="flex-1 px-3.5 py-2.5 text-sm bg-[#383A40] border border-[#1E1F22] rounded-lg text-white placeholder:text-[#949BA4] focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send /confess
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {state.settings.allowImages && (
                    <div>
                      <label htmlFor="sim-image-url" className="sr-only">
                        Optional image, video, or audio URL
                      </label>
                      <input
                        id="sim-image-url"
                        type="url"
                        value={imageUrl}
                        onChange={(e) => setImageUrl(e.target.value)}
                        placeholder="Optional image, video, or audio URL"
                        className="w-full px-3 py-1.5 text-xs bg-[#383A40] border border-[#1E1F22] rounded text-[#DBDEE1] placeholder:text-[#80848E] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                      />
                    </div>
                  )}
                  <div>
                    <label htmlFor="sim-custom-color" className="sr-only">
                      Optional custom embed color
                    </label>
                    <input
                      id="sim-custom-color"
                      type="text"
                      value={confessCustomColor}
                      onChange={(e) => setConfessCustomColor(e.target.value)}
                      placeholder="Custom Color (Free): ff0000, #ff0000, or red"
                      className="w-full px-3 py-1.5 text-xs bg-[#383A40] border border-[#1E1F22] rounded text-[#DBDEE1] placeholder:text-[#80848E] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                    />
                  </div>
                </div>
              </form>
            )}

            {composerMode === 'poll' && (
              <form onSubmit={handleSendPoll} className="space-y-2.5">
                <label htmlFor="sim-poll-question" className="sr-only">
                  Poll question
                </label>
                <input
                  id="sim-poll-question"
                  type="text"
                  value={pollQuestion}
                  onChange={(e) => setPollQuestion(e.target.value)}
                  placeholder="Ask an anonymous poll question..."
                  className="w-full px-3 py-2 text-sm bg-[#383A40] border border-[#1E1F22] rounded-lg text-white placeholder:text-[#949BA4] focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {pollOptions.map((opt, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={opt}
                        aria-label={`Poll option ${idx + 1}`}
                        onChange={(e) => {
                          const next = [...pollOptions];
                          next[idx] = e.target.value;
                          setPollOptions(next);
                        }}
                        placeholder={`Option ${idx + 1}`}
                        className="flex-1 px-3 py-1.5 text-xs bg-[#383A40] border border-[#1E1F22] rounded text-white placeholder:text-[#949BA4] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                      />
                      {pollOptions.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPollOptions((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label={`Remove poll option ${idx + 1}`}
                          className="px-2 py-1.5 text-[11px] font-medium bg-[#DA373C] hover:bg-[#B82E32] text-white rounded"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {pollOptions.length < MAX_POLL_OPTIONS && (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => [...prev, ''])}
                      className="px-2.5 py-1.5 text-xs font-medium bg-[#4E5058] hover:bg-[#6D6F78] text-white rounded"
                    >
                      + Add option
                    </button>
                  )}
                  <label htmlFor="sim-poll-duration" className="sr-only">
                    Poll ends in
                  </label>
                  <select
                    id="sim-poll-duration"
                    value={composerDurationKey}
                    onChange={(e) => setComposerDurationKey(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[#383A40] border border-[#1E1F22] rounded text-[#DBDEE1] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                  >
                    {POLL_DURATION_PRESETS.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.selectLabel}
                      </option>
                    ))}
                    <option value="custom">Custom</option>
                  </select>
                  {composerDurationKey === 'custom' && (
                    <input
                      type="text"
                      aria-label="Custom poll duration"
                      value={composerCustomDuration}
                      onChange={(e) => setComposerCustomDuration(e.target.value)}
                      placeholder="e.g. 45m, 12h, 2d"
                      className="w-36 px-2.5 py-1.5 text-xs bg-[#383A40] border border-[#1E1F22] rounded text-white placeholder:text-[#80848E]"
                    />
                  )}
                  <label htmlFor="sim-poll-visibility" className="sr-only">
                    Poll vote visibility
                  </label>
                  <select
                    id="sim-poll-visibility"
                    value={composerVoteVisibility}
                    onChange={(e) =>
                      setComposerVoteVisibility(e.target.value as PollVoteVisibility)
                    }
                    className="px-2.5 py-1.5 text-xs bg-[#383A40] border border-[#1E1F22] rounded text-[#DBDEE1] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                  >
                    {POLL_VISIBILITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-between pt-0.5">
                  <label className="inline-flex items-center gap-2 text-xs text-[#DBDEE1] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowMultiple}
                      onChange={(e) => setAllowMultiple(e.target.checked)}
                      className="rounded border-[#4E5058]"
                    />
                    Allow multiple selections
                  </label>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors"
                  >
                    Create /poll
                  </button>
                </div>
              </form>
            )}

            {composerMode === 'report' && (
              <form onSubmit={handleSendReport} className="flex flex-col sm:flex-row gap-2">
                <label htmlFor="sim-report-num" className="sr-only">
                  Confession number to report
                </label>
                <input
                  id="sim-report-num"
                  type="text"
                  value={reportConfNumber}
                  onChange={(e) => setReportConfNumber(e.target.value)}
                  placeholder="Confession # (e.g. 104)"
                  className="sm:w-40 px-3 py-2 text-xs font-mono bg-[#383A40] border border-[#1E1F22] rounded-lg text-white placeholder:text-[#949BA4] focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
                />
                <label htmlFor="sim-report-reason" className="sr-only">
                  Report reason
                </label>
                <input
                  id="sim-report-reason"
                  type="text"
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder="Reason for /report..."
                  className="flex-1 px-3 py-2 text-xs bg-[#383A40] border border-[#1E1F22] rounded-lg text-white placeholder:text-[#949BA4] focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg whitespace-nowrap"
                >
                  <Flag className="h-3.5 w-3.5" />
                  Run /report
                </button>
              </form>
            )}
          </div>
        </div>
      </div>

      {/* Authentic Discord Modals for the 3 Action Buttons */}
      {activeModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="discord-modal-title"
        >
          <div className="bg-[#313338] border border-[#1E1F22] rounded-xl max-w-md w-full overflow-hidden text-slate-100 shadow-2xl">
            <div className="px-5 py-4 flex items-center justify-between border-b border-[#1E1F22]">
              <div className="flex items-center gap-2.5">
                <img
                  src={BOT_EMBLEM_URL}
                  alt="Confessions Bot"
                  referrerPolicy="no-referrer"
                  className="h-6 w-6 rounded-full object-cover"
                />
                <h3 id="discord-modal-title" className="text-base font-bold text-white">
                  {activeModal.type === 'confess'
                    ? 'Submit a Confession'
                    : activeModal.type === 'poll'
                      ? 'Create a Poll'
                      : activeModal.type === 'poll_builder'
                        ? `Build Your Poll: ${activeModal.question}`
                        : `Reply to Confession #${activeModal.confessionNumber}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                aria-label="Close modal"
                className="p-1 text-[#949BA4] hover:text-white rounded"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {activeModal.type !== 'poll_builder' && (
                <div className="px-3 py-2.5 rounded-lg bg-[#3C3422] border border-[#856404]/50 text-xs text-[#EED9A4]">
                  This form will be submitted to Confessions. All submissions log unmasked author metadata to server staff.
                </div>
              )}

              {activeModal.type === 'confess' && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!actingMember) return;
                    setSubmitting(true);
                    try {
                      const targetChannelId = isModLogChannel
                        ? state.settings.channels[0]?.id || `ch-${activeGuildId}-confessions`
                        : activeChannelId;
                      const targetChannelName =
                        state.settings.channels.find((c) => c.id === targetChannelId)?.name ||
                        '#confessions';
                      const res = await onSubmitConfession({
                        authorId: actingMember.id,
                        channelId: targetChannelId,
                        content: modalConfessBody,
                        imageUrl: modalConfessAttachment.trim() || undefined,
                        customColor: modalConfessColor.trim() || undefined,
                      });
                      if (res.ok) {
                        setActiveModal(null);
                        setEphemeralNotice({
                          type: 'success',
                          text: state.settings.reviewMode
                            ? 'Your confession was submitted and queued for staff review.'
                            : `Your confession has been added to ${targetChannelName}!`,
                        });
                      } else {
                        setEphemeralNotice({
                          type: 'error',
                          text: res.error || 'Could not submit confession.',
                        });
                      }
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="modal-confess-body"
                      className="block text-xs font-semibold text-[#DBDEE1]"
                    >
                      Confession Content {!modalConfessAttachment.trim() && <span className="text-rose-400">*</span>}
                    </label>
                    <textarea
                      id="modal-confess-body"
                      required={!modalConfessAttachment.trim()}
                      rows={4}
                      value={modalConfessBody}
                      onChange={(e) => setModalConfessBody(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#1E1F22] border border-[#5865F2]/60 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="modal-confess-attachment"
                      className="block text-xs font-semibold text-[#DBDEE1]"
                    >
                      Image, Video, or Audio (optional)
                    </label>
                    <input
                      id="modal-confess-attachment"
                      type="url"
                      value={modalConfessAttachment}
                      onChange={(e) => setModalConfessAttachment(e.target.value)}
                      placeholder="Paste image, video, or audio URL (optional)"
                      className="w-full px-3 py-2 text-xs bg-[#1E1F22] border border-[#3F4147] rounded-lg text-white placeholder:text-[#80848E] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="modal-confess-color"
                      className="block text-xs font-semibold text-[#DBDEE1]"
                    >
                      Custom Color (Free)
                    </label>
                    <input
                      id="modal-confess-color"
                      type="text"
                      value={modalConfessColor}
                      onChange={(e) => setModalConfessColor(e.target.value)}
                      placeholder="Ex: ff0000, #ff0000, or red"
                      className="w-full px-3 py-2 text-xs bg-[#1E1F22] border border-[#3F4147] rounded-lg text-white placeholder:text-[#80848E] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setActiveModal(null)}
                      className="px-4 py-2 text-xs font-medium bg-[#4E5058] hover:bg-[#6D6F78] text-white rounded-md"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-4 py-2 text-xs font-medium bg-[#5865F2] hover:bg-[#4752C4] text-white rounded-md disabled:opacity-50"
                    >
                      Submit
                    </button>
                  </div>
                </form>
              )}

              {/* Step 1: Create a Poll Modal (Question, Attachment, Custom Color) */}
              {activeModal.type === 'poll' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const trimmedQuestion = modalPollQuestion.trim();
                    if (!trimmedQuestion) return;
                    const targetChannelId = isModLogChannel
                      ? state.settings.channels[0]?.id || `ch-${activeGuildId}-confessions`
                      : activeChannelId;
                    setBuilderOptions([]);
                    setAddingBuilderOption(false);
                    setNewBuilderOptionText('');
                    setBuilderDurationKey(DEFAULT_POLL_DURATION_KEY);
                    setBuilderCustomDuration('');
                    setBuilderVoteVisibility('at_end');
                    setBuilderAllowMultiple(false);
                    setBuilderError(null);
                    setActiveModal({
                      type: 'poll_builder',
                      channelId: targetChannelId,
                      question: trimmedQuestion,
                      imageUrl: modalPollAttachment.trim() || undefined,
                      customColor: modalPollColor.trim() || undefined,
                    });
                  }}
                  className="space-y-4"
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="modal-poll-question"
                      className="block text-xs font-semibold text-[#DBDEE1]"
                    >
                      Question <span className="text-rose-400">*</span>
                    </label>
                    <input
                      id="modal-poll-question"
                      type="text"
                      required
                      value={modalPollQuestion}
                      onChange={(e) => setModalPollQuestion(e.target.value)}
                      placeholder="Ask a question..."
                      className="w-full px-3 py-2 text-sm bg-[#1E1F22] border border-[#5865F2]/60 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="modal-poll-attachment"
                      className="block text-xs font-semibold text-[#DBDEE1]"
                    >
                      Attachment (optional)
                    </label>
                    <input
                      id="modal-poll-attachment"
                      type="url"
                      value={modalPollAttachment}
                      onChange={(e) => setModalPollAttachment(e.target.value)}
                      placeholder="Paste image, video, or audio URL (optional)"
                      className="w-full px-3 py-2 text-xs bg-[#1E1F22] border border-[#3F4147] rounded-lg text-white placeholder:text-[#80848E] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="modal-poll-color"
                      className="block text-xs font-semibold text-[#DBDEE1]"
                    >
                      Custom Color (Free)
                    </label>
                    <input
                      id="modal-poll-color"
                      type="text"
                      value={modalPollColor}
                      onChange={(e) => setModalPollColor(e.target.value)}
                      placeholder="Ex: ff0000, #ff0000, or red"
                      className="w-full px-3 py-2 text-xs bg-[#1E1F22] border border-[#3F4147] rounded-lg text-white placeholder:text-[#80848E] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setActiveModal(null)}
                      className="px-4 py-2 text-xs font-medium bg-[#4E5058] hover:bg-[#6D6F78] text-white rounded-md"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-medium bg-[#5865F2] hover:bg-[#4752C4] text-white rounded-md"
                    >
                      Submit
                    </button>
                  </div>
                </form>
              )}

              {/* Step 2: Ephemeral Interactive Poll Builder Card */}
              {activeModal.type === 'poll_builder' && (
                <div className="space-y-4">
                  <div className="bg-[#2B2D31] border border-[#1E1F22] rounded-lg overflow-hidden flex">
                    <div className="w-1 bg-[#5865F2] shrink-0" />
                    <div className="p-4 flex-1 space-y-3.5 min-w-0">
                      <div className="text-sm font-bold text-white border-b border-[#3F4147] pb-2.5">
                        Build Your Poll: {activeModal.question}
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-[#DBDEE1]">Options</span>
                          <span className="text-[11px] text-[#949BA4] font-mono tabular-nums">
                            {builderOptions.length}/{MAX_POLL_OPTIONS} (min 2)
                          </span>
                        </div>

                        {builderOptions.length > 0 && (
                          <div className="space-y-2">
                            {builderOptions.map((opt, idx) => (
                              <div
                                key={`${opt}-${idx}`}
                                className="flex items-center justify-between gap-3 py-1"
                              >
                                <span className="text-sm text-[#DBDEE1] truncate">{opt}</span>
                                <button
                                  type="button"
                                  aria-label={`Delete option ${opt}`}
                                  onClick={() =>
                                    setBuilderOptions((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="px-3 py-1 rounded bg-[#DA373C] hover:bg-[#B82E32] text-white text-xs font-medium shrink-0 transition-colors"
                                >
                                  Delete
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        {addingBuilderOption ? (
                          <div className="flex items-center gap-2 pt-1">
                            <label htmlFor="poll-builder-new-option" className="sr-only">
                              New option label
                            </label>
                            <input
                              id="poll-builder-new-option"
                              type="text"
                              autoFocus
                              value={newBuilderOptionText}
                              onChange={(e) => setNewBuilderOptionText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  const cleaned = newBuilderOptionText.trim();
                                  if (cleaned && builderOptions.length < MAX_POLL_OPTIONS) {
                                    setBuilderOptions((prev) => [...prev, cleaned]);
                                    setNewBuilderOptionText('');
                                    setAddingBuilderOption(false);
                                    setBuilderError(null);
                                  }
                                }
                              }}
                              placeholder="Enter option..."
                              className="flex-1 px-3 py-1.5 text-xs bg-[#1E1F22] border border-[#5865F2] rounded text-white focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const cleaned = newBuilderOptionText.trim();
                                if (!cleaned) return;
                                if (builderOptions.length < MAX_POLL_OPTIONS) {
                                  setBuilderOptions((prev) => [...prev, cleaned]);
                                  setNewBuilderOptionText('');
                                  setAddingBuilderOption(false);
                                  setBuilderError(null);
                                }
                              }}
                              className="px-3 py-1.5 text-xs font-medium bg-[#5865F2] hover:bg-[#4752C4] text-white rounded"
                            >
                              Add
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAddingBuilderOption(false);
                                setNewBuilderOptionText('');
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium bg-[#4E5058] hover:bg-[#6D6F78] text-white rounded"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          builderOptions.length < MAX_POLL_OPTIONS && (
                            <button
                              type="button"
                              onClick={() => {
                                setAddingBuilderOption(true);
                                setNewBuilderOptionText('');
                              }}
                              className="px-3.5 py-1.5 rounded bg-[#4E5058] hover:bg-[#6D6F78] text-white text-xs font-medium transition-colors"
                            >
                              Add option
                            </button>
                          )
                        )}
                      </div>

                      <div className="space-y-2 pt-1">
                        <label htmlFor="poll-builder-duration" className="sr-only">
                          Ends in duration
                        </label>
                        <select
                          id="poll-builder-duration"
                          value={builderDurationKey}
                          onChange={(e) => {
                            setBuilderDurationKey(e.target.value);
                            setBuilderError(null);
                          }}
                          className="w-full px-3 py-2 text-xs font-medium bg-[#1E1F22] border border-[#3F4147] rounded text-white focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                        >
                          {POLL_DURATION_PRESETS.map((p) => (
                            <option key={p.key} value={p.key}>
                              {p.selectLabel}
                            </option>
                          ))}
                          <option value="custom">Custom</option>
                        </select>

                        {builderDurationKey === 'custom' && (
                          <div className="space-y-1">
                            <label
                              htmlFor="poll-builder-custom-duration"
                              className="block text-[11px] font-medium text-[#B5BAC1]"
                            >
                              Custom duration (e.g. 45m, 12h, 2d, or minutes like 90)
                            </label>
                            <input
                              id="poll-builder-custom-duration"
                              type="text"
                              value={builderCustomDuration}
                              onChange={(e) => {
                                setBuilderCustomDuration(e.target.value);
                                setBuilderError(null);
                              }}
                              placeholder="45m, 12h, 2d, or 90"
                              className="w-full px-3 py-1.5 text-xs bg-[#1E1F22] border border-[#5865F2]/70 rounded text-white placeholder:text-[#80848E] focus:outline-none"
                            />
                          </div>
                        )}

                        <label htmlFor="poll-builder-visibility" className="sr-only">
                          Vote visibility
                        </label>
                        <select
                          id="poll-builder-visibility"
                          value={builderVoteVisibility}
                          onChange={(e) =>
                            setBuilderVoteVisibility(e.target.value as PollVoteVisibility)
                          }
                          className="w-full px-3 py-2 text-xs font-medium bg-[#1E1F22] border border-[#3F4147] rounded text-white focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                        >
                          {POLL_VISIBILITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

                        <label className="inline-flex items-center gap-2 text-xs text-[#DBDEE1] cursor-pointer pt-1">
                          <input
                            type="checkbox"
                            checked={builderAllowMultiple}
                            onChange={(e) => setBuilderAllowMultiple(e.target.checked)}
                            className="rounded border-[#4E5058]"
                          />
                          Allow multiple choices
                        </label>
                      </div>

                      {builderError && (
                        <div className="px-3 py-2 rounded bg-rose-950/70 border border-rose-700 text-xs text-rose-200">
                          {builderError}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={submitting || builderOptions.length < 2}
                      onClick={async () => {
                        if (!actingMember || builderOptions.length < 2) return;
                        const durationRes = resolvePollDuration(
                          builderDurationKey,
                          builderCustomDuration,
                        );
                        if (!durationRes.ok) {
                          setBuilderError(durationRes.error);
                          return;
                        }
                        setSubmitting(true);
                        setBuilderError(null);
                        try {
                          const res = await onCreatePoll({
                            channelId: activeModal.channelId,
                            question: activeModal.question,
                            options: builderOptions,
                            requireExplicitOptions: true,
                            allowMultiple: builderAllowMultiple,
                            durationSeconds: durationRes.seconds,
                            durationLabel: durationRes.label,
                            voteVisibility: builderVoteVisibility,
                            imageUrl: activeModal.imageUrl,
                            customColor: activeModal.customColor,
                            authorId: actingMember.id,
                          });
                          if (res.ok) {
                            setActiveModal(null);
                            setEphemeralNotice({
                              type: 'success',
                              text: `Anonymous poll posted (ends in ${durationRes.label}).`,
                            });
                          } else {
                            setBuilderError(res.error || 'Could not create poll.');
                          }
                        } finally {
                          setSubmitting(false);
                        }
                      }}
                      className="px-4 py-2 text-xs font-medium bg-[#5865F2] hover:bg-[#4752C4] disabled:bg-[#5865F2]/40 disabled:cursor-not-allowed text-white rounded-md transition-colors"
                    >
                      Submit poll
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveModal(null)}
                      className="px-4 py-2 text-xs font-medium bg-[#4E5058] hover:bg-[#6D6F78] text-white rounded-md"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 text-[11px] text-[#949BA4]">
                    <Eye className="h-3.5 w-3.5" />
                    <span>Only you can see this · Ephemeral preview</span>
                  </div>
                </div>
              )}

              {activeModal.type === 'reply' && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!actingMember) return;
                    setSubmitting(true);
                    try {
                      const res = await onSubmitReply(
                        activeModal.confessionId,
                        actingMember.id,
                        modalReplyBody,
                        {
                          delivery: 'public',
                          imageUrl: modalReplyAttachment.trim() || undefined,
                          customColor: modalReplyColor.trim() || undefined,
                        },
                      );
                      if (res.ok) {
                        setActiveModal(null);
                        setEphemeralNotice({
                          type: 'success',
                          text: 'Reply sent to confession thread!',
                        });
                      } else {
                        setEphemeralNotice({
                          type: 'error',
                          text: res.error || 'Failed to reply.',
                        });
                      }
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="space-y-3.5"
                >
                  <div className="space-y-1.5">
                    <label
                      htmlFor="modal-reply-body"
                      className="block text-xs font-semibold text-[#DBDEE1]"
                    >
                      Reply {!modalReplyAttachment.trim() && <span className="text-rose-400">*</span>}
                    </label>
                    <textarea
                      id="modal-reply-body"
                      required={!modalReplyAttachment.trim()}
                      rows={3}
                      value={modalReplyBody}
                      onChange={(e) => setModalReplyBody(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#1E1F22] border border-[#5865F2]/60 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="modal-reply-attachment"
                      className="block text-xs font-semibold text-[#DBDEE1]"
                    >
                      Image, Video, or Audio (optional)
                    </label>
                    <input
                      id="modal-reply-attachment"
                      type="url"
                      value={modalReplyAttachment}
                      onChange={(e) => setModalReplyAttachment(e.target.value)}
                      placeholder="Paste image, video, or audio URL (optional)"
                      className="w-full px-3 py-2 text-xs bg-[#1E1F22] border border-[#3F4147] rounded-lg text-white placeholder:text-[#80848E] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="modal-reply-color"
                      className="block text-xs font-semibold text-[#DBDEE1]"
                    >
                      Custom Color (Free)
                    </label>
                    <input
                      id="modal-reply-color"
                      type="text"
                      value={modalReplyColor}
                      onChange={(e) => setModalReplyColor(e.target.value)}
                      placeholder="Ex: ff0000, #ff0000, or red"
                      className="w-full px-3 py-2 text-xs bg-[#1E1F22] border border-[#3F4147] rounded-lg text-white placeholder:text-[#80848E] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setActiveModal(null)}
                      className="px-4 py-2 text-xs font-medium bg-[#4E5058] hover:bg-[#6D6F78] text-white rounded-md"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="px-4 py-2 text-xs font-medium bg-[#5865F2] hover:bg-[#4752C4] text-white rounded-md disabled:opacity-50"
                    >
                      Submit
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
