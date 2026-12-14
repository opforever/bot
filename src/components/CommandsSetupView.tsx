import { useState } from 'react';
import { Check, Copy, Link2, RefreshCw, ShieldCheck } from 'lucide-react';
import { botApi } from '../api/client';
import type { BotRuntimeStatus } from '../bot/types';
import { buildDiscordInviteUrl } from '../utils/formatters';

interface CommandsSetupViewProps {
  runtime: BotRuntimeStatus;
}

const SLASH_COMMAND_LIST = [
  {
    cmd: '/setup [confessions_channel] [audit_log_channel]',
    access: 'Admins',
    desc: 'Automatically creates or links #confessions and private staff-only #mod-audit-logs in your server.',
  },
  {
    cmd: '/confess [message] [attachment] [channel]',
    access: 'All Members',
    desc: 'Posts an anonymous numbered confession (with optional image, video, or audio attachment) while logging the confession, attachment, and real author metadata to staff.',
  },
  {
    cmd: '/reply [confession_id] [message] [attachment]',
    access: 'All Members',
    desc: 'Creates or replies inside a dedicated Discord thread attached to that confession, supporting images, videos, and audio with full admin audit logging.',
  },
  {
    cmd: '/poll [question] [ends_in] [vote_visibility] [attachment]',
    access: 'All Members',
    desc: 'Opens an interactive 2-step poll builder (or creates immediately) with 2–10 options, Add/Delete controls, duration presets (5m–7d + custom), and a toggle to show votes during the poll or reveal at poll end. Works independently across 2+ Discord servers.',
  },
  {
    cmd: '/report [confession_id] [reason]',
    access: 'All Members',
    desc: 'Files a moderation report against a confession and surfaces the author identity to server staff.',
  },
  {
    cmd: '/checklogs',
    access: 'All Members',
    desc: 'Displays an ephemeral transparency notice confirming whether admin author audit logging is active.',
  },
  {
    cmd: '/audit [confession_id]',
    access: 'Admins / Mods',
    desc: 'Ephemerally reveals the full unmasked Discord username, numeric User ID, account age, and join date for a confession.',
  },
  {
    cmd: '/delete <confession> [reason]',
    access: 'Admins / Mods',
    desc: 'Deletes a specific confession by # number or message link and updates the public embed to a moderator removal notice.',
  },
  {
    cmd: '/confessban <user | confession | list>',
    access: 'Admins / Mods',
    desc: 'Bans a member directly, bans the author of a specific confession (# or link, optionally removing it), or lists all banned users & confessions.',
  },
  {
    cmd: '/confessunban [member] [confession]',
    access: 'Admins / Mods',
    desc: 'Restores confession and reply privileges by member or by confession # / link.',
  },
  {
    cmd: '/remove_member [confession_id] [reason]',
    access: 'Admins',
    desc: 'Immediately kicks/removes the author of an inappropriate confession from the Discord server and bans future posts.',
  },
  {
    cmd: '/config [review | appearance | set_number]',
    access: 'Admins',
    desc: 'Toggles Review Mode, configures embed colors, or sets the next starting confession number (e.g. #1232).',
  },
];

