import { useState } from 'react';
import {
  ArrowLeft,
  CheckSquare,
  FileText,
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

export type NavTab = 'audit' | 'review' | 'simulator' | 'reports' | 'settings' | 'setup';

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
    <div className="flex h-full flex-col bg-white border-r border-slate-200 w-64">
      <div className="flex items-center justify-between px-5 h-16 border-b border-slate-200">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={BOT_EMBLEM_URL}
            alt="Confessions Bot Emblem"
            referrerPolicy="no-referrer"
            className="h-8 w-8 rounded-lg object-cover border border-slate-200 shrink-0"
          />
          <span className="font-display font-bold text-base tracking-tight text-slate-900 whitespace-nowrap truncate">
            Confessions
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="px-4 py-3 border-b border-slate-100 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="sidebar-guild-switcher"
            className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500"
          >
            <Server className="h-3 w-3 text-slate-400" />
            Active Server ({guildConfigs.length})
          </label>
          <button
            type="button"
            onClick={() => setAddingGuild((v) => !v)}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-800 whitespace-nowrap"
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
          className="w-full px-2.5 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 truncate"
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
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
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
              className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="submit"
                disabled={busyGuild}
                className="flex-1 px-2.5 py-1 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-md disabled:opacity-50"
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
                className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <p className="text-[11px] text-slate-400 truncate">
          {runtime.discordConnected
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
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-indigo-600' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.count === 'number' && item.count > 0 && (
                <span
                  className={`font-mono tabular-nums text-xs font-semibold ${
                    active ? 'text-indigo-700' : 'text-amber-700'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}

        <div className="pt-3 mt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={() => {
              onReturnHome();
              onCloseMobile();
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            <span>Back to Bot Homepage</span>
          </button>
        </div>
      </nav>

      <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-1">
        <div className="font-medium text-slate-700">Admin Transparency Active</div>
        <p className="leading-relaxed text-slate-500">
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
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full">{content}</aside>
        </div>
      )}
    </>
  );
}
