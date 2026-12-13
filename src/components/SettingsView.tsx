import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, RotateCcw, Save, ShieldCheck, Trash2, Users } from 'lucide-react';
import { botApi } from '../api/client';
import type {
  AuditLogRule,
  BotSettings,
  BotState,
  ConfessionChannel,
  DiscordTextChannelInfo,
  UserAuditLogMode,
} from '../bot/types';

interface SettingsViewProps {
  state: BotState;
  onSaveSettings: (partial: Partial<BotSettings>, nextConfessionNumber?: number) => Promise<void>;
  onResetDemo: () => Promise<void>;
  onStateSync?: (nextState: BotState) => void;
}

const AUDIT_MODE_OPTIONS: Array<{ value: UserAuditLogMode; label: string; badge: string }> = [
  {
    value: 'none',
    label: 'Never log anywhere (Neither Discord nor Web)',
    badge: 'Never Logged',
  },
  {
    value: 'discord_only',
    label: 'Discord #mod-audit-logs only (Hidden on Web)',
    badge: 'Discord Only',
  },
  {
    value: 'web_only',
    label: 'Web Audit Console only (Hidden in Discord)',
    badge: 'Web Only',
  },
  {
    value: 'both',
    label: 'Both Discord & Web (Normal logging)',
    badge: 'Discord + Web',
  },
];

const PRESET_COLORS = ['#5865F2', '#0F172A', '#059669', '#D97706', '#E11D48', '#0284C7'];

function extractLocalDiscordId(ch?: Pick<ConfessionChannel, 'id' | 'discordChannelId'> | null): string | undefined {
  if (!ch) return undefined;
  if (ch.discordChannelId && /^\d{15,22}$/.test(ch.discordChannelId.trim())) {
    return ch.discordChannelId.trim();
  }
  const match = ch.id.match(/^ch-(\d{15,22})$/);
  return match ? match[1] : undefined;
}

