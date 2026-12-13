import { useEffect, useState } from 'react';
import { Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import type { BotSettings, BotState } from '../bot/types';

interface SettingsViewProps {
  state: BotState;
  onSaveSettings: (partial: Partial<BotSettings>, nextConfessionNumber?: number) => Promise<void>;
  onResetDemo: () => Promise<void>;
}

const PRESET_COLORS = ['#5865F2', '#0F172A', '#059669', '#D97706', '#E11D48', '#0284C7'];

export function SettingsView({ state, onSaveSettings, onResetDemo }: SettingsViewProps) {
  const [guildName, setGuildName] = useState(state.settings.guildName);
  const [modLogChannelName, setModLogChannelName] = useState(state.settings.modLogChannelName);
  const [nextConfessionNumber, setNextConfessionNumber] = useState(state.nextConfessionNumber);
  const [reviewMode, setReviewMode] = useState(state.settings.reviewMode);
  const [notifyUsersOfAuditLogs, setNotifyUsersOfAuditLogs] = useState(
    state.settings.notifyUsersOfAuditLogs,
  );
  const [allowImages, setAllowImages] = useState(state.settings.allowImages);
  const [allowReplies, setAllowReplies] = useState(state.settings.allowReplies);
  const [allowPolls, setAllowPolls] = useState(state.settings.allowPolls);
  const [cooldownSeconds, setCooldownSeconds] = useState(state.settings.cooldownSeconds);
  const [maxConfessionLength, setMaxConfessionLength] = useState(
    state.settings.maxConfessionLength,
  );
  const [embedColor, setEmbedColor] = useState(state.settings.embedColor);
  const [randomEmbedColors, setRandomEmbedColors] = useState(state.settings.randomEmbedColors);
  const [footerText, setFooterText] = useState(state.settings.footerText);
  const [autoFlagText, setAutoFlagText] = useState(state.settings.autoFlagKeywords.join(', '));
  const [autoBlockText, setAutoBlockText] = useState(state.settings.autoBlockKeywords.join(', '));
  const [channels, setChannels] = useState(state.settings.channels);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelTopic, setNewChannelTopic] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    setNextConfessionNumber(state.nextConfessionNumber);
  }, [state.nextConfessionNumber]);

  useEffect(() => {
    setSavedFeedback(false);
    setGuildName(state.settings.guildName);
    setModLogChannelName(state.settings.modLogChannelName);
    setReviewMode(state.settings.reviewMode);
    setNotifyUsersOfAuditLogs(state.settings.notifyUsersOfAuditLogs);
    setAllowImages(state.settings.allowImages);
    setAllowReplies(state.settings.allowReplies);
    setAllowPolls(state.settings.allowPolls);
    setCooldownSeconds(state.settings.cooldownSeconds);
    setMaxConfessionLength(state.settings.maxConfessionLength);
    setEmbedColor(state.settings.embedColor);
    setRandomEmbedColors(state.settings.randomEmbedColors);
    setFooterText(state.settings.footerText);
    setAutoFlagText(state.settings.autoFlagKeywords.join(', '));
    setAutoBlockText(state.settings.autoBlockKeywords.join(', '));
    setChannels(state.settings.channels);
  }, [state.settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedFeedback(false);
    try {
      const cleanStartNum = Math.max(1, Math.floor(Number(nextConfessionNumber) || state.nextConfessionNumber));
      await onSaveSettings(
        {
          guildName: guildName.trim() || state.settings.guildName,
          modLogChannelName: modLogChannelName.startsWith('#')
            ? modLogChannelName.trim()
            : `#${modLogChannelName.trim()}`,
          reviewMode,
          notifyUsersOfAuditLogs,
          allowImages,
          allowReplies,
          allowPolls,
          cooldownSeconds: Math.max(0, Number(cooldownSeconds) || 0),
          maxConfessionLength: Math.max(100, Math.min(2000, Number(maxConfessionLength) || 1800)),
          embedColor,
          randomEmbedColors,
          footerText: footerText.trim(),
          autoFlagKeywords: autoFlagText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          autoBlockKeywords: autoBlockText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          channels,
        },
        cleanStartNum !== state.nextConfessionNumber ? cleanStartNum : undefined,
      );
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  const handleAddChannel = () => {
    const clean = newChannelName.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-');
    if (!clean) return;
    if (channels.some((c) => c.name === `#${clean}`)) return;
    setChannels((prev) => [
      ...prev,
      {
        id: `ch-${clean}-${Date.now().toString(36)}`,
        name: `#${clean}`,
        topic: newChannelTopic.trim() || 'Anonymous confessions channel.',
        allowImages: true,
        allowReplies: true,
      },
    ]);
    setNewChannelName('');
    setNewChannelTopic('');
  };

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-4xl">
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Moderation & Audit Configuration (All Features Free)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Every capability—unlimited channels, custom embeds, author audit logs, review queues, and filters—is unlocked with no paywall.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onResetDemo}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Workspace
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg whitespace-nowrap disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>

        {savedFeedback && (
          <div
            role="status"
            className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5"
          >
            Settings saved and synchronized with the bot engine.
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="guild-name-input" className="text-xs font-semibold text-slate-700">
              Server Name
            </label>
            <input
              id="guild-name-input"
              type="text"
              value={guildName}
              onChange={(e) => setGuildName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="modlog-channel-input" className="text-xs font-semibold text-slate-700">
              Staff Author Audit Channel
            </label>
            <input
              id="modlog-channel-input"
              type="text"
              value={modLogChannelName}
              onChange={(e) => setModLogChannelName(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="cooldown-input" className="text-xs font-semibold text-slate-700">
              Member Slowmode (Seconds)
            </label>
            <input
              id="cooldown-input"
              type="number"
              min={0}
              max={3600}
              value={cooldownSeconds}
              onChange={(e) => setCooldownSeconds(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="maxlen-input" className="text-xs font-semibold text-slate-700">
              Max Confession Length (Characters)
            </label>
            <input
              id="maxlen-input"
              type="number"
              min={100}
              max={2000}
              value={maxConfessionLength}
              onChange={(e) => setMaxConfessionLength(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="space-y-1.5 md:col-span-2">
            <label htmlFor="next-number-input" className="text-xs font-semibold text-slate-700">
              Next Confession Number (Starting ID)
            </label>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <input
                id="next-number-input"
                type="number"
                min={1}
                value={nextConfessionNumber}
                onChange={(e) => setNextConfessionNumber(Number(e.target.value))}
                className="sm:w-56 px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <span className="text-xs text-slate-500">
                Or use <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">/config set_number</span> in Discord. Example: set 1232 so the next confession starts at #1232, then #1233, #1234...
              </span>
            </div>
          </div>
        </div>

        {/* Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
            <input
              type="checkbox"
              checked={reviewMode}
              onChange={(e) => setReviewMode(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <div>
              <div className="text-sm font-semibold text-slate-900">
                Review Mode (Pre-Post Approval)
              </div>
              <div className="text-xs text-slate-500">
                Hold all confessions in the Review Queue until an admin approves them.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
            <input
              type="checkbox"
              checked={notifyUsersOfAuditLogs}
              onChange={(e) => setNotifyUsersOfAuditLogs(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <div>
              <div className="text-sm font-semibold text-slate-900">
                /checklogs Transparency Notice
              </div>
              <div className="text-xs text-slate-500">
                Inform members via /checklogs that admins see author audit trails.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
            <input
              type="checkbox"
              checked={allowReplies}
              onChange={(e) => setAllowReplies(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <div>
              <div className="text-sm font-semibold text-slate-900">Allow Anonymous Replies</div>
              <div className="text-xs text-slate-500">
                Let members reply anonymously in confession threads.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
            <input
              type="checkbox"
              checked={allowImages}
              onChange={(e) => setAllowImages(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <div>
              <div className="text-sm font-semibold text-slate-900">
                Allow Media Attachments (Images, Video, Audio)
              </div>
              <div className="text-xs text-slate-500">
                Support image, video, and audio URLs or Discord uploads on confessions.
              </div>
            </div>
          </label>

          <label className="sm:col-span-2 flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
            <input
              type="checkbox"
              checked={allowPolls}
              onChange={(e) => setAllowPolls(e.target.checked)}
              className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <div>
              <div className="text-sm font-semibold text-slate-900">Allow Anonymous Polls</div>
              <div className="text-xs text-slate-500">
                Enable /poll for private community voting.
              </div>
            </div>
          </label>
        </div>

        {/* Keyword Filters */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-slate-100">
          <div className="space-y-1.5">
            <label htmlFor="auto-flag-input" className="text-xs font-semibold text-slate-700">
              Auto-Flag Keywords (Routes to Review Queue)
            </label>
            <input
              id="auto-flag-input"
              type="text"
              value={autoFlagText}
              onChange={(e) => setAutoFlagText(e.target.value)}
              placeholder="doxx, leak, harass"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-xs text-slate-500">Comma-separated words that hold posts for review.</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="auto-block-input" className="text-xs font-semibold text-slate-700">
              Auto-Block Keywords (Hard Reject + Log Offender)
            </label>
            <input
              id="auto-block-input"
              type="text"
              value={autoBlockText}
              onChange={(e) => setAutoBlockText(e.target.value)}
              placeholder="discord.gg/scam, spamlink"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <p className="text-xs text-slate-500">
              Comma-separated phrases blocked immediately while logging the offender.
            </p>
          </div>
        </div>
      </div>

      {/* Embed Appearance */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">Custom Embed Styling</h3>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={randomEmbedColors}
              onChange={(e) => setRandomEmbedColors(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Rotate vibrant embed colors per confession
          </label>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label htmlFor="embed-color-input" className="text-xs font-semibold text-slate-700">
              Embed Accent Color
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              {PRESET_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setEmbedColor(hex)}
                  aria-label={`Select color ${hex}`}
                  className={`h-7 w-7 rounded-md border ${
                    embedColor.toLowerCase() === hex.toLowerCase()
                      ? 'ring-2 ring-offset-2 ring-indigo-600 border-slate-900'
                      : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
              <input
                id="embed-color-input"
                type="text"
                value={embedColor}
                onChange={(e) => setEmbedColor(e.target.value)}
                className="w-24 px-2.5 py-1 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="footer-text-input" className="text-xs font-semibold text-slate-700">
              Embed Footer Text
            </label>
            <input
              id="footer-text-input"
              type="text"
              value={footerText}
              onChange={(e) => setFooterText(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
        </div>
      </div>

      {/* Unlimited Confession Channels */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Unlimited Confession Channels</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure as many confession channels as your server needs—completely free.
          </p>
        </div>

        <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
          {channels.map((ch) => (
            <div
              key={ch.id}
              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div>
                <div className="text-sm font-mono font-semibold text-slate-900">{ch.name}</div>
                <div className="text-xs text-slate-500">{ch.topic}</div>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={ch.allowImages}
                    onChange={(e) =>
                      setChannels((prev) =>
                        prev.map((item) =>
                          item.id === ch.id ? { ...item, allowImages: e.target.checked } : item,
                        ),
                      )
                    }
                  />
                  Media
                </label>
                <label className="inline-flex items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={ch.allowReplies}
                    onChange={(e) =>
                      setChannels((prev) =>
                        prev.map((item) =>
                          item.id === ch.id ? { ...item, allowReplies: e.target.checked } : item,
                        ),
                      )
                    }
                  />
                  Replies
                </label>
                {channels.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setChannels((prev) => prev.filter((item) => item.id !== ch.id))}
                    aria-label={`Remove channel ${ch.name}`}
                    className="p-1.5 text-slate-400 hover:text-rose-600 rounded"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <input
            type="text"
            value={newChannelName}
            onChange={(e) => setNewChannelName(e.target.value)}
            placeholder="New channel name (e.g. relationships)"
            aria-label="New confession channel name"
            className="sm:w-56 px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <input
            type="text"
            value={newChannelTopic}
            onChange={(e) => setNewChannelTopic(e.target.value)}
            placeholder="Channel description..."
            aria-label="New confession channel description"
            className="flex-1 px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="button"
            onClick={handleAddChannel}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Channel
          </button>
        </div>
      </div>
    </form>
  );
}
