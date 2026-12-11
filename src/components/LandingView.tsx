import { Check, ChevronDown, Lock, Settings2, ShieldCheck, Terminal } from 'lucide-react';
import { useState } from 'react';
import { BOT_EMBLEM_URL } from '../bot/seed';
import type { BotRuntimeStatus } from '../bot/types';
import { buildDiscordInviteUrl } from '../utils/formatters';

interface LandingViewProps {
  runtime: BotRuntimeStatus;
  onOpenAdminConsole: () => void;
  onOpenSimulator: () => void;
  onOpenSetup: () => void;
}

const FAQ_ITEMS = [
  {
    q: 'Are all Premium features from Confessions Bot really free here?',
    a: 'Yes. Unlimited confession channels, custom and rotating embed colors, logged review mode, and full admin author logs are all unlocked with no subscription or paywall.',
  },
  {
    q: 'Can server admins see who posted every confession?',
    a: 'Yes. Public channels show only "Anonymous Confession (#N)" to members, while server administrators see every author username, numeric Discord ID, account age, and join date in #mod-audit-logs and the Admin Console.',
  },
  {
    q: 'How do admins remove inappropriate members?',
    a: 'Moderators can use /confessban to block confession access, /remove_member to kick the author directly from the Discord server, or click Remove Member inside the Admin Audit Feed or Review Queue.',
  },
  {
    q: 'How do I set it up on my Discord server?',
    a: 'Click Invite Confessions to authorize the bot on your server, then run /setup in any channel to automatically configure #confessions and your private #mod-audit-logs channel.',
  },
];