export function SettingsView({ state, onSaveSettings, onResetDemo, onStateSync }: SettingsViewProps) {
  const [guildName, setGuildName] = useState(state.settings.guildName);
  const [modLogChannelId, setModLogChannelId] = useState(state.settings.modLogChannelId || '');
  const [modLogChannelName, setModLogChannelName] = useState(state.settings.modLogChannelName);
  const [customModLogMode, setCustomModLogMode] = useState(false);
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
  const [auditLogRules, setAuditLogRules] = useState<AuditLogRule[]>(
    state.settings.auditLogRules || [],
  );
  const [selectedRuleMemberId, setSelectedRuleMemberId] = useState('');
  const [customRuleTarget, setCustomRuleTarget] = useState('');
  const [newRuleMode, setNewRuleMode] = useState<UserAuditLogMode>('none');
  const [ruleBusy, setRuleBusy] = useState(false);
  const [ruleNotice, setRuleNotice] = useState<string | null>(null);
  const [syncingMembers, setSyncingMembers] = useState(false);
  const [memberSyncNotice, setMemberSyncNotice] = useState<string | null>(null);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelTopic, setNewChannelTopic] = useState('');
  const [selectedDiscordAddId, setSelectedDiscordAddId] = useState('');
  const [fetchedChannels, setFetchedChannels] = useState<DiscordTextChannelInfo[]>([]);
  const [channelSource, setChannelSource] = useState<'discord' | 'configured'>('configured');
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);

  const fetchChannels = useCallback(
    async (guildId: string, syncParent = true) => {
      if (!guildId) return;
      setLoadingChannels(true);
      try {
        const res = await botApi.getGuildChannels(guildId);
        setFetchedChannels(res.channels);
        setChannelSource(res.source);
        if (syncParent && res.state && onStateSync) {
          onStateSync(res.state);
        }
      } catch {
        // ignore transient fetch errors and keep existing dropdown options
      } finally {
        setLoadingChannels(false);
      }
    },
    [onStateSync],
  );

  useEffect(() => {
    void fetchChannels(state.settings.guildId, true);
  }, [state.settings.guildId, fetchChannels]);

  useEffect(() => {
    setNextConfessionNumber(state.nextConfessionNumber);
  }, [state.nextConfessionNumber]);

  useEffect(() => {
    setSavedFeedback(false);
    setGuildName(state.settings.guildName);
    setModLogChannelId(state.settings.modLogChannelId || '');
    setModLogChannelName(state.settings.modLogChannelName);
    setCustomModLogMode(false);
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
    setAuditLogRules(state.settings.auditLogRules || []);
    setMemberSyncNotice(null);
  }, [state.settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedFeedback(false);
    try {
      const cleanStartNum = Math.max(1, Math.floor(Number(nextConfessionNumber) || state.nextConfessionNumber));
      const cleanLogName = modLogChannelName.trim() || '#mod-audit-logs';
      await onSaveSettings(
        {
          guildName: guildName.trim() || state.settings.guildName,
          modLogChannelId: modLogChannelId.trim() || undefined,
          modLogChannelName: cleanLogName.startsWith('#') ? cleanLogName : `#${cleanLogName}`,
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
          auditLogRules,
        },
        cleanStartNum !== state.nextConfessionNumber ? cleanStartNum : undefined,
      );
      setSavedFeedback(true);
      setTimeout(() => setSavedFeedback(false), 2500);
    } finally {
      setSaving(false);
    }
  };

  const defaultChannel = channels[0];
  const defaultChannelKey = defaultChannel
    ? extractLocalDiscordId(defaultChannel) || defaultChannel.id
    : '';

  const selectableChannels = useMemo(() => {
    const seen = new Set<string>();
    const list: DiscordTextChannelInfo[] = [];
    for (const ch of fetchedChannels) {
      if (!seen.has(ch.id)) {
        seen.add(ch.id);
        list.push(ch);
      }
    }
    channels.forEach((ch, idx) => {
      const key = extractLocalDiscordId(ch) || ch.id;
      if (!seen.has(key)) {
        seen.add(key);
        list.push({
          id: key,
          name: ch.name,
          rawName: ch.name.replace(/^#/, ''),
          topic: ch.topic,
          position: 1000 + idx,
        });
      }
    });
    const modKey = modLogChannelId || `modlog-${state.settings.guildId}`;
    if (
      !seen.has(modKey) &&
      !list.some((c) => c.name.toLowerCase() === modLogChannelName.toLowerCase())
    ) {
      list.push({
        id: modKey,
        name: modLogChannelName.startsWith('#') ? modLogChannelName : `#${modLogChannelName}`,
        rawName: modLogChannelName.replace(/^#/, ''),
        topic: 'Staff audit logs channel',
        position: 2000,
      });
    }
    return list;
  }, [fetchedChannels, channels, modLogChannelId, modLogChannelName, state.settings.guildId]);

  const selectedModLogKey = useMemo(() => {
    if (customModLogMode) return '__custom__';
    if (modLogChannelId && selectableChannels.some((c) => c.id === modLogChannelId)) {
      return modLogChannelId;
    }
    const byName = selectableChannels.find(
      (c) => c.name.toLowerCase() === modLogChannelName.toLowerCase(),
    );
    return byName ? byName.id : '__custom__';
  }, [customModLogMode, modLogChannelId, modLogChannelName, selectableChannels]);

  const handleSelectDefaultConfessionChannel = (selectedId: string) => {
    const picked = selectableChannels.find((c) => c.id === selectedId);
    if (!picked) return;
    const isDiscordSnowflake = /^\d{15,22}$/.test(picked.id);
    const existingIdx = channels.findIndex(
      (c) =>
        (extractLocalDiscordId(c) || c.id) === picked.id ||
        c.name.toLowerCase() === picked.name.toLowerCase(),
    );
    if (existingIdx >= 0) {
      const matched = channels[existingIdx];
      const updatedEntry: ConfessionChannel = {
        ...matched,
        ...(isDiscordSnowflake ? { discordChannelId: picked.id } : {}),
        name: picked.name,
        topic: picked.topic || matched.topic,
      };
      setChannels([updatedEntry, ...channels.filter((_, i) => i !== existingIdx)]);
      return;
    }

    const newEntry: ConfessionChannel = {
      id: isDiscordSnowflake ? `ch-${picked.id}` : picked.id,
      ...(isDiscordSnowflake ? { discordChannelId: picked.id } : {}),
      name: picked.name,
      topic: picked.topic || 'Anonymous community confessions.',
      allowImages: true,
      allowReplies: true,
    };
    const isFirstPlaceholder =
      channels.length === 1 && !extractLocalDiscordId(channels[0]) && channels[0].name === '#confessions';
    setChannels(isFirstPlaceholder ? [newEntry] : [newEntry, ...channels]);
  };

  const handleSelectModLogChannel = (selectedValue: string) => {
    if (selectedValue === '__custom__') {
      setCustomModLogMode(true);
      setModLogChannelId('');
      return;
    }
    setCustomModLogMode(false);
    const picked = selectableChannels.find((c) => c.id === selectedValue);
    if (!picked) return;
    const isDiscordSnowflake = /^\d{15,22}$/.test(picked.id);
    setModLogChannelId(isDiscordSnowflake ? picked.id : '');
    setModLogChannelName(picked.name);
  };

  const addableFetchedChannels = useMemo(
    () =>
      fetchedChannels.filter(
        (fc) => !channels.some((c) => (extractLocalDiscordId(c) || c.id) === fc.id),
      ),
    [fetchedChannels, channels],
  );

  const handleAddDiscordChannel = (discordId: string) => {
    const picked = fetchedChannels.find((c) => c.id === discordId);
    if (!picked) return;
    if (channels.some((c) => (extractLocalDiscordId(c) || c.id) === picked.id)) return;
    const isDiscordSnowflake = /^\d{15,22}$/.test(picked.id);
    setChannels((prev) => [
      ...prev,
      {
        id: isDiscordSnowflake ? `ch-${picked.id}` : picked.id,
        ...(isDiscordSnowflake ? { discordChannelId: picked.id } : {}),
        name: picked.name,
        topic: picked.topic || 'Anonymous confessions channel.',
        allowImages: true,
        allowReplies: true,
      },
    ]);
    setSelectedDiscordAddId('');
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

  const activeGuildId = state.activeGuildId || state.settings.guildId;

  const cachedGuildMembers = useMemo(
    () =>
      state.members
        .filter((m) => !m.guildIds || m.guildIds.length === 0 || m.guildIds.includes(activeGuildId))
        .slice()
        .sort((a, b) => a.username.localeCompare(b.username)),
    [state.members, activeGuildId],
  );

  const handleSyncMembers = async () => {
    setSyncingMembers(true);
    setMemberSyncNotice(null);
    try {
      const res = await botApi.syncGuildMembers(activeGuildId);
      setMemberSyncNotice(res.notice);
      if (res.state && onStateSync) {
        onStateSync(res.state);
      }
    } catch (err) {
      setMemberSyncNotice(err instanceof Error ? err.message : 'Member sync failed.');
    } finally {
      setSyncingMembers(false);
    }
  };

  const persistAuditRules = async (nextRules: AuditLogRule[], message: string) => {
    setAuditLogRules(nextRules);
    setRuleBusy(true);
    setRuleNotice(null);
    try {
      await onSaveSettings({ auditLogRules: nextRules });
      setRuleNotice(message);
    } catch (err) {
      setRuleNotice(err instanceof Error ? err.message : 'Could not save audit log rule.');
    } finally {
      setRuleBusy(false);
    }
  };

  const handleAddAuditRule = async () => {
    const nowIso = new Date().toISOString();
    let newRule: AuditLogRule | null = null;

    const customTrimmed = customRuleTarget.trim();
    if (customTrimmed) {
      const isSnowflake = /^\d{15,22}$/.test(customTrimmed);
      const matchedMember = isSnowflake
        ? cachedGuildMembers.find((m) => m.id === customTrimmed)
        : cachedGuildMembers.find(
            (m) => m.username.toLowerCase() === customTrimmed.replace(/^@+/, '').toLowerCase(),
          );
      if (matchedMember) {
        newRule = {
          id: `rule-${matchedMember.id}`,
          userId: matchedMember.id,
          username: matchedMember.username.toLowerCase(),
          displayName: matchedMember.displayName,
          mode: newRuleMode,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      } else if (isSnowflake) {
        newRule = {
          id: `rule-${customTrimmed}`,
          userId: customTrimmed,
          username: customTrimmed,
          mode: newRuleMode,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      } else {
        const cleanName = customTrimmed.replace(/^@+/, '').toLowerCase();
        if (!cleanName) return;
        newRule = {
          id: `rule-${cleanName}`,
          username: cleanName,
          mode: newRuleMode,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      }
    } else if (selectedRuleMemberId) {
      const picked = cachedGuildMembers.find((m) => m.id === selectedRuleMemberId);
      if (!picked) return;
      newRule = {
        id: `rule-${picked.id}`,
        userId: picked.id,
        username: picked.username.toLowerCase(),
        displayName: picked.displayName,
        mode: newRuleMode,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }

    if (!newRule) return;

    const filtered = auditLogRules.filter((r) => {
      if (newRule!.userId && r.userId && r.userId === newRule!.userId) return false;
      if (
        !newRule!.userId &&
        !r.userId &&
        r.username.replace(/^@+/, '').toLowerCase() === newRule!.username
      ) {
        return false;
      }
      if (
        newRule!.userId &&
        !r.userId &&
        r.username.replace(/^@+/, '').toLowerCase() === newRule!.username
      ) {
        return false;
      }
      return true;
    });

    const nextRules = [newRule, ...filtered];
    setSelectedRuleMemberId('');
    setCustomRuleTarget('');
    await persistAuditRules(
      nextRules,
      `Saved audit rule for @${newRule.username} (${AUDIT_MODE_OPTIONS.find((m) => m.value === newRule!.mode)?.badge || newRule.mode}).`,
    );
  };

  const handleChangeRuleMode = async (ruleId: string, mode: UserAuditLogMode) => {
    const nowIso = new Date().toISOString();
    const nextRules = auditLogRules.map((r) =>
      r.id === ruleId ? { ...r, mode, updatedAt: nowIso } : r,
    );
    await persistAuditRules(nextRules, 'Updated per-user audit logging rule.');
  };

  const handleRemoveAuditRule = async (ruleId: string) => {
    const nextRules = auditLogRules.filter((r) => r.id !== ruleId);
    await persistAuditRules(nextRules, 'Removed rule — user returned to normal logging (Discord + Web).');
  };

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-4xl">
      <div className="bg-[#131722] border border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-bold text-slate-100">
              Moderation & Audit Configuration (All Features Free)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Every capability—unlimited channels, custom embeds, author audit logs, review queues, and filters—is unlocked with no paywall.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onResetDemo}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Workspace
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg whitespace-nowrap disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>

        {savedFeedback && (
          <div
            role="status"
            className="text-xs font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3.5 py-2.5"
          >
            Settings saved and synchronized with the bot engine.
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-1.5">
            <label htmlFor="guild-name-input" className="text-xs font-semibold text-slate-300">
              Server Name
            </label>
            <input
              id="guild-name-input"
              type="text"
              value={guildName}
              onChange={(e) => setGuildName(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            />
          </div>

          <div className="space-y-1.5 flex flex-col justify-end">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-300">Discord Channel Sync</span>
              <span className="text-[11px] font-mono text-slate-400">
                Server ID: {state.settings.guildId}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#0B0E14] border border-slate-800 rounded-lg">
              <span className="text-xs text-slate-300 truncate">
                {loadingChannels
                  ? 'Fetching channels from Discord...'
                  : channelSource === 'discord'
                    ? `Fetched ${fetchedChannels.length} live Discord channels`
                    : 'Using saved channel list'}
              </span>
              <button
                type="button"
                disabled={loadingChannels}
                onClick={() => void fetchChannels(state.settings.guildId, true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-400 hover:text-indigo-300 whitespace-nowrap disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingChannels ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="default-confession-channel-select" className="text-xs font-semibold text-slate-300">
              Default Confession Channel
            </label>
            <select
              id="default-confession-channel-select"
              value={defaultChannelKey}
              onChange={(e) => handleSelectDefaultConfessionChannel(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            >
              {selectableChannels.map((ch) => {
                const isSnowflake = /^\d{15,22}$/.test(ch.id);
                const label = `${ch.parentName ? `${ch.parentName} / ` : ''}${ch.name}${isSnowflake ? ` (${ch.id})` : ''}`;
                return (
                  <option key={ch.id} value={ch.id}>
                    {label}
                  </option>
                );
              })}
            </select>
            <p className="text-[11px] text-slate-400">
              Used when members run <span className="font-mono text-slate-300">/confess</span> or{' '}
              <span className="font-mono text-slate-300">/poll</span> without picking another channel.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="modlog-channel-select" className="text-xs font-semibold text-slate-300">
              Staff Author Audit Channel (Logs)
            </label>
            <select
              id="modlog-channel-select"
              value={selectedModLogKey}
              onChange={(e) => handleSelectModLogChannel(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            >
              {selectableChannels.map((ch) => {
                const isSnowflake = /^\d{15,22}$/.test(ch.id);
                const label = `${ch.parentName ? `${ch.parentName} / ` : ''}${ch.name}${isSnowflake ? ` (${ch.id})` : ''}`;
                return (
                  <option key={ch.id} value={ch.id}>
                    {label}
                  </option>
                );
              })}
              <option value="__custom__">Custom channel name...</option>
            </select>
            {selectedModLogKey === '__custom__' && (
              <input
                id="modlog-channel-input"
                type="text"
                value={modLogChannelName}
                onChange={(e) => {
                  setModLogChannelId('');
                  setModLogChannelName(e.target.value);
                }}
                placeholder="#mod-audit-logs"
                className="w-full mt-1.5 px-3 py-2 text-sm font-mono bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
              />
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="cooldown-input" className="text-xs font-semibold text-slate-300">
              Member Slowmode (Seconds)
            </label>
            <input
              id="cooldown-input"
              type="number"
              min={0}
              max={3600}
              value={cooldownSeconds}
              onChange={(e) => setCooldownSeconds(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="maxlen-input" className="text-xs font-semibold text-slate-300">
              Max Confession Length (Characters)
            </label>
            <input
              id="maxlen-input"
              type="number"
              min={100}
              max={2000}
              value={maxConfessionLength}
              onChange={(e) => setMaxConfessionLength(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            />
          </div>

          <div className="space-y-1.5 md:col-span-2">
            <label htmlFor="next-number-input" className="text-xs font-semibold text-slate-300">
              Next Confession Number (Starting ID)
            </label>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <input
                id="next-number-input"
                type="number"
                min={1}
                value={nextConfessionNumber}
                onChange={(e) => setNextConfessionNumber(Number(e.target.value))}
                className="sm:w-56 px-3 py-2 text-sm font-mono tabular-nums bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
              />
              <span className="text-xs text-slate-400">
                Or use <span className="font-mono bg-slate-800 text-slate-200 px-1.5 py-0.5 rounded">/config set_number</span> in Discord. Example: set 1232 so the next confession starts at #1232, then #1233, #1234...
              </span>
            </div>
          </div>
        </div>

        {/* Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          <label className="flex items-start gap-3 p-3.5 bg-[#0B0E14] border border-slate-800 rounded-lg cursor-pointer hover:border-slate-700">
            <input
              type="checkbox"
              checked={reviewMode}
              onChange={(e) => setReviewMode(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 bg-slate-900 text-[#5865F2] focus:ring-[#5865F2]"
            />
            <div>
              <div className="text-sm font-semibold text-slate-100">
                Review Mode (Pre-Post Approval)
              </div>
              <div className="text-xs text-slate-400">
                Hold all confessions in the Review Queue until an admin approves them.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 bg-[#0B0E14] border border-slate-800 rounded-lg cursor-pointer hover:border-slate-700">
            <input
              type="checkbox"
              checked={notifyUsersOfAuditLogs}
              onChange={(e) => setNotifyUsersOfAuditLogs(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 bg-slate-900 text-[#5865F2] focus:ring-[#5865F2]"
            />
            <div>
              <div className="text-sm font-semibold text-slate-100">
                /checklogs Transparency Notice
              </div>
              <div className="text-xs text-slate-400">
                Inform members via /checklogs that admins see author audit trails.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 bg-[#0B0E14] border border-slate-800 rounded-lg cursor-pointer hover:border-slate-700">
            <input
              type="checkbox"
              checked={allowReplies}
              onChange={(e) => setAllowReplies(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 bg-slate-900 text-[#5865F2] focus:ring-[#5865F2]"
            />
            <div>
              <div className="text-sm font-semibold text-slate-100">Allow Anonymous Replies</div>
              <div className="text-xs text-slate-400">
                Let members reply anonymously in confession threads.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 p-3.5 bg-[#0B0E14] border border-slate-800 rounded-lg cursor-pointer hover:border-slate-700">
            <input
              type="checkbox"
              checked={allowImages}
              onChange={(e) => setAllowImages(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 bg-slate-900 text-[#5865F2] focus:ring-[#5865F2]"
            />
            <div>
              <div className="text-sm font-semibold text-slate-100">
                Allow Media Attachments (Images, Video, Audio)
              </div>
              <div className="text-xs text-slate-400">
                Support image, video, and audio URLs or Discord uploads on confessions.
              </div>
            </div>
          </label>

          <label className="sm:col-span-2 flex items-start gap-3 p-3.5 bg-[#0B0E14] border border-slate-800 rounded-lg cursor-pointer hover:border-slate-700">
            <input
              type="checkbox"
              checked={allowPolls}
              onChange={(e) => setAllowPolls(e.target.checked)}
              className="mt-0.5 rounded border-slate-600 bg-slate-900 text-[#5865F2] focus:ring-[#5865F2]"
            />
            <div>
              <div className="text-sm font-semibold text-slate-100">Allow Anonymous Polls</div>
              <div className="text-xs text-slate-400">
                Enable /poll for private community voting.
              </div>
            </div>
          </label>
        </div>

        {/* Keyword Filters */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-slate-800">
          <div className="space-y-1.5">
            <label htmlFor="auto-flag-input" className="text-xs font-semibold text-slate-300">
              Auto-Flag Keywords (Routes to Review Queue)
            </label>
            <input
              id="auto-flag-input"
              type="text"
              value={autoFlagText}
              onChange={(e) => setAutoFlagText(e.target.value)}
              placeholder="doxx, leak, harass"
              className="w-full px-3 py-2 text-sm font-mono bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            />
            <p className="text-xs text-slate-400">Comma-separated words that hold posts for review.</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="auto-block-input" className="text-xs font-semibold text-slate-300">
              Auto-Block Keywords (Hard Reject + Log Offender)
            </label>
            <input
              id="auto-block-input"
              type="text"
              value={autoBlockText}
              onChange={(e) => setAutoBlockText(e.target.value)}
              placeholder="discord.gg/scam, spamlink"
              className="w-full px-3 py-2 text-sm font-mono bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            />
            <p className="text-xs text-slate-400">
              Comma-separated phrases blocked immediately while logging the offender.
            </p>
          </div>
        </div>
      </div>

      {/* Embed Appearance */}
      <div className="bg-[#131722] border border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-100">Custom Embed Styling</h3>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={randomEmbedColors}
              onChange={(e) => setRandomEmbedColors(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900 text-[#5865F2] focus:ring-[#5865F2]"
            />
            Rotate vibrant embed colors per confession
          </label>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label htmlFor="embed-color-input" className="text-xs font-semibold text-slate-300">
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
                      ? 'ring-2 ring-offset-2 ring-offset-[#131722] ring-[#5865F2] border-white'
                      : 'border-slate-600'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
              <input
                id="embed-color-input"
                type="text"
                value={embedColor}
                onChange={(e) => setEmbedColor(e.target.value)}
                className="w-24 px-2.5 py-1 text-xs font-mono bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-md"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="footer-text-input" className="text-xs font-semibold text-slate-300">
              Embed Footer Text
            </label>
            <input
              id="footer-text-input"
              type="text"
              value={footerText}
              onChange={(e) => setFooterText(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            />
          </div>
        </div>
      </div>

      {/* Unlimited Confession Channels */}
      <div className="bg-[#131722] border border-slate-800 rounded-xl p-6 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-100">Unlimited Confession Channels</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Configure as many confession channels as your server needs—completely free.
          </p>
        </div>

        <div className="divide-y divide-slate-800 border border-slate-800 bg-[#0B0E14] rounded-lg">
          {channels.map((ch, idx) => {
            const linkedId = extractLocalDiscordId(ch);
            return (
              <div
                key={ch.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-mono font-semibold text-slate-100">{ch.name}</span>
                    {idx === 0 && (
                      <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                        Default
                      </span>
                    )}
                    {linkedId && (
                      <span className="text-[11px] font-mono text-slate-400">
                        ID: {linkedId}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-slate-400">{ch.topic}</div>
                </div>
                <div className="flex items-center gap-4 text-xs">
                  {idx > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setChannels((prev) => [ch, ...prev.filter((item) => item.id !== ch.id)])
                      }
                      className="text-indigo-400 hover:text-indigo-300 font-medium whitespace-nowrap"
                    >
                      Set Default
                    </button>
                  )}
                  <label className="inline-flex items-center gap-1.5 text-slate-300">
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
                  <label className="inline-flex items-center gap-1.5 text-slate-300">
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
                      className="p-1.5 text-slate-400 hover:text-rose-400 rounded"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {addableFetchedChannels.length > 0 && (
          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <select
              aria-label="Add existing Discord channel"
              value={selectedDiscordAddId}
              onChange={(e) => {
                if (e.target.value) {
                  handleAddDiscordChannel(e.target.value);
                }
              }}
              className="flex-1 px-3 py-2 text-xs font-mono bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            >
              <option value="">Select a Discord channel to add...</option>
              {addableFetchedChannels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.parentName ? `${ch.parentName} / ` : ''}
                  {ch.name} ({ch.id})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-2 pt-1">
          <input
            type="text"
            value={newChannelName}
            onChange={(e) => setNewChannelName(e.target.value)}
            placeholder="New channel name (e.g. relationships)"
            aria-label="New confession channel name"
            className="sm:w-56 px-3 py-2 text-xs bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
          />
          <input
            type="text"
            value={newChannelTopic}
            onChange={(e) => setNewChannelTopic(e.target.value)}
            placeholder="Channel description..."
            aria-label="New confession channel description"
            className="flex-1 px-3 py-2 text-xs bg-[#0B0E14] text-slate-100 border border-slate-700 rounded-lg placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
          />
          <button
            type="button"
            onClick={handleAddChannel}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-100 bg-slate-800 border border-slate-700 hover:bg-slate-700 rounded-lg whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Channel
          </button>
        </div>
      </div>

      {/* Per-User Audit Logging Rules & Member Sync */}
      <div className="bg-[#131722] border border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-indigo-400" />
              Per-User Audit Logging Exceptions & Member Directory Sync
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Every server member is logged in both Discord and Web by default. Add specific users below to hide them from Discord logs, Web logs, or both.
            </p>
          </div>
          <button
            type="button"
            disabled={syncingMembers}
            onClick={() => void handleSyncMembers()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-indigo-200 bg-indigo-500/15 border border-indigo-500/30 hover:bg-indigo-500/25 rounded-lg whitespace-nowrap disabled:opacity-50"
          >
            <Users className={`h-3.5 w-3.5 ${syncingMembers ? 'animate-pulse' : ''}`} />
            {syncingMembers
              ? 'Syncing Members...'
              : `Sync Discord Members (${cachedGuildMembers.length} cached)`}
          </button>
        </div>

        {memberSyncNotice && (
          <div
            role="status"
            className="text-xs text-slate-200 bg-[#0B0E14] border border-slate-700 rounded-lg px-3.5 py-2.5"
          >
            {memberSyncNotice}
          </div>
        )}

        {ruleNotice && (
          <div
            role="status"
            className="text-xs font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3.5 py-2.5"
          >
            {ruleNotice}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-[#0B0E14] border border-slate-800 rounded-lg p-4">
          <div className="md:col-span-4 space-y-1.5">
            <label htmlFor="audit-rule-member-select" className="text-xs font-semibold text-slate-300">
              Pick Cached Discord Member
            </label>
            <select
              id="audit-rule-member-select"
              value={selectedRuleMemberId}
              onChange={(e) => {
                setSelectedRuleMemberId(e.target.value);
                if (e.target.value) setCustomRuleTarget('');
              }}
              className="w-full px-3 py-2 text-xs font-mono bg-[#131722] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            >
              <option value="">Select synced member...</option>
              {cachedGuildMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  @{m.username} — {m.displayName} ({m.id})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 space-y-1.5">
            <label htmlFor="audit-rule-custom-input" className="text-xs font-semibold text-slate-300">
              Or Type @username / User ID
            </label>
            <input
              id="audit-rule-custom-input"
              type="text"
              value={customRuleTarget}
              onChange={(e) => {
                setCustomRuleTarget(e.target.value);
                if (e.target.value.trim()) setSelectedRuleMemberId('');
              }}
              placeholder="@username or 1234567890..."
              className="w-full px-3 py-2 text-xs font-mono bg-[#131722] text-slate-100 border border-slate-700 rounded-lg placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            />
          </div>

          <div className="md:col-span-3 space-y-1.5">
            <label htmlFor="audit-rule-mode-select" className="text-xs font-semibold text-slate-300">
              Logging Behavior
            </label>
            <select
              id="audit-rule-mode-select"
              value={newRuleMode}
              onChange={(e) => setNewRuleMode(e.target.value as UserAuditLogMode)}
              className="w-full px-3 py-2 text-xs bg-[#131722] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
            >
              {AUDIT_MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <button
              type="button"
              disabled={ruleBusy || (!selectedRuleMemberId && !customRuleTarget.trim())}
              onClick={() => void handleAddAuditRule()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#5865F2] hover:bg-[#4752C4] rounded-lg whitespace-nowrap disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Rule
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-800 border border-slate-800 bg-[#0B0E14] rounded-lg">
          {auditLogRules.length === 0 ? (
            <div className="px-4 py-5 text-xs text-slate-400 text-center">
              No per-user exceptions configured. All members are logged normally in both Discord #mod-audit-logs and the Web Audit Console.
            </div>
          ) : (
            auditLogRules.map((rule) => (
              <div
                key={rule.id}
                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-mono font-semibold text-slate-100">
                      @{rule.username}
                    </span>
                    {rule.displayName && (
                      <span className="text-xs text-slate-400">({rule.displayName})</span>
                    )}
                    {rule.userId && (
                      <span className="text-[11px] font-mono text-slate-400">
                        ID: {rule.userId}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    aria-label={`Logging mode for @${rule.username}`}
                    disabled={ruleBusy}
                    value={rule.mode}
                    onChange={(e) =>
                      void handleChangeRuleMode(rule.id, e.target.value as UserAuditLogMode)
                    }
                    className="px-2.5 py-1.5 text-xs bg-[#131722] text-slate-100 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#5865F2]"
                  >
                    {AUDIT_MODE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={ruleBusy}
                    onClick={() => void handleRemoveAuditRule(rule.id)}
                    aria-label={`Remove logging rule for @${rule.username}`}
                    className="p-1.5 text-slate-400 hover:text-rose-400 rounded"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </form>
  );
}
