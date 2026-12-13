import { useState } from 'react';
import { CheckCircle2, RotateCcw, ShieldBan, Trash2, UserX } from 'lucide-react';
import { getMemberGuildStatus } from '../bot/engine';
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

  const activeGuildId = state.activeGuildId || state.settings.guildId;
  const guildReports = state.reports.filter((r) => (r.guildId || activeGuildId) === activeGuildId);
  const openReports = guildReports.filter((r) => r.status === 'open');
  const closedReports = guildReports.filter((r) => r.status !== 'open');

  return (
    <div className="space-y-8">
      {/* Reports Queue */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">Member Reports Queue (/report)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Reports filed in {state.settings.guildName} automatically surface the unmasked confession author to staff.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600">
            {openReports.length} open
          </span>
        </div>

        {guildReports.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No reports have been filed in {state.settings.guildName} yet.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {[...openReports, ...closedReports].map((rep) => {
              const targetConf = state.confessions.find((c) => c.id === rep.confessionId);
              const isBusy = busyId === rep.id;
              return (
                <div key={rep.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-slate-600">
                      <span className="font-mono font-semibold text-slate-900">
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
                          ? 'text-amber-700'
                          : rep.status === 'resolved'
                            ? 'text-emerald-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {rep.status === 'open'
                        ? 'Open Case'
                        : rep.status === 'resolved'
                          ? `Resolved (${rep.resolutionAction?.replace('_', ' ')})`
                          : 'Dismissed'}
                    </span>
                  </div>

                  <p className="text-sm font-medium text-slate-900">Reason: {rep.reason}</p>

                  {targetConf && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1">
                      <div className="text-xs text-slate-600 font-mono">
                        Unmasked Author: @{targetConf.authorUsername} ({targetConf.authorId}) · Status:{' '}
                        {targetConf.status}
                      </div>
                      <p className="text-xs text-slate-700">{targetConf.content}</p>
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
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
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
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Confession
                      </button>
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
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg"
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
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg"
                      >
                        <UserX className="h-3.5 w-3.5" />
                        Delete & Remove Member
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Member Directory & Bans */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">Server Member Directory & Restrictions</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Track confession counts, warning strikes, confession bans, and server removals.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Member</th>
                <th className="py-3 px-4">Discord ID</th>
                <th className="py-3 px-4 text-right">Posts</th>
                <th className="py-3 px-4 text-right">Strikes</th>
                <th className="py-3 px-4">Account Age</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Moderation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {state.members.map((member) => {
                const postCount = state.confessions.filter(
                  (c) => (c.guildId || activeGuildId) === activeGuildId && c.authorId === member.id,
                ).length;
                const status = getMemberGuildStatus(member, activeGuildId, activeGuildId);
                const ageDays = formatAccountAgeDays(member.accountCreatedAt);
                return (
                  <tr key={member.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        <Avatar src={member.avatarUrl} name={member.displayName} size="sm" />
                        <div>
                          <div className="font-medium text-slate-900">{member.displayName}</div>
                          <div className="text-xs font-mono text-slate-500">@{member.username}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums">
                      {member.id}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800">
                      {postCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800">
                      {status.warningCount}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600">
                      {ageDays}d
                    </td>
                    <td className="py-3 px-4 text-xs">
                      {status.removedFromServer ? (
                        <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
                          <UserX className="h-3.5 w-3.5" />
                          Removed from Server
                        </span>
                      ) : status.confessionBanned ? (
                        <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                          <ShieldBan className="h-3.5 w-3.5" />
                          Confess-Banned
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Active ({member.role})
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {member.role === 'admin' ? (
                        <span className="text-xs text-slate-400">Protected Admin</span>
                      ) : (
                        <div className="inline-flex items-center gap-2">
                          {status.removedFromServer ? (
                            <button
                              type="button"
                              onClick={() => onRestoreMember(member.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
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
                                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                                >
                                  Unban
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onBanMember(member.id, 'Banned via Member Directory')
                                  }
                                  className="px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg whitespace-nowrap"
                                >
                                  Confess-Ban
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onRemoveMember(member.id, 'Removed by server administrator')
                                }
                                className="px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg whitespace-nowrap"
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
