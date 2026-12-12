import dns from 'node:dns';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  FileUploadBuilder,
  GatewayIntentBits,
  LabelBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  REST,
  Routes,
  SlashCommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type ChatInputCommandInteraction,
  type Guild,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import {
  banMemberFromConfessions,
  createPoll,
  fileReport,
  findOrRegisterMember,
  removeMemberFromServer,
  reviewConfession,
  setNextConfessionNumber,
  submitConfession,
  submitReply,
  unbanMemberFromConfessions,
  updateSettings,
  votePoll,
} from './engine';
import type { BotRuntimeStatus, BotState, Confession, Poll } from './types';

export interface DiscordBridgeCallbacks {
  getState: () => BotState;
  setState: (next: BotState) => void;
}

export interface DiscordBotHandle {
  getStatus: () => BotRuntimeStatus;
  publishConfessionToGuild: (confession: Confession) => Promise<void>;
  markConfessionRemovedInGuild: (confession: Confession) => Promise<void>;
  kickGuildMember: (userId: string, reason: string) => Promise<{ executedInDiscord: boolean; note: string }>;
  stop: () => Promise<void>;
}

const SLASH_COMMANDS = [
  new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Admin: Auto-configure #confessions and private #mod-audit-logs channels')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((opt) =>
      opt
        .setName('confessions_channel')
        .setDescription('Public anonymous confessions channel (created automatically if omitted)')
        .addChannelTypes(ChannelType.GuildText),
    )
    .addChannelOption((opt) =>
      opt
        .setName('audit_log_channel')
        .setDescription('Private admin-only author audit channel (created automatically if omitted)')
        .addChannelTypes(ChannelType.GuildText),
    ),

  new SlashCommandBuilder()
    .setName('confess')
    .setDescription('Submit an anonymous confession to a server channel')
    .addStringOption((opt) =>
      opt.setName('message').setDescription('Your anonymous confession').setRequired(true).setMaxLength(1800),
    )
    .addChannelOption((opt) =>
      opt
        .setName('channel')
        .setDescription('Target confession channel (defaults to #confessions)')
        .addChannelTypes(ChannelType.GuildText),
    )
    .addAttachmentOption((opt) => opt.setName('image').setDescription('Optional image attachment'))
    .addStringOption((opt) =>
      opt.setName('color').setDescription('Optional embed color (e.g. #ff0000, ff0000, or red)'),
    ),

  new SlashCommandBuilder()
    .setName('reply')
    .setDescription('Anonymously reply to an existing confession')
    .addIntegerOption((opt) =>
      opt.setName('confession_id').setDescription('Confession # number (e.g. 104)').setRequired(true),
    )
    .addStringOption((opt) =>
      opt.setName('message').setDescription('Your anonymous reply').setRequired(true).setMaxLength(1500),
    )
    .addStringOption((opt) =>
      opt.setName('color').setDescription('Optional embed color (e.g. #ff0000, ff0000, or red)'),
    ),

  new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Create an anonymous community poll')
    .addStringOption((opt) => opt.setName('question').setDescription('Poll question').setRequired(true))
    .addStringOption((opt) => opt.setName('option1').setDescription('First option (defaults to Yes)'))
    .addStringOption((opt) => opt.setName('option2').setDescription('Second option (defaults to No)'))
    .addStringOption((opt) => opt.setName('option3').setDescription('Third option'))
    .addStringOption((opt) => opt.setName('option4').setDescription('Fourth option'))
    .addStringOption((opt) =>
      opt.setName('color').setDescription('Optional embed color (e.g. #ff0000, ff0000, or red)'),
    ),

  new SlashCommandBuilder()
    .setName('report')
    .setDescription('Report a ToS-breaking or hateful confession to server staff')
    .addIntegerOption((opt) =>
      opt.setName('confession_id').setDescription('Confession # number to report').setRequired(true),
    )
    .addStringOption((opt) =>
      opt.setName('reason').setDescription('Why does this violate server rules?').setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('premium')
    .setDescription('View unlocked features — all channels, colors, review mode & author logs are free'),

  new SlashCommandBuilder()
    .setName('checklogs')
    .setDescription('Check whether server admins have author audit logging enabled'),

  new SlashCommandBuilder()
    .setName('audit')
    .setDescription('Admin: Inspect the unmasked author & full metadata for a confession')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((opt) =>
      opt.setName('confession_id').setDescription('Confession # number').setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('confessban')
    .setDescription('Admin: Ban a member from submitting confessions or replies')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((opt) => opt.setName('member').setDescription('Member to ban').setRequired(true))
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for ban')),

  new SlashCommandBuilder()
    .setName('confessunban')
    .setDescription('Admin: Restore a member confession privileges')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((opt) => opt.setName('member').setDescription('Member to unban').setRequired(true)),

  new SlashCommandBuilder()
    .setName('remove_member')
    .setDescription('Admin: Kick/remove the author of a confession from the Discord server')
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addIntegerOption((opt) =>
      opt.setName('confession_id').setDescription('Confession # number').setRequired(true),
    )
    .addStringOption((opt) => opt.setName('reason').setDescription('Reason for server removal')),

  new SlashCommandBuilder()
    .setName('config')
    .setDescription('Admin: Configure review mode, embed color, rotating colors, or starting number')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('review')
        .setDescription('Enable or disable logged review mode before confessions post')
        .addBooleanOption((opt) =>
          opt.setName('enabled').setDescription('Require admin approval before posting').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('appearance')
        .setDescription('Configure embed color or rotating colors')
        .addStringOption((opt) => opt.setName('embed_color').setDescription('Hex embed color (e.g. #5865F2)'))
        .addBooleanOption((opt) =>
          opt.setName('random_colors').setDescription('Rotate vibrant embed colors per confession'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('set_number')
        .setDescription('Set the starting number for the next confession (e.g. 1232)')
        .addIntegerOption((opt) =>
          opt
            .setName('number')
            .setDescription('Next confession number (continues upward from here)')
            .setMinValue(1)
            .setRequired(true),
        ),
    ),
].map((cmd) => cmd.toJSON());

function buildPublicConfessionEmbed(confession: Confession, footerText: string): EmbedBuilder {
  const colorNum = Number.parseInt(confession.embedColor.replace('#', ''), 16);
  const embed = new EmbedBuilder()
    .setColor(Number.isNaN(colorNum) ? 0x5865f2 : colorNum)
    .setTitle(`Anonymous Confession (#${confession.number})`)
    .setDescription(`"${confession.content}"`);

  if (footerText.trim()) {
    embed.setFooter({ text: footerText.trim() });
  }
  if (confession.imageUrl) {
    embed.setImage(confession.imageUrl);
  }
  return embed;
}

function buildConfessionActionRow(confessionId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('open_confess_modal')
      .setLabel('Submit Confession Anonymously')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('open_poll_modal')
      .setLabel('Create a Poll Anonymously')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`open_reply_modal:${confessionId}`)
      .setLabel('Reply to Confession Anonymously')
      .setStyle(ButtonStyle.Secondary),
  );
}

function buildPublicPollEmbed(poll: Poll): EmbedBuilder {
  const totalVotes = poll.options.reduce((sum, o) => sum + o.votes, 0);
  const lines = poll.options.map((opt, idx) => {
    const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
    const filled = Math.round(pct / 10);
    const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
    return `**${idx + 1}. ${opt.label}**\n${bar} \`${opt.votes} votes (${pct}%)\``;
  });

  const colorNum = poll.embedColor ? Number.parseInt(poll.embedColor.replace('#', ''), 16) : 0x5865f2;
  const embed = new EmbedBuilder()
    .setColor(Number.isNaN(colorNum) ? 0x5865f2 : colorNum)
    .setTitle(`Anonymous Poll (#${poll.number})`)
    .setDescription(`**${poll.question}**\n\n${lines.join('\n\n')}`)
    .setFooter({ text: `${totalVotes} total votes · Click a button below to vote anonymously` });

  if (poll.imageUrl) {
    embed.setImage(poll.imageUrl);
  }
  return embed;
}

function buildPollButtons(poll: Poll): ActionRowBuilder<ButtonBuilder> {
  const row = new ActionRowBuilder<ButtonBuilder>();
  poll.options.slice(0, 5).forEach((opt, idx) => {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`vote_poll:${poll.id}:${opt.id}`)
        .setLabel(`${idx + 1}. ${opt.label.slice(0, 70)}`)
        .setStyle(ButtonStyle.Secondary),
    );
  });
  return row;
}

