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
import { BOT_EMBLEM_URL } from '../bot/seed';
import type { BotState } from '../bot/types';
import { formatShortTimestamp } from '../utils/formatters';
import { Avatar } from './Avatar';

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
    allowMultiple: boolean;
    imageUrl?: string;
    customColor?: string;
    authorId: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onVotePoll: (pollId: string, userId: string, optionId: string) => Promise<void>;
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
  onFileReport,
  onSwitchToAudit,
}: SimulatorViewProps) {
  const [actingUserId, setActingUserId] = useState(
    state.members.find((m) => m.role === 'member')?.id || state.members[0]?.id || '',
  );
  const [activeChannelId, setActiveChannelId] = useState<string>(
    state.settings.channels[0]?.id || 'ch-confessions',
  );
  const [composerMode, setComposerMode] = useState<'confess' | 'poll' | 'report'>('confess');
  const [confessionText, setConfessionText] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [confessCustomColor, setConfessCustomColor] = useState('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '', '']);
  const [allowMultiple, setAllowMultiple] = useState(false);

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
    | { type: 'reply'; confessionId: string; confessionNumber: number }
    | null
  >(null);
  const [modalConfessBody, setModalConfessBody] = useState('');
  const [modalConfessAttachment, setModalConfessAttachment] = useState('');
  const [modalConfessColor, setModalConfessColor] = useState('');

  const [modalPollQuestion, setModalPollQuestion] = useState('');
  const [modalPollOptions, setModalPollOptions] = useState('');
  const [modalPollAttachment, setModalPollAttachment] = useState('');
  const [modalPollColor, setModalPollColor] = useState('');

  const [modalReplyBody, setModalReplyBody] = useState('');
  const [modalReplyAttachment, setModalReplyAttachment] = useState('');
  const [modalReplyColor, setModalReplyColor] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const feedEndRef = useRef<HTMLDivElement | null>(null);

  const actingMember = state.members.find((m) => m.id === actingUserId) || state.members[0];
  const isModLogChannel = activeChannelId === 'mod-audit-logs';
  const currentChannel = state.settings.channels.find((c) => c.id === activeChannelId);

  const channelConfessions = useMemo(() => {
    if (isModLogChannel) return [];
    return state.confessions
      .filter((c) => c.channelId === activeChannelId && c.status === 'published')
      .slice()
      .reverse();
  }, [state.confessions, activeChannelId, isModLogChannel]);

  const channelPolls = useMemo(() => {
    if (isModLogChannel) return [];
    return state.polls.filter((p) => p.channelId === activeChannelId);
  }, [state.polls, activeChannelId, isModLogChannel]);

  useEffect(() => {
    const el = feedEndRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeChannelId, channelConfessions.length, channelPolls.length]);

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

  const handleSendPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actingMember) return;
    setSubmitting(true);
    setEphemeralNotice(null);
    try {
      const targetChannelId = isModLogChannel
        ? state.settings.channels[0]?.id || 'ch-confessions'
        : activeChannelId;
      const res = await onCreatePoll({
        channelId: targetChannelId,
        question: pollQuestion,
        options: pollOptions.filter((o) => o.trim().length > 0),
        allowMultiple,
        authorId: actingMember.id,
      });
      if (res.ok) {
        setPollQuestion('');
        setPollOptions(['', '', '']);
        setEphemeralNotice({
          type: 'success',
          text: 'Anonymous poll posted to the channel.',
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
    const target = state.confessions.find((c) => c.number === num);
    if (!target) {
      setEphemeralNotice({
        type: 'error',
        text: `Confession #${reportConfNumber || '?'} not found.`,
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
      text: 'Only you can see this (/checklogs): Transparency Notice: Public channels keep confessions anonymous to members.',
    });
  };

  return (
    <div className="space-y-5">
      {/* Acting Member Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3 flex-wrap">
          <label htmlFor="acting-member-select" className="text-xs font-semibold text-slate-700">
            Simulate Acting Discord Member:
          </label>
          <select
            id="acting-member-select"
            value={actingUserId}
            onChange={(e) => {
              setActingUserId(e.target.value);
              setEphemeralNotice(null);
            }}
            className="px-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {state.members.map((m) => (
              <option key={m.id} value={m.id}>
                @{m.username} ({m.displayName})
                {m.removedFromServer
                  ? ' — Removed'
                  : m.confessionBanned
                    ? ' — Confess-Banned'
                    : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCheckLogs}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            <Info className="h-3.5 w-3.5" />
            Run /checklogs
          </button>
          <button
            type="button"
            onClick={onSwitchToAudit}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap"
          >
            <Eye className="h-3.5 w-3.5" />
            View Unmasked in Admin Audit
          </button>
        </div>
      </div>

      {/* Discord Client Frame */}
      <div className="rounded-xl overflow-hidden border border-slate-300 bg-[#313338] text-slate-100 grid grid-cols-1 lg:grid-cols-12 min-h-[620px]">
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
              state.confessions.slice(0, 12).map((conf) => (
                <div key={conf.id} className="flex items-start gap-3.5">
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
                        <p className="text-[#DBDEE1] leading-relaxed">{conf.content}</p>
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
                      </div>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <>
                {channelConfessions.length === 0 && channelPolls.length === 0 && (
                  <div className="text-center py-12 text-sm text-[#949BA4]">
                    No published confessions or polls in this channel yet. Use `/confess` below!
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
                            <p className="text-sm text-[#DBDEE1] leading-relaxed whitespace-pre-wrap break-words">
                              "{conf.content}"
                            </p>
                            {conf.imageUrl && (
                              <img
                                src={conf.imageUrl}
                                alt={`Confession #${conf.number} media`}
                                referrerPolicy="no-referrer"
                                className="max-h-44 rounded object-cover pt-1"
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
                                  setModalPollOptions('');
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
                                <p className="whitespace-pre-wrap break-words">{rep.content}</p>
                                {rep.imageUrl && (
                                  <img
                                    src={rep.imageUrl}
                                    alt={`Reply attachment`}
                                    referrerPolicy="no-referrer"
                                    className="max-h-32 rounded object-cover pt-1"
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

                {/* Active Anonymous Polls */}
                {channelPolls.map((poll) => {
                  const totalVotes = poll.options.reduce((sum, o) => sum + o.votes, 0);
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
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-semibold text-white">Confessions</span>
                          <span className="bg-[#5865F2] text-white text-[10px] font-semibold px-1.5 py-0.5 rounded">
                            APP
                          </span>
                          <span className="text-[#949BA4] font-mono tabular-nums">
                            Anonymous Poll #{poll.number}
                          </span>
                        </div>
                        <div className="bg-[#2B2D31] rounded-md overflow-hidden flex max-w-xl border border-[#1E1F22]">
                          <div
                            className="w-1 shrink-0"
                            style={{ backgroundColor: poll.embedColor || '#5865F2' }}
                          />
                          <div className="p-4 flex-1 space-y-3 min-w-0">
                            <div className="flex items-center gap-2 text-sm font-semibold text-white">
                              <BarChart3 className="h-4 w-4 text-[#5865F2] shrink-0" />
                              <span>{poll.question}</span>
                            </div>
                            {poll.imageUrl && (
                              <img
                                src={poll.imageUrl}
                                alt={`Poll #${poll.number} media`}
                                referrerPolicy="no-referrer"
                                className="max-h-40 rounded object-cover"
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
                                    onClick={() =>
                                      actingMember && onVotePoll(poll.id, actingMember.id, opt.id)
                                    }
                                    className={`w-full text-left p-2.5 rounded border transition-colors ${
                                      picked
                                        ? 'border-[#5865F2] bg-[#5865F2]/20'
                                        : 'border-[#3F4147] bg-[#383A40] hover:bg-[#404249]'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between text-xs text-white mb-1">
                                      <span className="font-medium">{opt.label}</span>
                                      <span className="font-mono tabular-nums text-[#B5BAC1]">
                                        {opt.votes} ({pct}%)
                                      </span>
                                    </div>
                                    <div className="h-1.5 bg-[#1E1F22] rounded overflow-hidden">
                                      <div
                                        className="h-full bg-[#5865F2]"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                            <div className="text-[11px] text-[#949BA4] font-mono tabular-nums">
                              {totalVotes} total votes · Click any option to cast anonymous vote
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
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
                        Optional image URL
                      </label>
                      <input
                        id="sim-image-url"
                        type="url"
                        value={imageUrl}
                        onChange={(e) => setImageUrl(e.target.value)}
                        placeholder="Optional attachment URL"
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
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {pollOptions.map((opt, idx) => (
                    <input
                      key={idx}
                      type="text"
                      value={opt}
                      aria-label={`Poll option ${idx + 1}`}
                      onChange={(e) => {
                        const next = [...pollOptions];
                        next[idx] = e.target.value;
                        setPollOptions(next);
                      }}
                      placeholder={`Option ${idx + 1}${idx >= 2 ? ' (optional)' : ''}`}
                      className="px-3 py-1.5 text-xs bg-[#383A40] border border-[#1E1F22] rounded text-white placeholder:text-[#949BA4] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                    />
                  ))}
                </div>
                <div className="flex items-center justify-between">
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
              <div className="px-3 py-2.5 rounded-lg bg-[#3C3422] border border-[#856404]/50 text-xs text-[#EED9A4]">
                This form will be submitted to Confessions. All submissions log unmasked author metadata to server staff.
              </div>

              {activeModal.type === 'confess' && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!actingMember) return;
                    setSubmitting(true);
                    try {
                      const targetChannelId = isModLogChannel
                        ? state.settings.channels[0]?.id || 'ch-confessions'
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
                      Confession Content <span className="text-rose-400">*</span>
                    </label>
                    <textarea
                      id="modal-confess-body"
                      required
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
                      Attachment (optional)
                    </label>
                    <input
                      id="modal-confess-attachment"
                      type="url"
                      value={modalConfessAttachment}
                      onChange={(e) => setModalConfessAttachment(e.target.value)}
                      placeholder="Paste image URL (optional)"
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

              {activeModal.type === 'poll' && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!actingMember) return;
                    setSubmitting(true);
                    try {
                      const targetChannelId = isModLogChannel
                        ? state.settings.channels[0]?.id || 'ch-confessions'
                        : activeChannelId;
                      const parsedOpts = modalPollOptions
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const res = await onCreatePoll({
                        channelId: targetChannelId,
                        question: modalPollQuestion,
                        options: parsedOpts,
                        allowMultiple: false,
                        imageUrl: modalPollAttachment.trim() || undefined,
                        customColor: modalPollColor.trim() || undefined,
                        authorId: actingMember.id,
                      });
                      if (res.ok) {
                        setActiveModal(null);
                        setEphemeralNotice({
                          type: 'success',
                          text: 'Anonymous poll posted to the channel.',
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
                      className="w-full px-3 py-2 text-sm bg-[#1E1F22] border border-[#5865F2]/60 rounded-lg text-white focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="modal-poll-options"
                      className="block text-xs font-semibold text-[#DBDEE1]"
                    >
                      Options (optional — defaults to Yes / No)
                    </label>
                    <input
                      id="modal-poll-options"
                      type="text"
                      value={modalPollOptions}
                      onChange={(e) => setModalPollOptions(e.target.value)}
                      placeholder="Yes, No (or comma-separated choices)"
                      className="w-full px-3 py-2 text-xs bg-[#1E1F22] border border-[#3F4147] rounded-lg text-white placeholder:text-[#80848E] focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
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
                      placeholder="Paste image URL (optional)"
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
                      disabled={submitting}
                      className="px-4 py-2 text-xs font-medium bg-[#5865F2] hover:bg-[#4752C4] text-white rounded-md disabled:opacity-50"
                    >
                      Submit
                    </button>
                  </div>
                </form>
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
                      Reply <span className="text-rose-400">*</span>
                    </label>
                    <textarea
                      id="modal-reply-body"
                      required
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
                      Attachment (optional)
                    </label>
                    <input
                      id="modal-reply-attachment"
                      type="url"
                      value={modalReplyAttachment}
                      onChange={(e) => setModalReplyAttachment(e.target.value)}
                      placeholder="Paste image URL (optional)"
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
