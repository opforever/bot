import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  Search,
  Trash2,
  UserX,
  X,
} from 'lucide-react';
import { AUDIT_EXEMPT_AUTHOR_ID, getMemberGuildStatus } from '../bot/engine';
import type { BotState, Confession, GuildMember } from '../bot/types';
import { buildAuditCsv, formatAccountAgeDays, formatShortTimestamp } from '../utils/formatters';
import { Avatar } from './Avatar';
import { MediaAttachment } from './MediaAttachment';

interface AuditFeedViewProps {
  state: BotState;
  adminId: string;
  onApprove: (confessionId: string) => Promise<void>;
  onDelete: (confessionId: string, reason?: string) => Promise<void>;
  onBanAuthor: (memberId: string, reason: string) => Promise<void>;
  onRemoveMember: (memberId: string, reason: string) => Promise<void>;
  onOpenSimulator: () => void;
}

type StatusFilter = 'all' | 'published' | 'pending' | 'flagged' | 'deleted';

export function AuditFeedView({
  state,
  onApprove,
  onDelete,
  onBanAuthor,
  onRemoveMember,
  onOpenSimulator,
}: AuditFeedViewProps) {
  const [auditTab, setAuditTab] = useState<'confessions' | 'replies' | 'polls' | 'activity'>('confessions');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [selectedConfession, setSelectedConfession] = useState<Confession | null>(null);
  const [confirmRemoveTarget, setConfirmRemoveTarget] = useState<{
    memberId: string;
    username: string;
    confessionNumber?: number;
  } | null>(null);
  const [removeReason, setRemoveReason] = useState('Posted inappropriate confession violating server rules');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const activeGuildId = state.activeGuildId || state.settings.guildId;

  const guildConfessions = useMemo(
    () => state.confessions.filter((c) => (c.guildId || activeGuildId) === activeGuildId),
    [state.confessions, activeGuildId],
  );

  const guildReplies = useMemo(
    () => state.replies.filter((r) => (r.guildId || activeGuildId) === activeGuildId),
    [state.replies, activeGuildId],
  );

  const guildPolls = useMemo(
    () => state.polls.filter((p) => (p.guildId || activeGuildId) === activeGuildId),
    [state.polls, activeGuildId],
  );

  const guildLogs = useMemo(
    () => state.moderationLogs.filter((l) => (l.guildId || activeGuildId) === activeGuildId),
    [state.moderationLogs, activeGuildId],
  );

  const guildReports = useMemo(
    () => state.reports.filter((r) => (r.guildId || activeGuildId) === activeGuildId),
    [state.reports, activeGuildId],
  );

  const memberMap = useMemo(() => {
    const map = new Map<string, GuildMember>();
    for (const m of state.members) map.set(m.id, m);
    return map;
  }, [state.members]);

  const filteredConfessions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guildConfessions.filter((c) => {
      if (channelFilter !== 'all' && c.channelId !== channelFilter) return false;
      if (statusFilter === 'flagged') {
        if (c.flaggedKeywords.length === 0) return false;
      } else if (statusFilter !== 'all' && c.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        c.content.toLowerCase().includes(q) ||
        c.authorUsername.toLowerCase().includes(q) ||
        c.authorDisplayName.toLowerCase().includes(q) ||
        c.authorId.toLowerCase().includes(q) ||
        `#${c.number}`.includes(q)
      );
    });
  }, [guildConfessions, search, statusFilter, channelFilter]);

  const filteredReplies = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guildReplies.filter((r) => {
      if (!q) return true;
      return (
        r.content.toLowerCase().includes(q) ||
        r.authorUsername.toLowerCase().includes(q) ||
        r.authorDisplayName.toLowerCase().includes(q) ||
        r.authorId.toLowerCase().includes(q) ||
        `#${r.confessionNumber}`.includes(q)
      );
    });
  }, [guildReplies, search]);

  const filteredPolls = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guildPolls.filter((p) => {
      if (channelFilter !== 'all' && p.channelId !== channelFilter) return false;
      if (!q) return true;
      return (
        p.question.toLowerCase().includes(q) ||
        p.authorUsername.toLowerCase().includes(q) ||
        p.authorId.toLowerCase().includes(q) ||
        `#${p.number}`.includes(q) ||
        p.options.some((o) => o.label.toLowerCase().includes(q)) ||
        p.voterRecords.some(
          (v) => v.username.toLowerCase().includes(q) || v.userId.toLowerCase().includes(q),
        )
      );
    });
  }, [guildPolls, search, channelFilter]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return guildLogs;
    return guildLogs.filter(
      (l) =>
        l.summary.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q) ||
        l.actorUsername.toLowerCase().includes(q) ||
        l.actorId.toLowerCase().includes(q) ||
        (l.targetUsername?.toLowerCase().includes(q) ?? false),
    );
  }, [guildLogs, search]);

  const stats = useMemo(() => {
    const total = guildConfessions.length;
    const pending = guildConfessions.filter((c) => c.status === 'pending').length;
    const openReports = guildReports.filter((r) => r.status === 'open').length;
    const restricted = state.members.filter((m) => {
      const st = getMemberGuildStatus(m, activeGuildId, activeGuildId);
      return st.confessionBanned || st.removedFromServer;
    }).length;
    return { total, pending, openReports, restricted };
  }, [guildConfessions, guildReports, state.members, activeGuildId]);

  const handleCopyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      setCopiedId(null);
    }
  };

  const handleExportCsv = () => {
    const csv = buildAuditCsv(filteredConfessions);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `veilguard-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeSelected = selectedConfession
    ? state.confessions.find((c) => c.id === selectedConfession.id) || null
    : null;

  const selectedReplies = activeSelected
    ? state.replies.filter((r) => r.confessionId === activeSelected.id)
    : [];

  return (
    <div className="space-y-6">
      {/* 4-Column KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#131722] border border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-400">Total Confessions</p>
          <p className="mt-1.5 text-2xl font-display font-bold text-slate-100 font-mono tabular-nums">
            {stats.total}
          </p>
          <p className="mt-1 text-xs text-slate-400">100% author-logged for admins</p>
        </div>

        <div className="bg-[#131722] border border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-400">Pending Review</p>
          <p className="mt-1.5 text-2xl font-display font-bold text-amber-400 font-mono tabular-nums">
            {stats.pending}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Review mode {state.settings.reviewMode ? 'enabled' : 'optional'}
          </p>
        </div>

        <div className="bg-[#131722] border border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-400">Open Reports</p>
          <p className="mt-1.5 text-2xl font-display font-bold text-slate-100 font-mono tabular-nums">
            {stats.openReports}
          </p>
          <p className="mt-1 text-xs text-slate-400">Submitted via /report command</p>
        </div>

        <div className="bg-[#131722] border border-slate-800 rounded-xl p-4">
          <p className="text-xs font-medium text-slate-400">Banned or Removed</p>
          <p className="mt-1.5 text-2xl font-display font-bold text-rose-400 font-mono tabular-nums">
            {stats.restricted}
          </p>
          <p className="mt-1 text-xs text-slate-400">Restricted server members</p>
        </div>
      </div>

      {/* Filter & Export Controls */}
      <div className="bg-[#131722] border border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="audit-search" className="sr-only">
              Search confessions, usernames, or Discord IDs
            </label>
            <input
              id="audit-search"
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search #number, text, @username, or User ID..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-[#0B0E14] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            />
          </div>

          <div
            className="flex items-center gap-1 p-1 bg-[#0B0E14] border border-slate-800 rounded-lg overflow-x-auto"
            role="group"
            aria-label="Filter confessions by status"
          >
            {(['all', 'published', 'pending', 'flagged', 'deleted'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 capitalize ${
                  statusFilter === tab
                    ? 'bg-[#5865F2] text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div>
            <label htmlFor="channel-filter" className="sr-only">
              Filter by channel
            </label>
            <select
              id="channel-filter"
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="px-3 py-2 text-xs font-medium bg-[#0B0E14] border border-slate-700 rounded-lg text-slate-200 focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            >
              <option value="all">All Channels</option>
              {state.settings.channels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-lg hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5 text-slate-400" />
          Export Audit CSV
        </button>
      </div>

      {/* Main Unmasked Confession Audit Table / Activity Log */}
      <div className="bg-[#131722] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              {auditTab === 'confessions'
                ? 'Unmasked Confession Audit Stream'
                : auditTab === 'replies'
                  ? 'Unmasked Thread Replies Audit'
                  : auditTab === 'polls'
                    ? 'Unmasked Polls & Voter Audit'
                    : 'Complete Moderation Activity Log'}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {auditTab === 'confessions'
                ? 'Public Discord channels hide author details. Server administrators see complete identity records below.'
                : auditTab === 'replies'
                  ? 'Every anonymous thread reply with unmasked author identity and attached media.'
                  : auditTab === 'polls'
                    ? 'Every anonymous poll with unmasked creator identity and per-member vote records.'
                    : 'Chronological ledger of every confession, reply, poll, auto-blocked attempt, ban, and server removal.'}
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0 overflow-x-auto">
            <div className="flex items-center gap-1 p-1 bg-[#0B0E14] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setAuditTab('confessions')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  auditTab === 'confessions'
                    ? 'bg-[#5865F2] text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Confessions ({filteredConfessions.length})
              </button>
              <button
                type="button"
                onClick={() => setAuditTab('replies')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  auditTab === 'replies'
                    ? 'bg-[#5865F2] text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Replies ({filteredReplies.length})
              </button>
              <button
                type="button"
                onClick={() => setAuditTab('polls')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  auditTab === 'polls'
                    ? 'bg-[#5865F2] text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Polls ({filteredPolls.length})
              </button>
              <button
                type="button"
                onClick={() => setAuditTab('activity')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  auditTab === 'activity'
                    ? 'bg-[#5865F2] text-white'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Activity Log ({filteredLogs.length})
              </button>
            </div>
          </div>
        </div>

        {auditTab === 'replies' ? (
          <div className="divide-y divide-slate-800">
            {filteredReplies.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No anonymous replies recorded for {state.settings.guildName} yet.
              </div>
            ) : (
              filteredReplies.map((rep) => {
                const isExempt = Boolean(
                  rep.auditExcludedFromWeb || rep.authorId === AUDIT_EXEMPT_AUTHOR_ID,
                );
                const member = isExempt ? undefined : memberMap.get(rep.authorId);
                const memberStatus = member
                  ? getMemberGuildStatus(member, activeGuildId, activeGuildId)
                  : null;
                const isBusy = busyId === rep.id;
                return (
                  <article
                    key={rep.id}
                    className="p-5 hover:bg-slate-900/50 transition-colors grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
                  >
                    <div className="lg:col-span-7 space-y-2 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                        <span className="font-mono tabular-nums font-semibold text-slate-100">
                          Reply to #{rep.confessionNumber}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatShortTimestamp(rep.createdAt)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Source: {rep.source === 'discord' ? 'Discord Bot' : 'Simulator'}</span>
                      </div>
                      {rep.content.trim() ? (
                        <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                          {rep.content}
                        </p>
                      ) : (
                        <p className="text-xs italic text-slate-400">[Media attachment only]</p>
                      )}
                      {rep.imageUrl && (
                        <MediaAttachment
                          url={rep.imageUrl}
                          fileName={rep.attachmentName}
                          contentType={rep.attachmentContentType}
                          alt={`Reply attachment for confession #${rep.confessionNumber}`}
                          variant="dark"
                        />
                      )}
                    </div>

                    <div className="lg:col-span-3 flex items-start gap-3 min-w-0">
                      <Avatar
                        src={isExempt ? '' : rep.authorAvatarUrl}
                        name={isExempt ? 'Anonymous' : rep.authorDisplayName}
                        size="md"
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-sm font-semibold text-slate-100 truncate">
                          {isExempt ? 'Anonymous (Audit Exempt)' : rep.authorDisplayName}
                        </div>
                        {isExempt ? (
                          <div className="text-xs text-slate-400">
                            Web author identity hidden by server rules
                          </div>
                        ) : (
                          <>
                            <div className="text-xs text-slate-300 font-mono truncate">
                              @{rep.authorUsername}
                            </div>
                            <div className="flex items-center gap-1.5 text-xs text-slate-400 font-mono tabular-nums">
                              <span className="truncate">{rep.authorId}</span>
                              <button
                                type="button"
                                onClick={() => handleCopyId(rep.authorId)}
                                aria-label={`Copy Discord ID for ${rep.authorUsername}`}
                                className="p-0.5 text-slate-400 hover:text-slate-200"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                              {copiedId === rep.authorId && (
                                <span className="text-[11px] font-sans text-emerald-400 font-medium">
                                  Copied
                                </span>
                              )}
                            </div>
                            {memberStatus?.removedFromServer && (
                              <div className="text-xs text-rose-400 font-medium">Removed from server</div>
                            )}
                            {!memberStatus?.removedFromServer && memberStatus?.confessionBanned && (
                              <div className="text-xs text-amber-400 font-medium">Confess-banned</div>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    <div className="lg:col-span-2 flex flex-wrap lg:flex-col items-stretch gap-2">
                      {!isExempt && !memberStatus?.confessionBanned && member?.role !== 'admin' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyId(rep.id);
                            try {
                              await onBanAuthor(
                                rep.authorId,
                                `Confession-banned over reply on #${rep.confessionNumber}`,
                              );
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          Confess-Ban
                        </button>
                      )}
                      {!isExempt && !memberStatus?.removedFromServer && member?.role !== 'admin' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRemoveReason(`Inappropriate reply on Confession #${rep.confessionNumber}`);
                            setConfirmRemoveTarget({
                              memberId: rep.authorId,
                              username: rep.authorUsername,
                              confessionNumber: rep.confessionNumber,
                            });
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          <UserX className="h-3.5 w-3.5 shrink-0" />
                          Remove Member
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        ) : auditTab === 'polls' ? (
          <div className="divide-y divide-slate-800">
            {filteredPolls.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No anonymous polls recorded for {state.settings.guildName} yet.
              </div>
            ) : (
              filteredPolls.map((poll) => {
                const isExempt = Boolean(
                  poll.auditExcludedFromWeb || poll.authorId === AUDIT_EXEMPT_AUTHOR_ID,
                );
                const member = isExempt ? undefined : memberMap.get(poll.authorId);
                const memberStatus = member
                  ? getMemberGuildStatus(member, activeGuildId, activeGuildId)
                  : null;
                const totalVotes = poll.options.reduce((sum, o) => sum + o.votes, 0);
                const optionLabelMap = new Map(poll.options.map((o) => [o.id, o.label]));
                const isBusy = busyId === poll.id;
                return (
                  <article
                    key={poll.id}
                    className="p-5 hover:bg-slate-900/50 transition-colors grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
                  >
                    <div className="lg:col-span-7 space-y-2.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                        <span className="font-mono tabular-nums font-semibold text-slate-100">
                          Poll #{poll.number}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-300">{poll.channelName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatShortTimestamp(poll.createdAt)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="uppercase font-medium text-slate-300">{poll.status}</span>
                        <span aria-hidden="true">·</span>
                        <span>{poll.durationLabel || '1 day'}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {poll.voteVisibility === 'at_end' ? 'Reveal at end' : 'Show during poll'}
                        </span>
                      </div>

                      <p className="text-sm font-semibold text-slate-100">{poll.question}</p>

                      {poll.imageUrl && (
                        <MediaAttachment
                          url={poll.imageUrl}
                          fileName={poll.attachmentName}
                          contentType={poll.attachmentContentType}
                          alt={`Attachment for poll #${poll.number}`}
                          variant="dark"
                        />
                      )}

                      <div className="space-y-1.5">
                        {poll.options.map((opt, idx) => {
                          const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
                          return (
                            <div
                              key={opt.id}
                              className="text-xs text-slate-200 flex items-center justify-between gap-2 bg-[#0B0E14] border border-slate-800 rounded px-2.5 py-1.5"
                            >
                              <span className="truncate font-medium">
                                {idx + 1}. {opt.label}
                              </span>
                              <span className="font-mono tabular-nums text-slate-400 shrink-0">
                                {opt.votes} ({pct}%)
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      {poll.voterRecords.length > 0 && (
                        <div className="pt-1 space-y-1">
                          <div className="text-[11px] font-semibold text-slate-400">
                            Unmasked Voters ({poll.voterRecords.length})
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {poll.voterRecords.map((v, vIdx) => (
                              <span
                                key={`${v.userId}-${v.optionId}-${vIdx}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono bg-slate-800 text-slate-200 border border-slate-700 rounded"
                              >
                                @{v.username} → {optionLabelMap.get(v.optionId) || 'Option'}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-3 flex items-start gap-3 min-w-0">
                      <Avatar
                        src={isExempt ? '' : member?.avatarUrl || ''}
                        name={isExempt ? 'Anonymous' : member?.displayName || poll.authorUsername}
                        size="md"
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-sm font-semibold text-slate-100 truncate">
                          {isExempt
                            ? 'Anonymous (Audit Exempt)'
                            : member?.displayName || poll.authorUsername}
                        </div>
                        {isExempt ? (
                          <div className="text-xs text-slate-400">
                            Web creator identity hidden by server rules
                          </div>
                        ) : (
                          <>
                            <div className="text-xs text-slate-300 font-mono truncate">
                              @{poll.authorUsername}
                            </div>
                            <div className="flex items-center gap-1.5 text-xs text-slate-400 font-mono tabular-nums">
                              <span className="truncate">{poll.authorId}</span>
                              <button
                                type="button"
                                onClick={() => handleCopyId(poll.authorId)}
                                aria-label={`Copy Discord ID for ${poll.authorUsername}`}
                                className="p-0.5 text-slate-400 hover:text-slate-200"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                              {copiedId === poll.authorId && (
                                <span className="text-[11px] font-sans text-emerald-400 font-medium">
                                  Copied
                                </span>
                              )}
                            </div>
                          </>
                        )}
                        <div className="text-xs text-slate-400">
                          Source: {poll.source === 'discord' ? 'Discord Bot' : 'Simulator'}
                        </div>
                      </div>
                    </div>

                    <div className="lg:col-span-2 flex flex-wrap lg:flex-col items-stretch gap-2">
                      {!isExempt && !memberStatus?.confessionBanned && member?.role !== 'admin' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={async () => {
                            setBusyId(poll.id);
                            try {
                              await onBanAuthor(
                                poll.authorId,
                                `Confession-banned over Poll #${poll.number}`,
                              );
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          Confess-Ban
                        </button>
                      )}
                      {!isExempt && !memberStatus?.removedFromServer && member?.role !== 'admin' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setRemoveReason(`Inappropriate poll (#${poll.number})`);
                            setConfirmRemoveTarget({
                              memberId: poll.authorId,
                              username: poll.authorUsername,
                            });
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          <UserX className="h-3.5 w-3.5 shrink-0" />
                          Remove Member
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>
        ) : auditTab === 'activity' ? (
          <div className="divide-y divide-slate-800">
            {filteredLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                No moderation logs recorded for {state.settings.guildName} yet.
              </div>
            ) : (
              filteredLogs.map((log) => (
                <div
                  key={log.id}
                  className="px-5 py-3.5 hover:bg-slate-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-slate-100">{log.summary}</div>
                    <div className="text-slate-400 break-words">
                      {log.details} · Actor: @{log.actorUsername} ({log.actorId})
                    </div>
                  </div>
                  <div className="font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0">
                    {formatShortTimestamp(log.createdAt)}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : filteredConfessions.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm font-medium text-slate-100">
              {guildConfessions.length === 0
                ? `No confessions in ${state.settings.guildName} yet`
                : 'No confessions match your filters'}
            </p>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              {guildConfessions.length === 0
                ? 'Confessions submitted via Discord /confess or the Discord Simulator will appear here with full unmasked author logs.'
                : 'Try clearing your search filter or submit a test confession in the Live Discord Simulator.'}
            </p>
            <button
              type="button"
              onClick={onOpenSimulator}
              className="inline-flex items-center px-4 py-2 text-xs font-medium text-white bg-[#5865F2] rounded-lg hover:bg-[#4752C4] transition-colors whitespace-nowrap"
            >
              Open Discord Simulator
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {filteredConfessions.map((conf) => {
              const isExempt = Boolean(
                conf.auditExcludedFromWeb || conf.authorId === AUDIT_EXEMPT_AUTHOR_ID,
              );
              const member = isExempt ? undefined : memberMap.get(conf.authorId);
              const memberStatus = member
                ? getMemberGuildStatus(member, activeGuildId, activeGuildId)
                : null;
              const ageDays = isExempt ? null : formatAccountAgeDays(conf.authorAccountCreatedAt);
              const isBusy = busyId === conf.id;

              return (
                <article
                  key={conf.id}
                  className="p-5 hover:bg-slate-900/50 transition-colors grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
                >
                  {/* Column 1: Confession ID, Content & Metadata (7 cols) */}
                  <div className="lg:col-span-7 space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                      <span className="font-mono tabular-nums font-semibold text-slate-100">
                        #{conf.number}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-300">{conf.channelName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatShortTimestamp(conf.createdAt)}
                      </span>
                      <span aria-hidden="true">·</span>
                      {conf.status === 'published' && (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Published
                        </span>
                      )}
                      {conf.status === 'pending' && (
                        <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                          <Clock className="h-3.5 w-3.5" />
                          Pending Review
                        </span>
                      )}
                      {conf.status === 'rejected' && (
                        <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                          <Ban className="h-3.5 w-3.5" />
                          Rejected
                        </span>
                      )}
                      {conf.status === 'deleted' && (
                        <span className="inline-flex items-center gap-1 text-slate-400 font-medium">
                          <Trash2 className="h-3.5 w-3.5" />
                          Deleted
                        </span>
                      )}
                      {conf.flaggedKeywords.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Flagged: {conf.flaggedKeywords.join(', ')}
                          </span>
                        </>
                      )}
                    </div>

                    {conf.content.trim() ? (
                      <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                        {conf.content}
                      </p>
                    ) : (
                      <p className="text-xs italic text-slate-400">[Media attachment only]</p>
                    )}

                    {conf.imageUrl && (
                      <MediaAttachment
                        url={conf.imageUrl}
                        fileName={conf.attachmentName}
                        contentType={conf.attachmentContentType}
                        alt={`Attachment for confession #${conf.number}`}
                        variant="dark"
                      />
                    )}

                    <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-400">
                      <span className="font-mono tabular-nums">
                        {conf.repliesCount === 1 ? '1 reply' : `${conf.repliesCount} replies`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Source: {conf.source === 'discord' ? 'Discord Bot' : 'Simulator'}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedConfession(conf)}
                        className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300 font-medium whitespace-nowrap"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspect Thread & Author History
                      </button>
                    </div>
                  </div>

                  {/* Column 2: Unmasked Author Identity (3 cols) */}
                  <div className="lg:col-span-3 flex items-start gap-3 min-w-0">
                    <Avatar
                      src={isExempt ? '' : conf.authorAvatarUrl}
                      name={isExempt ? 'Anonymous' : conf.authorDisplayName}
                      size="md"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-semibold text-slate-100 truncate">
                          {isExempt ? 'Anonymous (Audit Exempt)' : conf.authorDisplayName}
                        </span>
                      </div>
                      {isExempt ? (
                        <div className="text-xs text-slate-400">
                          Web author identity hidden by server rules
                        </div>
                      ) : (
                        <>
                          <div className="text-xs text-slate-300 font-mono truncate">
                            @{conf.authorUsername}
                          </div>
                          <div className="flex items-center gap-1.5 text-xs text-slate-400 font-mono tabular-nums">
                            <span className="truncate">{conf.authorId}</span>
                            <button
                              type="button"
                              onClick={() => handleCopyId(conf.authorId)}
                              aria-label={`Copy Discord ID for ${conf.authorUsername}`}
                              className="p-0.5 text-slate-400 hover:text-slate-200"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            {copiedId === conf.authorId && (
                              <span className="text-[11px] font-sans text-emerald-400 font-medium">
                                Copied
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400 tabular-nums">
                            Account {ageDays}d old
                            {memberStatus?.removedFromServer && (
                              <span className="text-rose-400 font-medium"> · Removed from server</span>
                            )}
                            {!memberStatus?.removedFromServer && memberStatus?.confessionBanned && (
                              <span className="text-amber-400 font-medium"> · Confess-banned</span>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Column 3: Moderation Actions (2 cols) */}
                  <div className="lg:col-span-2 flex flex-wrap lg:flex-col items-stretch gap-2">
                    {conf.status === 'pending' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyId(conf.id);
                          try {
                            await onApprove(conf.id);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        Approve Post
                      </button>
                    )}

                    {conf.status !== 'deleted' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyId(conf.id);
                          try {
                            await onDelete(conf.id, 'Removed by admin from audit feed');
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        Delete Post
                      </button>
                    )}

                    {!isExempt && !memberStatus?.confessionBanned && member?.role !== 'admin' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyId(conf.id);
                          try {
                            await onBanAuthor(
                              conf.authorId,
                              `Confession-banned over #${conf.number}`,
                            );
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        Confess-Ban
                      </button>
                    )}

                    {!isExempt && !memberStatus?.removedFromServer && member?.role !== 'admin' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setRemoveReason(`Inappropriate confession (#${conf.number})`);
                          setConfirmRemoveTarget({
                            memberId: conf.authorId,
                            username: conf.authorUsername,
                            confessionNumber: conf.number,
                          });
                        }}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                      >
                        <UserX className="h-3.5 w-3.5 shrink-0" />
                        Remove Member
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Detailed Confession & Author History Drawer Modal */}
      {activeSelected && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspect-modal-title"
        >
          <div className="bg-[#131722] border border-slate-800 rounded-xl max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h3 id="inspect-modal-title" className="text-base font-bold text-slate-100">
                  Confession #{activeSelected.number} Audit Record
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {activeSelected.channelName} · {formatShortTimestamp(activeSelected.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedConfession(null)}
                aria-label="Close audit record dialog"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-6">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-400">Submitted Message</div>
                {activeSelected.content.trim() ? (
                  <p className="text-sm text-slate-200 leading-relaxed bg-[#0B0E14] border border-slate-800 rounded-lg p-4 whitespace-pre-wrap break-words">
                    {activeSelected.content}
                  </p>
                ) : (
                  <p className="text-xs italic text-slate-400 bg-[#0B0E14] border border-slate-800 rounded-lg p-3">
                    [Media attachment only]
                  </p>
                )}
                {activeSelected.imageUrl && (
                  <MediaAttachment
                    url={activeSelected.imageUrl}
                    fileName={activeSelected.attachmentName}
                    contentType={activeSelected.attachmentContentType}
                    alt={`Attachment for confession #${activeSelected.number}`}
                    variant="dark"
                  />
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-slate-800 pt-5">
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-400">Unmasked Author</div>
                  <div className="flex items-center gap-3 pt-1">
                    <Avatar
                      src={
                        activeSelected.auditExcludedFromWeb ||
                        activeSelected.authorId === AUDIT_EXEMPT_AUTHOR_ID
                          ? ''
                          : activeSelected.authorAvatarUrl
                      }
                      name={
                        activeSelected.auditExcludedFromWeb ||
                        activeSelected.authorId === AUDIT_EXEMPT_AUTHOR_ID
                          ? 'Anonymous'
                          : activeSelected.authorDisplayName
                      }
                      size="md"
                    />
                    <div>
                      <div className="text-sm font-semibold text-slate-100">
                        {activeSelected.auditExcludedFromWeb ||
                        activeSelected.authorId === AUDIT_EXEMPT_AUTHOR_ID
                          ? 'Anonymous (Audit Exempt)'
                          : activeSelected.authorDisplayName}
                      </div>
                      <div className="text-xs font-mono text-slate-300">
                        {activeSelected.auditExcludedFromWeb ||
                        activeSelected.authorId === AUDIT_EXEMPT_AUTHOR_ID
                          ? 'Hidden by server audit rules'
                          : `@${activeSelected.authorUsername}`}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="space-y-1 text-xs text-slate-300 font-mono tabular-nums">
                  <div className="font-sans font-semibold text-slate-400">Account Metadata</div>
                  {activeSelected.auditExcludedFromWeb ||
                  activeSelected.authorId === AUDIT_EXEMPT_AUTHOR_ID ? (
                    <div className="font-sans text-slate-400">
                      Author metadata excluded from Web logs by server rule.
                    </div>
                  ) : (
                    <>
                      <div>Discord ID: {activeSelected.authorId}</div>
                      <div>Created: {activeSelected.authorAccountCreatedAt.slice(0, 10)}</div>
                      <div>Joined Server: {activeSelected.authorJoinedAt.slice(0, 10)}</div>
                    </>
                  )}
                </div>
              </div>

              <div className="border-t border-slate-800 pt-5 space-y-3">
                <div className="text-xs font-semibold text-slate-400">
                  Anonymous Replies ({selectedReplies.length}) — Unmasked for Staff
                </div>
                {selectedReplies.length === 0 ? (
                  <p className="text-xs text-slate-400">No anonymous replies on this confession yet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {selectedReplies.map((rep) => {
                      const replyExempt = Boolean(
                        rep.auditExcludedFromWeb || rep.authorId === AUDIT_EXEMPT_AUTHOR_ID,
                      );
                      return (
                        <div
                          key={rep.id}
                          className="p-3 bg-[#0B0E14] border border-slate-800 rounded-lg space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                            <span className="font-mono font-medium text-slate-200">
                              {replyExempt
                                ? 'Anonymous (Audit Exempt)'
                                : `@${rep.authorUsername} (${rep.authorId})`}
                            </span>
                            <span className="font-mono tabular-nums">
                              {formatShortTimestamp(rep.createdAt)}
                            </span>
                          </div>
                        {rep.content.trim() && (
                          <p className="text-sm text-slate-200 whitespace-pre-wrap break-words">
                            {rep.content}
                          </p>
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
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog for Server Removal */}
      {confirmRemoveTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-remove-title"
        >
          <div className="bg-[#131722] border border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="space-y-1">
              <h3 id="confirm-remove-title" className="text-base font-bold text-slate-100">
                Remove @{confirmRemoveTarget.username} from Server
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                This will revoke their confession access, reject any pending posts, and kick them from the connected Discord server.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="remove-reason-input" className="text-xs font-medium text-slate-300">
                Audit Reason
              </label>
              <input
                id="remove-reason-input"
                type="text"
                value={removeReason}
                onChange={(e) => setRemoveReason(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmRemoveTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 rounded-lg hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = confirmRemoveTarget;
                  setConfirmRemoveTarget(null);
                  await onRemoveMember(target.memberId, removeReason);
                }}
                className="px-4 py-2 text-xs font-medium text-white bg-rose-600 rounded-lg hover:bg-rose-500"
              >
                Confirm Server Removal
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
