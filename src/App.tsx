import { useCallback, useEffect, useState } from 'react';
import { Menu, MessageSquarePlus, ShieldCheck } from 'lucide-react';
import { botApi, setAuthToken, setUnauthorizedHandler, type PromptRuntimeStatus } from './api/client';
import type { BotRuntimeStatus, BotSettings, BotState, PollVoteVisibility } from './bot/types';
import { AdminLockScreen } from './components/AdminLockScreen';
import { AuditFeedView } from './components/AuditFeedView';
import { CommandsSetupView } from './components/CommandsSetupView';
import { LandingView } from './components/LandingView';
import { ReportsBansView } from './components/ReportsBansView';
import { ReviewQueueView } from './components/ReviewQueueView';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { SimulatorView } from './components/SimulatorView';
import {
  NAV_STORAGE_KEY,
  type NavTab,
  type NavigationState,
  buildNavigationUrl,
  resolveInitialNavigation,
} from './utils/navigation';

const TAB_TITLES: Record<NavTab, { title: string; subtitle: string }> = {
  audit: {
    title: 'Admin Audit Feed',
    subtitle: 'Full unmasked author identity and moderation trail for every confession.',
  },
  review: {
    title: 'Review Queue',
    subtitle: 'Approve, reject, ban, or remove authors before submissions go public.',
  },
  simulator: {
    title: 'Live Discord Simulator',
    subtitle: 'Test slash commands, anonymous threads, polls, and staff audit logging.',
  },
  reports: {
    title: 'Reports & Bans',
    subtitle: 'Resolve /report tickets and manage server member bans or removals.',
  },
  settings: {
    title: 'Server Settings',
    subtitle: 'Configure channels, review mode, word filters, and custom embeds free.',
  },
  setup: {
    title: 'Commands & Setup',
    subtitle: 'Slash command documentation, bot permissions, and Discord invite generator.',
  },
};

function readInitialNavigation(): NavigationState {
  if (typeof window === 'undefined') {
    return { viewMode: 'landing', activeTab: 'audit' };
  }
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(NAV_STORAGE_KEY);
  } catch {
    stored = null;
  }
  return resolveInitialNavigation({
    search: window.location.search,
    storageValue: stored,
  });
}