function DiscordEmbedPreview({
  title,
  body,
  color = '#5865F2',
  commandHint,
  showButtons,
  footerHint,
}: {
  title?: string;
  body: string;
  color?: string;
  commandHint?: string;
  showButtons?: boolean;
  footerHint?: string;
}) {
  return (
    <div className="bg-[#313338] border border-[#1E1F22] rounded-xl p-5 text-slate-100 space-y-3">
      {commandHint && (
        <div className="text-xs text-[#949BA4] font-mono">
          {commandHint}
        </div>
      )}
      <div className="flex items-start gap-3">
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
          </div>

          <div className="bg-[#2B2D31] rounded-md overflow-hidden flex">
            <div className="w-1 shrink-0" style={{ backgroundColor: color }} />
            <div className="p-3.5 space-y-1.5 flex-1 min-w-0">
              {title && <div className="text-sm font-bold text-white">{title}</div>}
              <p className="text-sm text-[#DBDEE1] leading-relaxed">{body}</p>
              {footerHint && <div className="text-[11px] text-[#949BA4] pt-1">{footerHint}</div>}
            </div>
          </div>

          {showButtons && (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <span className="px-3 py-1.5 rounded bg-[#5865F2] text-white text-xs font-medium">
                Submit Confession Anonymously
              </span>
              <span className="px-3 py-1.5 rounded bg-[#5865F2] text-white text-xs font-medium">
                Create a Poll Anonymously
              </span>
              <span className="px-3 py-1.5 rounded bg-[#4E5058] text-white text-xs font-medium">
                Reply to Confession Anonymously
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function LandingView({
  runtime,
  onOpenAdminConsole,
  onOpenSimulator,
  onOpenSetup,
}: LandingViewProps) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const inviteUrl = runtime.clientId ? buildDiscordInviteUrl(runtime.clientId) : '';

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-800/80 bg-[#0B0E14]/95 sticky top-0 z-40 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="#top"
            className="flex items-center gap-2.5 text-lg font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            <img
              src={BOT_EMBLEM_URL}
              alt="Confessions Logo"
              referrerPolicy="no-referrer"
              className="h-7 w-7 rounded-lg object-cover"
            />
            <span>Confessions</span>
          </a>

          {/* Zone 2: Clean Text Nav Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300">
            <a
              href="#features"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <button
              type="button"
              onClick={onOpenSimulator}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Simulator
            </button>
            <a
              href="#faq"
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              FAQ
            </a>
            <button
              type="button"
              onClick={onOpenAdminConsole}
              className="hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Admin Console
            </button>
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="shrink-0">
            {inviteUrl ? (
              <a
                href={inviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center px-4 py-2 text-xs font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Invite Confessions
              </a>
            ) : (
              <button
                type="button"
                onClick={onOpenSetup}
                className="inline-flex items-center px-4 py-2 text-xs font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Invite Confessions
              </button>
            )}
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-16 pb-14 text-center space-y-8">
          <div className="max-w-3xl mx-auto space-y-4">
            <h1 className="font-display font-bold text-4xl sm:text-5xl tracking-tight text-white [text-wrap:balance]">
              Powerful features, simplified for everyone
            </h1>
            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl mx-auto">
              From anonymous confessions and polls to logged review mode and full admin author visibility—every feature is unlocked completely free so your staff can remove inappropriate members immediately.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              {inviteUrl ? (
                <a
                  href={inviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors whitespace-nowrap"
                >
                  Invite Confessions
                </a>
              ) : (
                <button
                  type="button"
                  onClick={onOpenSetup}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors whitespace-nowrap"
                >
                  Invite Confessions
                </button>
              )}
              <button
                type="button"
                onClick={onOpenAdminConsole}
                className="px-5 py-2.5 text-sm font-semibold text-slate-200 bg-[#131722] border border-slate-700 hover:border-slate-500 rounded-lg transition-colors whitespace-nowrap"
              >
                Open Admin Console
              </button>
            </div>
          </div>

          {/* 3-Column Overview Row */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-6 text-left">
            <div className="bg-[#131722] border border-slate-800 rounded-xl p-6 space-y-2">
              <Terminal className="h-5 w-5 text-[#5865F2]" />
              <h2 className="text-base font-semibold text-white">Simple Commands</h2>
              <p className="text-sm text-slate-400">
                Intuitive slash commands and interactive Discord buttons for confessions, replies, and polls.
              </p>
            </div>

            <div className="bg-[#131722] border border-slate-800 rounded-xl p-6 space-y-2">
              <ShieldCheck className="h-5 w-5 text-[#5865F2]" />
              <h2 className="text-base font-semibold text-white">Smart Moderation</h2>
              <p className="text-sm text-slate-400">
                Unmasked admin author logs, review queues, and instant member removal keep communities safe.
              </p>
            </div>

            <div className="bg-[#131722] border border-slate-800 rounded-xl p-6 space-y-2">
              <Settings2 className="h-5 w-5 text-[#5865F2]" />
              <h2 className="text-base font-semibold text-white">Custom Setup</h2>
              <p className="text-sm text-slate-400">
                Unlimited confession channels, rotating vibrant colors, and keyword filters configured in seconds.
              </p>
            </div>
          </div>
        </section>

        {/* Feature Sections Matching confessions.bot */}
        <section id="features" className="max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-20 border-t border-slate-800/80">
          {/* 1. Confessing */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-3">
              <div className="text-xs font-semibold text-[#5865F2]">Confessing</div>
              <h2 className="text-2xl sm:text-3xl font-display font-bold text-white">
                Submit confessions with ease
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                Send anonymous confessions directly to a Discord channel of your choice using{' '}
                <span className="font-mono text-xs bg-slate-800 px-1.5 py-0.5 rounded text-slate-200">
                  /confess
                </span>{' '}
                or the action buttons beneath the latest embed.
              </p>
            </div>
            <div className="lg:col-span-7">
              <DiscordEmbedPreview
                title="Anonymous Confession (#3733)"
                body='"The best confessions bot on Discord!"'
                color="#E91E63"
                commandHint="/confess"
                showButtons
              />
            </div>
          </div>

          {/* 2. Premium Features — Completely Free */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 order-2 lg:order-1">
              <DiscordEmbedPreview
                title="Anonymous Confession (#3566)"
                body='"This confession logs author identity to staff so admins can keep the server safe—completely free."'
                color="#7C3AED"
                commandHint="Staff #mod-audit-logs · Author: @member (ID 339184720194857210)"
                footerHint="Use /premium to verify all features are unlocked free."
              />
            </div>
            <div className="lg:col-span-5 order-1 lg:order-2 space-y-4">
              <div className="text-xs font-semibold text-[#5865F2]">All Features Free</div>
              <h2 className="text-2xl sm:text-3xl font-display font-bold text-white">
                Every premium capability, free forever
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                No paywalls or locked moderation tools. Every server gets full control and complete author audit trails out of the box:
              </p>
              <ul className="space-y-2 text-sm text-slate-200">
                <li className="flex items-center gap-2.5">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Unlimited confession channels</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Custom & rotating embed colors</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Logged review mode before posting</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Check className="h-4 w-4 text-emerald-400 shrink-0" />
                  <span>Full author logs & member removal for admins</span>
                </li>
              </ul>
            </div>
          </div>

          {/* 3. Easy Confessions */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-3">
              <div className="text-xs font-semibold text-[#5865F2]">Easy Confessions</div>
              <h2 className="text-2xl sm:text-3xl font-display font-bold text-white">
                Simplicity at its finest
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                With Confessions Bot everything stays effortless for your members. Use{' '}
                <span className="font-mono text-xs bg-slate-800 px-1.5 py-0.5 rounded text-slate-200">
                  /confess
                </span>{' '}
                or click{' '}
                <span className="text-white font-medium">Submit a confession!</span> and get instant private confirmation.
              </p>
            </div>
            <div className="lg:col-span-7">
              <DiscordEmbedPreview
                body="Your confession has been added to #general!"
                color="#2563EB"
                commandHint="/confess · Only you can see this"
              />
            </div>
          </div>

          {/* 4. Replying */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-7 order-2 lg:order-1">
              <DiscordEmbedPreview
                title="Anonymous Reply to #3733"
                body="Reply sent!"
                color="#65A30D"
                commandHint="/reply"
              />
            </div>
            <div className="lg:col-span-5 order-1 lg:order-2 space-y-3">
              <div className="text-xs font-semibold text-[#5865F2]">Replying</div>
              <h2 className="text-2xl sm:text-3xl font-display font-bold text-white">
                Reply to confessions anonymously
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                Reply anonymously inside a dedicated thread on any confession using{' '}
                <span className="font-mono text-xs bg-slate-800 px-1.5 py-0.5 rounded text-slate-200">
                  /reply
                </span>{' '}
                or the reply button, while keeping every reply logged for administrators.
              </p>
            </div>
          </div>

          {/* 5. Moderation */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-3">
              <div className="text-xs font-semibold text-[#5865F2]">Moderation</div>
              <h2 className="text-2xl sm:text-3xl font-display font-bold text-white">
                Keep your server safe
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                To make sure anonymity isn't used as a weapon, staff have full moderation commands:{' '}
                <span className="font-mono text-xs bg-slate-800 px-1.5 py-0.5 rounded text-slate-200">
                  /confessban
                </span>
                ,{' '}
                <span className="font-mono text-xs bg-slate-800 px-1.5 py-0.5 rounded text-slate-200">
                  /config review
                </span>
                ,{' '}
                <span className="font-mono text-xs bg-slate-800 px-1.5 py-0.5 rounded text-slate-200">
                  /audit
                </span>
                , and{' '}
                <span className="font-mono text-xs bg-slate-800 px-1.5 py-0.5 rounded text-slate-200">
                  /remove_member
                </span>
                .
              </p>
            </div>
            <div className="lg:col-span-7">
              <DiscordEmbedPreview
                body="This confession was removed by a server moderator."
                color="#DC2626"
                commandHint="/confessban · /config review · /remove_member"
              />
            </div>
          </div>
        </section>

        {/* FAQ Section */}
        <section id="faq" className="max-w-4xl mx-auto px-4 sm:px-6 py-16 border-t border-slate-800/80 space-y-8">
          <div className="text-center space-y-2">
            <h2 className="text-2xl sm:text-3xl font-display font-bold text-white">
              Frequently Asked Questions
            </h2>
            <p className="text-sm text-slate-400">
              Everything you need to know about running Confessions on your server.
            </p>
          </div>

          <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl bg-[#131722]">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full px-6 py-4 text-left flex items-center justify-between gap-4 hover:bg-slate-800/40 transition-colors"
                  >
                    <span className="text-sm font-semibold text-white">{item.q}</span>
                    <ChevronDown
                      className={`h-4 w-4 text-slate-400 shrink-0 transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-6 pb-4 text-sm text-slate-300 leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Bottom CTA */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-16 border-t border-slate-800/80 text-center space-y-5">
          <h2 className="text-3xl sm:text-4xl font-display font-bold text-white">
            Bring Safe Anonymous Confessions to Your Server
          </h2>
          <p className="text-sm sm:text-base text-slate-300 max-w-xl mx-auto">
            Add Confessions to your server and let members confess anonymously while your admins retain full moderation visibility—100% free.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {inviteUrl ? (
              <a
                href={inviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-5 py-2.5 text-sm font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors"
              >
                Invite Confessions
              </a>
            ) : (
              <button
                type="button"
                onClick={onOpenSetup}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg transition-colors"
              >
                Invite Confessions
              </button>
            )}
            <a
              href="#features"
              className="px-5 py-2.5 text-sm font-semibold text-slate-200 bg-[#131722] border border-slate-700 hover:border-slate-500 rounded-lg transition-colors"
            >
              See Features
            </a>
            <button
              type="button"
              onClick={onOpenAdminConsole}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-slate-200 bg-[#131722] border border-slate-700 hover:border-slate-500 rounded-lg transition-colors"
            >
              <Lock className="h-4 w-4 text-[#5865F2]" />
              Admin Audit Console
            </button>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-800/80 bg-[#0B0E14] py-8">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <img
              src={BOT_EMBLEM_URL}
              alt="Confessions Logo"
              referrerPolicy="no-referrer"
              className="h-5 w-5 rounded object-cover"
            />
            <span className="font-semibold text-slate-200">Confessions</span>
            <span>· Free Discord confessions with full admin moderation</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <a href="#features" className="hover:text-white">
              Features
            </a>
            <a href="#faq" className="hover:text-white">
              FAQ
            </a>
            <button type="button" onClick={onOpenSimulator} className="hover:text-white">
              Simulator
            </button>
            <button type="button" onClick={onOpenAdminConsole} className="hover:text-white">
              Admin Console
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