function buildAdminAuditEmbed(confession: Confession): EmbedBuilder {
  const flagLine =
    confession.flaggedKeywords.length > 0
      ? `\n\n**Flagged Keywords:** ${confession.flaggedKeywords.join(', ')}`
      : '';
  return new EmbedBuilder()
    .setColor(confession.flaggedKeywords.length > 0 ? 0xd97706 : 0x0f172a)
    .setTitle(`Admin Audit Log · Confession #${confession.number}`)
    .setDescription(`"${confession.content.slice(0, 1200)}"${flagLine}`)
    .addFields(
      { name: 'Author Username', value: `@${confession.authorUsername}`, inline: true },
      { name: 'Author User ID', value: `\`${confession.authorId}\``, inline: true },
      { name: 'Target Channel', value: confession.channelName, inline: true },
      { name: 'Status', value: confession.status.toUpperCase(), inline: true },
      {
        name: 'Account Created',
        value: confession.authorAccountCreatedAt.slice(0, 10),
        inline: true,
      },
      { name: 'Server Joined', value: confession.authorJoinedAt.slice(0, 10), inline: true },
    )
    .setTimestamp(new Date(confession.createdAt));
}

export async function startDiscordBot(callbacks: DiscordBridgeCallbacks): Promise<DiscordBotHandle> {
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  const clientId = process.env.DISCORD_CLIENT_ID?.trim() || null;
  const guildId = process.env.DISCORD_GUILD_ID?.trim();

  const status: BotRuntimeStatus = {
    discordConnected: false,
    botTag: null,
    clientId,
    guildCount: 0,
    commandsRegistered: SLASH_COMMANDS.length,
    lastSyncAt: null,
    mode: 'simulator_and_api',
  };

  if (!token) {
    return {
      getStatus: () => ({ ...status }),
      publishConfessionToGuild: async () => undefined,
      markConfessionRemovedInGuild: async () => undefined,
      kickGuildMember: async () => ({
        executedInDiscord: false,
        note: 'Discord token not set; removed in simulator & local moderation state.',
      }),
      stop: async () => undefined,
    };
  }

  dns.setDefaultResultOrder('ipv4first');

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
    rest: { timeout: 20_000, retries: 2 },
  });

  const processedInteractions = new Set<string>();
  const channelLocks = new Map<string, Promise<unknown>>();

  async function withChannelLock<T>(channelKey: string, task: () => Promise<T>): Promise<T> {
    const prev = channelLocks.get(channelKey) || Promise.resolve();
    const next = prev.then(task, task);
    channelLocks.set(channelKey, next);
    try {
      return await next;
    } finally {
      if (channelLocks.get(channelKey) === next) {
        channelLocks.delete(channelKey);
      }
    }
  }

  async function safeRespond(
    interaction: {
      deferred: boolean;
      replied: boolean;
      reply: (opts: { content?: string; embeds?: EmbedBuilder[]; ephemeral?: boolean }) => Promise<unknown>;
      editReply: (opts: { content?: string; embeds?: EmbedBuilder[] }) => Promise<unknown>;
    },
    opts: { content?: string; embeds?: EmbedBuilder[]; ephemeral?: boolean },
  ) {
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ content: opts.content, embeds: opts.embeds });
      } else {
        await interaction.reply(opts);
      }
    } catch (err) {
      console.error('[VeilGuard] Safe interaction response error:', err);
    }
  }

  function findTextChannel(guild: Guild, channelName: string): TextChannel | undefined {
    const cleanName = channelName.replace(/^#/, '').toLowerCase();
    return guild.channels.cache.find(
      (c) => c.isTextBased() && !c.isThread() && c.name.toLowerCase() === cleanName,
    ) as TextChannel | undefined;
  }

  async function resolveGuildTextChannel(
    guild: Guild,
    discordChannelId?: string,
    channelName?: string,
  ): Promise<TextChannel | undefined> {
    if (discordChannelId) {
      const byId = await guild.channels.fetch(discordChannelId).catch(() => null);
      if (byId && byId.isTextBased() && !byId.isThread()) {
        return byId as TextChannel;
      }
    }
    if (channelName) {
      const cached = findTextChannel(guild, channelName);
      if (cached) return cached;
      await guild.channels.fetch().catch(() => undefined);
      return findTextChannel(guild, channelName);
    }
    return undefined;
  }

  function ensureSingleTargetConfigChannel(
    currentState: BotState,
    guild: Guild,
    explicitChannel: TextChannel | null | undefined,
    preferredInteractionChannelId: string | null | undefined,
    actorId: string,
    nowIso: string,
  ): { state: BotState; channelId: string; discordChannelId?: string } {
    if (explicitChannel) {
      const byDiscordId = currentState.settings.channels.find(
        (c) => c.id === `ch-${explicitChannel.id}` || c.name.toLowerCase() === `#${explicitChannel.name.toLowerCase()}`,
      );
      if (byDiscordId) {
        return { state: currentState, channelId: byDiscordId.id, discordChannelId: explicitChannel.id };
      }
      const added = updateSettings(
        currentState,
        {
          channels: [
            ...currentState.settings.channels,
            {
              id: `ch-${explicitChannel.id}`,
              name: `#${explicitChannel.name}`,
              topic: explicitChannel.topic || 'Discord confession channel',
              allowImages: true,
              allowReplies: true,
            },
          ],
        },
        actorId,
        nowIso,
      );
      return {
        state: added.state,
        channelId: `ch-${explicitChannel.id}`,
        discordChannelId: explicitChannel.id,
      };
    }

    if (preferredInteractionChannelId) {
      const discCh = guild.channels.cache.get(preferredInteractionChannelId);
      if (discCh && discCh.isTextBased() && !discCh.isThread()) {
        const modLogClean = currentState.settings.modLogChannelName.replace(/^#/, '').toLowerCase();
        if (discCh.name.toLowerCase() !== modLogClean) {
          const matched = currentState.settings.channels.find(
            (c) =>
              c.id === `ch-${discCh.id}` ||
              c.name.replace(/^#/, '').toLowerCase() === discCh.name.toLowerCase(),
          );
          if (matched) {
            return { state: currentState, channelId: matched.id, discordChannelId: discCh.id };
          }
          // If the user clicked the button inside a specific guild channel, bind strictly to that channel
          const added = updateSettings(
            currentState,
            {
              channels: [
                ...currentState.settings.channels,
                {
                  id: `ch-${discCh.id}`,
                  name: `#${discCh.name}`,
                  topic: 'Discord confession channel',
                  allowImages: true,
                  allowReplies: true,
                },
              ],
            },
            actorId,
            nowIso,
          );
          return {
            state: added.state,
            channelId: `ch-${discCh.id}`,
            discordChannelId: discCh.id,
          };
        }
      }
    }

    const defaultCfg = currentState.settings.channels[0];
    const resolvedDisc = findTextChannel(guild, defaultCfg.name);
    return {
      state: currentState,
      channelId: defaultCfg.id,
      discordChannelId: resolvedDisc?.id,
    };
  }

  async function clearPreviousButtons(
    channel: TextChannel,
    excludeMessageId: string,
    excludeConfessionId?: string,
  ) {
    try {
      // 1. Strip buttons from all recent confession / setup messages in this Discord channel
      const recent = await channel.messages.fetch({ limit: 30 }).catch(() => null);
      const editedIds = new Set<string>();
      if (recent) {
        for (const msg of recent.values()) {
          if (msg.id === excludeMessageId) continue;
          if (msg.author.id !== client.user?.id) continue;
          if (msg.components.length === 0) continue;
          const isPollMessage = msg.components.some(
            (row) =>
              'components' in row &&
              Array.isArray(row.components) &&
              row.components.some(
                (comp) =>
                  'customId' in comp &&
                  typeof comp.customId === 'string' &&
                  comp.customId.startsWith('vote_poll:'),
              ),
          );
          if (isPollMessage) continue;
          await msg.edit({ components: [] }).catch(() => undefined);
          editedIds.add(msg.id);
        }
      }

      // 2. Also strip any older confession message recorded in state for this same channel
      const state = callbacks.getState();
      const olderInChannel = state.confessions.filter(
        (c) =>
          c.id !== excludeConfessionId &&
          c.status === 'published' &&
          c.discordMessageId &&
          !editedIds.has(c.discordMessageId) &&
          (c.discordChannelId === channel.id ||
            c.channelName.toLowerCase() === `#${channel.name.toLowerCase()}`),
      );
      for (const prevConf of olderInChannel.slice(0, 5)) {
        if (!prevConf.discordMessageId) continue;
        const msg = await channel.messages.fetch(prevConf.discordMessageId).catch(() => null);
        if (msg && msg.components.length > 0) {
          await msg.edit({ components: [] }).catch(() => undefined);
        }
      }
    } catch {
      // ignore if previous messages cannot be edited
    }
  }

  async function sendAdminAuditLog(confession: Confession, guildOverride?: Guild | null) {
    try {
      const state = callbacks.getState();
      const guild = guildOverride || client.guilds.cache.first();
      if (!guild) return;
      const logChannel = await resolveGuildTextChannel(guild, undefined, state.settings.modLogChannelName);
      if (!logChannel) return;

      const row = new ActionRowBuilder<ButtonBuilder>();
      if (confession.status === 'pending') {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(`approve_confession:${confession.id}`)
            .setLabel('Approve & Publish')
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(`reject_confession:${confession.id}`)
            .setLabel('Reject')
            .setStyle(ButtonStyle.Secondary),
        );
      }
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`remove_author:${confession.id}`)
          .setLabel('Remove Member from Server')
          .setStyle(ButtonStyle.Danger),
      );
      await logChannel.send({ embeds: [buildAdminAuditEmbed(confession)], components: [row] });
    } catch (err) {
      console.error('[VeilGuard] Failed sending mod audit log embed:', err);
    }
  }

  async function postConfessionToDiscordChannel(
    confession: Confession,
    guildOverride?: Guild | null,
    explicitTargetChannel?: TextChannel | null,
  ): Promise<{ messageId?: string; channelId?: string }> {
    if (confession.discordMessageId) {
      return { messageId: confession.discordMessageId, channelId: confession.discordChannelId };
    }
    try {
      const state = callbacks.getState();
      const guild = guildOverride || client.guilds.cache.first();
      if (!guild) return {};
      const targetChannel =
        explicitTargetChannel ||
        (await resolveGuildTextChannel(guild, confession.discordChannelId, confession.channelName));
      if (!targetChannel) return {};

      return await withChannelLock(targetChannel.id, async () => {
        const sent = await targetChannel.send({
          embeds: [buildPublicConfessionEmbed(confession, state.settings.footerText)],
          components: [buildConfessionActionRow(confession.id)],
        });

        const latest = callbacks.getState();
        callbacks.setState({
          ...latest,
          confessions: latest.confessions.map((c) =>
            c.id === confession.id
              ? { ...c, discordMessageId: sent.id, discordChannelId: targetChannel.id }
              : c,
          ),
        });

        await clearPreviousButtons(targetChannel, sent.id, confession.id);
        return { messageId: sent.id, channelId: targetChannel.id };
      });
    } catch (err) {
      console.error('[VeilGuard] Failed posting public confession embed:', err);
      return {};
    }
  }

  async function postReplyToConfessionThread(
    targetConf: Confession,
    replyEmbed: EmbedBuilder,
    guild: Guild,
    interactionChannel?: TextChannel | null,
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const pubChannel =
        (await resolveGuildTextChannel(guild, targetConf.discordChannelId, targetConf.channelName)) ||
        interactionChannel ||
        undefined;
      if (!pubChannel) {
        return { ok: false, error: `Could not locate confession channel ${targetConf.channelName}.` };
      }

      let thread: ThreadChannel | null = null;

      // 1. Check saved thread ID
      if (targetConf.discordThreadId) {
        const fetched = await guild.channels.fetch(targetConf.discordThreadId).catch(() => null);
        if (fetched && fetched.isThread()) {
          thread = fetched as ThreadChannel;
        }
      }

      // 2. Check or create thread directly attached to the confession message
      if (!thread && targetConf.discordMessageId) {
        const existingByMsgId = await guild.channels.fetch(targetConf.discordMessageId).catch(() => null);
        if (existingByMsgId && existingByMsgId.isThread()) {
          thread = existingByMsgId as ThreadChannel;
        } else {
          const confMsg = await pubChannel.messages.fetch(targetConf.discordMessageId).catch(() => null);
          if (confMsg) {
            if (confMsg.thread) {
              thread = confMsg.thread;
            } else {
              try {
                thread = await confMsg.startThread({
                  name: `Confession #${targetConf.number}`,
                  autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
                  reason: `Anonymous replies thread for Confession #${targetConf.number}`,
                });
              } catch {
                // If thread already existed (e.g. race condition), fetch by message ID
                const raceFetched = await guild.channels.fetch(confMsg.id).catch(() => null);
                if (raceFetched && raceFetched.isThread()) {
                  thread = raceFetched as ThreadChannel;
                }
              }
            }
          }
        }
      }

      // 3. Fallback if replying to a seeded/legacy confession with no live Discord message
      if (!thread) {
        thread = await pubChannel.threads.create({
          name: `Confession #${targetConf.number}`,
          autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
          reason: `Anonymous replies thread for Confession #${targetConf.number}`,
        });
      }

      if (thread.archived) {
        await thread.setArchived(false).catch(() => undefined);
      }

      const latest = callbacks.getState();
      callbacks.setState({
        ...latest,
        confessions: latest.confessions.map((c) =>
          c.id === targetConf.id
            ? {
                ...c,
                discordThreadId: thread!.id,
                discordChannelId: c.discordChannelId || pubChannel.id,
              }
            : c,
        ),
      });

      await thread.send({ embeds: [replyEmbed] });
      return { ok: true };
    } catch (err) {
      console.error('[VeilGuard] Failed posting reply to confession thread:', err);
      return {
        ok: false,
        error:
          err instanceof Error
            ? `Could not post thread reply: ${err.message}`
            : 'Check bot permissions: Create Public Threads & Send Messages in Threads.',
      };
    }
  }

  const DEFERRED_SLASH_COMMANDS = new Set(['setup', 'confess', 'reply', 'poll', 'remove_member']);

  async function handleSlashCommand(interaction: ChatInputCommandInteraction) {
    if (DEFERRED_SLASH_COMMANDS.has(interaction.commandName) && !interaction.deferred && !interaction.replied) {
      await interaction.deferReply({ ephemeral: true });
    }

    const nowIso = new Date().toISOString();
    let currentState = callbacks.getState();
    const rawJoinedAt =
      interaction.member && 'joinedAt' in interaction.member ? interaction.member.joinedAt : null;
    const joinedAtIso = rawJoinedAt instanceof Date ? rawJoinedAt.toISOString() : nowIso;

    const memberInfo = findOrRegisterMember(
      currentState,
      {
        id: interaction.user.id,
        username: interaction.user.username,
        displayName: interaction.user.displayName || interaction.user.username,
        avatarUrl: interaction.user.displayAvatarURL(),
        accountCreatedAt: interaction.user.createdAt.toISOString(),
        joinedAt: joinedAtIso,
      },
      nowIso,
    );
    currentState = memberInfo.state;

    switch (interaction.commandName) {
      case 'setup': {
        if (!interaction.guild) {
          await safeRespond(interaction, { content: 'Run `/setup` inside a Discord server.', ephemeral: true });
          return;
        }
        try {
          const pickedConf = interaction.options.getChannel('confessions_channel') as TextChannel | null;
          const pickedAudit = interaction.options.getChannel('audit_log_channel') as TextChannel | null;

          let confChannel = pickedConf || findTextChannel(interaction.guild, 'confessions');
          if (!confChannel) {
            confChannel = await interaction.guild.channels.create({
              name: 'confessions',
              type: ChannelType.GuildText,
              topic: 'Anonymous community confessions. Moderated 24/7 by server staff.',
            });
          }

          let auditChannel = pickedAudit || findTextChannel(interaction.guild, 'mod-audit-logs');
          if (!auditChannel) {
            const overwrites = [
              {
                id: interaction.guild.roles.everyone.id,
                deny: [PermissionFlagsBits.ViewChannel],
              },
              ...(client.user?.id
                ? [
                    {
                      id: client.user.id,
                      allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.EmbedLinks,
                        PermissionFlagsBits.ReadMessageHistory,
                      ],
                    },
                  ]
                : []),
            ];
            auditChannel = await interaction.guild.channels.create({
              name: 'mod-audit-logs',
              type: ChannelType.GuildText,
              topic: 'Private staff confession audit trail showing unmasked authors.',
              permissionOverwrites: overwrites,
            });
          }

          const updatedChannels = currentState.settings.channels.some(
            (c) => c.name.toLowerCase() === `#${confChannel!.name.toLowerCase()}`,
          )
            ? currentState.settings.channels
            : [
                {
                  id: `ch-${confChannel.id}`,
                  name: `#${confChannel.name}`,
                  topic: confChannel.topic || 'Anonymous community confessions.',
                  allowImages: true,
                  allowReplies: true,
                },
                ...currentState.settings.channels,
              ];

          const res = updateSettings(
            currentState,
            {
              guildId: interaction.guild.id,
              guildName: interaction.guild.name,
              channels: updatedChannels,
              modLogChannelName: `#${auditChannel.name}`,
            },
            interaction.user.id,
            nowIso,
          );
          callbacks.setState(res.state);

          await safeRespond(interaction, {
            content: `Setup saved quietly! Public confessions will post in <#${confChannel.id}> and unmasked author audit logs will stream to <#${auditChannel.id}>.`,
            ephemeral: true,
          });
        } catch (err) {
          await safeRespond(interaction, {
            content: `Setup failed: ${err instanceof Error ? err.message : 'Check bot permissions (Manage Channels).' }`,
            ephemeral: true,
          });
        }
        return;
      }

      case 'confess': {
        if (!interaction.guild) {
          await safeRespond(interaction, { content: 'Run `/confess` inside a Discord server.', ephemeral: true });
          return;
        }
        const message = interaction.options.getString('message', true);
        const channelOpt = interaction.options.getChannel('channel') as TextChannel | null;
        const attachment = interaction.options.getAttachment('image');
        const customColor = interaction.options.getString('color') || undefined;

        const modLogClean = currentState.settings.modLogChannelName.replace(/^#/, '').toLowerCase();
        const currDiscCh =
          interaction.channel && interaction.channel.isTextBased() && !interaction.channel.isDMBased()
            ? (interaction.channel as TextChannel)
            : null;
        const currMatchesConfigured =
          currDiscCh &&
          currDiscCh.name.toLowerCase() !== modLogClean &&
          currentState.settings.channels.some(
            (c) =>
              c.id === `ch-${currDiscCh.id}` ||
              c.name.replace(/^#/, '').toLowerCase() === currDiscCh.name.toLowerCase(),
          );

        const targetCfg = ensureSingleTargetConfigChannel(
          currentState,
          interaction.guild,
          channelOpt,
          currMatchesConfigured ? currDiscCh!.id : null,
          interaction.user.id,
          nowIso,
        );
        currentState = targetCfg.state;

        const res = submitConfession(
          currentState,
          {
            authorId: interaction.user.id,
            channelId: targetCfg.channelId,
            content: message,
            imageUrl: attachment?.url,
            customColor,
            discordChannelId: targetCfg.discordChannelId,
            source: 'discord',
          },
          nowIso,
        );
        callbacks.setState(res.state);
        if (!res.ok || !res.data) {
          await safeRespond(interaction, { content: res.error || 'Could not submit confession.', ephemeral: true });
          return;
        }

        await sendAdminAuditLog(res.data, interaction.guild);
        if (res.data.status === 'published') {
          const explicitChannel =
            channelOpt ||
            (targetCfg.discordChannelId
              ? await resolveGuildTextChannel(interaction.guild, targetCfg.discordChannelId, res.data.channelName)
              : undefined);
          await postConfessionToDiscordChannel(res.data, interaction.guild, explicitChannel || null);
          await safeRespond(interaction, {
            content: `Your confession has been added to ${res.data.channelName}!`,
            ephemeral: true,
          });
        } else {
          await safeRespond(interaction, {
            content: `Confession #${res.data.number} has been queued for staff review.`,
            ephemeral: true,
          });
        }
        return;
      }

      case 'reply': {
        if (!interaction.guild) {
          await safeRespond(interaction, { content: 'Run `/reply` inside a Discord server.', ephemeral: true });
          return;
        }
        const confNum = interaction.options.getInteger('confession_id', true);
        const message = interaction.options.getString('message', true);
        const customColor = interaction.options.getString('color') || undefined;
        const targetConf = currentState.confessions.find((c) => c.number === confNum);
        if (!targetConf) {
          await safeRespond(interaction, { content: `Confession #${confNum} was not found.`, ephemeral: true });
          return;
        }
        const res = submitReply(
          currentState,
          {
            confessionId: targetConf.id,
            authorId: interaction.user.id,
            content: message,
            customColor,
            delivery: 'public',
            source: 'discord',
          },
          nowIso,
        );
        callbacks.setState(res.state);
        if (!res.ok || !res.data) {
          await safeRespond(interaction, { content: res.error || 'Unable to post reply.', ephemeral: true });
          return;
        }

        const col = res.data.embedColor
          ? Number.parseInt(res.data.embedColor.replace('#', ''), 16)
          : 0x5865f2;
        const replyEmbed = new EmbedBuilder()
          .setColor(Number.isNaN(col) ? 0x5865f2 : col)
          .setTitle(`Anonymous Reply to #${confNum}`)
          .setDescription(`"${message}"`);

        const fallbackChannel =
          interaction.channel && interaction.channel.isTextBased() && !interaction.channel.isDMBased() && !interaction.channel.isThread()
            ? (interaction.channel as TextChannel)
            : null;
        const threadResult = await postReplyToConfessionThread(
          targetConf,
          replyEmbed,
          interaction.guild,
          fallbackChannel,
        );

        const logChannel = await resolveGuildTextChannel(
          interaction.guild,
          undefined,
          res.state.settings.modLogChannelName,
        );
        if (logChannel) {
          await logChannel
            .send({
              embeds: [
                new EmbedBuilder()
                  .setColor(0x0f172a)
                  .setTitle(`Admin Audit · Thread Reply to Confession #${confNum}`)
                  .setDescription(`"${message}"`)
                  .addFields(
                    { name: 'Author', value: `@${interaction.user.username}`, inline: true },
                    { name: 'Author ID', value: `\`${interaction.user.id}\``, inline: true },
                  )
                  .setTimestamp(new Date(nowIso)),
              ],
            })
            .catch(() => undefined);
        }

        await safeRespond(interaction, {
          content: threadResult.ok
            ? `Reply posted inside Confession #${confNum}'s thread!`
            : threadResult.error || 'Reply logged, but thread could not be posted in Discord.',
          ephemeral: true,
        });
        return;
      }

      case 'poll': {
        const question = interaction.options.getString('question', true);
        const customColor = interaction.options.getString('color') || undefined;
        const options = [
          interaction.options.getString('option1') || '',
          interaction.options.getString('option2') || '',
          interaction.options.getString('option3') || '',
          interaction.options.getString('option4') || '',
        ].filter(Boolean);
        const targetCfg = interaction.guild
          ? ensureSingleTargetConfigChannel(
              currentState,
              interaction.guild,
              null,
              interaction.channelId,
              interaction.user.id,
              nowIso,
            )
          : { state: currentState, channelId: currentState.settings.channels[0].id, discordChannelId: undefined };
        currentState = targetCfg.state;
        const res = createPoll(
          currentState,
          {
            channelId: targetCfg.channelId,
            question,
            options,
            customColor,
            authorId: interaction.user.id,
            source: 'discord',
          },
          nowIso,
        );
        callbacks.setState(res.state);
        if (res.ok && res.data && interaction.guild) {
          const targetChannel = await resolveGuildTextChannel(
            interaction.guild,
            targetCfg.discordChannelId,
            res.data.channelName,
          );
          if (targetChannel) {
            await targetChannel.send({
              embeds: [buildPublicPollEmbed(res.data)],
              components: [buildPollButtons(res.data)],
            });
          }
        }
        await safeRespond(interaction, {
          content: res.ok ? `Anonymous Poll #${res.data?.number} created.` : res.error || 'Poll failed.',
          ephemeral: true,
        });
        return;
      }

      case 'report': {
        const confNum = interaction.options.getInteger('confession_id', true);
        const reason = interaction.options.getString('reason', true);
        const targetConf = currentState.confessions.find((c) => c.number === confNum);
        if (!targetConf) {
          await interaction.reply({ content: `Confession #${confNum} was not found.`, ephemeral: true });
          return;
        }
        const res = fileReport(
          currentState,
          { confessionId: targetConf.id, reporterId: interaction.user.id, reason },
          nowIso,
        );
        callbacks.setState(res.state);
        if (res.ok && interaction.guild) {
          const logChannel = await resolveGuildTextChannel(
            interaction.guild,
            undefined,
            res.state.settings.modLogChannelName,
          );
          if (logChannel) {
            const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
              new ButtonBuilder()
                .setCustomId(`remove_author:${targetConf.id}`)
                .setLabel('Remove Member from Server')
                .setStyle(ButtonStyle.Danger),
            );
            await logChannel.send({
              embeds: [
                new EmbedBuilder()
                  .setColor(0xdc2626)
                  .setTitle(`Member Report · Confession #${confNum}`)
                  .setDescription(`**Reason:** ${reason}\n\n**Confession:** "${targetConf.content}"`)
                  .addFields(
                    { name: 'Unmasked Author', value: `@${targetConf.authorUsername}`, inline: true },
                    { name: 'Author ID', value: `\`${targetConf.authorId}\``, inline: true },
                    { name: 'Reported By', value: `@${interaction.user.username}`, inline: true },
                  )
                  .setTimestamp(new Date(nowIso)),
              ],
              components: [row],
            });
          }
        }
        await interaction.reply({
          content: res.ok ? `Report filed for Confession #${confNum}. Moderators have been notified.` : res.error!,
          ephemeral: true,
        });
        return;
      }

      case 'premium': {
        await interaction.reply({
          embeds: [
            new EmbedBuilder()
              .setColor(0x5865f2)
              .setTitle('All Confessions Features Unlocked — 100% Free')
              .setDescription(
                'Unlike paid bots, **every premium feature is completely free here**:\n• Unlimited confession channels\n• Custom & rotating embed colors\n• Logged review mode (`/config review`)\n• Custom starting confession number (`/config set_number`)\n• Full unmasked admin author logs (`/audit` & `#mod-audit-logs`)\n• Instant inappropriate member removal (`/remove_member`)',
              ),
          ],
          ephemeral: true,
        });
        return;
      }

      case 'checklogs': {
        await interaction.reply({
          content: 'Transparency Notice: Public channels keep confessions anonymous to members.',
          ephemeral: true,
        });
        return;
      }

      case 'audit': {
        const confNum = interaction.options.getInteger('confession_id', true);
        const targetConf = currentState.confessions.find((c) => c.number === confNum);
        if (!targetConf) {
          await interaction.reply({ content: `Confession #${confNum} not found.`, ephemeral: true });
          return;
        }
        await interaction.reply({ embeds: [buildAdminAuditEmbed(targetConf)], ephemeral: true });
        return;
      }

      case 'confessban': {
        const targetUser = interaction.options.getUser('member', true);
        const reason = interaction.options.getString('reason') || 'Banned via /confessban';
        const ensured = findOrRegisterMember(
          currentState,
          { id: targetUser.id, username: targetUser.username, displayName: targetUser.displayName },
          nowIso,
        );
        const res = banMemberFromConfessions(
          ensured.state,
          { targetUserId: targetUser.id, adminId: interaction.user.id, reason },
          nowIso,
        );
        callbacks.setState(res.state);
        await interaction.reply({
          content: res.ok ? `Banned @${targetUser.username} from confessions.` : res.error!,
          ephemeral: true,
        });
        return;
      }

      case 'confessunban': {
        const targetUser = interaction.options.getUser('member', true);
        const res = unbanMemberFromConfessions(
          currentState,
          { targetUserId: targetUser.id, adminId: interaction.user.id },
          nowIso,
        );
        callbacks.setState(res.state);
        await interaction.reply({
          content: res.ok ? `Restored confession permissions for @${targetUser.username}.` : res.error!,
          ephemeral: true,
        });
        return;
      }

      case 'remove_member': {
        const confNum = interaction.options.getInteger('confession_id', true);
        const reason = interaction.options.getString('reason') || `Removed over Confession #${confNum}`;
        const targetConf = currentState.confessions.find((c) => c.number === confNum);
        if (!targetConf) {
          await safeRespond(interaction, { content: `Confession #${confNum} not found.`, ephemeral: true });
          return;
        }
        const res = removeMemberFromServer(
          currentState,
          { targetUserId: targetConf.authorId, adminId: interaction.user.id, reason },
          nowIso,
        );
        callbacks.setState(res.state);
        if (interaction.guild) {
          try {
            const guildMember = await interaction.guild.members.fetch(targetConf.authorId);
            await guildMember.kick(reason);
          } catch (err) {
            console.warn('[VeilGuard] Guild kick skipped/failed:', err);
          }
        }
        await safeRespond(interaction, {
          content: res.ok
            ? `Author @${targetConf.authorUsername} (${targetConf.authorId}) has been removed from the server.`
            : res.error!,
          ephemeral: true,
        });
        return;
      }

      case 'config': {
        const sub = interaction.options.getSubcommand();
        if (sub === 'review') {
          const enabled = interaction.options.getBoolean('enabled', true);
          const res = updateSettings(currentState, { reviewMode: enabled }, interaction.user.id, nowIso);
          callbacks.setState(res.state);
          await interaction.reply({
            content: `Logged Review Mode ${enabled ? 'enabled' : 'disabled'}.`,
            ephemeral: true,
          });
          return;
        }
        if (sub === 'appearance') {
          const embedColor = interaction.options.getString('embed_color');
          const randomColors = interaction.options.getBoolean('random_colors');
          const res = updateSettings(
            currentState,
            {
              ...(embedColor ? { embedColor, randomEmbedColors: false } : {}),
              ...(randomColors !== null ? { randomEmbedColors: randomColors } : {}),
            },
            interaction.user.id,
            nowIso,
          );
          callbacks.setState(res.state);
          await interaction.reply({
            content: `Updated embed appearance settings.`,
            ephemeral: true,
          });
          return;
        }
        if (sub === 'set_number') {
          const nextNum = interaction.options.getInteger('number', true);
          const res = setNextConfessionNumber(currentState, nextNum, interaction.user.id, nowIso);
          callbacks.setState(res.state);
          await interaction.reply({
            content: res.ok
              ? `Next confession number set to **#${nextNum}**. Subsequent confessions will continue upward (#${nextNum}, #${nextNum + 1}, ...).`
              : res.error || 'Could not update starting confession number.',
            ephemeral: true,
          });
          return;
        }
      }
    }
  }

  client.on('interactionCreate', async (interaction) => {
    if (processedInteractions.has(interaction.id)) {
      return;
    }
    processedInteractions.add(interaction.id);
    if (processedInteractions.size > 500) {
      const oldest = processedInteractions.values().next().value;
      if (oldest) processedInteractions.delete(oldest);
    }

    try {
      if (interaction.isChatInputCommand()) {
        await handleSlashCommand(interaction);
        return;
      }
      if (interaction.isButton()) {
        if (interaction.customId === 'open_confess_modal') {
          const channelSuffix = interaction.channelId ? `:${interaction.channelId}` : '';
          const modal = new ModalBuilder()
            .setCustomId(`submit_confess_modal${channelSuffix}`)
            .setTitle('Submit a Confession')
            .addLabelComponents(
              new LabelBuilder()
                .setLabel('Confession Content')
                .setTextInputComponent(
                  new TextInputBuilder()
                    .setCustomId('confession_body')
                    .setStyle(TextInputStyle.Paragraph)
                    .setRequired(true)
                    .setMaxLength(1800),
                ),
              new LabelBuilder()
                .setLabel('Attachment (optional)')
                .setFileUploadComponent(
                  new FileUploadBuilder()
                    .setCustomId('confession_attachment')
                    .setRequired(false)
                    .setMaxValues(1)
                    .setFileTypes('image'),
                ),
              new LabelBuilder()
                .setLabel('Custom Color (Free)')
                .setTextInputComponent(
                  new TextInputBuilder()
                    .setCustomId('confession_color')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
                    .setPlaceholder('Ex: ff0000, #ff0000, or red'),
                ),
            );
          await interaction.showModal(modal);
          return;
        }
        if (interaction.customId === 'open_poll_modal') {
          const channelSuffix = interaction.channelId ? `:${interaction.channelId}` : '';
          const modal = new ModalBuilder()
            .setCustomId(`submit_poll_modal${channelSuffix}`)
            .setTitle('Create a Poll')
            .addLabelComponents(
              new LabelBuilder()
                .setLabel('Question')
                .setTextInputComponent(
                  new TextInputBuilder()
                    .setCustomId('poll_question')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true),
                ),
              new LabelBuilder()
                .setLabel('Options (optional — blank for Yes / No)')
                .setTextInputComponent(
                  new TextInputBuilder()
                    .setCustomId('poll_options')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
                    .setPlaceholder('Yes, No (or comma-separated choices)'),
                ),
              new LabelBuilder()
                .setLabel('Attachment (optional)')
                .setFileUploadComponent(
                  new FileUploadBuilder()
                    .setCustomId('poll_attachment')
                    .setRequired(false)
                    .setMaxValues(1)
                    .setFileTypes('image'),
                ),
              new LabelBuilder()
                .setLabel('Custom Color (Free)')
                .setTextInputComponent(
                  new TextInputBuilder()
                    .setCustomId('poll_color')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
                    .setPlaceholder('Ex: ff0000, #ff0000, or red'),
                ),
            );
          await interaction.showModal(modal);
          return;
        }
        if (interaction.customId.startsWith('open_reply_modal:')) {
          const confId = interaction.customId.split(':')[1];
          const currentState = callbacks.getState();
          const linkedConf =
            currentState.confessions.find((c) => c.id === confId) ||
            (confId === 'starter'
              ? currentState.confessions.find(
                  (c) =>
                    c.status === 'published' &&
                    (c.discordChannelId === interaction.channelId ||
                      c.channelId === `ch-${interaction.channelId}`),
                ) || currentState.confessions.find((c) => c.status === 'published')
              : undefined);
          const modalTitle = linkedConf
            ? `Reply to Confession #${linkedConf.number}`
            : 'Reply to Confession';
          const resolvedModalConfId = linkedConf ? linkedConf.id : confId;

          const modal = new ModalBuilder()
            .setCustomId(`submit_reply_modal:${resolvedModalConfId}`)
            .setTitle(modalTitle)
            .addLabelComponents(
              new LabelBuilder()
                .setLabel('Reply')
                .setTextInputComponent(
                  new TextInputBuilder()
                    .setCustomId('reply_body')
                    .setStyle(TextInputStyle.Paragraph)
                    .setRequired(true)
                    .setMaxLength(1500),
                ),
              new LabelBuilder()
                .setLabel('Attachment (optional)')
                .setFileUploadComponent(
                  new FileUploadBuilder()
                    .setCustomId('reply_attachment')
                    .setRequired(false)
                    .setMaxValues(1)
                    .setFileTypes('image'),
                ),
              new LabelBuilder()
                .setLabel('Custom Color (Free)')
                .setTextInputComponent(
                  new TextInputBuilder()
                    .setCustomId('reply_color')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
                    .setPlaceholder('Ex: ff0000, #ff0000, or red'),
                ),
            );
          await interaction.showModal(modal);
          return;
        }
        if (interaction.customId.startsWith('approve_confession:')) {
          await interaction.deferReply({ ephemeral: true });
          const confId = interaction.customId.split(':')[1];
          const res = reviewConfession(callbacks.getState(), {
            confessionId: confId,
            decision: 'approve',
            adminId: interaction.user.id,
          });
          callbacks.setState(res.state);
          if (res.ok && res.data) {
            await postConfessionToDiscordChannel(res.data, interaction.guild);
            await safeRespond(interaction, {
              content: `Approved & published Confession #${res.data.number}.`,
              ephemeral: true,
            });
          } else {
            await safeRespond(interaction, { content: res.error || 'Could not approve.', ephemeral: true });
          }
          return;
        }
        if (interaction.customId.startsWith('reject_confession:')) {
          const confId = interaction.customId.split(':')[1];
          const res = reviewConfession(callbacks.getState(), {
            confessionId: confId,
            decision: 'reject',
            adminId: interaction.user.id,
          });
          callbacks.setState(res.state);
          await interaction.reply({
            content: res.ok ? `Rejected Confession #${res.data?.number}.` : res.error || 'Failed.',
            ephemeral: true,
          });
          return;
        }
        if (interaction.customId.startsWith('remove_author:')) {
          await interaction.deferReply({ ephemeral: true });
          const confId = interaction.customId.split(':')[1];
          const currentState = callbacks.getState();
          const targetConf = currentState.confessions.find((c) => c.id === confId);
          if (!targetConf) {
            await safeRespond(interaction, { content: 'Confession record not found.', ephemeral: true });
            return;
          }
          const res = reviewConfession(currentState, {
            confessionId: confId,
            decision: 'reject_remove',
            adminId: interaction.user.id,
            note: 'Removed via audit log button',
          });
          callbacks.setState(res.state);
          if (interaction.guild) {
            try {
              const gm = await interaction.guild.members.fetch(targetConf.authorId);
              await gm.kick(`Removed over Confession #${targetConf.number}`);
            } catch {
              // ignore if already left
            }
          }
          await safeRespond(interaction, {
            content: `Removed @${targetConf.authorUsername} (${targetConf.authorId}) from the server.`,
            ephemeral: true,
          });
          return;
        }
        if (interaction.customId.startsWith('vote_poll:')) {
          const [, pollId, optionId] = interaction.customId.split(':');
          const nowIso = new Date().toISOString();
          let currentState = callbacks.getState();
          currentState = findOrRegisterMember(
            currentState,
            { id: interaction.user.id, username: interaction.user.username, displayName: interaction.user.displayName },
            nowIso,
          ).state;
          const res = votePoll(currentState, { pollId, userId: interaction.user.id, optionId });
          callbacks.setState(res.state);
          if (res.ok && res.data) {
            await interaction.update({
              embeds: [buildPublicPollEmbed(res.data)],
              components: [buildPollButtons(res.data)],
            });
          } else {
            await interaction.reply({
              content: res.error || 'Unable to vote.',
              ephemeral: true,
            });
          }
          return;
        }
      }
      if (interaction.isModalSubmit()) {
        if (!interaction.deferred && !interaction.replied) {
          await interaction.deferReply({ ephemeral: true });
        }
        const nowIso = new Date().toISOString();
        let currentState = callbacks.getState();
        currentState = findOrRegisterMember(
          currentState,
          { id: interaction.user.id, username: interaction.user.username, displayName: interaction.user.displayName },
          nowIso,
        ).state;
        if (interaction.customId === 'submit_confess_modal' || interaction.customId.startsWith('submit_confess_modal:')) {
          const modalChannelId = interaction.customId.includes(':')
            ? interaction.customId.split(':')[1]
            : interaction.channelId;
          const body = interaction.fields.getTextInputValue('confession_body');
          let customColor: string | undefined;
          let uploadedUrl: string | undefined;
          try {
            customColor = interaction.fields.getTextInputValue('confession_color') || undefined;
          } catch {
            customColor = undefined;
          }
          try {
            const uploaded = interaction.fields.getUploadedFiles('confession_attachment', false);
            uploadedUrl = uploaded?.first()?.url;
          } catch {
            uploadedUrl = undefined;
          }

          const targetCfg = interaction.guild
            ? ensureSingleTargetConfigChannel(
                currentState,
                interaction.guild,
                null,
                modalChannelId,
                interaction.user.id,
                nowIso,
              )
            : { state: currentState, channelId: currentState.settings.channels[0].id, discordChannelId: undefined };
          currentState = targetCfg.state;

          const res = submitConfession(currentState, {
            authorId: interaction.user.id,
            channelId: targetCfg.channelId,
            content: body,
            imageUrl: uploadedUrl,
            customColor,
            discordChannelId: targetCfg.discordChannelId,
            source: 'discord',
          });
          callbacks.setState(res.state);
          if (res.ok && res.data) {
            await sendAdminAuditLog(res.data, interaction.guild);
            if (res.data.status === 'published' && interaction.guild) {
              const targetDiscCh = await resolveGuildTextChannel(
                interaction.guild,
                targetCfg.discordChannelId,
                res.data.channelName,
              );
              await postConfessionToDiscordChannel(res.data, interaction.guild, targetDiscCh || null);
            }
            await safeRespond(interaction, {
              content:
                res.data.status === 'published'
                  ? `Your confession has been added to ${res.data.channelName}!`
                  : `Confession #${res.data.number} has been queued for staff review.`,
              ephemeral: true,
            });
          } else {
            await safeRespond(interaction, { content: res.error || 'Submission rejected.', ephemeral: true });
          }
          return;
        }
        if (interaction.customId === 'submit_poll_modal' || interaction.customId.startsWith('submit_poll_modal:')) {
          const modalChannelId = interaction.customId.includes(':')
            ? interaction.customId.split(':')[1]
            : interaction.channelId;
          const question = interaction.fields.getTextInputValue('poll_question');
          let rawOptions = '';
          let customColor: string | undefined;
          let uploadedUrl: string | undefined;
          try {
            rawOptions = interaction.fields.getTextInputValue('poll_options') || '';
          } catch {
            rawOptions = '';
          }
          try {
            customColor = interaction.fields.getTextInputValue('poll_color') || undefined;
          } catch {
            customColor = undefined;
          }
          try {
            const uploaded = interaction.fields.getUploadedFiles('poll_attachment', false);
            uploadedUrl = uploaded?.first()?.url;
          } catch {
            uploadedUrl = undefined;
          }
          const options = rawOptions
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          const targetCfg = interaction.guild
            ? ensureSingleTargetConfigChannel(
                currentState,
                interaction.guild,
                null,
                modalChannelId,
                interaction.user.id,
                nowIso,
              )
            : { state: currentState, channelId: currentState.settings.channels[0].id, discordChannelId: undefined };
          currentState = targetCfg.state;

          const res = createPoll(
            currentState,
            {
              channelId: targetCfg.channelId,
              question,
              options,
              imageUrl: uploadedUrl,
              customColor,
              authorId: interaction.user.id,
              source: 'discord',
            },
            nowIso,
          );
          callbacks.setState(res.state);
          if (res.ok && res.data && interaction.guild) {
            const targetChannel = await resolveGuildTextChannel(
              interaction.guild,
              targetCfg.discordChannelId,
              res.data.channelName,
            );
            if (targetChannel) {
              await targetChannel.send({
                embeds: [buildPublicPollEmbed(res.data)],
                components: [buildPollButtons(res.data)],
              });
            }
          }
          await safeRespond(interaction, {
            content: res.ok ? `Anonymous Poll #${res.data?.number} posted!` : res.error || 'Poll failed.',
            ephemeral: true,
          });
          return;
        }
        if (interaction.customId.startsWith('submit_reply_modal:')) {
          const defaultConfId = interaction.customId.split(':')[1];
          const body = interaction.fields.getTextInputValue('reply_body');
          let customColor: string | undefined;
          let uploadedUrl: string | undefined;
          try {
            customColor = interaction.fields.getTextInputValue('reply_color') || undefined;
          } catch {
            customColor = undefined;
          }
          try {
            const uploaded = interaction.fields.getUploadedFiles('reply_attachment', false);
            uploadedUrl = uploaded?.first()?.url;
          } catch {
            uploadedUrl = undefined;
          }

          let resolvedConfId = defaultConfId;
          if (resolvedConfId === 'starter') {
            const latestInChannel =
              currentState.confessions.find(
                (c) =>
                  c.status === 'published' &&
                  (c.discordChannelId === interaction.channelId ||
                    c.channelId === `ch-${interaction.channelId}`),
              ) || currentState.confessions.find((c) => c.status === 'published');
            if (latestInChannel) {
              resolvedConfId = latestInChannel.id;
            }
          }

          const res = submitReply(currentState, {
            confessionId: resolvedConfId,
            authorId: interaction.user.id,
            content: body,
            imageUrl: uploadedUrl,
            customColor,
            delivery: 'public',
            source: 'discord',
          });
          callbacks.setState(res.state);
          if (!res.ok || !res.data) {
            await safeRespond(interaction, { content: res.error || 'Reply failed.', ephemeral: true });
            return;
          }

          let threadStatusNote = 'Reply sent to confession thread!';
          if (interaction.guild) {
            const targetConf = res.state.confessions.find((c) => c.id === resolvedConfId);
            if (targetConf) {
              const col = res.data.embedColor
                ? Number.parseInt(res.data.embedColor.replace('#', ''), 16)
                : 0x5865f2;
              const replyEmbed = new EmbedBuilder()
                .setColor(Number.isNaN(col) ? 0x5865f2 : col)
                .setTitle(`Anonymous Reply to #${targetConf.number}`)
                .setDescription(`"${body}"`);
              if (res.data.imageUrl) {
                replyEmbed.setImage(res.data.imageUrl);
              }

              const fallbackChannel =
                interaction.channel &&
                interaction.channel.isTextBased() &&
                !interaction.channel.isDMBased() &&
                !interaction.channel.isThread()
                  ? (interaction.channel as TextChannel)
                  : null;
              const threadRes = await postReplyToConfessionThread(
                targetConf,
                replyEmbed,
                interaction.guild,
                fallbackChannel,
              );
              if (threadRes.ok) {
                threadStatusNote = `Reply posted inside Confession #${targetConf.number}'s thread!`;
              } else {
                threadStatusNote = threadRes.error || 'Reply logged, but could not post in Discord thread.';
              }

              const logChannel = await resolveGuildTextChannel(
                interaction.guild,
                undefined,
                res.state.settings.modLogChannelName,
              );
              if (logChannel) {
                await logChannel
                  .send({
                    embeds: [
                      new EmbedBuilder()
                        .setColor(0x0f172a)
                        .setTitle(`Admin Audit · Thread Reply to Confession #${targetConf.number}`)
                        .setDescription(`"${body}"`)
                        .addFields(
                          { name: 'Author', value: `@${interaction.user.username}`, inline: true },
                          { name: 'Author ID', value: `\`${interaction.user.id}\``, inline: true },
                        )
                        .setTimestamp(new Date(nowIso)),
                    ],
                  })
                  .catch(() => undefined);
              }
            }
          }
          await safeRespond(interaction, {
            content: threadStatusNote,
            ephemeral: true,
          });
        }
      }
    } catch (err) {
      console.error('[VeilGuard] Discord interaction error:', err);
      if (interaction.isRepliable()) {
        await safeRespond(interaction, {
          content: 'Something went wrong while processing that request. Please try again.',
          ephemeral: true,
        });
      }
    }
  });

  let disconnectedSinceMs: number | null = Date.now();
  let lastReconnectAttemptMs = 0;
  let loginInProgress = false;
  let commandsSynced = false;

  client.on('error', (err) => {
    console.error('[VeilGuard] Discord client error:', err);
  });

  client.on('warn', (msg) => {
    console.warn('[VeilGuard] Discord client warn:', msg);
  });

  client.on('debug', (msg) => {
    if (!client.isReady() || /429|close|destroy|resume|reconnect|invalid|session|heartbeat/i.test(msg)) {
      console.log('[VeilGuard][Debug]', msg);
    }
  });

  client.rest.on('rateLimited', (info) => {
    console.warn(`[VeilGuard] Discord REST rate-limited: ${info.route} (${info.timeToReset}ms)`);
  });

  client.on('shardError', (err, shardId) => {
    console.error(`[VeilGuard] Discord shard ${shardId} error:`, err);
  });

  client.on('shardDisconnect', (event, shardId) => {
    status.discordConnected = false;
    if (disconnectedSinceMs === null) {
      disconnectedSinceMs = Date.now();
    }
    console.warn(`[VeilGuard] Discord shard ${shardId} disconnected (code ${event.code}).`);
  });

  client.on('shardReconnecting', (shardId) => {
    status.discordConnected = false;
    if (disconnectedSinceMs === null) {
      disconnectedSinceMs = Date.now();
    }
    console.log(`[VeilGuard] Discord shard ${shardId} reconnecting...`);
  });

  client.on('shardResume', () => {
    status.discordConnected = client.isReady();
    status.lastSyncAt = new Date().toISOString();
    disconnectedSinceMs = null;
  });

  client.on('shardReady', () => {
    status.discordConnected = client.isReady();
    status.guildCount = client.guilds.cache.size;
    status.lastSyncAt = new Date().toISOString();
    disconnectedSinceMs = null;
  });

  client.on('guildCreate', async (guild) => {
    status.guildCount = client.guilds.cache.size;
    status.lastSyncAt = new Date().toISOString();
    const current = callbacks.getState();
    callbacks.setState(
      updateSettings(current, { guildId: guild.id, guildName: guild.name }, 'system').state,
    );
  });

  client.on('ready', async () => {
    status.discordConnected = true;
    status.botTag = client.user?.tag || null;
    status.clientId = clientId || client.user?.id || null;
    status.guildCount = client.guilds.cache.size;
    status.lastSyncAt = new Date().toISOString();
    status.mode = 'live_discord';
    disconnectedSinceMs = null;
    loginInProgress = false;
    console.log(`[VeilGuard] Discord ready as ${status.botTag} (${status.guildCount} guild(s))`);

    const firstGuild = client.guilds.cache.first();
    if (firstGuild) {
      const current = callbacks.getState();
      callbacks.setState(
        updateSettings(current, { guildId: firstGuild.id, guildName: firstGuild.name }, 'system')
          .state,
      );
    }

    const appId = status.clientId;
    if (appId && !commandsSynced) {
      commandsSynced = true;
      try {
        const rest = new REST({ version: '10', timeout: 20_000 }).setToken(token);
        if (guildId) {
          await rest.put(Routes.applicationGuildCommands(appId, guildId), { body: SLASH_COMMANDS });
        } else {
          await rest.put(Routes.applicationCommands(appId), { body: SLASH_COMMANDS });
        }
        console.log(`[VeilGuard] Registered ${SLASH_COMMANDS.length} slash commands for ${status.botTag}`);
      } catch (err) {
        commandsSynced = false;
        console.error('[VeilGuard] Slash command registration failed:', err);
      }
    }
  });

  async function attemptDiscordLogin(reason: string) {
    if (loginInProgress) return;
    loginInProgress = true;
    lastReconnectAttemptMs = Date.now();
    try {
      console.log(`[VeilGuard] Starting Discord login (${reason})...`);
      try {
        const gwRes = await fetch('https://discord.com/api/v10/gateway/bot', {
          headers: { Authorization: `Bot ${token}` },
          signal: AbortSignal.timeout(10_000),
        });
        const retryAfter = gwRes.headers.get('retry-after');
        const cfRay = gwRes.headers.get('cf-ray');
        console.log(
          `[VeilGuard] Discord /gateway/bot HTTP ${gwRes.status}` +
            (retryAfter ? ` retry-after=${retryAfter}s` : '') +
            (cfRay ? ` cf-ray=${cfRay}` : ''),
        );
        if (gwRes.status === 429) {
          const bodySnippet = (await gwRes.text().catch(() => '')).slice(0, 200);
          console.error('[VeilGuard] Discord/Cloudflare 429 rate limit on Render IP:', bodySnippet);
          return;
        }
      } catch (preflightErr) {
        console.warn('[VeilGuard] Gateway preflight check failed:', preflightErr);
      }

      await Promise.race([
        client.login(token),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Discord login timed out after 30s')), 30_000),
        ),
      ]);
    } catch (err) {
      console.error('[VeilGuard] Discord login failed:', err);
      await client.destroy().catch(() => undefined);
    } finally {
      loginInProgress = false;
    }
  }

  const gatewayWatchdog = setInterval(async () => {
    if (client.isReady()) {
      disconnectedSinceMs = null;
      status.discordConnected = true;
      return;
    }
    status.discordConnected = false;
    if (loginInProgress) {
      return;
    }
    const now = Date.now();
    if (disconnectedSinceMs === null) {
      disconnectedSinceMs = now;
      return;
    }
    if (now - disconnectedSinceMs > 45_000 && now - lastReconnectAttemptMs > 60_000) {
      console.warn('[VeilGuard] Discord gateway offline for >45s — reconnecting...');
      try {
        await client.destroy();
      } catch {
        // ignore destroy errors during reconnect
      }
      await attemptDiscordLogin('watchdog');
    }
  }, 30_000);
  gatewayWatchdog.unref();

  // Do not block Express HTTP port binding while Discord gateway connects
  void attemptDiscordLogin('startup');

  return {
    getStatus: () => ({
      ...status,
      discordConnected: client.isReady(),
      guildCount: client.guilds.cache.size || status.guildCount,
    }),
    publishConfessionToGuild: async (confession: Confession) => {
      if (!status.discordConnected) return;
      const { messageId, channelId } = await postConfessionToDiscordChannel(confession);
      if (messageId) {
        const latest = callbacks.getState();
        callbacks.setState({
          ...latest,
          confessions: latest.confessions.map((c) =>
            c.id === confession.id
              ? { ...c, discordMessageId: messageId, discordChannelId: channelId ?? c.discordChannelId }
              : c,
          ),
        });
      }
    },
    markConfessionRemovedInGuild: async (confession: Confession) => {
      if (!status.discordConnected || !confession.discordMessageId) return;
      const guild = client.guilds.cache.first();
      if (!guild) return;
      const ch = await resolveGuildTextChannel(guild, confession.discordChannelId, confession.channelName);
      if (!ch) return;
      const msg = await ch.messages.fetch(confession.discordMessageId).catch(() => null);
      if (msg) {
        await msg
          .edit({
            embeds: [
              new EmbedBuilder()
                .setColor(0x475569)
                .setDescription('This confession was removed by a server moderator.'),
            ],
            components: [],
          })
          .catch(() => undefined);
      }
    },
    kickGuildMember: async (userId: string, reason: string) => {
      if (!status.discordConnected) {
        return { executedInDiscord: false, note: 'Removed in dashboard & simulator state.' };
      }
      const guild = client.guilds.cache.first();
      if (!guild) {
        return { executedInDiscord: false, note: 'No active Discord guild connected.' };
      }
      try {
        const member = await guild.members.fetch(userId);
        await member.kick(reason);
        return { executedInDiscord: true, note: `Kicked from Discord server "${guild.name}".` };
      } catch (err) {
        return {
          executedInDiscord: false,
          note: err instanceof Error ? err.message : 'Member not present in connected Discord guild.',
        };
      }
    },
    stop: async () => {
      clearInterval(gatewayWatchdog);
      await client.destroy();
    },
  };
}
