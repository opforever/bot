import type { BotState } from './types.js';

export const BOT_EMBLEM_URL = '/src/assets/images/bot_emblem_1797013150888.jpg';

export const DEFAULT_SEED_GUILD_ID = '982410442190233600';
export const DEFAULT_TEST_GUILD_ID = '991044821753901122';

export const ROBLOXISTAN_GUILD_ID = '1394693679096004668';
export const ROBLOXISTAN_GUILD_NAME = 'Robloxistan';
export const ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID = '1525708336190853271';
export const ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID = '1581029495014424756';

export function createInitialSeedState(): BotState {
  const primarySettings = {
    guildId: DEFAULT_SEED_GUILD_ID,
    guildName: 'Main Server',
    channels: [
      {
        id: 'ch-confessions',
        name: '#confessions',
        topic: 'Anonymous community confessions.',
        allowImages: true,
        allowReplies: true,
      },
    ],
    modLogChannelName: '#mod-audit-logs',
    reviewMode: false,
    autoFlagKeywords: [] as string[],
    autoBlockKeywords: [] as string[],
    cooldownSeconds: 0,
    embedColor: '#5865F2',
    randomEmbedColors: true,
    footerText: '',
    notifyUsersOfAuditLogs: true,
    allowImages: true,
    allowReplies: true,
    allowPolls: true,
    maxConfessionLength: 1800,
  };

  const testServerSettings = {
    guildId: DEFAULT_TEST_GUILD_ID,
    guildName: 'Test Server',
    channels: [
      {
        id: `ch-${DEFAULT_TEST_GUILD_ID}-confessions`,
        name: '#confessions',
        topic: 'Anonymous confessions for testing.',
        allowImages: true,
        allowReplies: true,
      },
    ],
    modLogChannelName: '#mod-audit-logs',
    reviewMode: false,
    autoFlagKeywords: [] as string[],
    autoBlockKeywords: [] as string[],
    cooldownSeconds: 0,
    embedColor: '#5865F2',
    randomEmbedColors: true,
    footerText: '',
    notifyUsersOfAuditLogs: true,
    allowImages: true,
    allowReplies: true,
    allowPolls: true,
    maxConfessionLength: 1800,
  };

  const robloxistanSettings = {
    guildId: ROBLOXISTAN_GUILD_ID,
    guildName: ROBLOXISTAN_GUILD_NAME,
    channels: [
      {
        id: `ch-${ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID}`,
        discordChannelId: ROBLOXISTAN_DEFAULT_CONFESSION_CHANNEL_ID,
        name: '#confessions',
        topic: 'Anonymous community confessions. Moderated 24/7 by server staff.',
        allowImages: true,
        allowReplies: true,
      },
    ],
    modLogChannelId: ROBLOXISTAN_DEFAULT_LOG_CHANNEL_ID,
    modLogChannelName: '#mod-audit-logs',
    reviewMode: false,
    autoFlagKeywords: [] as string[],
    autoBlockKeywords: [] as string[],
    cooldownSeconds: 0,
    embedColor: '#5865F2',
    randomEmbedColors: true,
    footerText: '',
    notifyUsersOfAuditLogs: true,
    allowImages: true,
    allowReplies: true,
    allowPolls: true,
    maxConfessionLength: 1800,
  };

  return {
    activeGuildId: DEFAULT_SEED_GUILD_ID,
    nextConfessionNumber: 1,
    nextPollNumber: 1,
    settings: primarySettings,
    guildConfigs: [
      {
        guildId: DEFAULT_SEED_GUILD_ID,
        guildName: primarySettings.guildName,
        nextConfessionNumber: 1,
        nextPollNumber: 1,
        settings: primarySettings,
      },
      {
        guildId: DEFAULT_TEST_GUILD_ID,
        guildName: testServerSettings.guildName,
        nextConfessionNumber: 1,
        nextPollNumber: 1,
        settings: testServerSettings,
      },
      {
        guildId: ROBLOXISTAN_GUILD_ID,
        guildName: robloxistanSettings.guildName,
        nextConfessionNumber: 1,
        nextPollNumber: 1,
        settings: robloxistanSettings,
      },
    ],
    members: [
      {
        id: 'server-admin',
        username: 'server_admin',
        displayName: 'Server Admin',
        avatarUrl: BOT_EMBLEM_URL,
        joinedAt: '2026-01-01T00:00:00.000Z',
        accountCreatedAt: '2026-01-01T00:00:00.000Z',
        role: 'admin',
        confessionBanned: false,
        removedFromServer: false,
        warningCount: 0,
      },
    ],
    confessions: [],
    replies: [],
    polls: [],
    reports: [],
    moderationLogs: [],
  };
}
