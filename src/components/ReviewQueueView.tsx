import { useState } from 'react';
import { AlertTriangle, Check, ShieldBan, UserX, X } from 'lucide-react';
import { AUDIT_EXEMPT_AUTHOR_ID } from '../bot/engine';
import type { BotState } from '../bot/types';
import { formatAccountAgeDays, formatShortTimestamp } from '../utils/formatters';
import { Avatar } from './Avatar';
import { MediaAttachment } from './MediaAttachment';

interface ReviewQueueViewProps {
  state: BotState;
  onReview: (
    confessionId: string,
    decision: 'approve' | 'reject' | 'reject_ban' | 'reject_remove',
    note?: string,
  ) => Promise<void>;
  onToggleReviewMode: (enabled: boolean) => Promise<void>;
  onOpenSimulator: () => void;
}

export function ReviewQueueView({
  state,
  onReview,
  onToggleReviewMode,
  onOpenSimulator,
}: ReviewQueueViewProps) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const activeGuildId = state.activeGuildId || state.settings.guildId;
  const pendingConfessions = state.confessions.filter(
    (c) => (c.guildId || activeGuildId) === activeGuildId && c.status === 'pending',
  );

  const handleAction = async (
    id: string,
    decision: 'approve' | 'reject' | 'reject_ban' | 'reject_remove',
  ) => {
    setBusyId(id);
    try {
      await onReview(id, decision, notes[id]);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#131722] border border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white">Pre-Post Staff Review Queue</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Submissions held for review mode or flagged by auto-moderation keywords wait here before appearing publicly.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onToggleReviewMode(!state.settings.reviewMode)}
          className={`px-4 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
            state.settings.reviewMode
              ? 'bg-[#5865F2] text-white border-[#5865F2] hover:bg-[#4752C4]'
              : 'bg-slate-800/80 text-slate-200 border-slate-700 hover:bg-slate-800'
          }`}
        >
          {state.settings.reviewMode ? 'Review Mode: Enabled' : 'Review Mode: Off (Click to Enable)'}
        </button>
      </div>

      {pendingConfessions.length === 0 ? (
        <div className="bg-[#131722] border border-slate-800 rounded-xl p-12 text-center space-y-3">
          <p className="text-sm font-semibold text-white">Review queue is clear</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            No pending confessions require approval right now. Enable Review Mode or submit a confession containing a flagged keyword in the Simulator to test approval workflows.
          </p>
          <button
            type="button"
            onClick={onOpenSimulator}
            className="inline-flex items-center px-4 py-2 text-xs font-medium text-white bg-[#5865F2] rounded-lg hover:bg-[#4752C4] transition-colors"
          >
            Test in Discord Simulator
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {pendingConfessions.map((conf) => {
            const isExempt = Boolean(
              conf.auditExcludedFromWeb || conf.authorId === AUDIT_EXEMPT_AUTHOR_ID,
            );
            const ageDays = isExempt ? null : formatAccountAgeDays(conf.authorAccountCreatedAt);
            const isBusy = busyId === conf.id;
            return (
              <div
                key={conf.id}
                className="bg-[#131722] border border-slate-800 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
                  <div className="flex items-center gap-3">
                    <Avatar
                      src={isExempt ? '' : conf.authorAvatarUrl}
                      name={isExempt ? 'Anonymous' : conf.authorDisplayName}
                      size="md"
                    />
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-white">
                        <span>{isExempt ? 'Anonymous (Audit Exempt)' : conf.authorDisplayName}</span>
                        {!isExempt && (
                          <span className="text-xs font-mono font-normal text-slate-400">
                            @{conf.authorUsername}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-400 font-mono tabular-nums">
                        {isExempt
                          ? `Author hidden by server rules · ${conf.channelName}`
                          : `ID ${conf.authorId} · Account ${ageDays}d old · ${conf.channelName}`}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-mono tabular-nums font-semibold text-white">
                      Confession #{conf.number}
                    </span>
                    <span className="text-slate-600">·</span>
                    <span className="font-mono tabular-nums text-slate-400">
                      {formatShortTimestamp(conf.createdAt)}
                    </span>
                  </div>
                </div>

                {conf.flaggedKeywords.length > 0 && (
                  <div className="flex items-center gap-2 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      Auto-flagged keyword match: {conf.flaggedKeywords.join(', ')}
                    </span>
                  </div>
                )}

                {conf.content.trim() ? (
                  <p className="text-sm text-slate-200 leading-relaxed bg-[#0B0E14] border border-slate-800 rounded-lg p-4 whitespace-pre-wrap break-words">
                    {conf.content}
                  </p>
                ) : (
                  <p className="text-xs italic text-slate-400 bg-[#0B0E14] border border-slate-800 rounded-lg p-3">
                    [Media attachment only]
                  </p>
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

                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-1">
                  <div className="flex-1">
                    <label htmlFor={`note-${conf.id}`} className="sr-only">
                      Moderator note for confession #{conf.number}
                    </label>
                    <input
                      id={`note-${conf.id}`}
                      type="text"
                      value={notes[conf.id] || ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [conf.id]: e.target.value }))}
                      placeholder="Optional moderator note or ban reason..."
                      className="w-full px-3 py-2 text-xs bg-[#0B0E14] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleAction(conf.id, 'approve')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Approve & Publish
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleAction(conf.id, 'reject')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      <X className="h-3.5 w-3.5" />
                      Reject
                    </button>

                    {!isExempt && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAction(conf.id, 'reject_ban')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          <ShieldBan className="h-3.5 w-3.5" />
                          Reject & Ban
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAction(conf.id, 'reject_remove')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          <UserX className="h-3.5 w-3.5" />
                          Reject & Remove Member
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
