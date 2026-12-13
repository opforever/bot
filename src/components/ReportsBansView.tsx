import { useMemo, useState } from 'react';
import { CheckCircle2, RotateCcw, Search, ShieldBan, Trash2, UserX } from 'lucide-react';
import { AUDIT_EXEMPT_AUTHOR_ID, getMemberGuildStatus } from '../bot/engine';
import type { BotState } from '../bot/types';
import { formatAccountAgeDays, formatShortTimestamp } from '../utils/formatters';
import { Avatar } from './Avatar';

interface ReportsBansViewProps {
  state: BotState;
  onResolveReport: (
    reportId: string,
    action: 'dismiss' | 'delete_confession' | 'ban_author' | 'remove_member',
  ) => Promise<void>;
  onBanMember: (memberId: string, reason?: string) => Promise<void>;
  onUnbanMember: (memberId: string) => Promise<void>;
  onRemoveMember: (memberId: string, reason?: string) => Promise<void>;
  onRestoreMember: (memberId: string) => Promise<void>;
}

export function ReportsBansView({
  state,
  onResolveReport,
  onBanMember,
  onUnbanMember,
  onRemoveMember,
  onRestoreMember,
}: ReportsBansViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [memberSearch, setMemberSearch] = useState('');

  const activeGuildId = state.activeGuildId || state.settings.guildId;
  const guildReports = state.reports.filter((r) => (r.guildId || activeGuildId) === activeGuildId);
  const openReports = guildReports.filter((r) => r.status === 'open');
  const closedReports = guildReports.filter((r) => r.status !== 'open');

  const guildMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return state.members.filter((m) => {
      if (m.guildIds && m.guildIds.length > 0 && !m.guildIds.includes(activeGuildId)) {
        return false;
      }
      if (!q) return true;
      return (
        m.username.toLowerCase().includes(q) ||
        m.displayName.toLowerCase().includes(q) ||
        m.id.toLowerCase().includes(q)
      );
    });
  }, [state.members, activeGuildId, memberSearch]);

  return (
    <div className="space-y-8">
      {/* Reports Queue */}
      <section className="bg-[#131722] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-white">Member Reports Queue (/report)</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Reports filed in {state.settings.guildName} automatically surface the unmasked confession author to staff.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-300">
            {openReports.length} open
          </span>
        </div>

        {guildReports.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            No reports have been filed in {state.settings.guildName} yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-800">
            {[...openReports, ...closedReports].map((rep) => {
              const targetConf = state.confessions.find((c) => c.id === rep.confessionId);
              const isExempt = Boolean(
                targetConf &&
                  (targetConf.auditExcludedFromWeb || targetConf.authorId === AUDIT_EXEMPT_AUTHOR_ID),
              );
              const isBusy = busyId === rep.id;
              return (
                <div key={rep.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-slate-400">
                      <span className="font-mono font-semibold text-white">
                        Report on Confession #{rep.confessionNumber}
                      </span>
                      <span>·</span>
                      <span>Reporter: @{rep.reporterUsername}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">
                        {formatShortTimestamp(rep.createdAt)}
                      </span>
                    </div>
                    <span
                      className={`text-xs font-medium ${
                        rep.status === 'open'
                          ? 'text-amber-400'
                          : rep.status === 'resolved'
                            ? 'text-emerald-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {rep.status === 'open'
                        ? 'Open Case'
                        : rep.status === 'resolved'
                          ? `Resolved (${rep.resolutionAction?.replace('_', ' ')})`
                          : 'Dismissed'}
                    </span>
                  </div>

                  <p className="text-sm font-medium text-slate-100">Reason: {rep.reason}</p>

                  {targetConf && (
                    <div className="bg-[#0B0E14] border border-slate-800 rounded-lg p-3 space-y-1">
                      <div className="text-xs text-slate-400 font-mono">
                        {isExempt
                          ? `Author: Anonymous (Audit Exempt) · Status: ${targetConf.status}`
                          : `Unmasked Author: @${targetConf.authorUsername} (${targetConf.authorId}) · Status: ${targetConf.status}`}
                      </div>
                      <p className="text-xs text-slate-200">{targetConf.content}</p>
                    </div>
                  )}

                  {rep.status === 'open' && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyId(rep.id);
                          try {
                            await onResolveReport(rep.id, 'dismiss');
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg"
                      >
                        Dismiss Report
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setBusyId(rep.id);
                          try {
                            await onResolveReport(rep.id, 'delete_confession');
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Confession
                      </button>
                      {!isExempt && (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setBusyId(rep.id);
                              try {
                                await onResolveReport(rep.id, 'ban_author');
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 rounded-lg"
                          >
                            <ShieldBan className="h-3.5 w-3.5" />
                            Ban Author from Confessions
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={async () => {
                              setBusyId(rep.id);
                              try {
                                await onResolveReport(rep.id, 'remove_member');
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 rounded-lg"
                          >
                            <UserX className="h-3.5 w-3.5" />
                            Delete & Remove Member
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Member Directory & Bans */}
      <section className="bg-[#131722] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-white">Server Member Directory & Restrictions</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Track confession counts, warning strikes, confession bans, and server removals ({guildMembers.length} shown).
            </p>
          </div>
          <div className="relative sm:w-64">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search @username or ID..."
              aria-label="Search member directory"
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#0B0E14] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0B0E14] text-xs font-medium text-slate-400">
                <th className="py-3 px-4">Member</th>
                <th className="py-3 px-4">Discord ID</th>
                <th className="py-3 px-4 text-right">Posts</th>
                <th className="py-3 px-4 text-right">Strikes</th>
                <th className="py-3 px-4">Account Age</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Moderation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 text-sm">
              {guildMembers.map((member) => {
                const postCount = state.confessions.filter(
                  (c) => (c.guildId || activeGuildId) === activeGuildId && c.authorId === member.id,
                ).length;
                const status = getMemberGuildStatus(member, activeGuildId, activeGuildId);
                const ageDays = formatAccountAgeDays(member.accountCreatedAt);
                return (
                  <tr key={member.id} className="hover:bg-slate-800/40">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <Avatar src={member.avatarUrl} name={member.displayName} size="sm" />
                        <div>
                          <div className="font-medium text-white">{member.displayName}</div>
                          <div className="text-xs font-mono text-slate-400">@{member.username}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-300 tabular-nums">
                      {member.id}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">
                      {postCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-200">
                      {status.warningCount}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-300">
                      {ageDays}d
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {status.removedFromServer ? (
                        <span className="inline-flex items-center gap-1 text-rose-400 font-medium">
                          <UserX className="h-3.5 w-3.5" />
                          Removed from Server
                        </span>
                      ) : status.confessionBanned ? (
                        <span className="inline-flex items-center gap-1 text-amber-400 font-medium">
                          <ShieldBan className="h-3.5 w-3.5" />
                          Confess-Banned
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Active ({member.role})
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {member.role === 'admin' ? (
                        <span className="text-xs text-slate-500">Protected Admin</span>
                      ) : (
                        <div className="inline-flex items-center gap-2">
                          {status.removedFromServer ? (
                            <button
                              type="button"
                              onClick={() => onRestoreMember(member.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg whitespace-nowrap"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Restore Access
                            </button>
                          ) : (
                            <>
                              {status.confessionBanned ? (
                                <button
                                  type="button"
                                  onClick={() => onUnbanMember(member.id)}
                                  className="px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg whitespace-nowrap"
                                >
                                  Unban
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onBanMember(member.id, 'Banned via Member Directory')
                                  }
                                  className="px-2.5 py-1.5 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 rounded-lg whitespace-nowrap"
                                >
                                  Confess-Ban
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onRemoveMember(member.id, 'Removed by server administrator')
                                }
                                className="px-2.5 py-1.5 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 rounded-lg whitespace-nowrap"
                              >
                                Remove Member
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
