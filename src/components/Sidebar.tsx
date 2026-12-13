import { useState } from 'react';
import {
  ArrowLeft,
  CheckSquare,
  FileText,
  Lock,
  MessageSquareCode,
  Plus,
  Server,
  Settings,
  ShieldAlert,
  Terminal,
  X,
} from 'lucide-react';
import { BOT_EMBLEM_URL } from '../bot/seed';
import type { BotRuntimeStatus, GuildConfigEntry } from '../bot/types';
import type { NavTab } from '../utils/navigation';

export type { NavTab };

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onReturnHome: () => void;
  guildName: string;
  activeGuildId: string;
  guildConfigs: GuildConfigEntry[];
  onSelectGuild: (guildId: string) => Promise<void>;
  onAddGuild: (guildName: string, guildId?: string) => Promise<void>;
  pendingCount: number;
  openReportsCount: number;
  runtime: BotRuntimeStatus;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onLockConsole?: () => void;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  onReturnHome,
  guildName,
  activeGuildId,
  guildConfigs,
  onSelectGuild,
  onAddGuild,
  pendingCount,
  openReportsCount,
  runtime,
  mobileOpen,
  onCloseMobile,
  onLockConsole,
}: SidebarProps) {
  const [addingGuild, setAddingGuild] = useState(false);
  const [newGuildName, setNewGuildName] = useState('');
  const [newGuildId, setNewGuildId] = useState('');
  const [busyGuild, setBusyGuild] = useState(false);

  const navItems: {
    id: NavTab;
    label: string;
    icon: typeof FileText;
    count?: number;
  }[] = [
    { id: 'audit', label: 'Admin Audit Feed', icon: FileText },
    { id: 'review', label: 'Review Queue', icon: CheckSquare, count: pendingCount },
    { id: 'simulator', label: 'Discord Simulator', icon: MessageSquareCode },
    { id: 'reports', label: 'Reports & Bans', icon: ShieldAlert, count: openReportsCount },
    { id: 'settings', label: 'Server Settings', icon: Settings },
    { id: 'setup', label: 'Commands & Setup', icon: Terminal },
  ];

  const handleCreateGuild = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newGuildName.trim();
    if (!trimmed) return;
    setBusyGuild(true);
    try {
      await onAddGuild(trimmed, newGuildId.trim() || undefined);
      setNewGuildName('');
      setNewGuildId('');
      setAddingGuild(false);
    } finally {
      setBusyGuild(false);
    }
  };

  const content = (
    <div className="flex h-full flex-col bg-[#131722] border-r border-slate-800 w-64 text-slate-100">
      <div className="flex items-center justify-between px-5 h-16 border-b border-slate-800">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={BOT_EMBLEM_URL}
            alt="Confessions Bot Emblem"
            referrerPolicy="no-referrer"
            className="h-8 w-8 rounded-lg object-cover border border-slate-700 shrink-0"
          />
          <span className="font-display font-bold text-base tracking-tight text-white whitespace-nowrap truncate">
            Confessions
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="px-4 py-3 border-b border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="sidebar-guild-switcher"
            className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400"
          >
            <Server className="h-3 w-3 text-slate-500" />
            Active Server ({guildConfigs.length})
          </label>
          <button
            type="button"
            onClick={() => setAddingGuild((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-400 hover:text-indigo-300 whitespace-nowrap"
          >
            <Plus className="h-3 w-3" />
            Add Server
          </button>
        </div>

        <select
          id="sidebar-guild-switcher"
          aria-label="Switch Discord server"
          disabled={busyGuild}
          value={activeGuildId}
          onChange={async (e) => {
            setBusyGuild(true);
            try {
              await onSelectGuild(e.target.value);
            } finally {
              setBusyGuild(false);
            }
          }}
          className="w-full px-2.5 py-1.5 text-xs font-medium bg-[#0B0E14] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 truncate"
        >
          {guildConfigs.map((g) => (
            <option key={g.guildId} value={g.guildId}>
              {g.guildName}
            </option>
          ))}
        </select>

        {addingGuild && (
          <form onSubmit={handleCreateGuild} className="space-y-1.5 pt-1">
            <label htmlFor="new-server-name" className="sr-only">
              New server name
            </label>
            <input
              id="new-server-name"
              type="text"
              required
              value={newGuildName}
              onChange={(e) => setNewGuildName(e.target.value)}
              placeholder="e.g. QA Sandbox Server"
              className="w-full px-2.5 py-1.5 text-xs bg-[#0B0E14] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <label htmlFor="new-server-id" className="sr-only">
              Discord Server ID (optional)
            </label>
            <input
              id="new-server-id"
              type="text"
              value={newGuildId}
              onChange={(e) => setNewGuildId(e.target.value)}
              placeholder="Server ID (optional)"
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0B0E14] border border-slate-700 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="submit"
                disabled={busyGuild}
                className="flex-1 px-2.5 py-1 text-xs font-medium text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-md disabled:opacity-50"
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingGuild(false);
                  setNewGuildName('');
                  setNewGuildId('');
                }}
                className="px-2.5 py-1 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-md"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <p className="text-[11px] text-slate-400 truncate">
          {runtime.mode === 'http_interactions' && runtime.discordConnected
            ? 'HTTP Interactions Active'
            : runtime.discordConnected
              ? `Connected: ${runtime.botTag}`
              : `${guildName} · All features free`}
        </p>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap border ${
                active
                  ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30'
                  : 'border-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/60'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-indigo-400' : 'text-slate-500'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.count === 'number' && item.count > 0 && (
                <span
                  className={`font-mono tabular-nums text-xs font-semibold ${
                    active ? 'text-indigo-300' : 'text-amber-400'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}

        <div className="pt-3 mt-3 border-t border-slate-800 space-y-1">
          <button
            type="button"
            onClick={() => {
              onReturnHome();
              onCloseMobile();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            <span>Back to Bot Homepage</span>
          </button>
          {onLockConsole && (
            <button
              type="button"
              onClick={() => {
                onCloseMobile();
                onLockConsole();
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Lock Console</span>
            </button>
          )}
        </div>
      </nav>

      <div className="p-4 border-t border-slate-800 text-xs text-slate-400 space-y-1">
        <div className="font-medium text-slate-200">Admin Transparency Active</div>
        <p className="leading-relaxed text-slate-400">
          Every confession and reply logs full Discord author metadata to moderators.
        </p>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{content}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full">{content}</aside>
        </div>
      )}
    </>
  );
}