export function CommandsSetupView({ runtime }: CommandsSetupViewProps) {
  const [clientId, setClientId] = useState(runtime.clientId || '');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedEndpoint, setCopiedEndpoint] = useState(false);
  const [syncingCmds, setSyncingCmds] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const effectiveClientId = clientId || runtime.clientId || '';
  const inviteUrl = buildDiscordInviteUrl(effectiveClientId);
  const interactionsEndpointUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/discord/interactions`
      : '/api/discord/interactions';

  const handleCopyInvite = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      setCopiedUrl(false);
    }
  };

  const handleCopyEndpoint = async () => {
    try {
      await navigator.clipboard.writeText(interactionsEndpointUrl);
      setCopiedEndpoint(true);
      setTimeout(() => setCopiedEndpoint(false), 1800);
    } catch {
      setCopiedEndpoint(false);
    }
  };

  const handleSyncCommands = async () => {
    setSyncingCmds(true);
    setSyncMessage(null);
    try {
      const res = await botApi.syncSlashCommands();
      if (res.ok) {
        setSyncMessage(
          res.scope === 'guild'
            ? `Synced ${res.commandCount} slash commands to ${res.guildCount} Discord server(s).`
            : `Synced ${res.commandCount} global slash commands.`,
        );
      } else {
        setSyncMessage(res.error || 'Failed syncing slash commands.');
      }
    } catch (err) {
      setSyncMessage(err instanceof Error ? err.message : 'Failed syncing slash commands.');
    } finally {
      setSyncingCmds(false);
    }
  };

  const isHttpMode = runtime.mode === 'http_interactions';

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Connection & Deployment Overview */}
      <div className="bg-[#131722] border border-slate-800 rounded-xl p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-indigo-400">
            <ShieldCheck className="h-4 w-4" />
            <span>
              {isHttpMode && runtime.discordConnected
                ? `Discord HTTP Interactions Active · ${runtime.guildCount} ${runtime.guildCount === 1 ? 'server' : 'servers'}`
                : runtime.discordConnected
                  ? `Live Discord Bot Connected (${runtime.botTag}) · ${runtime.guildCount} ${runtime.guildCount === 1 ? 'server' : 'servers'}`
                  : 'Bot Engine Ready (Simulator + API Active)'}
            </span>
          </div>
          <h2 className="text-lg font-bold text-white">
            {isHttpMode && runtime.discordConnected
              ? 'Serverless HTTP Mode — Zero Gateway 429s'
              : runtime.discordConnected
                ? 'Bot Online — Invite to Your Discord Server'
                : 'Connect to Your Live Discord Server'}
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            {isHttpMode && runtime.discordConnected ? (
              <>
                All slash commands, confession/reply/poll buttons, and modals run via Discord HTTP
                Interactions with zero Gateway login (eliminating <span className="font-mono text-xs bg-slate-800 text-indigo-300 px-1.5 py-0.5 rounded">/gateway/bot</span> 429 bans).
              </>
            ) : runtime.discordConnected ? (
              <>
                <span className="font-semibold text-white">{runtime.botTag}</span> is connected and
                has registered all {runtime.commandsRegistered} slash commands. Use the invite link on the
                right to add the bot to your Discord server, then run{' '}
                <span className="font-mono text-xs bg-slate-800 text-indigo-300 px-1.5 py-0.5 rounded">/setup</span> in
                your server.
              </>
            ) : (
              <>
                Add{' '}
                <span className="font-mono text-xs bg-slate-800 text-slate-200 px-1.5 py-0.5 rounded">DISCORD_BOT_TOKEN</span>,{' '}
                <span className="font-mono text-xs bg-slate-800 text-slate-200 px-1.5 py-0.5 rounded">DISCORD_CLIENT_ID</span>, and{' '}
                <span className="font-mono text-xs bg-slate-800 text-slate-200 px-1.5 py-0.5 rounded">DISCORD_PUBLIC_KEY</span>{' '}
                to enable serverless Discord HTTP Interactions with zero Gateway rate limits.
              </>
            )}
          </p>

          <div className="bg-[#0B0E14] border border-slate-800 rounded-lg p-3.5 space-y-2">
            <div className="text-xs font-semibold text-slate-200">
              Discord Developer Portal → Interactions Endpoint URL
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <code className="flex-1 min-w-0 text-[11px] font-mono text-indigo-300 bg-[#131722] border border-slate-800 rounded px-2.5 py-1.5 break-all">
                {interactionsEndpointUrl}
              </code>
              <button
                type="button"
                onClick={handleCopyEndpoint}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg"
              >
                {copiedEndpoint ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedEndpoint ? 'Copied' : 'Copy URL'}
              </button>
              <button
                type="button"
                onClick={handleSyncCommands}
                disabled={syncingCmds}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-500 rounded-lg disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingCmds ? 'animate-spin' : ''}`} />
                {syncingCmds ? 'Syncing...' : 'Sync Slash Commands'}
              </button>
            </div>
            {syncMessage && (
              <p className="text-xs text-slate-300">{syncMessage}</p>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 bg-[#0B0E14] border border-slate-800 rounded-xl p-4 space-y-3">
          <div className="text-xs font-semibold text-slate-200">
            Bot Invite Link Generator (Kick & Moderate Permissions Included)
          </div>
          <div>
            <label htmlFor="invite-client-id" className="sr-only">
              Discord Application Client ID
            </label>
            <input
              id="invite-client-id"
              type="text"
              value={effectiveClientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="Paste Discord Application Client ID..."
              className="w-full px-3 py-2 text-xs font-mono bg-[#131722] border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          {inviteUrl ? (
            <div className="space-y-2">
              <div className="p-2.5 bg-[#131722] border border-slate-800 rounded-lg text-[11px] font-mono text-slate-300 break-all">
                {inviteUrl}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={inviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Add Bot to Server
                </a>
                <button
                  type="button"
                  onClick={handleCopyInvite}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg"
                >
                  {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedUrl ? 'Copied' : 'Copy Invite URL'}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <Link2 className="h-3.5 w-3.5" />
              <span>Enter your Application Client ID to build the OAuth2 invite link.</span>
            </div>
          )}
        </div>
      </div>

      {/* Feature Parity Matrix (Free Forever) */}
      <div className="bg-[#131722] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800">
          <h3 className="text-sm font-bold text-white">
            Slash Command Reference (All Features Free)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Complete parity with confessions.bot plus unrestricted admin author visibility and server removal tools.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 bg-[#0B0E14] text-xs font-medium text-slate-400">
                <th className="py-3 px-4">Command</th>
                <th className="py-3 px-4">Access</th>
                <th className="py-3 px-4">Behavior</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 text-sm">
              {SLASH_COMMAND_LIST.map((item) => (
                <tr key={item.cmd} className="hover:bg-slate-800/40">
                  <td className="py-3 px-4 font-mono text-xs font-semibold text-indigo-400 sm:whitespace-nowrap break-words">
                    {item.cmd}
                  </td>
                  <td className="py-3 px-4 text-xs font-medium text-slate-300 sm:whitespace-nowrap">
                    {item.access}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-400 leading-relaxed">
                    {item.desc}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