export default function App() {
  const [navState, setNavState] = useState<NavigationState>(readInitialNavigation);
  const { viewMode, activeTab } = navState;
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [state, setState] = useState<BotState | null>(null);
  const [runtime, setRuntime] = useState<BotRuntimeStatus>({
    discordConnected: false,
    botTag: null,
    clientId: null,
    guildCount: 0,
    commandsRegistered: 13,
    lastSyncAt: null,
    mode: 'simulator_and_api',
  });
  const [promptRuntime, setPromptRuntime] = useState<PromptRuntimeStatus | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [authChecking, setAuthChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const loadState = useCallback(async () => {
    try {
      const res = await botApi.getState();
      setState(res.state);
      setRuntime(res.runtime);
      if (res.promptRuntime) setPromptRuntime(res.promptRuntime);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bot state');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleLockConsole = useCallback(() => {
    setAuthToken(null);
    setAuthenticated(false);
    setState(null);
    setError(null);
    void botApi.logout().catch(() => {});
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthenticated(false);
      setState(null);
      setNeedsSetup(false);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await botApi.getAuthStatus();
        if (!active) return;
        setNeedsSetup(status.needsSetup);
        setAuthenticated(status.authenticated);
        if (status.authenticated) {
          await loadState();
        } else {
          setLoading(false);
        }
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to check console lock status');
        setLoading(false);
      } finally {
        if (active) setAuthChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadState]);

  const persistNavigation = useCallback((next: NavigationState, historyMode: 'push' | 'replace' = 'push') => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(NAV_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota / privacy mode errors
    }
    const targetUrl = buildNavigationUrl(
      window.location.pathname,
      window.location.search,
      window.location.hash,
      next,
    );
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (targetUrl !== currentUrl) {
      if (historyMode === 'push') {
        window.history.pushState(next, '', targetUrl);
      } else {
        window.history.replaceState(next, '', targetUrl);
      }
    }
  }, []);

  useEffect(() => {
    persistNavigation(navState, 'replace');
  }, [navState, persistNavigation]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      let stored: string | null = null;
      try {
        stored = window.localStorage.getItem(NAV_STORAGE_KEY);
      } catch {
        stored = null;
      }
      const next = resolveInitialNavigation({
        search: window.location.search,
        storageValue: stored,
      });
      setNavState(next);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback(
    (partial: Partial<NavigationState>) => {
      setNavState((prev) => {
        const next: NavigationState = {
          viewMode: partial.viewMode ?? prev.viewMode,
          activeTab: partial.activeTab ?? prev.activeTab,
        };
        persistNavigation(next, 'push');
        return next;
      });
    },
    [persistNavigation],
  );

  const setActiveTab = useCallback(
    (tab: NavTab) => navigate({ viewMode: 'workspace', activeTab: tab }),
    [navigate],
  );

  const setViewMode = useCallback(
    (mode: 'landing' | 'workspace') => navigate({ viewMode: mode }),
    [navigate],
  );

  const activeGuildId = state ? state.activeGuildId || state.settings.guildId : '';
  const guildConfigs =
    state?.guildConfigs && state.guildConfigs.length > 0
      ? state.guildConfigs
      : state
        ? [
            {
              guildId: state.settings.guildId,
              guildName: state.settings.guildName,
              nextConfessionNumber: state.nextConfessionNumber,
              nextPollNumber: state.nextPollNumber,
              settings: state.settings,
            },
          ]
        : [];

  const adminId =
    state?.members.find((m) => m.role === 'admin')?.id || '104829103847120896';

  const pendingCount = state
    ? state.confessions.filter(
        (c) => (c.guildId || activeGuildId) === activeGuildId && c.status === 'pending',
      ).length
    : 0;
  const openReportsCount = state
    ? state.reports.filter(
        (r) => (r.guildId || activeGuildId) === activeGuildId && r.status === 'open',
      ).length
    : 0;

  if (authChecking || loading) {
    return (
      <div className="min-h-screen bg-[#0B0E14] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-[#131722] border border-slate-800 rounded-xl p-6 space-y-3">
          <div className="h-5 w-40 bg-slate-800 rounded animate-pulse" />
          <div className="h-4 w-full bg-slate-800/70 rounded animate-pulse" />
          <div className="h-4 w-3/4 bg-slate-800/70 rounded animate-pulse" />
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <AdminLockScreen
        needsSetup={needsSetup}
        onAuthenticated={(token) => {
          setAuthToken(token);
          setNeedsSetup(false);
          setAuthenticated(true);
          setLoading(true);
          void loadState();
        }}
      />
    );
  }

  if (error || !state) {
    return (
      <div className="min-h-screen bg-[#0B0E14] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#131722] border border-slate-800 rounded-xl p-6 space-y-3">
          <h1 className="text-base font-bold text-white">Unable to connect to bot server</h1>
          <p className="text-sm text-slate-400">{error || 'No state returned.'}</p>
          <button
            type="button"
            onClick={loadState}
            className="px-4 py-2 text-xs font-medium text-white bg-[#5865F2] rounded-lg hover:bg-[#4752C4]"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (viewMode === 'landing') {
    return (
      <LandingView
        runtime={runtime}
        onOpenAdminConsole={() => navigate({ viewMode: 'workspace', activeTab: 'audit' })}
        onOpenSimulator={() => navigate({ viewMode: 'workspace', activeTab: 'simulator' })}
        onOpenSetup={() => navigate({ viewMode: 'workspace', activeTab: 'setup' })}
      />
    );
  }

  const headerInfo = TAB_TITLES[activeTab];

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onReturnHome={() => setViewMode('landing')}
        guildName={state.settings.guildName}
        activeGuildId={activeGuildId}
        guildConfigs={guildConfigs}
        onSelectGuild={async (guildId) => {
          const res = await botApi.switchGuild(guildId);
          setState(res.state);
          showToast(`Switched active server to ${res.guild.guildName}.`);
        }}
        onAddGuild={async (guildName, guildId) => {
          const res = await botApi.addGuild(guildName, guildId);
          setState(res.state);
          showToast(`Added server "${res.guild.guildName}".`);
        }}
        pendingCount={pendingCount}
        openReportsCount={openReportsCount}
        runtime={runtime}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onLockConsole={handleLockConsole}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Workspace Header */}
        <header className="h-16 bg-[#131722] border-b border-slate-800 px-4 lg:px-8 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-white truncate">
                <span className="hidden sm:inline">{state.settings.guildName}</span>
                <span className="hidden sm:inline text-slate-600" aria-hidden="true">
                  /
                </span>
                <span className="text-indigo-400 truncate">{headerInfo.title}</span>
              </div>
              <p className="hidden sm:block text-xs text-slate-400 truncate">
                {headerInfo.subtitle}
              </p>
            </div>
          </div>

          <div className="shrink-0">
            {activeTab === 'simulator' ? (
              <button
                type="button"
                onClick={() => setActiveTab('audit')}
                className="inline-flex items-center gap-2 px-3 sm:px-4 py-2 text-xs font-medium text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Open Admin Audit</span>
                <span className="sm:hidden">Audit</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('simulator')}
                className="inline-flex items-center gap-2 px-3 sm:px-4 py-2 text-xs font-medium text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Test /confess Simulator</span>
                <span className="sm:hidden">Simulator</span>
              </button>
            )}
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto">
          {toast && (
            <div
              role="status"
              className="mb-5 px-4 py-2.5 bg-[#191E2E] border border-indigo-500/40 text-slate-100 text-xs font-medium rounded-lg flex items-center justify-between shadow-lg"
            >
              <span>{toast}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-slate-400 hover:text-white text-xs ml-4"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeTab === 'audit' && (
            <AuditFeedView
              state={state}
              adminId={adminId}
              onApprove={async (id) => {
                const res = await botApi.reviewConfession(id, { decision: 'approve', adminId });
                setState(res.state);
                showToast('Confession approved and published.');
              }}
              onDelete={async (id, reason) => {
                const res = await botApi.deleteConfession(id, adminId, reason);
                setState(res.state);
                showToast('Confession deleted.');
              }}
              onBanAuthor={async (memberId, reason) => {
                const res = await botApi.banMember(memberId, adminId, reason, activeGuildId);
                setState(res.state);
                showToast('Member banned from submitting confessions in this server.');
              }}
              onRemoveMember={async (memberId, reason) => {
                const res = await botApi.removeMember(memberId, adminId, reason, activeGuildId);
                setState(res.state);
                showToast(res.discordNotice || 'Member removed from server.');
              }}
              onOpenSimulator={() => setActiveTab('simulator')}
            />
          )}

          {activeTab === 'review' && (
            <ReviewQueueView
              state={state}
              onReview={async (id, decision, note) => {
                const res = await botApi.reviewConfession(id, { decision, adminId, note });
                setState(res.state);
                showToast(res.discordNotice || `Review action "${decision}" applied.`);
              }}
              onToggleReviewMode={async (enabled) => {
                const res = await botApi.updateSettings(
                  { reviewMode: enabled },
                  adminId,
                  undefined,
                  activeGuildId,
                );
                setState(res.state);
                showToast(`Review Mode ${enabled ? 'enabled' : 'disabled'}.`);
              }}
              onOpenSimulator={() => setActiveTab('simulator')}
            />
          )}

          {activeTab === 'simulator' && (
            <SimulatorView
              state={state}
              onSubmitConfession={async (payload) => {
                try {
                  const res = await botApi.submitConfession({ ...payload, guildId: activeGuildId });
                  setState(res.state);
                  return { ok: true };
                } catch (err) {
                  await loadState();
                  return {
                    ok: false,
                    error: err instanceof Error ? err.message : 'Submission failed',
                  };
                }
              }}
              onSubmitReply={async (confessionId, authorId, content, options) => {
                try {
                  const res = await botApi.submitReply(confessionId, authorId, content, {
                    ...options,
                    guildId: activeGuildId,
                  });
                  setState(res.state);
                  return { ok: true };
                } catch (err) {
                  return {
                    ok: false,
                    error: err instanceof Error ? err.message : 'Reply failed',
                  };
                }
              }}
              onCreatePoll={async (payload: {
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
              }) => {
                try {
                  const res = await botApi.createPoll({ ...payload, guildId: activeGuildId });
                  setState(res.state);
                  return { ok: true };
                } catch (err) {
                  return {
                    ok: false,
                    error: err instanceof Error ? err.message : 'Poll creation failed',
                  };
                }
              }}
              onVotePoll={async (pollId, userId, optionId) => {
                const res = await botApi.votePoll(pollId, userId, optionId);
                setState(res.state);
              }}
              onClosePoll={async (pollId, actorId) => {
                const res = await botApi.closePoll(pollId, actorId);
                setState(res.state);
                showToast('Poll closed and results revealed.');
              }}
              onFileReport={async (confessionId, reporterId, reason) => {
                try {
                  const res = await botApi.fileReport(
                    confessionId,
                    reporterId,
                    reason,
                    activeGuildId,
                  );
                  setState(res.state);
                  return { ok: true };
                } catch (err) {
                  return {
                    ok: false,
                    error: err instanceof Error ? err.message : 'Report failed',
                  };
                }
              }}
              onSwitchToAudit={() => setActiveTab('audit')}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsBansView
              state={state}
              onResolveReport={async (reportId, action) => {
                const res = await botApi.resolveReport(reportId, action, adminId);
                setState(res.state);
                showToast('Report updated.');
              }}
              onBanMember={async (memberId, reason) => {
                const res = await botApi.banMember(memberId, adminId, reason, activeGuildId);
                setState(res.state);
                showToast('Member banned from confessions in this server.');
              }}
              onUnbanMember={async (memberId) => {
                const res = await botApi.unbanMember(memberId, adminId, activeGuildId);
                setState(res.state);
                showToast('Member confession permissions restored.');
              }}
              onRemoveMember={async (memberId, reason) => {
                const res = await botApi.removeMember(memberId, adminId, reason, activeGuildId);
                setState(res.state);
                showToast(res.discordNotice || 'Member removed from server.');
              }}
              onRestoreMember={async (memberId) => {
                const res = await botApi.restoreMember(memberId, adminId, activeGuildId);
                setState(res.state);
                showToast('Member restored in server directory.');
              }}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              state={state}
              promptRuntime={promptRuntime}
              onStateSync={setState}
              onSaveSettings={async (
                partial: Partial<BotSettings>,
                nextConfessionNumber?: number,
              ) => {
                const res = await botApi.updateSettings(
                  partial,
                  adminId,
                  nextConfessionNumber,
                  activeGuildId,
                );
                setState(res.state);
                showToast('Server settings saved.');
              }}
              onResetDemo={async () => {
                const res = await botApi.resetDemo();
                setState(res.state);
                showToast('Workspace reset to clean defaults.');
              }}
            />
          )}

          {activeTab === 'setup' && <CommandsSetupView runtime={runtime} />}
        </main>
      </div>
    </div>
  );
}
