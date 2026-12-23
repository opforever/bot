import dns from 'node:dns';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  ContainerBuilder,
  EmbedBuilder,
  FileUploadBuilder,
  GatewayIntentBits,
  GuildPremiumTier,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  REST,
  Routes,
  SectionBuilder,
  SeparatorBuilder,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type Guild,
  type InteractionUpdateOptions,
  type Message,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import {
  DEFAULT_POLL_DURATION_KEY,
  DEFAULT_POLL_DURATION_SECONDS,
  MAX_POLL_OPTIONS,
  POLL_DURATION_PRESETS,
  POLL_VISIBILITY_OPTIONS,
  formatRemainingPollTime,
  getDurationPresetByKey,
  isPollExpired,
  parseCustomPollDuration,
  shouldRevealPollVotes,
} from '../utils/poll.js';
import { classifyMediaKind, inferAttachmentFileName, type MediaKind } from '../utils/media.js';
import {
  createHttpInteractionBridge,
  createRestGuild,
  verifyDiscordSignature,
  type RestGuildWrapper,
} from './discordHttp.js';
import {
  AUDIT_EXEMPT_AUTHOR_ID,
  banMemberFromConfessions,
  createPoll,
  deleteConfession,
  ensureGuildRegistered,
  extractChannelDiscordId,
  fileReport,
  findOrRegisterMember,
  getMemberGuildStatus,
  parseCustomEmbedColor,
  removeGuildMemberPresence,
  removeMemberFromServer,
  resolveConfessionReference,
  resolveGuildContext,
  resolveUserAuditMode,
  reviewConfession,
  setNextConfessionNumber,
  shouldLogUserOnDiscord,
  submitConfession,
  submitPromptReply,
  submitReply,
  syncGuildChannelNames,
  unbanMemberFromConfessions,
  updatePromptDiscordMeta,
  updateSettings,
  upsertGuildMembersDirectory,
  votePoll,
  type IncomingGuildMemberSnapshot,
} from './engine.js';
import {
  DEFAULT_SEED_GUILD_ID,
  DEFAULT_TEST_GUILD_ID,
  ROBLOXISTAN_GUILD_ID,
} from './seed.js';
import type {
  BotRuntimeStatus,
  BotState,
  Confession,
  ConfessionReply,
  DiscordTextChannelInfo,
  GuildMember,
  PendingPollDraft,
  Poll,
  PostedPromptRecord,
} from './types.js';

export interface AuthorAuditOverride {
  id: string;
  username: string;
  displayName?: string;
  accountCreatedAt?: string;
  joinedAt?: string;
}

export interface GuildMemberSyncResult {
  ok: boolean;
  source: 'discord' | 'cache' | 'cooldown' | 'unavailable';
  addedCount: number;
  updatedCount: number;
  totalMembers: number;
  cached: boolean;
  cooldownRemainingSec: number;
  lastSyncedAt: string | null;
  notice: string;
}

export interface DiscordBridgeCallbacks {
  getState: () => BotState;
  setState: (next: BotState) => void;
  mirrorMedia?: (params: {
    url: string;
    guildId?: string;
    category: 'confessions' | 'replies' | 'polls';
    itemId: string;
    fileName?: string;
    contentType?: string;
  }) => Promise<string | null>;
}

export interface DiscordBotHandle {
  getStatus: () => BotRuntimeStatus;
  listGuildTextChannels: (guildId: string) => Promise<{
    source: 'discord' | 'none';
    guildName?: string;
    channels: DiscordTextChannelInfo[];
  }>;
  syncGuildMembers: (
    guildId: string,
    options?: { force?: boolean },
  ) => Promise<GuildMemberSyncResult>;
  getMemberSyncInfo: (guildId: string) => {
    lastSyncedAt: string | null;
    cooldownRemainingSec: number;
  };
  notifySimulatorConfessionAudit: (
    confession: Confession,
    author: AuthorAuditOverride,
  ) => Promise<void>;
  notifySimulatorReplyAudit: (
    reply: ConfessionReply,
    targetConf: Confession,
    author: AuthorAuditOverride,
  ) => Promise<void>;
  notifySimulatorPollAudit: (
    poll: Poll,
    author: AuthorAuditOverride,
  ) => Promise<void>;
  publishConfessionToGuild: (confession: Confession) => Promise<void>;
  publishScheduledPrompt: (prompt: PostedPromptRecord) => Promise<{
    ok: boolean;
    discordChannelId?: string;
    discordMessageId?: string;
    error?: string;
  }>;
  markConfessionRemovedInGuild: (
    confession: Confession,
    removedBy?: 'moderator' | 'author',
  ) => Promise<void>;
  syncClosedPolls: (closedPolls: Poll[]) => Promise<void>;
  kickGuildMember: (
    userId: string,
    reason: string,
    guildId?: string,
  ) => Promise<{ executedInDiscord: boolean; note: string }>;
  handleHttpInteraction: (params: {
    signature?: string;
    timestamp?: string;
    rawBody: string | Buffer;
    body: Record<string, any>;
  }) => Promise<{
    status: number;
    body: Record<string, any>;
    backgroundTask?: Promise<void>;
  }>;
  syncSlashCommands: () => Promise<{
    ok: boolean;
    scope: 'guild' | 'global' | 'none';
    guildCount: number;
    commandCount: number;
    error?: string;
  }>;
  stop: () => Promise<void>;
}

export interface RawDiscordChannelLike {
  id: string;
  name?: string | null;
  type: number;
  topic?: string | null;
  parent_id?: string | null;
  parentId?: string | null;
  position?: number | null;
  rawPosition?: number | null;
}

export function formatRawDiscordTextChannels(
  rawChannels: Iterable<RawDiscordChannelLike | null | undefined>,
): DiscordTextChannelInfo[] {
  const list = Array.from(rawChannels).filter((c): c is RawDiscordChannelLike => Boolean(c && c.id));
  const categoryById = new Map<string, { name: string; position: number }>();
  for (const ch of list) {
    if (ch.type === ChannelType.GuildCategory && ch.name) {
      categoryById.set(ch.id, {
        name: ch.name,
        position: ch.rawPosition ?? ch.position ?? 0,
      });
    }
  }

  const textChannels: Array<DiscordTextChannelInfo & { categoryPos: number }> = [];
  for (const ch of list) {
    if (ch.type !== ChannelType.GuildText && ch.type !== ChannelType.GuildAnnouncement) {
      continue;
    }
    const rawName = (ch.name || 'channel').trim();
    const parentId = ch.parentId ?? ch.parent_id ?? undefined;
    const parent = parentId ? categoryById.get(parentId) : undefined;
    const position = ch.rawPosition ?? ch.position ?? 0;
    textChannels.push({
      id: ch.id,
      name: `#${rawName}`,
      rawName,
      topic: (ch.topic || '').trim(),
      parentName: parent?.name,
      position,
      categoryPos: parent ? parent.position : -1,
    });
  }

  textChannels.sort((a, b) => {
    if (a.categoryPos !== b.categoryPos) return a.categoryPos - b.categoryPos;
    if (a.position !== b.position) return a.position - b.position;
    return a.rawName.localeCompare(b.rawName);
  });

  return textChannels.map(({ categoryPos: _cat, ...rest }) => rest);
}

// PendingPollDraft imported from ./types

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
      opt.setName('message').setDescription('Your anonymous confession').setRequired(false).setMaxLength(1800),
    )
    .addChannelOption((opt) =>
      opt
        .setName('channel')
        .setDescription('Target confession channel (defaults to #confessions)')
        .addChannelTypes(ChannelType.GuildText),
    )
    .addAttachmentOption((opt) =>
      opt.setName('attachment').setDescription('Optional image, video, or audio attachment'),
    )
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
      opt.setName('message').setDescription('Your anonymous reply').setRequired(false).setMaxLength(1500),
    )
    .addAttachmentOption((opt) =>
      opt.setName('attachment').setDescription('Optional image, video, or audio attachment'),
    )
    .addStringOption((opt) =>
      opt.setName('color').setDescription('Optional embed color (e.g. #ff0000, ff0000, or red)'),
    ),

  new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Create an interactive anonymous community poll')
    .addStringOption((opt) => opt.setName('question').setDescription('Poll question').setRequired(true))
    .addStringOption((opt) => opt.setName('option1').setDescription('Optional quick option 1 (leave blank to use builder)'))
    .addStringOption((opt) => opt.setName('option2').setDescription('Optional quick option 2'))
    .addStringOption((opt) => opt.setName('option3').setDescription('Optional quick option 3'))
    .addStringOption((opt) => opt.setName('option4').setDescription('Optional quick option 4'))
    .addStringOption((opt) =>
      opt
        .setName('ends_in')
        .setDescription('When the poll ends (default 1 day)')
        .addChoices(
          ...POLL_DURATION_PRESETS.map((p) => ({
            name: p.selectLabel,
            value: p.key,
          })),
        ),
    )
    .addStringOption((opt) =>
      opt
        .setName('vote_visibility')
        .setDescription('When to reveal vote counts')
        .addChoices(
          { name: 'Reveal votes at end of poll', value: 'at_end' },
          { name: 'Show votes during poll', value: 'during' },
        ),
    )
    .addAttachmentOption((opt) =>
      opt.setName('attachment').setDescription('Optional image, video, or audio attachment'),
    )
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
    .setName('delete')
    .setDescription('Admin: Delete a specific confession by # number or message link')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addStringOption((opt) =>
      opt
        .setName('confession')
        .setDescription('Confession # number (e.g. 5 or #5) or Discord message link')
        .setRequired(true),
    )
    .addStringOption((opt) =>
      opt.setName('reason').setDescription('Reason for removing this confession'),
    ),

  new SlashCommandBuilder()
    .setName('confessban')
    .setDescription('Admin: Ban by user or confession, or view the confession ban list')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addSubcommand((sub) =>
      sub
        .setName('user')
        .setDescription('Ban a server member from submitting confessions or replies')
        .addUserOption((opt) => opt.setName('member').setDescription('Member to ban').setRequired(true))
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason for ban')),
    )
    .addSubcommand((sub) =>
      sub
        .setName('confession')
        .setDescription('Ban the author of a specific confession from submitting confessions')
        .addStringOption((opt) =>
          opt
            .setName('confession')
            .setDescription('The link to a confession message or the confession ID')
            .setRequired(true),
        )
        .addStringOption((opt) => opt.setName('reason').setDescription('Reason for ban'))
        .addBooleanOption((opt) =>
          opt
            .setName('delete_message')
            .setDescription('Replace the confession message with a moderator removal notice (default: true)'),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('list')
        .setDescription('View banned users and the confessions they were banned for')
        .addIntegerOption((opt) =>
          opt.setName('page').setDescription('Page number (default: 1)').setMinValue(1),
        ),
    ),

  new SlashCommandBuilder()
    .setName('confessunban')
    .setDescription('Admin: Restore confession privileges for a banned user or confession author')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((opt) =>
      opt.setName('member').setDescription('Member to unban').setRequired(false),
    )
    .addStringOption((opt) =>
      opt
        .setName('confession')
        .setDescription('Confession # number or message link whose author to unban')
        .setRequired(false),
    ),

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

export type DiscordMediaAttachment = {
  attachment: string;
  name: string;
};

const TIER_0_MAX_UPLOAD_BYTES = 9.9 * 1024 * 1024;
const TIER_2_MAX_UPLOAD_BYTES = 49 * 1024 * 1024;
const TIER_3_MAX_UPLOAD_BYTES = 98 * 1024 * 1024;

export function getGuildMaxUploadBytes(guild?: Pick<Guild, 'premiumTier'> | null): number {
  if (guild?.premiumTier === GuildPremiumTier.Tier3) return TIER_3_MAX_UPLOAD_BYTES;
  if (guild?.premiumTier === GuildPremiumTier.Tier2) return TIER_2_MAX_UPLOAD_BYTES;
  return TIER_0_MAX_UPLOAD_BYTES;
}

export function prepareMediaForEmbed(
  embed: EmbedBuilder,
  media: {
    url?: string;
    contentType?: string;
    fileName?: string;
    sizeBytes?: number;
    maxUploadBytes?: number;
  },
  options?: { includeAttachmentField?: boolean },
): {
  files: DiscordMediaAttachment[];
  fallbackUrl?: string;
  fileName?: string;
  mediaKind?: MediaKind;
} {
  const url = media.url?.trim();
  if (!url) return { files: [] };

  const kind = classifyMediaKind(url, media.contentType, media.fileName) || 'file';
  const fileName = inferAttachmentFileName(url, media.fileName, kind);

  if (kind === 'image') {
    embed.setImage(url);
    if (options?.includeAttachmentField) {
      embed.addFields({ name: 'Attachment (Image)', value: `[${fileName}](${url})`, inline: true });
    }
    return { files: [], fileName, mediaKind: kind };
  }

  const maxBytes = media.maxUploadBytes ?? TIER_0_MAX_UPLOAD_BYTES;
  const label = kind === 'video' ? 'Video' : kind === 'audio' ? 'Audio' : 'File';
  const canReupload = media.sizeBytes === undefined || media.sizeBytes <= maxBytes;
  if (options?.includeAttachmentField) {
    embed.addFields({ name: `Attachment (${label})`, value: `[${fileName}](${url})`, inline: true });
  } else if (!canReupload && kind === 'file') {
    embed.addFields({ name: `Attachment (${label})`, value: `[${fileName}](${url})`, inline: true });
  }

  return {
    files: canReupload ? [{ attachment: url, name: fileName }] : [],
    fallbackUrl: url,
    fileName,
    mediaKind: kind,
  };
}

async function resolveAttachmentBuilders(
  files: DiscordMediaAttachment[] | undefined,
  maxBytes: number,
): Promise<{ attachments: AttachmentBuilder[]; oversized: boolean }> {
  if (!files || files.length === 0) {
    return { attachments: [], oversized: false };
  }
  const attachments: AttachmentBuilder[] = [];
  for (const file of files) {
    const res = await fetch(file.attachment, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) {
      throw new Error(`Attachment fetch failed with HTTP ${res.status}`);
    }
    const contentLengthHeader = res.headers.get('content-length');
    if (contentLengthHeader) {
      const len = Number.parseInt(contentLengthHeader, 10);
      if (Number.isFinite(len) && len > maxBytes) {
        return { attachments: [], oversized: true };
      }
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0) {
      throw new Error('Attachment fetch returned empty body');
    }
    if (buf.byteLength > maxBytes) {
      return { attachments: [], oversized: true };
    }
    attachments.push(new AttachmentBuilder(buf, { name: file.name }));
  }
  return { attachments, oversized: false };
}

function buildFallbackMediaMessage(payload: {
  embeds: EmbedBuilder[];
  components?: ActionRowBuilder<ButtonBuilder>[];
  fallbackUrl?: string;
  fileName?: string;
  mediaKind?: MediaKind;
}): {
  content?: string;
  embeds: EmbedBuilder[];
  components?: ActionRowBuilder<ButtonBuilder>[];
} {
  if (payload.fallbackUrl && (payload.mediaKind === 'video' || payload.mediaKind === 'audio')) {
    return {
      content: payload.fallbackUrl,
      embeds: payload.embeds,
      components: payload.components,
    };
  }
  const primaryEmbed = payload.embeds[0];
  if (primaryEmbed && payload.fallbackUrl) {
    const hasAttachmentField = (primaryEmbed.data.fields || []).some((f) =>
      f.name.startsWith('Attachment'),
    );
    if (!hasAttachmentField) {
      primaryEmbed.addFields({
        name: 'Attachment',
        value: `[${payload.fileName || 'Open media'}](${payload.fallbackUrl})`,
        inline: false,
      });
    }
  }
  return {
    embeds: payload.embeds,
    components: payload.components,
  };
}

async function sendChannelMessageWithMedia<T>(
  sender: (payload: {
    content?: string;
    embeds: EmbedBuilder[];
    components?: ActionRowBuilder<ButtonBuilder>[];
    files?: AttachmentBuilder[];
  }) => Promise<T>,
  payload: {
    embeds: EmbedBuilder[];
    components?: ActionRowBuilder<ButtonBuilder>[];
    files?: DiscordMediaAttachment[];
    fallbackUrl?: string;
    fileName?: string;
    mediaKind?: MediaKind;
    maxUploadBytes?: number;
  },
): Promise<T> {
  const maxBytes = payload.maxUploadBytes ?? TIER_0_MAX_UPLOAD_BYTES;
  if (!payload.files || payload.files.length === 0) {
    if (payload.fallbackUrl && (payload.mediaKind === 'video' || payload.mediaKind === 'audio')) {
      return await sender(buildFallbackMediaMessage(payload));
    }
    return await sender({
      embeds: payload.embeds,
      components: payload.components,
    });
  }

  try {
    const resolved = await resolveAttachmentBuilders(payload.files, maxBytes);
    if (resolved.oversized || resolved.attachments.length === 0) {
      return await sender(buildFallbackMediaMessage(payload));
    }
    return await sender({
      embeds: payload.embeds,
      components: payload.components,
      files: resolved.attachments,
    });
  } catch (err) {
    console.warn('[VeilGuard] Attachment upload failed, retrying with direct media link:', err);
    return await sender(buildFallbackMediaMessage(payload));
  }
}

export interface GuildCustomEmojiInfo {
  id: string;
  name: string;
  animated?: boolean;
}

const EXISTING_CUSTOM_EMOJI_RE = /<a?:[A-Za-z0-9_~]+:\d{15,22}>/g;
const EMOJI_TOKEN_OR_SHORTCODE_RE = /<a?:[A-Za-z0-9_~]+:\d{15,22}>|:([A-Za-z0-9_~]{2,32}):/g;
const UNRESOLVED_SHORTCODE_RE = /:[A-Za-z0-9_~]{2,32}:/;

export function hasUnresolvedEmojiShortcode(text: string): boolean {
  if (!text || !text.includes(':')) return false;
  return UNRESOLVED_SHORTCODE_RE.test(text.replace(EXISTING_CUSTOM_EMOJI_RE, ''));
}

export function resolveCustomEmojiShortcodes(
  text: string,
  emojis: GuildCustomEmojiInfo[],
): string {
  if (!text || !text.includes(':') || emojis.length === 0) return text;
  const byExact = new Map<string, GuildCustomEmojiInfo>();
  const byLower = new Map<string, GuildCustomEmojiInfo>();
  for (const em of emojis) {
    if (!em?.id || !em?.name) continue;
    if (!byExact.has(em.name)) byExact.set(em.name, em);
    const lower = em.name.toLowerCase();
    if (!byLower.has(lower)) byLower.set(lower, em);
  }
  if (byExact.size === 0) return text;

  return text.replace(EMOJI_TOKEN_OR_SHORTCODE_RE, (fullMatch, shortcodeName?: string) => {
    if (!shortcodeName) return fullMatch;
    const match = byExact.get(shortcodeName) || byLower.get(shortcodeName.toLowerCase());
    if (!match) return fullMatch;
    return match.animated ? `<a:${match.name}:${match.id}>` : `<:${match.name}:${match.id}>`;
  });
}

export function buildPublicConfessionPayload(
  confession: Confession,
  footerText: string,
  sizeBytes?: number,
  maxUploadBytes?: number,
): {
  embed: EmbedBuilder;
  files: DiscordMediaAttachment[];
  fallbackUrl?: string;
  fileName?: string;
  mediaKind?: MediaKind;
} {
  const colorNum = Number.parseInt(confession.embedColor.replace('#', ''), 16);
  const trimmedBody = confession.content.trim();
  const embed = new EmbedBuilder()
    .setColor(Number.isNaN(colorNum) ? 0x5865f2 : colorNum)
    .setTitle(`Anonymous Confession (#${confession.number})`)
    .setDescription(trimmedBody ? `"${trimmedBody}"` : '*Anonymous media confession*');

  if (footerText.trim()) {
    embed.setFooter({ text: footerText.trim() });
  }
  const media = prepareMediaForEmbed(embed, {
    url: confession.imageUrl,
    contentType: confession.attachmentContentType,
    fileName: confession.attachmentName,
    sizeBytes,
    maxUploadBytes,
  });
  return { embed, ...media };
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

function buildRemovedConfessionActionRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('open_confess_modal')
      .setLabel('Submit Confession Anonymously')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('open_poll_modal')
      .setLabel('Create a Poll Anonymously')
      .setStyle(ButtonStyle.Primary),
  );
}

export function buildScheduledPromptEmbed(prompt: PostedPromptRecord): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`Anonymous Question (#${prompt.number})`)
    .setDescription(`**${prompt.question}**`)
    .setFooter({ text: 'Replies are anonymous' });
}

export function buildPromptActionRow(promptId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`open_prompt_reply_modal:${promptId}`)
      .setLabel('Reply Anonymously')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('open_confess_modal')
      .setLabel('Submit Confession')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('open_poll_modal')
      .setLabel('Create Poll')
      .setStyle(ButtonStyle.Secondary),
  );
}

export function buildPublicPollPayload(
  poll: Poll,
  sizeBytes?: number,
  maxUploadBytes?: number,
): {
  embed: EmbedBuilder;
  files: DiscordMediaAttachment[];
  fallbackUrl?: string;
  fileName?: string;
  mediaKind?: MediaKind;
} {
  const totalVotes = poll.options.reduce((sum, o) => sum + o.votes, 0);
  const revealVotes = shouldRevealPollVotes(poll);
  const closed = poll.status === 'closed' || isPollExpired(poll);

  const lines = poll.options.map((opt, idx) => {
    if (!revealVotes) {
      return `**${idx + 1}. ${opt.label}**\n*Votes hidden until poll ends*`;
    }
    const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
    const filled = Math.round(pct / 10);
    const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
    const voteWord = opt.votes === 1 ? 'vote' : 'votes';
    return `**${idx + 1}. ${opt.label}**\n${bar} \`${opt.votes} ${voteWord} (${pct}%)\``;
  });

  const endsUnix = poll.endsAt ? Math.floor(Date.parse(poll.endsAt) / 1000) : null;
  const timingLine = closed
    ? 'Poll ended'
    : endsUnix && !Number.isNaN(endsUnix)
      ? `Ends <t:${endsUnix}:R>`
      : poll.durationLabel
        ? `Ends in ${poll.durationLabel}`
        : 'Active';

  const footerText = !revealVotes
    ? `${totalVotes} anonymous ${totalVotes === 1 ? 'vote' : 'votes'} cast · ${formatRemainingPollTime(poll.endsAt)} · Results reveal at end`
    : closed
      ? `${totalVotes} total ${totalVotes === 1 ? 'vote' : 'votes'} · Poll ended (Final results)`
      : `${totalVotes} total ${totalVotes === 1 ? 'vote' : 'votes'} · ${formatRemainingPollTime(poll.endsAt)} · Click a button below to vote`;

  const colorNum = poll.embedColor ? Number.parseInt(poll.embedColor.replace('#', ''), 16) : 0x5865f2;
  const embed = new EmbedBuilder()
    .setColor(Number.isNaN(colorNum) ? 0x5865f2 : colorNum)
    .setTitle(`Anonymous Poll (#${poll.number})`)
    .setDescription(`**${poll.question}**\n${timingLine}\n\n${lines.join('\n\n')}`)
    .setFooter({ text: footerText });

  const media = prepareMediaForEmbed(embed, {
    url: poll.imageUrl,
    contentType: poll.attachmentContentType,
    fileName: poll.attachmentName,
    sizeBytes,
    maxUploadBytes,
  });
  return { embed, ...media };
}

function buildPublicPollEmbed(poll: Poll): EmbedBuilder {
  return buildPublicPollPayload(poll).embed;
}

export function buildPollResultsEmbed(poll: Poll): EmbedBuilder {
  const totalVotes = poll.options.reduce((sum, o) => sum + o.votes, 0);
  const maxVotes = poll.options.reduce((max, o) => Math.max(max, o.votes), 0);
  const winners = maxVotes > 0 ? poll.options.filter((o) => o.votes === maxVotes) : [];

  let outcomeLine: string;
  if (totalVotes === 0 || winners.length === 0) {
    outcomeLine = 'No votes were cast in this poll.';
  } else if (winners.length === 1) {
    const win = winners[0];
    const pct = Math.round((win.votes / totalVotes) * 100);
    const voteWord = win.votes === 1 ? 'vote' : 'votes';
    outcomeLine = `🏆 **Winner:** ${win.label} — **${win.votes} ${voteWord} (${pct}%)**`;
  } else {
    const pct = Math.round((maxVotes / totalVotes) * 100);
    const voteWord = maxVotes === 1 ? 'vote' : 'votes';
    const names = winners.map((w) => w.label).join(', ');
    outcomeLine = `🤝 **Tie:** ${names} — **${maxVotes} ${voteWord} (${pct}%) each**`;
  }

  const breakdownLines = poll.options.map((opt, idx) => {
    const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
    const filled = Math.round(pct / 10);
    const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);
    const voteWord = opt.votes === 1 ? 'vote' : 'votes';
    const isWinner = maxVotes > 0 && opt.votes === maxVotes;
    return `${isWinner ? '🏆 ' : ''}**${idx + 1}. ${opt.label}**\n${bar} \`${opt.votes} ${voteWord} (${pct}%)\``;
  });

  const jumpLine =
    poll.guildId && poll.discordChannelId && poll.discordMessageId
      ? `\n\n[Jump to original poll](https://discord.com/channels/${poll.guildId}/${poll.discordChannelId}/${poll.discordMessageId})`
      : '';

  const colorNum = 0x22c55e;
  const description = `**${poll.question}**\n\n${outcomeLine}\n\n${breakdownLines.join('\n\n')}${jumpLine}`;
  return new EmbedBuilder()
    .setColor(colorNum)
    .setTitle(`📊 Poll Results (#${poll.number})`)
    .setDescription(description.slice(0, 4096))
    .setFooter({
      text: `${totalVotes} total ${totalVotes === 1 ? 'vote' : 'votes'} · Poll ended`,
    });
}

function buildPollButtons(poll: Poll): ActionRowBuilder<ButtonBuilder>[] {
  const closed = poll.status === 'closed' || isPollExpired(poll);
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  const options = poll.options.slice(0, MAX_POLL_OPTIONS);
  for (let i = 0; i < options.length; i += 5) {
    const chunk = options.slice(i, i + 5);
    const row = new ActionRowBuilder<ButtonBuilder>();
    chunk.forEach((opt, offset) => {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`vote_poll:${poll.id}:${opt.id}`)
          .setLabel(`${i + offset + 1}. ${opt.label.slice(0, 70)}`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(closed),
      );
    });
    rows.push(row);
  }
  return rows;
}

export function buildCustomPollDurationModal(draftId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`submit_poll_dur:${draftId}`)
    .setTitle('Custom Poll Duration')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('Custom Duration (e.g. 45m, 12h, 2d)')
        .setDescription('Enter a number with m/h/d or minutes (1m to 30d).')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('custom_poll_duration')
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setPlaceholder('Ex: 45m, 12h, 2d'),
        ),
    );
}

export function buildPollBuilderComponents(draft: PendingPollDraft) {
  const parsedHex = parseCustomEmbedColor(draft.customColor);
  const accentColor = parsedHex ? Number.parseInt(parsedHex.replace('#', ''), 16) : 0x5865f2;
  const atMaxOptions = draft.options.length >= MAX_POLL_OPTIONS;

  const container = new ContainerBuilder()
    .setAccentColor(Number.isNaN(accentColor) ? 0x5865f2 : accentColor)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## Build Your Poll: ${draft.question.slice(0, 220)}`,
      ),
    );

  // Keep under Discord's 40-component Components V2 ceiling even at max 10 options
  if (!atMaxOptions) {
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
  }

  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(
      atMaxOptions ? `**Options** (max ${MAX_POLL_OPTIONS} reached)` : '**Options**',
    ),
  );

  draft.options.forEach((optLabel, idx) => {
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(optLabel))
        .setButtonAccessory(
          new ButtonBuilder()
            .setCustomId(`poll_del_opt:${draft.id}:${idx}`)
            .setLabel('Delete')
            .setStyle(ButtonStyle.Danger),
        ),
    );
  });

  if (!atMaxOptions) {
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`poll_add_opt:${draft.id}`)
          .setLabel('Add option')
          .setStyle(ButtonStyle.Secondary),
      ),
    );
  }

  const durationSelect = new StringSelectMenuBuilder()
    .setCustomId(`poll_dur:${draft.id}`)
    .setPlaceholder(`Ends in ${draft.durationLabel}`)
    .addOptions(
      ...POLL_DURATION_PRESETS.map((preset) =>
        new StringSelectMenuOptionBuilder()
          .setLabel(preset.selectLabel)
          .setValue(preset.key)
          .setDefault(draft.durationKey === preset.key),
      ),
      new StringSelectMenuOptionBuilder()
        .setLabel(
          draft.durationKey === 'custom'
            ? `Ends in ${draft.durationLabel} (Custom)`
            : 'Custom duration...',
        )
        .setDescription('Enter any custom length (e.g. 45m, 12h, 2d)')
        .setValue('custom')
        .setDefault(draft.durationKey === 'custom'),
    );

  const visibilitySelect = new StringSelectMenuBuilder()
    .setCustomId(`poll_vis:${draft.id}`)
    .setPlaceholder(
      draft.voteVisibility === 'during' ? 'Show votes during poll' : 'Reveal votes at end of poll',
    )
    .addOptions(
      ...POLL_VISIBILITY_OPTIONS.map((opt) =>
        new StringSelectMenuOptionBuilder()
          .setLabel(opt.label)
          .setValue(opt.value)
          .setDefault(draft.voteVisibility === opt.value),
      ),
    );

  container
    .addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(durationSelect))
    .addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(visibilitySelect));

  const footerRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`poll_submit:${draft.id}`)
      .setLabel('Submit poll')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(draft.options.length < 2),
    new ButtonBuilder()
      .setCustomId(`poll_cancel:${draft.id}`)
      .setLabel('Cancel')
      .setStyle(ButtonStyle.Secondary),
  );

  return [container, footerRow];
}

export function buildAdminAuditPayload(
  confession: Confession,
  sizeBytes?: number,
  maxUploadBytes?: number,
  authorOverride?: AuthorAuditOverride,
): {
  embed: EmbedBuilder;
  files: DiscordMediaAttachment[];
  fallbackUrl?: string;
  fileName?: string;
  mediaKind?: MediaKind;
} {
  const resolvedUsername = authorOverride?.username || confession.authorUsername;
  const resolvedAuthorId = authorOverride?.id || confession.authorId;
  const resolvedCreated = (
    authorOverride?.accountCreatedAt || confession.authorAccountCreatedAt
  ).slice(0, 10);
  const resolvedJoined = (authorOverride?.joinedAt || confession.authorJoinedAt).slice(0, 10);

  const flagLine =
    confession.flaggedKeywords.length > 0
      ? `\n\n**Flagged Keywords:** ${confession.flaggedKeywords.join(', ')}`
      : '';
  const bodyDisplay = confession.content.trim()
    ? `"${confession.content.slice(0, 1200)}"`
    : '*Media-only confession*';
  const embed = new EmbedBuilder()
    .setColor(confession.flaggedKeywords.length > 0 ? 0xd97706 : 0x0f172a)
    .setTitle(`Admin Audit Log · Confession #${confession.number}`)
    .setDescription(`${bodyDisplay}${flagLine}`)
    .addFields(
      { name: 'Author Username', value: `@${resolvedUsername}`, inline: true },
      { name: 'Author User ID', value: `\`${resolvedAuthorId}\``, inline: true },
      { name: 'Target Channel', value: confession.channelName, inline: true },
      { name: 'Status', value: confession.status.toUpperCase(), inline: true },
      {
        name: 'Account Created',
        value: resolvedCreated,
        inline: true,
      },
      { name: 'Server Joined', value: resolvedJoined, inline: true },
    )
    .setTimestamp(new Date(confession.createdAt));

  const media = prepareMediaForEmbed(
    embed,
    {
      url: confession.imageUrl,
      contentType: confession.attachmentContentType,
      fileName: confession.attachmentName,
      sizeBytes,
      maxUploadBytes,
    },
    { includeAttachmentField: true },
  );

  return { embed, ...media };
}

export function buildReplyAuditPayload(
  reply: ConfessionReply,
  targetConf: Confession,
  authorMember?: Pick<GuildMember, 'accountCreatedAt' | 'joinedAt'> | null,
  sizeBytes?: number,
  maxUploadBytes?: number,
  authorOverride?: AuthorAuditOverride,
): {
  embed: EmbedBuilder;
  files: DiscordMediaAttachment[];
  fallbackUrl?: string;
  fileName?: string;
  mediaKind?: MediaKind;
} {
  const resolvedUsername = authorOverride?.username || reply.authorUsername;
  const resolvedAuthorId = authorOverride?.id || reply.authorId;
  const resolvedCreated =
    (authorOverride?.accountCreatedAt || authorMember?.accountCreatedAt || '').slice(0, 10) ||
    'Unknown';
  const resolvedJoined =
    (authorOverride?.joinedAt || authorMember?.joinedAt || '').slice(0, 10) || 'Unknown';

  const flagLine =
    reply.flaggedKeywords.length > 0
      ? `\n\n**Flagged Keywords:** ${reply.flaggedKeywords.join(', ')}`
      : '';
  const bodyDisplay = reply.content.trim()
    ? `"${reply.content.slice(0, 1200)}"`
    : '*Media-only reply*';
  const embed = new EmbedBuilder()
    .setColor(reply.flaggedKeywords.length > 0 ? 0xd97706 : 0x0f172a)
    .setTitle(`Admin Audit Log · Reply to Confession #${targetConf.number}`)
    .setDescription(`${bodyDisplay}${flagLine}`)
    .addFields(
      { name: 'Author Username', value: `@${resolvedUsername}`, inline: true },
      { name: 'Author User ID', value: `\`${resolvedAuthorId}\``, inline: true },
      { name: 'Target Channel', value: targetConf.channelName, inline: true },
      { name: 'Parent Confession', value: `#${targetConf.number}`, inline: true },
      {
        name: 'Account Created',
        value: resolvedCreated,
        inline: true,
      },
      {
        name: 'Server Joined',
        value: resolvedJoined,
        inline: true,
      },
    )
    .setTimestamp(new Date(reply.createdAt));

  const media = prepareMediaForEmbed(
    embed,
    {
      url: reply.imageUrl,
      contentType: reply.attachmentContentType,
      fileName: reply.attachmentName,
      sizeBytes,
      maxUploadBytes,
    },
    { includeAttachmentField: true },
  );

  return { embed, ...media };
}

export function buildPollAuditPayload(
  poll: Poll,
  authorMember?: Pick<GuildMember, 'accountCreatedAt' | 'joinedAt'> | null,
  sizeBytes?: number,
  maxUploadBytes?: number,
  authorOverride?: AuthorAuditOverride,
): {
  embed: EmbedBuilder;
  files: DiscordMediaAttachment[];
  fallbackUrl?: string;
  fileName?: string;
  mediaKind?: MediaKind;
} {
  const resolvedUsername = authorOverride?.username || poll.authorUsername;
  const resolvedAuthorId = authorOverride?.id || poll.authorId;
  const resolvedCreated =
    (authorOverride?.accountCreatedAt || authorMember?.accountCreatedAt || '').slice(0, 10) ||
    'Unknown';
  const resolvedJoined =
    (authorOverride?.joinedAt || authorMember?.joinedAt || '').slice(0, 10) || 'Unknown';

  const optionsSummary = poll.options
    .map((o, idx) => `${idx + 1}. ${o.label}`)
    .join('\n')
    .slice(0, 900);
  const embed = new EmbedBuilder()
    .setColor(0x0f172a)
    .setTitle(`Admin Audit Log · Poll #${poll.number}`)
    .setDescription(`**${poll.question}**\n\n${optionsSummary}`)
    .addFields(
      { name: 'Author Username', value: `@${resolvedUsername}`, inline: true },
      { name: 'Author User ID', value: `\`${resolvedAuthorId}\``, inline: true },
      { name: 'Target Channel', value: poll.channelName, inline: true },
      { name: 'Duration', value: poll.durationLabel || '1 day', inline: true },
      {
        name: 'Vote Visibility',
        value: poll.voteVisibility === 'at_end' ? 'Reveal at end' : 'Show during poll',
        inline: true,
      },
      {
        name: 'Account Created',
        value: resolvedCreated,
        inline: true,
      },
      {
        name: 'Server Joined',
        value: resolvedJoined,
        inline: true,
      },
    )
    .setTimestamp(new Date(poll.createdAt));

  const media = prepareMediaForEmbed(
    embed,
    {
      url: poll.imageUrl,
      contentType: poll.attachmentContentType,
      fileName: poll.attachmentName,
      sizeBytes,
      maxUploadBytes,
    },
    { includeAttachmentField: true },
  );

  return { embed, ...media };
}

export async function startDiscordBot(callbacks: DiscordBridgeCallbacks): Promise<DiscordBotHandle> {
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  const clientId = process.env.DISCORD_CLIENT_ID?.trim() || null;
  const publicKey = process.env.DISCORD_PUBLIC_KEY?.trim() || '';
  const interactionsModeRaw = (process.env.DISCORD_INTERACTIONS_MODE || 'auto').trim().toLowerCase();
  const useHttpInteractionsOnly =
    interactionsModeRaw === 'http' || (interactionsModeRaw !== 'gateway' && Boolean(publicKey));
  const discordApiBase = process.env.DISCORD_API_BASE?.trim();
  const configuredGuildIds = (process.env.DISCORD_GUILD_ID || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);

  const status: BotRuntimeStatus = {
    discordConnected: Boolean(token && useHttpInteractionsOnly && publicKey),
    botTag: null,
    clientId,
    guildCount: configuredGuildIds.length,
    commandsRegistered: SLASH_COMMANDS.length,
    lastSyncAt: null,
    mode: token ? (useHttpInteractionsOnly ? 'http_interactions' : 'live_discord') : 'simulator_and_api',
    interactionsEndpointReady: Boolean(publicKey),
    rateLimitedUntil: null,
  };

  if (!token) {
    return {
      getStatus: () => ({ ...status }),
      listGuildTextChannels: async () => ({ source: 'none', channels: [] }),
      syncGuildMembers: async (guildId: string) => ({
        ok: true,
        source: 'unavailable',
        addedCount: 0,
        updatedCount: 0,
        totalMembers: callbacks
          .getState()
          .members.filter((m) => !m.guildIds || m.guildIds.length === 0 || m.guildIds.includes(guildId))
          .length,
        cached: true,
        cooldownRemainingSec: 0,
        lastSyncedAt: null,
        notice: 'Discord bot token is not set; using locally cached member directory.',
      }),
      getMemberSyncInfo: () => ({ lastSyncedAt: null, cooldownRemainingSec: 0 }),
      notifySimulatorConfessionAudit: async () => undefined,
      notifySimulatorReplyAudit: async () => undefined,
      notifySimulatorPollAudit: async () => undefined,
      publishConfessionToGuild: async () => undefined,
      publishScheduledPrompt: async () => ({
        ok: false,
        error: 'DISCORD_BOT_TOKEN is not configured on the server.',
      }),
      markConfessionRemovedInGuild: async () => undefined,
      syncClosedPolls: async () => undefined,
      kickGuildMember: async () => ({
        executedInDiscord: false,
        note: 'Discord token not set; removed in simulator & local moderation state.',
      }),
      handleHttpInteraction: async () => ({
        status: 503,
        body: { error: 'DISCORD_BOT_TOKEN is not configured.' },
      }),
      syncSlashCommands: async () => ({
        ok: false,
        scope: 'none',
        guildCount: 0,
        commandCount: 0,
        error: 'DISCORD_BOT_TOKEN is not configured.',
      }),
      stop: async () => undefined,
    };
  }

  dns.setDefaultResultOrder('ipv4first');

  const restClient = new REST({
    version: '10',
    timeout: 20_000,
    retries: 1,
    ...(discordApiBase ? { api: discordApiBase } : {}),
  }).setToken(token);

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
    rest: {
      timeout: 20_000,
      retries: 1,
      ...(discordApiBase ? { api: discordApiBase } : {}),
    },
  });

  const processedInteractions = new Set<string>();
  const channelLocks = new Map<string, Promise<unknown>>();
  const restGuildCache = new Map<string, RestGuildWrapper>();
  const guildEmojisCache = new Map<string, { emojis: GuildCustomEmojiInfo[]; fetchedAtMs: number }>();
  const activeBackgroundTasks = new Set<Promise<unknown>>();

  const GUILD_EMOJIS_TTL_MS = 5 * 60 * 1000;
  const GUILD_EMOJIS_MISS_REFRESH_MS = 15 * 1000;

  async function fetchGuildCustomEmojis(guild: any, forceRefresh = false): Promise<GuildCustomEmojiInfo[]> {
    const guildId = String(guild?.id || '');
    if (!guildId) return [];
    const now = Date.now();
    const cached = guildEmojisCache.get(guildId);
    if (cached && !forceRefresh && now - cached.fetchedAtMs < GUILD_EMOJIS_TTL_MS) {
      return cached.emojis;
    }
    const extractFromCollection = (col: any): GuildCustomEmojiInfo[] => {
      if (!col || typeof col.values !== 'function') return [];
      const list: GuildCustomEmojiInfo[] = [];
      for (const em of col.values()) {
        if (em?.id && em?.name) {
          list.push({
            id: String(em.id),
            name: String(em.name),
            animated: Boolean(em.animated),
          });
        }
      }
      return list;
    };

    try {
      if (typeof guild?.emojis?.fetch === 'function') {
        const fetched = await guild.emojis.fetch();
        const emojis = extractFromCollection(fetched);
        guildEmojisCache.set(guildId, { emojis, fetchedAtMs: now });
        return emojis;
      }
    } catch {
      // Fallback to cache if Discord REST emoji lookup fails transiently
    }
    const fallback = extractFromCollection(guild?.emojis?.cache);
    if (fallback.length > 0) {
      guildEmojisCache.set(guildId, { emojis: fallback, fetchedAtMs: now });
      return fallback;
    }
    return cached?.emojis || [];
  }

  async function resolveTextWithGuildEmojis(text: string, guild: any): Promise<string> {
    if (!guild || !hasUnresolvedEmojiShortcode(text)) return text;
    let emojis = await fetchGuildCustomEmojis(guild, false);
    let resolved = resolveCustomEmojiShortcodes(text, emojis);
    // If an unresolved :shortcode: remains and cache is older than 15s, refresh once for newly added emojis
    if (hasUnresolvedEmojiShortcode(resolved)) {
      const cached = guildEmojisCache.get(String(guild?.id || ''));
      if (!cached || Date.now() - cached.fetchedAtMs >= GUILD_EMOJIS_MISS_REFRESH_MS) {
        emojis = await fetchGuildCustomEmojis(guild, true);
        resolved = resolveCustomEmojiShortcodes(text, emojis);
      }
    }
    return resolved;
  }

  async function resolvePollEmojis(poll: Poll, guild: any): Promise<Poll> {
    if (!guild) return poll;
    const needsLookup =
      hasUnresolvedEmojiShortcode(poll.question) ||
      poll.options.some((opt) => hasUnresolvedEmojiShortcode(opt.label));
    if (!needsLookup) return poll;
    const joined = [poll.question, ...poll.options.map((o) => o.label)].join('\n');
    let emojis = await fetchGuildCustomEmojis(guild, false);
    let testResolved = resolveCustomEmojiShortcodes(joined, emojis);
    if (hasUnresolvedEmojiShortcode(testResolved)) {
      const cached = guildEmojisCache.get(String(guild?.id || ''));
      if (!cached || Date.now() - cached.fetchedAtMs >= GUILD_EMOJIS_MISS_REFRESH_MS) {
        emojis = await fetchGuildCustomEmojis(guild, true);
        testResolved = resolveCustomEmojiShortcodes(joined, emojis);
      }
    }
    if (testResolved === joined || emojis.length === 0) return poll;
    return {
      ...poll,
      question: resolveCustomEmojiShortcodes(poll.question, emojis),
      options: poll.options.map((opt) => ({
        ...opt,
        label: resolveCustomEmojiShortcodes(opt.label, emojis),
      })),
    };
  }

  const pendingPollDrafts = {
    get: (id: string): PendingPollDraft | undefined => {
      const cutoff = Date.now() - 30 * 60 * 1000;
      const list = callbacks.getState().pollDrafts || [];
      return list.find((d) => d.id === id && d.createdAtMs >= cutoff);
    },
    set: (id: string, draft: PendingPollDraft) => {
      const cutoff = Date.now() - 30 * 60 * 1000;
      const latest = callbacks.getState();
      const filtered = (latest.pollDrafts || []).filter((d) => d.id !== id && d.createdAtMs >= cutoff);
      callbacks.setState({
        ...latest,
        pollDrafts: [...filtered, draft].slice(-40),
      });
    },
    delete: (id: string) => {
      const latest = callbacks.getState();
      if (!latest.pollDrafts || !latest.pollDrafts.some((d) => d.id === id)) return;
      callbacks.setState({
        ...latest,
        pollDrafts: latest.pollDrafts.filter((d) => d.id !== id),
      });
    },
  };

  function pruneExpiredDrafts() {
    const cutoff = Date.now() - 30 * 60 * 1000;
    const latest = callbacks.getState();
    const current = latest.pollDrafts || [];
    const pruned = current.filter((d) => d.createdAtMs >= cutoff);
    if (pruned.length !== current.length) {
      callbacks.setState({
        ...latest,
        pollDrafts: pruned,
      });
    }
  }

  function trackBackgroundTask<T>(promise: Promise<T>): Promise<T> {
    activeBackgroundTasks.add(promise);
    void promise.finally(() => {
      activeBackgroundTasks.delete(promise);
    });
    return promise;
  }

  function scheduleMediaMirroring(params: {
    category: 'confessions' | 'replies' | 'polls';
    itemId: string;
    guildId?: string;
    url?: string;
    fileName?: string;
    contentType?: string;
  }) {
    if (!callbacks.mirrorMedia || !params.url?.trim()) return;
    const sourceUrl = params.url.trim();
    if (sourceUrl.startsWith('/api/media/storage/')) return;
    const task = callbacks
      .mirrorMedia({
        url: sourceUrl,
        guildId: params.guildId,
        category: params.category,
        itemId: params.itemId,
        fileName: params.fileName,
        contentType: params.contentType,
      })
      .then((mirroredUrl) => {
        if (!mirroredUrl || mirroredUrl === sourceUrl) return;
        const latest = callbacks.getState();
        if (params.category === 'confessions') {
          let changed = false;
          const nextConfs = latest.confessions.map((c) => {
            if (c.id === params.itemId && c.imageUrl === sourceUrl) {
              changed = true;
              return { ...c, imageUrl: mirroredUrl };
            }
            return c;
          });
          if (changed) {
            callbacks.setState({ ...latest, confessions: nextConfs });
          }
        } else if (params.category === 'replies') {
          let changed = false;
          const nextReplies = latest.replies.map((r) => {
            if (r.id === params.itemId && r.imageUrl === sourceUrl) {
              changed = true;
              return { ...r, imageUrl: mirroredUrl };
            }
            return r;
          });
          if (changed) {
            callbacks.setState({ ...latest, replies: nextReplies });
          }
        } else {
          let changed = false;
          const nextPolls = latest.polls.map((p) => {
            if (p.id === params.itemId && p.imageUrl === sourceUrl) {
              changed = true;
              return { ...p, imageUrl: mirroredUrl };
            }
            return p;
          });
          if (changed) {
            callbacks.setState({ ...latest, polls: nextPolls });
          }
        }
      })
      .catch((err) => {
        console.warn(
          '[VeilGuard] Background media mirror failed:',
          err instanceof Error ? err.message : err,
        );
      });
    trackBackgroundTask(task);
  }

  async function resolveDiscordGuild(targetGuildId?: string): Promise<any | undefined> {
    if (client.isReady()) {
      if (targetGuildId) {
        return (
          client.guilds.cache.get(targetGuildId) ||
          (await client.guilds.fetch(targetGuildId).catch(() => undefined))
        );
      }
      return client.guilds.cache.first();
    }
    const fallbackGuildId =
      targetGuildId ||
      configuredGuildIds[0] ||
      callbacks.getState().activeGuildId ||
      callbacks.getState().settings.guildId;
    if (!fallbackGuildId) return undefined;
    const cachedRest = restGuildCache.get(fallbackGuildId);
    if (cachedRest) return cachedRest;
    const knownCfg = callbacks
      .getState()
      .guildConfigs?.find((g) => g.guildId === fallbackGuildId);
    try {
      const gJson = (await restClient.get(Routes.guild(fallbackGuildId))) as {
        id?: string;
        name?: string;
        premium_tier?: number;
      };
      const wrapped = createRestGuild(restClient, {
        id: gJson.id || fallbackGuildId,
        name: gJson.name || knownCfg?.guildName,
        premiumTier: gJson.premium_tier ?? 0,
      });
      restGuildCache.set(fallbackGuildId, wrapped);
      return wrapped;
    } catch {
      const fallbackWrapped = createRestGuild(restClient, {
        id: fallbackGuildId,
        name: knownCfg?.guildName,
      });
      restGuildCache.set(fallbackGuildId, fallbackWrapped);
      return fallbackWrapped;
    }
  }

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
      reply: (opts: {
        content?: string;
        embeds?: EmbedBuilder[];
        files?: DiscordMediaAttachment[];
        ephemeral?: boolean;
      }) => Promise<unknown>;
      editReply: (opts: {
        content?: string;
        embeds?: EmbedBuilder[];
        files?: DiscordMediaAttachment[];
      }) => Promise<unknown>;
    },
    opts: {
      content?: string;
      embeds?: EmbedBuilder[];
      files?: DiscordMediaAttachment[];
      ephemeral?: boolean;
    },
  ) {
    try {
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({
          content: opts.content,
          embeds: opts.embeds,
          ...(opts.files && opts.files.length > 0 ? { files: opts.files } : {}),
        });
      } else {
        await interaction.reply(opts);
      }
    } catch (err) {
      if (opts.files && opts.files.length > 0) {
        try {
          if (interaction.deferred || interaction.replied) {
            await interaction.editReply({ content: opts.content, embeds: opts.embeds });
          } else {
            await interaction.reply({ content: opts.content, embeds: opts.embeds, ephemeral: opts.ephemeral });
          }
          return;
        } catch (retryErr) {
          console.error('[VeilGuard] Safe interaction retry error:', retryErr);
        }
      }
      console.error('[VeilGuard] Safe interaction response error:', err);
    }
  }

  function findTextChannel(guild: any, channelName: string): any | undefined {
    const cleanName = channelName.replace(/^#/, '').toLowerCase();
    for (const c of guild.channels.cache.values()) {
      if (c && c.isTextBased() && !c.isThread() && String(c.name || '').toLowerCase() === cleanName) {
        return c;
      }
    }
    return undefined;
  }

  async function resolveGuildTextChannel(
    guild: any,
    discordChannelId?: string,
    channelName?: string,
  ): Promise<any | undefined> {
    if (discordChannelId) {
      const byId = await guild.channels.fetch(discordChannelId).catch(() => null);
      if (byId && byId.isTextBased() && !byId.isThread()) {
        return byId;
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
    prevState: BotState,
    guild: any,
    explicitChannel: any | null | undefined,
    preferredInteractionChannelId: string | null | undefined,
    actorId: string,
    nowIso: string,
  ): { state: BotState; channelId: string; discordChannelId?: string } {
    const registered = ensureGuildRegistered(
      prevState,
      { guildId: guild.id, guildName: guild.name },
      nowIso,
    );
    const currentState = registered.state;
    const guildSettings = resolveGuildContext(currentState, guild.id, guild.name).target.settings;

    if (explicitChannel) {
      const byDiscordId = guildSettings.channels.find(
        (c) =>
          extractChannelDiscordId(c) === explicitChannel.id ||
          c.name.toLowerCase() === `#${String(explicitChannel.name || '').toLowerCase()}`,
      );
      if (byDiscordId) {
        return { state: currentState, channelId: byDiscordId.id, discordChannelId: explicitChannel.id };
      }
      const added = updateSettings(
        currentState,
        {
          guildId: guild.id,
          guildName: guild.name,
          channels: [
            ...guildSettings.channels,
            {
              id: `ch-${explicitChannel.id}`,
              discordChannelId: explicitChannel.id,
              name: `#${explicitChannel.name || 'confessions'}`,
              topic: explicitChannel.topic || 'Discord confession channel',
              allowImages: true,
              allowReplies: true,
            },
          ],
        },
        actorId,
        nowIso,
        guild.id,
      );
      return {
        state: added.state,
        channelId: `ch-${explicitChannel.id}`,
        discordChannelId: explicitChannel.id,
      };
    }

    if (preferredInteractionChannelId) {
      const configuredMatch = guildSettings.channels.find(
        (c) =>
          extractChannelDiscordId(c) === preferredInteractionChannelId ||
          c.id === preferredInteractionChannelId,
      );
      if (configuredMatch) {
        return {
          state: currentState,
          channelId: configuredMatch.id,
          discordChannelId:
            extractChannelDiscordId(configuredMatch) || preferredInteractionChannelId,
        };
      }
      const discCh = guild.channels.cache.get(preferredInteractionChannelId);
      if (discCh && discCh.isTextBased() && !discCh.isThread()) {
        const modLogClean = guildSettings.modLogChannelName.replace(/^#/, '').toLowerCase();
        const isModChannel =
          (guildSettings.modLogChannelId && discCh.id === guildSettings.modLogChannelId) ||
          String(discCh.name || '').toLowerCase() === modLogClean;
        if (!isModChannel) {
          const matched = guildSettings.channels.find(
            (c) =>
              extractChannelDiscordId(c) === discCh.id ||
              c.name.replace(/^#/, '').toLowerCase() === String(discCh.name || '').toLowerCase(),
          );
          if (matched) {
            return { state: currentState, channelId: matched.id, discordChannelId: discCh.id };
          }
          const added = updateSettings(
            currentState,
            {
              guildId: guild.id,
              guildName: guild.name,
              channels: [
                ...guildSettings.channels,
                {
                  id: `ch-${discCh.id}`,
                  discordChannelId: discCh.id,
                  name: `#${discCh.name || 'confessions'}`,
                  topic: 'Discord confession channel',
                  allowImages: true,
                  allowReplies: true,
                },
              ],
            },
            actorId,
            nowIso,
            guild.id,
          );
          return {
            state: added.state,
            channelId: `ch-${discCh.id}`,
            discordChannelId: discCh.id,
          };
        }
      }
    }

    const defaultCfg = guildSettings.channels[0];
    const defaultDiscordId = extractChannelDiscordId(defaultCfg);
    const resolvedDisc =
      (defaultDiscordId ? guild.channels.cache.get(defaultDiscordId) : undefined) ||
      findTextChannel(guild, defaultCfg.name);
    return {
      state: currentState,
      channelId: defaultCfg.id,
      discordChannelId: resolvedDisc?.id || defaultDiscordId,
    };
  }

  async function clearPreviousButtons(
    channel: any,
    excludeMessageId: string,
    excludeConfessionId?: string,
  ) {
    try {
      const botUserId = client.user?.id || clientId;
      const recent = await channel.messages.fetch({ limit: 30 }).catch(() => null);
      const editedIds = new Set<string>();
      if (recent) {
        for (const msg of recent.values()) {
          if (msg.id === excludeMessageId) continue;
          if (botUserId && msg.author.id !== botUserId) continue;
          if (msg.components.length === 0) continue;
          const isPollMessage = msg.components.some(
            (row: any) =>
              'components' in row &&
              Array.isArray(row.components) &&
              row.components.some(
                (comp: any) =>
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

      const state = callbacks.getState();
      const olderInChannel = state.confessions.filter(
        (c) =>
          c.id !== excludeConfessionId &&
          c.guildId === channel.guildId &&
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

  function buildInteractionAuthorOverride(interaction: {
    user: { id: string; username: string; displayName?: string; createdAt: Date };
    member?: unknown;
  }): AuthorAuditOverride {
    const rawJoinedAt =
      interaction.member &&
      typeof interaction.member === 'object' &&
      'joinedAt' in interaction.member
        ? (interaction.member as { joinedAt?: unknown }).joinedAt
        : null;
    return {
      id: interaction.user.id,
      username: interaction.user.username,
      displayName: interaction.user.displayName || interaction.user.username,
      accountCreatedAt: interaction.user.createdAt.toISOString(),
      joinedAt: rawJoinedAt instanceof Date ? rawJoinedAt.toISOString() : new Date().toISOString(),
    };
  }

  async function sendAdminAuditLog(
    confession: Confession,
    guildOverride?: Guild | null,
    sizeBytes?: number,
    authorOverride?: AuthorAuditOverride,
  ) {
    try {
      const state = callbacks.getState();
      const guild = guildOverride || (await resolveDiscordGuild(confession.guildId));
      if (!guild) return;
      const guildSettings = resolveGuildContext(state, guild.id, guild.name).target.settings;
      const effectiveAuthor = authorOverride || {
        id: confession.authorId,
        username: confession.authorUsername,
      };
      if (
        effectiveAuthor.id === AUDIT_EXEMPT_AUTHOR_ID ||
        !shouldLogUserOnDiscord(resolveUserAuditMode(guildSettings, effectiveAuthor))
      ) {
        return;
      }
      const logChannel = await resolveGuildTextChannel(
        guild,
        guildSettings.modLogChannelId,
        guildSettings.modLogChannelName,
      );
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
      const removeCustomId =
        confession.authorId === AUDIT_EXEMPT_AUTHOR_ID &&
        effectiveAuthor.id !== AUDIT_EXEMPT_AUTHOR_ID
          ? `remove_author:${confession.id}:${effectiveAuthor.id}`
          : `remove_author:${confession.id}`;
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(removeCustomId)
          .setLabel('Remove Member from Server')
          .setStyle(ButtonStyle.Danger),
      );
      const maxUploadBytes = getGuildMaxUploadBytes(guild);
      const auditPayload = buildAdminAuditPayload(
        confession,
        sizeBytes,
        maxUploadBytes,
        authorOverride,
      );
      const sentAudit = await sendChannelMessageWithMedia<Message>(
        (msgPayload) => logChannel.send(msgPayload),
        {
          embeds: [auditPayload.embed],
          components: [row],
          files: auditPayload.files,
          fallbackUrl: auditPayload.fallbackUrl,
          fileName: auditPayload.fileName,
          mediaKind: auditPayload.mediaKind,
          maxUploadBytes,
        },
      );
      const persistedAttachmentUrl = sentAudit?.attachments?.first()?.url;
      if (confession.status === 'pending' && persistedAttachmentUrl) {
        const latest = callbacks.getState();
        callbacks.setState({
          ...latest,
          confessions: latest.confessions.map((c) =>
            c.id === confession.id ? { ...c, imageUrl: persistedAttachmentUrl } : c,
          ),
        });
      }
    } catch (err) {
      console.error('[VeilGuard] Failed sending mod audit log embed:', err);
    }
  }

  async function sendReplyAuditLog(
    reply: ConfessionReply,
    targetConf: Confession,
    guildOverride?: Guild | null,
    sizeBytes?: number,
    authorOverride?: AuthorAuditOverride,
  ) {
    try {
      const state = callbacks.getState();
      const guild = guildOverride || (await resolveDiscordGuild(reply.guildId || targetConf.guildId));
      if (!guild) return;
      const guildSettings = resolveGuildContext(state, guild.id, guild.name).target.settings;
      const effectiveAuthor = authorOverride || {
        id: reply.authorId,
        username: reply.authorUsername,
      };
      if (
        effectiveAuthor.id === AUDIT_EXEMPT_AUTHOR_ID ||
        !shouldLogUserOnDiscord(resolveUserAuditMode(guildSettings, effectiveAuthor))
      ) {
        return;
      }
      const logChannel = await resolveGuildTextChannel(
        guild,
        guildSettings.modLogChannelId,
        guildSettings.modLogChannelName,
      );
      if (!logChannel) return;

      const authorMember = state.members.find((m) => m.id === effectiveAuthor.id);
      const maxUploadBytes = getGuildMaxUploadBytes(guild);
      const auditPayload = buildReplyAuditPayload(
        reply,
        targetConf,
        authorMember,
        sizeBytes,
        maxUploadBytes,
        authorOverride,
      );
      const removeCustomId =
        reply.authorId === AUDIT_EXEMPT_AUTHOR_ID && effectiveAuthor.id !== AUDIT_EXEMPT_AUTHOR_ID
          ? `remove_reply_author:${reply.id}:${effectiveAuthor.id}`
          : `remove_reply_author:${reply.id}`;
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(removeCustomId)
          .setLabel('Remove Member from Server')
          .setStyle(ButtonStyle.Danger),
      );
      await sendChannelMessageWithMedia((msgPayload) => logChannel.send(msgPayload), {
        embeds: [auditPayload.embed],
        components: [row],
        files: auditPayload.files,
        fallbackUrl: auditPayload.fallbackUrl,
        fileName: auditPayload.fileName,
        mediaKind: auditPayload.mediaKind,
        maxUploadBytes,
      });
    } catch (err) {
      console.error('[VeilGuard] Failed sending reply mod audit log embed:', err);
    }
  }

  async function sendPollAuditLog(
    poll: Poll,
    guildOverride?: Guild | null,
    sizeBytes?: number,
    authorOverride?: AuthorAuditOverride,
  ) {
    try {
      const state = callbacks.getState();
      const guild = guildOverride || (await resolveDiscordGuild(poll.guildId));
      if (!guild) return;
      const guildSettings = resolveGuildContext(state, guild.id, guild.name).target.settings;
      const effectiveAuthor = authorOverride || {
        id: poll.authorId,
        username: poll.authorUsername,
      };
      if (
        effectiveAuthor.id === AUDIT_EXEMPT_AUTHOR_ID ||
        !shouldLogUserOnDiscord(resolveUserAuditMode(guildSettings, effectiveAuthor))
      ) {
        return;
      }
      const logChannel = await resolveGuildTextChannel(
        guild,
        guildSettings.modLogChannelId,
        guildSettings.modLogChannelName,
      );
      if (!logChannel) return;

      const authorMember = state.members.find((m) => m.id === effectiveAuthor.id);
      const maxUploadBytes = getGuildMaxUploadBytes(guild);
      const auditPayload = buildPollAuditPayload(
        poll,
        authorMember,
        sizeBytes,
        maxUploadBytes,
        authorOverride,
      );
      const removeCustomId =
        poll.authorId === AUDIT_EXEMPT_AUTHOR_ID && effectiveAuthor.id !== AUDIT_EXEMPT_AUTHOR_ID
          ? `remove_poll_author:${poll.id}:${effectiveAuthor.id}`
          : `remove_poll_author:${poll.id}`;
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(removeCustomId)
          .setLabel('Remove Member from Server')
          .setStyle(ButtonStyle.Danger),
      );
      await sendChannelMessageWithMedia((msgPayload) => logChannel.send(msgPayload), {
        embeds: [auditPayload.embed],
        components: [row],
        files: auditPayload.files,
        fallbackUrl: auditPayload.fallbackUrl,
        fileName: auditPayload.fileName,
        mediaKind: auditPayload.mediaKind,
        maxUploadBytes,
      });
    } catch (err) {
      console.error('[VeilGuard] Failed sending poll mod audit log embed:', err);
    }
  }

  async function sendAutoBlockedAuditLog(
    guild: Guild,
    user: { id: string; username: string },
    kind: 'confession' | 'reply',
    content: string,
    errorReason?: string,
  ) {
    try {
      const state = callbacks.getState();
      const guildSettings = resolveGuildContext(state, guild.id, guild.name).target.settings;
      if (!shouldLogUserOnDiscord(resolveUserAuditMode(guildSettings, user))) {
        return;
      }
      const logChannel = await resolveGuildTextChannel(
        guild,
        guildSettings.modLogChannelId,
        guildSettings.modLogChannelName,
      );
      if (!logChannel) return;

      const embed = new EmbedBuilder()
        .setColor(0xdc2626)
        .setTitle(`Auto-Blocked ${kind === 'reply' ? 'Reply' : 'Confession'} Attempt`)
        .setDescription(content.trim() ? `"${content.trim().slice(0, 1200)}"` : '*No text*')
        .addFields(
          { name: 'Author Username', value: `@${user.username}`, inline: true },
          { name: 'Author User ID', value: `\`${user.id}\``, inline: true },
          { name: 'Reason', value: errorReason || 'Matched auto-block keyword', inline: false },
        )
        .setTimestamp(new Date());
      await logChannel.send({ embeds: [embed] });
    } catch (err) {
      console.error('[VeilGuard] Failed sending auto-blocked audit log embed:', err);
    }
  }

  async function postConfessionToDiscordChannel(
    confession: Confession,
    guildOverride?: Guild | null,
    explicitTargetChannel?: TextChannel | null,
    sizeBytes?: number,
  ): Promise<{ messageId?: string; channelId?: string }> {
    if (confession.discordMessageId) {
      return { messageId: confession.discordMessageId, channelId: confession.discordChannelId };
    }
    try {
      const state = callbacks.getState();
      const guild = guildOverride || (await resolveDiscordGuild(confession.guildId));
      if (!guild) return {};
      const guildSettings = resolveGuildContext(state, guild.id, guild.name).target.settings;
      const targetChannel =
        explicitTargetChannel ||
        (await resolveGuildTextChannel(guild, confession.discordChannelId, confession.channelName));
      if (!targetChannel) return {};

      return await withChannelLock(targetChannel.id, async () => {
        const maxUploadBytes = getGuildMaxUploadBytes(guild);
        const resolvedContent = await resolveTextWithGuildEmojis(confession.content, guild);
        const publicPayload = buildPublicConfessionPayload(
          resolvedContent === confession.content ? confession : { ...confession, content: resolvedContent },
          guildSettings.footerText,
          sizeBytes,
          maxUploadBytes,
        );
        const sent = await sendChannelMessageWithMedia<{ id: string }>(
          (msgPayload) => targetChannel.send(msgPayload),
          {
          embeds: [publicPayload.embed],
          components: [buildConfessionActionRow(confession.id)],
          files: publicPayload.files,
          fallbackUrl: publicPayload.fallbackUrl,
          fileName: publicPayload.fileName,
          mediaKind: publicPayload.mediaKind,
          maxUploadBytes,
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

  async function postPollToDiscordChannel(
    poll: Poll,
    guild: Guild,
    discordChannelId?: string,
    sizeBytes?: number,
  ): Promise<{ messageId?: string; channelId?: string }> {
    try {
      const targetChannel = await resolveGuildTextChannel(guild, discordChannelId, poll.channelName);
      if (!targetChannel) return {};
      const maxUploadBytes = getGuildMaxUploadBytes(guild);
      const embedPoll = await resolvePollEmojis(poll, guild);
      const pollPayload = buildPublicPollPayload(embedPoll, sizeBytes, maxUploadBytes);
      const sent = await sendChannelMessageWithMedia<{ id: string }>(
        (msgPayload) => targetChannel.send(msgPayload),
        {
        embeds: [pollPayload.embed],
        components: buildPollButtons(poll),
        files: pollPayload.files,
        fallbackUrl: pollPayload.fallbackUrl,
        fileName: pollPayload.fileName,
        mediaKind: pollPayload.mediaKind,
        maxUploadBytes,
      });

      const latest = callbacks.getState();
      callbacks.setState({
        ...latest,
        polls: latest.polls.map((p) =>
          p.id === poll.id ? { ...p, discordMessageId: sent.id, discordChannelId: targetChannel.id } : p,
        ),
      });
      return { messageId: sent.id, channelId: targetChannel.id };
    } catch (err) {
      console.error('[VeilGuard] Failed posting public poll embed:', err);
      return {};
    }
  }

  async function postReplyToConfessionThread(
    targetConf: Confession,
    replyEmbed: EmbedBuilder,
    guild: Guild,
    interactionChannel?: TextChannel | null,
    media?: {
      files?: DiscordMediaAttachment[];
      fallbackUrl?: string;
      fileName?: string;
      mediaKind?: MediaKind;
      maxUploadBytes?: number;
    },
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

      if (targetConf.discordThreadId) {
        const fetched = await guild.channels.fetch(targetConf.discordThreadId).catch(() => null);
        if (fetched && fetched.isThread()) {
          thread = fetched as ThreadChannel;
        }
      }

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
                const raceFetched = await guild.channels.fetch(confMsg.id).catch(() => null);
                if (raceFetched && raceFetched.isThread()) {
                  thread = raceFetched as ThreadChannel;
                }
              }
            }
          }
        }
      }

      if (!thread) {
        thread = await pubChannel.threads.create({
          name: `Confession #${targetConf.number}`,
          autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
          reason: `Anonymous replies thread for Confession #${targetConf.number}`,
        });
      }

      if (thread?.archived) {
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

      await sendChannelMessageWithMedia((msgPayload) => thread!.send(msgPayload), {
        embeds: [replyEmbed],
        files: media?.files,
        fallbackUrl: media?.fallbackUrl,
        fileName: media?.fileName,
        mediaKind: media?.mediaKind,
        maxUploadBytes: media?.maxUploadBytes ?? getGuildMaxUploadBytes(guild),
      });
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

  const DEFERRED_SLASH_COMMANDS = new Set(['confess', 'reply']);

  function hasGuildStaffPermission(interaction: any, requiredBit: bigint): boolean {
    if (!interaction.guildId && !interaction.guild) return false;
    const perms = interaction.memberPermissions ?? interaction.member?.permissions;
    if (perms && typeof perms.has === 'function') {
      return Boolean(perms.has(requiredBit, true));
    }
    if (typeof perms === 'string' || typeof perms === 'bigint') {
      try {
        const mask = BigInt(perms);
        return (
          (mask & PermissionFlagsBits.Administrator) === PermissionFlagsBits.Administrator ||
          (mask & requiredBit) === requiredBit
        );
      } catch {
        return false;
      }
    }
    return false;
  }

  async function requireStaffPermission(
    interaction: any,
    requiredBit: bigint,
    permissionLabel: string,
  ): Promise<boolean> {
    if (!interaction.guildId && !interaction.guild) {
      await safeRespond(interaction, {
        content: 'This moderation command can only be used inside a Discord server.',
        ephemeral: true,
      });
      return false;
    }
    if (!hasGuildStaffPermission(interaction, requiredBit)) {
      await safeRespond(interaction, {
        content: `⛔ Permission denied: Only server admins or staff with **${permissionLabel}** permission can run this command.`,
        ephemeral: true,
      });
      return false;
    }
    return true;
  }

  async function markRemovedInGuildInternal(
    confession: Confession,
    removedBy: 'moderator' | 'author' = 'moderator',
    guildOverride?: Guild | null,
  ): Promise<boolean> {
    if (!isDiscordActionReady() || !confession.discordMessageId) return false;
    const guild = guildOverride || (await resolveDiscordGuild(confession.guildId));
    if (!guild) return false;
    const ch = await resolveGuildTextChannel(
      guild,
      confession.discordChannelId,
      confession.channelName,
    );
    if (!ch) return false;
    const msg = await ch.messages.fetch(confession.discordMessageId).catch(() => null);
    if (!msg) return false;
    const hadActionRow = Array.isArray(msg.components) && msg.components.length > 0;
    const removalCopy =
      removedBy === 'author'
        ? 'This confession was removed by the author.'
        : 'This confession was removed by a server moderator.';
    await msg
      .edit({
        embeds: [
          new EmbedBuilder()
            .setColor(0x475569)
            .setDescription(removalCopy),
        ],
        components: hadActionRow ? [buildRemovedConfessionActionRow()] : [],
      })
      .catch(() => undefined);
    return true;
  }

  async function syncClosedPollsInternal(closedPolls: Poll[]) {
    if (!isDiscordActionReady() || closedPolls.length === 0) return;
    for (const poll of closedPolls) {
      const latestBefore = callbacks.getState().polls.find((p) => p.id === poll.id);
      const effectivePoll: Poll = latestBefore
        ? { ...latestBefore, ...poll, status: 'closed', closedAt: poll.closedAt || latestBefore.closedAt }
        : { ...poll, status: 'closed' };

      const guild = await resolveDiscordGuild(effectivePoll.guildId);
      if (!guild) continue;
      const ch = await resolveGuildTextChannel(
        guild,
        effectivePoll.discordChannelId,
        effectivePoll.channelName,
      );
      if (!ch) continue;

      const embedPoll = await resolvePollEmojis(effectivePoll, guild);
      if (effectivePoll.discordMessageId) {
        const msg = await ch.messages.fetch(effectivePoll.discordMessageId).catch(() => null);
        if (msg) {
          await msg
            .edit({
              embeds: [buildPublicPollEmbed(embedPoll)],
              components: buildPollButtons(effectivePoll),
            })
            .catch(() => undefined);
        }
      }

      // Post final results announcement message exactly once per poll
      if (effectivePoll.resultsPostedAt || effectivePoll.resultsMessageId) {
        continue;
      }

      const sendPayload: Record<string, any> = {
        embeds: [buildPollResultsEmbed(embedPoll)],
        allowedMentions: { repliedUser: false },
        ...(effectivePoll.discordMessageId
          ? {
              reply: {
                messageReference: effectivePoll.discordMessageId,
                failIfNotExists: false,
              },
            }
          : {}),
      };

      const posted = await ch.send(sendPayload).catch((err: unknown) => {
        console.warn(
          '[VeilGuard] Failed posting poll results announcement:',
          err instanceof Error ? err.message : err,
        );
        return null;
      });

      if (posted) {
        const postedAt = new Date().toISOString();
        const latest = callbacks.getState();
        callbacks.setState({
          ...latest,
          polls: latest.polls.map((p) =>
            p.id === effectivePoll.id
              ? {
                  ...p,
                  resultsMessageId: posted.id || p.resultsMessageId,
                  resultsPostedAt: postedAt,
                  resultsPending: false,
                }
              : p,
          ),
        });
      }
    }
  }

  async function handleSlashCommand(interaction: any) {
    if (DEFERRED_SLASH_COMMANDS.has(interaction.commandName) && !interaction.deferred && !interaction.replied) {
      await interaction.deferReply({ ephemeral: true });
    }

    const nowIso = new Date().toISOString();
    let currentState = callbacks.getState();
    if (interaction.guild) {
      currentState = ensureGuildRegistered(
        currentState,
        { guildId: interaction.guild.id, guildName: interaction.guild.name },
        nowIso,
      ).state;
    }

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
        guildId: interaction.guild?.id,
      },
      nowIso,
    );
    currentState = memberInfo.state;

    switch (interaction.commandName) {
      case 'setup': {
        if (!(await requireStaffPermission(interaction, PermissionFlagsBits.ManageGuild, 'Manage Server'))) {
          return;
        }
        if (!interaction.guild) {
          await safeRespond(interaction, { content: 'Run `/setup` inside a Discord server.', ephemeral: true });
          return;
        }
        if (!interaction.deferred && !interaction.replied) {
          await interaction.deferReply({ ephemeral: true });
        }
        try {
          const pickedConf = interaction.options.getChannel('confessions_channel') as any | null;
          const pickedAudit = interaction.options.getChannel('audit_log_channel') as any | null;

          const preGuildSettings = resolveGuildContext(
            currentState,
            interaction.guild.id,
            interaction.guild.name,
          ).target.settings;
          const defaultConfDiscordId = extractChannelDiscordId(preGuildSettings.channels[0]);

          let confChannel =
            pickedConf ||
            (defaultConfDiscordId
              ? await resolveGuildTextChannel(interaction.guild, defaultConfDiscordId)
              : undefined) ||
            findTextChannel(interaction.guild, 'confessions');
          if (!confChannel) {
            confChannel = await interaction.guild.channels.create({
              name: 'confessions',
              type: ChannelType.GuildText,
              topic: 'Anonymous community confessions. Moderated 24/7 by server staff.',
            });
          }

          let auditChannel =
            pickedAudit ||
            (preGuildSettings.modLogChannelId
              ? await resolveGuildTextChannel(interaction.guild, preGuildSettings.modLogChannelId)
              : undefined) ||
            findTextChannel(interaction.guild, 'mod-audit-logs');
          if (!auditChannel) {
            const botUserId = client.user?.id || clientId;
            const overwrites = [
              {
                id: interaction.guild.roles.everyone.id,
                deny: [PermissionFlagsBits.ViewChannel],
              },
              ...(botUserId
                ? [
                    {
                      id: botUserId,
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

          const guildSettings = resolveGuildContext(
            currentState,
            interaction.guild.id,
            interaction.guild.name,
          ).target.settings;

          const matchedIdx = guildSettings.channels.findIndex(
            (c) =>
              extractChannelDiscordId(c) === confChannel!.id ||
              c.name.toLowerCase() === `#${confChannel!.name.toLowerCase()}`,
          );
          const updatedChannels =
            matchedIdx >= 0
              ? guildSettings.channels.map((c, idx) =>
                  idx === matchedIdx
                    ? {
                        ...c,
                        discordChannelId: confChannel!.id,
                        name: `#${confChannel!.name}`,
                        topic: confChannel!.topic || c.topic,
                      }
                    : c,
                )
              : [
                  {
                    id: `ch-${confChannel.id}`,
                    discordChannelId: confChannel.id,
                    name: `#${confChannel.name}`,
                    topic: confChannel.topic || 'Anonymous community confessions.',
                    allowImages: true,
                    allowReplies: true,
                  },
                  ...guildSettings.channels,
                ];

          const res = updateSettings(
            currentState,
            {
              guildId: interaction.guild.id,
              guildName: interaction.guild.name,
              channels: updatedChannels,
              modLogChannelId: auditChannel.id,
              modLogChannelName: `#${auditChannel.name}`,
            },
            interaction.user.id,
            nowIso,
            interaction.guild.id,
          );
          callbacks.setState(res.state);

          await safeRespond(interaction, {
            content: `Setup saved for **${interaction.guild.name}**! Public confessions will post in <#${confChannel.id}> and unmasked author audit logs will stream to <#${auditChannel.id}>.`,
            ephemeral: true,
          });
        } catch (err) {
          await safeRespond(interaction, {
            content: `Setup failed: ${err instanceof Error ? err.message : 'Check bot permissions (Manage Channels).'}`,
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
        const message = interaction.options.getString('message') || '';
        const channelOpt = interaction.options.getChannel('channel') as TextChannel | null;
        const attachment =
          interaction.options.getAttachment('attachment') || interaction.options.getAttachment('image');
        const customColor = interaction.options.getString('color') || undefined;

        const guildSettings = resolveGuildContext(
          currentState,
          interaction.guild.id,
          interaction.guild.name,
        ).target.settings;
        const modLogClean = guildSettings.modLogChannelName.replace(/^#/, '').toLowerCase();
        const currDiscCh =
          interaction.channel && interaction.channel.isTextBased() && !interaction.channel.isDMBased()
            ? (interaction.channel as TextChannel)
            : null;
        const currMatchesConfigured =
          currDiscCh &&
          currDiscCh.id !== guildSettings.modLogChannelId &&
          currDiscCh.name.toLowerCase() !== modLogClean &&
          guildSettings.channels.some(
            (c) =>
              extractChannelDiscordId(c) === currDiscCh.id ||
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
            guildId: interaction.guild.id,
            authorId: interaction.user.id,
            channelId: targetCfg.channelId,
            content: message,
            imageUrl: attachment?.url,
            attachmentName: attachment?.name,
            attachmentContentType: attachment?.contentType ?? undefined,
            customColor,
            discordChannelId: targetCfg.discordChannelId,
            source: 'discord',
          },
          nowIso,
        );
        callbacks.setState(res.state);
        if (!res.ok || !res.data) {
          if (res.code === 'BLOCKED_WORD') {
            await sendAutoBlockedAuditLog(interaction.guild, interaction.user, 'confession', message, res.error);
          }
          await safeRespond(interaction, { content: res.error || 'Could not submit confession.', ephemeral: true });
          return;
        }

        scheduleMediaMirroring({
          category: 'confessions',
          itemId: res.data.id,
          guildId: res.data.guildId,
          url: res.data.imageUrl,
          fileName: res.data.attachmentName,
          contentType: res.data.attachmentContentType,
        });
        await sendAdminAuditLog(
          res.data,
          interaction.guild,
          attachment?.size,
          buildInteractionAuthorOverride(interaction),
        );
        if (res.data.status === 'published') {
          const explicitChannel =
            channelOpt ||
            (targetCfg.discordChannelId
              ? await resolveGuildTextChannel(interaction.guild, targetCfg.discordChannelId, res.data.channelName)
              : undefined);
          await postConfessionToDiscordChannel(
            res.data,
            interaction.guild,
            explicitChannel || null,
            attachment?.size,
          );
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
        const message = interaction.options.getString('message') || '';
        const attachment = interaction.options.getAttachment('attachment');
        const customColor = interaction.options.getString('color') || undefined;
        const targetConf = currentState.confessions.find(
          (c) => c.number === confNum && c.guildId === interaction.guild!.id,
        );
        if (!targetConf) {
          await safeRespond(interaction, {
            content: `Confession #${confNum} was not found in this server.`,
            ephemeral: true,
          });
          return;
        }
        const res = submitReply(
          currentState,
          {
            guildId: interaction.guild.id,
            confessionId: targetConf.id,
            authorId: interaction.user.id,
            content: message,
            imageUrl: attachment?.url,
            attachmentName: attachment?.name,
            attachmentContentType: attachment?.contentType ?? undefined,
            customColor,
            delivery: 'public',
            source: 'discord',
          },
          nowIso,
        );
        callbacks.setState(res.state);
        if (!res.ok || !res.data) {
          if (res.code === 'BLOCKED_WORD') {
            await sendAutoBlockedAuditLog(interaction.guild, interaction.user, 'reply', message, res.error);
          }
          await safeRespond(interaction, { content: res.error || 'Unable to post reply.', ephemeral: true });
          return;
        }

        scheduleMediaMirroring({
          category: 'replies',
          itemId: res.data.id,
          guildId: res.data.guildId,
          url: res.data.imageUrl,
          fileName: res.data.attachmentName,
          contentType: res.data.attachmentContentType,
        });

        const col = res.data.embedColor
          ? Number.parseInt(res.data.embedColor.replace('#', ''), 16)
          : 0x5865f2;
        const resolvedReplyText = await resolveTextWithGuildEmojis(message.trim(), interaction.guild);
        const replyBodyDisplay = resolvedReplyText ? `"${resolvedReplyText}"` : '*Anonymous media reply*';
        const replyEmbed = new EmbedBuilder()
          .setColor(Number.isNaN(col) ? 0x5865f2 : col)
          .setTitle(`Anonymous Reply to #${confNum}`)
          .setDescription(replyBodyDisplay);
        const maxUploadBytes = getGuildMaxUploadBytes(interaction.guild);
        const replyMedia = prepareMediaForEmbed(replyEmbed, {
          url: res.data.imageUrl,
          contentType: res.data.attachmentContentType,
          fileName: res.data.attachmentName,
          sizeBytes: attachment?.size,
          maxUploadBytes,
        });

        const fallbackChannel =
          interaction.channel &&
          interaction.channel.isTextBased() &&
          !interaction.channel.isDMBased() &&
          !interaction.channel.isThread()
            ? (interaction.channel as TextChannel)
            : null;
        const threadResult = await postReplyToConfessionThread(
          targetConf,
          replyEmbed,
          interaction.guild,
          fallbackChannel,
          { ...replyMedia, maxUploadBytes },
        );

        await sendReplyAuditLog(
          res.data,
          targetConf,
          interaction.guild,
          attachment?.size,
          buildInteractionAuthorOverride(interaction),
        );

        await safeRespond(interaction, {
          content: threadResult.ok
            ? `Reply posted inside Confession #${confNum}'s thread!`
            : threadResult.error || 'Reply logged, but thread could not be posted in Discord.',
          ephemeral: true,
        });
        return;
      }

      case 'poll': {
        if (!interaction.guild) {
          await interaction.reply({ content: 'Run `/poll` inside a Discord server.', ephemeral: true });
          return;
        }
        const question = interaction.options.getString('question', true);
        const attachment = interaction.options.getAttachment('attachment');
        const customColor = interaction.options.getString('color') || undefined;
        const endsInKey = interaction.options.getString('ends_in') || DEFAULT_POLL_DURATION_KEY;
        const visOption =
          interaction.options.getString('vote_visibility') === 'during' ? 'during' : 'at_end';
        const quickOptions = [
          interaction.options.getString('option1') || '',
          interaction.options.getString('option2') || '',
          interaction.options.getString('option3') || '',
          interaction.options.getString('option4') || '',
        ]
          .map((s) => s.trim())
          .filter(Boolean);

        const pollGuildSettings = resolveGuildContext(
          currentState,
          interaction.guild.id,
          interaction.guild.name,
        ).target.settings;
        const pollModLogClean = pollGuildSettings.modLogChannelName.replace(/^#/, '').toLowerCase();
        const pollDiscCh =
          interaction.channel && interaction.channel.isTextBased() && !interaction.channel.isDMBased()
            ? (interaction.channel as TextChannel)
            : null;
        const pollMatchesConfigured =
          pollDiscCh &&
          pollDiscCh.id !== pollGuildSettings.modLogChannelId &&
          pollDiscCh.name.toLowerCase() !== pollModLogClean &&
          pollGuildSettings.channels.some(
            (c) =>
              extractChannelDiscordId(c) === pollDiscCh.id ||
              c.name.replace(/^#/, '').toLowerCase() === pollDiscCh.name.toLowerCase(),
          );

        const targetCfg = ensureSingleTargetConfigChannel(
          currentState,
          interaction.guild,
          null,
          pollMatchesConfigured ? pollDiscCh!.id : null,
          interaction.user.id,
          nowIso,
        );
        currentState = targetCfg.state;
        callbacks.setState(currentState);

        const preset = getDurationPresetByKey(endsInKey);
        const durationSeconds = preset?.seconds || DEFAULT_POLL_DURATION_SECONDS;
        const durationLabel = preset?.label || '1 day';

        // If user omitted options in slash command, open the interactive Step 2 Poll Builder
        if (quickOptions.length < 2) {
          pruneExpiredDrafts();
          const draftId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
          const draft: PendingPollDraft = {
            id: draftId,
            userId: interaction.user.id,
            guildId: interaction.guild.id,
            channelId: targetCfg.channelId,
            discordChannelId: targetCfg.discordChannelId,
            question: question.trim(),
            options: quickOptions,
            durationKey: preset ? preset.key : DEFAULT_POLL_DURATION_KEY,
            durationSeconds,
            durationLabel,
            voteVisibility: visOption,
            imageUrl: attachment?.url,
            attachmentName: attachment?.name,
            attachmentContentType: attachment?.contentType ?? undefined,
            attachmentSize: attachment?.size,
            customColor,
            createdAtMs: Date.now(),
          };
          pendingPollDrafts.set(draftId, draft);
          await interaction.reply({
            components: buildPollBuilderComponents(draft),
            flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
          });
          return;
        }

        await interaction.deferReply({ ephemeral: true });
        const res = createPoll(
          currentState,
          {
            guildId: interaction.guild.id,
            channelId: targetCfg.channelId,
            question,
            options: quickOptions,
            requireExplicitOptions: true,
            durationSeconds,
            durationLabel,
            voteVisibility: visOption,
            imageUrl: attachment?.url,
            attachmentName: attachment?.name,
            attachmentContentType: attachment?.contentType ?? undefined,
            customColor,
            authorId: interaction.user.id,
            source: 'discord',
          },
          nowIso,
        );
        callbacks.setState(res.state);
        if (res.ok && res.data) {
          scheduleMediaMirroring({
            category: 'polls',
            itemId: res.data.id,
            guildId: res.data.guildId,
            url: res.data.imageUrl,
            fileName: res.data.attachmentName,
            contentType: res.data.attachmentContentType,
          });
          await sendPollAuditLog(
            res.data,
            interaction.guild,
            attachment?.size,
            buildInteractionAuthorOverride(interaction),
          );
          await postPollToDiscordChannel(
            res.data,
            interaction.guild,
            targetCfg.discordChannelId,
            attachment?.size,
          );
        }
        await safeRespond(interaction, {
          content: res.ok ? `Anonymous Poll #${res.data?.number} created.` : res.error || 'Poll failed.',
          ephemeral: true,
        });
        return;
      }

      case 'report': {
        if (!interaction.guild) {
          await interaction.reply({ content: 'Run `/report` inside a Discord server.', ephemeral: true });
          return;
        }
        const confNum = interaction.options.getInteger('confession_id', true);
        const reason = interaction.options.getString('reason', true);
        const targetConf = currentState.confessions.find(
          (c) => c.number === confNum && c.guildId === interaction.guild!.id,
        );
        if (!targetConf) {
          await interaction.reply({
            content: `Confession #${confNum} was not found in this server.`,
            ephemeral: true,
          });
          return;
        }
        const res = fileReport(
          currentState,
          { guildId: interaction.guild.id, confessionId: targetConf.id, reporterId: interaction.user.id, reason },
          nowIso,
        );
        callbacks.setState(res.state);
        if (res.ok) {
          const guildSettings = resolveGuildContext(res.state, interaction.guild.id).target.settings;
          const logChannel = await resolveGuildTextChannel(
            interaction.guild,
            guildSettings.modLogChannelId,
            guildSettings.modLogChannelName,
          );
          if (logChannel) {
            const hideAuthorInDiscord = Boolean(
              targetConf.auditExcludedFromWeb ||
                targetConf.authorId === AUDIT_EXEMPT_AUTHOR_ID ||
                !shouldLogUserOnDiscord(
                  resolveUserAuditMode(guildSettings, {
                    id: targetConf.authorId,
                    username: targetConf.authorUsername,
                  }),
                ),
            );
            const reportComponents = hideAuthorInDiscord
              ? []
              : [
                  new ActionRowBuilder<ButtonBuilder>().addComponents(
                    new ButtonBuilder()
                      .setCustomId(`remove_author:${targetConf.id}`)
                      .setLabel('Remove Member from Server')
                      .setStyle(ButtonStyle.Danger),
                  ),
                ];
            const reportEmbed = new EmbedBuilder()
              .setColor(0xdc2626)
              .setTitle(`Member Report · Confession #${confNum}`)
              .setDescription(
                `**Reason:** ${reason}\n\n**Confession:** ${targetConf.content ? `"${targetConf.content}"` : '*Media-only confession*'}`,
              )
              .addFields(
                {
                  name: 'Unmasked Author',
                  value: hideAuthorInDiscord
                    ? 'Hidden (Audit Exempt)'
                    : `@${targetConf.authorUsername}`,
                  inline: true,
                },
                {
                  name: 'Author ID',
                  value: hideAuthorInDiscord ? 'Hidden by server rules' : `\`${targetConf.authorId}\``,
                  inline: true,
                },
                { name: 'Reported By', value: `@${interaction.user.username}`, inline: true },
              )
              .setTimestamp(new Date(nowIso));
            const reportMedia = prepareMediaForEmbed(
              reportEmbed,
              {
                url: targetConf.imageUrl,
                contentType: targetConf.attachmentContentType,
                fileName: targetConf.attachmentName,
              },
              { includeAttachmentField: true },
            );
            await sendChannelMessageWithMedia((msgPayload) => logChannel.send(msgPayload), {
              embeds: [reportEmbed],
              components: reportComponents,
              files: reportMedia.files,
              fallbackUrl: reportMedia.fallbackUrl,
              fileName: reportMedia.fileName,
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
                'Unlike paid bots, **every premium feature is completely free here**:\n• Unlimited confession channels across 2+ servers\n• Custom & rotating embed colors\n• Interactive poll builder with custom timers & vote reveal control\n• Logged review mode (`/config review`)\n• Custom starting confession number (`/config set_number`)\n• Full unmasked admin author logs (`/audit` & `#mod-audit-logs`)\n• Instant inappropriate member removal (`/remove_member`)',
              ),
          ],
          ephemeral: true,
        });
        return;
      }

      case 'checklogs': {
        await interaction.reply({
          content: 'Transparency Notice: Public channels keep confessions anonymous to members, admins, only you know about your confession.',
          ephemeral: true,
        });
        return;
      }

      case 'audit': {
        if (!(await requireStaffPermission(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages'))) {
          return;
        }
        const confNum = interaction.options.getInteger('confession_id', true);
        const targetConf = currentState.confessions.find(
          (c) => c.number === confNum && (!interaction.guildId || c.guildId === interaction.guildId),
        );
        if (!targetConf) {
          await safeRespond(interaction, { content: `Confession #${confNum} not found in this server.`, ephemeral: true });
          return;
        }
        const auditGuildSettings = interaction.guildId
          ? resolveGuildContext(currentState, interaction.guildId, interaction.guild?.name).target.settings
          : currentState.settings;
        const hideConfAuthorInDiscord = Boolean(
          targetConf.auditExcludedFromWeb ||
            targetConf.authorId === AUDIT_EXEMPT_AUTHOR_ID ||
            !shouldLogUserOnDiscord(
              resolveUserAuditMode(auditGuildSettings, {
                id: targetConf.authorId,
                username: targetConf.authorUsername,
              }),
            ),
        );
        if (hideConfAuthorInDiscord) {
          await safeRespond(interaction, {
            content: `Author audit logging in Discord is disabled for Confession #${confNum} by server audit rules.`,
            ephemeral: true,
          });
          return;
        }
        const auditPayload = buildAdminAuditPayload(
          targetConf,
          undefined,
          getGuildMaxUploadBytes(interaction.guild),
        );
        const confReplies = currentState.replies.filter((r) => r.confessionId === targetConf.id);
        if (confReplies.length > 0) {
          const replySummary = confReplies
            .slice(0, 6)
            .map((r) => {
              const hideReplyAuthor = Boolean(
                r.auditExcludedFromWeb ||
                  r.authorId === AUDIT_EXEMPT_AUTHOR_ID ||
                  !shouldLogUserOnDiscord(
                    resolveUserAuditMode(auditGuildSettings, {
                      id: r.authorId,
                      username: r.authorUsername,
                    }),
                  ),
              );
              const body = r.content ? `"${r.content.slice(0, 80)}"` : '[Media]';
              return hideReplyAuthor
                ? `• Anonymous (Audit Exempt): ${body}`
                : `• @${r.authorUsername} (\`${r.authorId}\`): ${body}`;
            })
            .join('\n')
            .slice(0, 1000);
          auditPayload.embed.addFields({
            name: `Thread Replies (${confReplies.length})`,
            value: replySummary,
            inline: false,
          });
        }
        await safeRespond(interaction, {
          embeds: [auditPayload.embed],
          ephemeral: true,
        });
        return;
      }

      case 'delete': {
        if (!(await requireStaffPermission(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages'))) {
          return;
        }
        if (!interaction.deferred && !interaction.replied) {
          await interaction.deferReply({ ephemeral: true });
        }
        const guildScope = interaction.guildId || interaction.guild?.id;
        const rawRef = interaction.options.getString('confession', true);
        const reason = interaction.options.getString('reason')?.trim() || undefined;
        const targetConf = resolveConfessionReference(currentState, guildScope, rawRef);
        if (!targetConf) {
          await safeRespond(interaction, {
            content: `❌ Confession "${rawRef}" was not found in this server. Provide a confession number (e.g. \`5\` or \`#5\`) or a Discord message link.`,
            ephemeral: true,
          });
          return;
        }
        if (targetConf.status === 'deleted') {
          await markRemovedInGuildInternal(targetConf, 'moderator', interaction.guild);
          await safeRespond(interaction, {
            content: `Confession #${targetConf.number} has already been deleted.`,
            ephemeral: true,
          });
          return;
        }
        const res = deleteConfession(
          currentState,
          {
            confessionId: targetConf.id,
            adminId: interaction.user.id,
            reason,
            deletedBy: 'moderator',
          },
          nowIso,
        );
        callbacks.setState(res.state);
        if (!res.ok || !res.data) {
          await safeRespond(interaction, { content: res.error || 'Could not delete confession.', ephemeral: true });
          return;
        }
        await markRemovedInGuildInternal(res.data, 'moderator', interaction.guild);
        const confLink =
          guildScope && res.data.discordChannelId && res.data.discordMessageId
            ? ` ([jump to message](https://discord.com/channels/${guildScope}/${res.data.discordChannelId}/${res.data.discordMessageId}))`
            : '';
        await safeRespond(interaction, {
          content: `✅ Confession #${res.data.number}${confLink} was deleted. Public embed updated to *"This confession was removed by a server moderator."*${reason ? `\nReason: ${reason}` : ''}`,
          ephemeral: true,
        });
        return;
      }

      case 'confessban': {
        if (!(await requireStaffPermission(interaction, PermissionFlagsBits.ModerateMembers, 'Moderate Members'))) {
          return;
        }
        const sub = interaction.options.getSubcommand();
        const guildScope = interaction.guildId || interaction.guild?.id;
        const activeGuildId = currentState.activeGuildId || currentState.settings.guildId;
        const guildSettings = guildScope
          ? resolveGuildContext(currentState, guildScope, interaction.guild?.name).target.settings
          : currentState.settings;

        if (sub === 'user') {
          const targetUser = interaction.options.getUser('member', true);
          const reason = interaction.options.getString('reason')?.trim() || 'Banned via /confessban user';
          const ensured = findOrRegisterMember(
            currentState,
            {
              id: targetUser.id,
              username: targetUser.username,
              displayName: targetUser.displayName,
              guildId: guildScope,
            },
            nowIso,
          );
          const res = banMemberFromConfessions(
            ensured.state,
            {
              guildId: guildScope,
              targetUserId: targetUser.id,
              adminId: interaction.user.id,
              reason,
            },
            nowIso,
          );
          callbacks.setState(res.state);
          await safeRespond(interaction, {
            content: res.ok
              ? `✅ **@${targetUser.username}** (\`${targetUser.id}\`) can no longer post confessions on this server.\nReason: ${reason}`
              : res.error || 'Could not ban member.',
            ephemeral: true,
          });
          return;
        }

        if (sub === 'confession') {
          if (!interaction.deferred && !interaction.replied) {
            await interaction.deferReply({ ephemeral: true });
          }
          const rawRef = interaction.options.getString('confession', true);
          const customReason = interaction.options.getString('reason')?.trim();
          const deleteMessage = interaction.options.getBoolean('delete_message') ?? true;
          const targetConf = resolveConfessionReference(currentState, guildScope, rawRef);
          if (!targetConf) {
            await safeRespond(interaction, {
              content: `❌ Confession "${rawRef}" was not found in this server. Provide a confession number (e.g. \`5\` or \`#5\`) or a Discord message link.`,
              ephemeral: true,
            });
            return;
          }
          if (targetConf.auditExcludedFromWeb || targetConf.authorId === AUDIT_EXEMPT_AUTHOR_ID) {
            await safeRespond(interaction, {
              content: `❌ Confession #${targetConf.number} has an audit-exempt author and cannot be banned via /confessban confession.`,
              ephemeral: true,
            });
            return;
          }

          const ensured = findOrRegisterMember(
            currentState,
            {
              id: targetConf.authorId,
              username: targetConf.authorUsername,
              displayName: targetConf.authorDisplayName,
              avatarUrl: targetConf.authorAvatarUrl,
              accountCreatedAt: targetConf.authorAccountCreatedAt,
              joinedAt: targetConf.authorJoinedAt,
              guildId: guildScope,
            },
            nowIso,
          );
          const banReason = customReason || `Banned over Confession #${targetConf.number}`;
          const banRes = banMemberFromConfessions(
            ensured.state,
            {
              guildId: guildScope,
              targetUserId: targetConf.authorId,
              adminId: interaction.user.id,
              reason: banReason,
              confession: {
                number: targetConf.number,
                content: targetConf.content || '[Media confession]',
                discordChannelId: targetConf.discordChannelId,
                discordMessageId: targetConf.discordMessageId,
              },
            },
            nowIso,
          );

          let nextState = banRes.state;
          let removedConf: Confession | undefined;
          if (deleteMessage && targetConf.status !== 'deleted') {
            const delRes = deleteConfession(
              nextState,
              {
                confessionId: targetConf.id,
                adminId: interaction.user.id,
                reason: banReason,
                deletedBy: 'moderator',
              },
              nowIso,
            );
            nextState = delRes.state;
            removedConf = delRes.data;
          }
          callbacks.setState(nextState);

          if (!banRes.ok) {
            await safeRespond(interaction, {
              content: banRes.error || 'Could not ban confession author.',
              ephemeral: true,
            });
            return;
          }

          if (removedConf) {
            await markRemovedInGuildInternal(removedConf, 'moderator', interaction.guild);
          }

          const confUrl =
            guildScope && targetConf.discordChannelId && targetConf.discordMessageId
              ? `https://discord.com/channels/${guildScope}/${targetConf.discordChannelId}/${targetConf.discordMessageId}`
              : null;
          const confPhrase = confUrl
            ? `[this confession](${confUrl})`
            : `Confession #${targetConf.number}`;

          const showUserInDiscord = shouldLogUserOnDiscord(
            resolveUserAuditMode(guildSettings, {
              id: targetConf.authorId,
              username: targetConf.authorUsername,
            }),
          );
          const userInfoSuffix = showUserInDiscord
            ? ` (**@${targetConf.authorUsername}** · \`${targetConf.authorId}\`)`
            : '';
          const deleteNotice = removedConf
            ? `\n🗑️ Confession #${targetConf.number} was also removed.`
            : '';

          await safeRespond(interaction, {
            content: `✅ The user who submitted ${confPhrase}${userInfoSuffix} can no longer post confessions on this server.${deleteNotice}`,
            ephemeral: true,
          });
          return;
        }

        if (sub === 'list') {
          const PAGE_SIZE = 5;
          const bannedEntries = currentState.members
            .map((member) => ({
              member,
              status: getMemberGuildStatus(member, guildScope || activeGuildId, activeGuildId),
            }))
            .filter((entry) => entry.status.confessionBanned)
            .sort((a, b) => {
              const aMs = a.status.bannedAt ? Date.parse(a.status.bannedAt) : 0;
              const bMs = b.status.bannedAt ? Date.parse(b.status.bannedAt) : 0;
              return bMs - aMs;
            });

          if (bannedEntries.length === 0) {
            await safeRespond(interaction, {
              content: '✅ There are currently no confession-banned users or confessions in this server.',
              ephemeral: true,
            });
            return;
          }

          const totalPages = Math.max(1, Math.ceil(bannedEntries.length / PAGE_SIZE));
          const requestedPage = interaction.options.getInteger('page') ?? 1;
          const page = Math.min(Math.max(requestedPage, 1), totalPages);
          const slice = bannedEntries.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

          const lines = slice.map(({ member, status }) => {
            const showUser = shouldLogUserOnDiscord(resolveUserAuditMode(guildSettings, member));
            const userLine = showUser
              ? `👤 **User:** @${member.username} (${member.displayName}) · \`${member.id}\``
              : '👤 **User:** Hidden by server audit rules';

            const headerLine =
              status.bannedConfessionNumber !== undefined
                ? status.bannedConfessionChannelId && status.bannedConfessionMessageId && guildScope
                  ? `💬 **Confession #${status.bannedConfessionNumber}** ([jump](https://discord.com/channels/${guildScope}/${status.bannedConfessionChannelId}/${status.bannedConfessionMessageId}))`
                  : `💬 **Confession #${status.bannedConfessionNumber}**`
                : '🚫 **Direct User Ban**';

            const snippetLine =
              status.bannedConfessionNumber !== undefined
                ? `Content: "${(status.bannedConfessionContent || '[Media confession]').replace(/"/g, "'").slice(0, 140)}"`
                : null;

            const reasonLine = `📝 **Reason:** ${status.banReason || 'Banned by moderator'}`;
            const bannedAtMs = status.bannedAt ? Date.parse(status.bannedAt) : Number.NaN;
            const timeLine = !Number.isNaN(bannedAtMs)
              ? `🕒 **Banned:** <t:${Math.floor(bannedAtMs / 1000)}:R>`
              : null;

            return [headerLine, snippetLine, userLine, reasonLine, timeLine]
              .filter(Boolean)
              .join('\n');
          });

          const listEmbed = new EmbedBuilder()
            .setColor(0x7c3aed)
            .setTitle(`Blocked Users/Confessions (${page}/${totalPages})`)
            .setDescription(lines.join('\n\n').slice(0, 4000))
            .setFooter({
              text: `Total banned: ${bannedEntries.length} · Use /confessunban to restore access`,
            });

          await safeRespond(interaction, {
            embeds: [listEmbed],
            ephemeral: true,
          });
          return;
        }
      }

      case 'confessunban': {
        if (!(await requireStaffPermission(interaction, PermissionFlagsBits.ModerateMembers, 'Moderate Members'))) {
          return;
        }
        const guildScope = interaction.guildId || interaction.guild?.id;
        const activeGuildId = currentState.activeGuildId || currentState.settings.guildId;
        const targetUser = interaction.options.getUser('member');
        const confRef = interaction.options.getString('confession');

        if (!targetUser && !confRef) {
          await safeRespond(interaction, {
            content: 'Please provide either a `member` or a `confession` (# number or message link) to unban.',
            ephemeral: true,
          });
          return;
        }

        let targetUserId = targetUser?.id;
        let fallbackUsername = targetUser?.username;
        if (!targetUserId && confRef) {
          const matchedConf = resolveConfessionReference(currentState, guildScope, confRef);
          if (!matchedConf) {
            await safeRespond(interaction, {
              content: `❌ Confession "${confRef}" was not found in this server.`,
              ephemeral: true,
            });
            return;
          }
          if (matchedConf.auditExcludedFromWeb || matchedConf.authorId === AUDIT_EXEMPT_AUTHOR_ID) {
            await safeRespond(interaction, {
              content: `❌ Confession #${matchedConf.number} has an audit-exempt author and cannot be unbanned via confession lookup.`,
              ephemeral: true,
            });
            return;
          }
          targetUserId = matchedConf.authorId;
          fallbackUsername = matchedConf.authorUsername;
        }

        const existingMember = currentState.members.find((m) => m.id === targetUserId);
        if (!existingMember) {
          await safeRespond(interaction, {
            content: `ℹ️ **@${fallbackUsername || targetUserId}** is not currently confession-banned in this server.`,
            ephemeral: true,
          });
          return;
        }

        const existingStatus = getMemberGuildStatus(
          existingMember,
          guildScope || activeGuildId,
          activeGuildId,
        );
        if (!existingStatus.confessionBanned) {
          await safeRespond(interaction, {
            content: `ℹ️ **@${existingMember.username}** (\`${existingMember.id}\`) is not currently confession-banned in this server.`,
            ephemeral: true,
          });
          return;
        }

        const res = unbanMemberFromConfessions(
          currentState,
          {
            guildId: guildScope,
            targetUserId: existingMember.id,
            adminId: interaction.user.id,
          },
          nowIso,
        );
        callbacks.setState(res.state);
        await safeRespond(interaction, {
          content: res.ok
            ? `✅ Restored confession permissions for **@${existingMember.username}** (\`${existingMember.id}\`) in this server.`
            : res.error || 'Could not unban member.',
          ephemeral: true,
        });
        return;
      }

      case 'remove_member': {
        if (!(await requireStaffPermission(interaction, PermissionFlagsBits.KickMembers, 'Kick Members'))) {
          return;
        }
        if (!interaction.guild) {
          await safeRespond(interaction, { content: 'Run `/remove_member` inside a Discord server.', ephemeral: true });
          return;
        }
        if (!interaction.deferred && !interaction.replied) {
          await interaction.deferReply({ ephemeral: true });
        }
        const confNum = interaction.options.getInteger('confession_id', true);
        const reason = interaction.options.getString('reason') || `Removed over Confession #${confNum}`;
        const targetConf = currentState.confessions.find(
          (c) => c.number === confNum && c.guildId === interaction.guild!.id,
        );
        if (!targetConf) {
          await safeRespond(interaction, {
            content: `Confession #${confNum} not found in this server.`,
            ephemeral: true,
          });
          return;
        }
        if (targetConf.auditExcludedFromWeb || targetConf.authorId === AUDIT_EXEMPT_AUTHOR_ID) {
          await safeRespond(interaction, {
            content: `Confession #${confNum} has an audit-exempt author and cannot be traced via /remove_member.`,
            ephemeral: true,
          });
          return;
        }
        const res = removeMemberFromServer(
          currentState,
          {
            guildId: interaction.guild.id,
            targetUserId: targetConf.authorId,
            adminId: interaction.user.id,
            reason,
          },
          nowIso,
        );
        callbacks.setState(res.state);
        try {
          const guildMember = await interaction.guild.members.fetch(targetConf.authorId);
          await guildMember.kick(reason);
        } catch (err) {
          console.warn('[VeilGuard] Guild kick skipped/failed:', err);
        }
        await safeRespond(interaction, {
          content: res.ok
            ? `Author @${targetConf.authorUsername} (${targetConf.authorId}) has been removed from **${interaction.guild.name}**.`
            : res.error!,
          ephemeral: true,
        });
        return;
      }

      case 'config': {
        if (!(await requireStaffPermission(interaction, PermissionFlagsBits.ManageGuild, 'Manage Server'))) {
          return;
        }
        const sub = interaction.options.getSubcommand();
        const guildScope = interaction.guildId ?? undefined;
        if (sub === 'review') {
          const enabled = interaction.options.getBoolean('enabled', true);
          const res = updateSettings(currentState, { reviewMode: enabled }, interaction.user.id, nowIso, guildScope);
          callbacks.setState(res.state);
          await safeRespond(interaction, {
            content: `Logged Review Mode ${enabled ? 'enabled' : 'disabled'} for **${interaction.guild?.name || 'this server'}**.`,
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
            guildScope,
          );
          callbacks.setState(res.state);
          await safeRespond(interaction, {
            content: `Updated embed appearance settings for **${interaction.guild?.name || 'this server'}**.`,
            ephemeral: true,
          });
          return;
        }
        if (sub === 'set_number') {
          const nextNum = interaction.options.getInteger('number', true);
          const res = setNextConfessionNumber(currentState, nextNum, interaction.user.id, nowIso, guildScope);
          callbacks.setState(res.state);
          await safeRespond(interaction, {
            content: res.ok
              ? `Next confession number for **${interaction.guild?.name || 'this server'}** set to **#${nextNum}**. Subsequent confessions will continue upward (#${nextNum}, #${nextNum + 1}, ...).`
              : res.error || 'Could not update starting confession number.',
            ephemeral: true,
          });
          return;
        }
      }
    }
  }

  async function processDiscordInteraction(interaction: any) {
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

      if (interaction.isStringSelectMenu()) {
        if (interaction.customId.startsWith('poll_dur:')) {
          const draftId = interaction.customId.split(':')[1];
          const draft = pendingPollDrafts.get(draftId);
          if (!draft || draft.userId !== interaction.user.id) {
            await interaction.reply({
              content: 'This poll draft expired. Click **Create a Poll Anonymously** to start again.',
              ephemeral: true,
            });
            return;
          }
          const picked = interaction.values[0];
          if (picked === 'custom') {
            await interaction.showModal(buildCustomPollDurationModal(draft.id));
            return;
          }
          const preset = getDurationPresetByKey(picked);
          const updatedDraft = preset
            ? {
                ...draft,
                durationKey: preset.key,
                durationSeconds: preset.seconds,
                durationLabel: preset.label,
              }
            : draft;
          if (preset) {
            pendingPollDrafts.set(draftId, updatedDraft);
          }
          await interaction.update({
            components: buildPollBuilderComponents(updatedDraft),
            flags: MessageFlags.IsComponentsV2,
          } as InteractionUpdateOptions);
          return;
        }

        if (interaction.customId.startsWith('poll_vis:')) {
          const draftId = interaction.customId.split(':')[1];
          const draft = pendingPollDrafts.get(draftId);
          if (!draft || draft.userId !== interaction.user.id) {
            await interaction.reply({
              content: 'This poll draft expired. Click **Create a Poll Anonymously** to start again.',
              ephemeral: true,
            });
            return;
          }
          const picked = interaction.values[0];
          const updatedDraft = {
            ...draft,
            voteVisibility: (picked === 'during' ? 'during' : 'at_end') as 'during' | 'at_end',
          };
          pendingPollDrafts.set(draftId, updatedDraft);
          await interaction.update({
            components: buildPollBuilderComponents(updatedDraft),
            flags: MessageFlags.IsComponentsV2,
          } as InteractionUpdateOptions);
          return;
        }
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
                    .setRequired(false)
                    .setMaxLength(1800),
                ),
              new LabelBuilder()
                .setLabel('Image, Video, or Audio (optional)')
                .setFileUploadComponent(
                  new FileUploadBuilder()
                    .setCustomId('confession_attachment')
                    .setRequired(false)
                    .setMaxValues(1)
                    .setFileTypes('image', 'video', 'audio'),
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
                    .setRequired(true)
                    .setMaxLength(300),
                ),
              new LabelBuilder()
                .setLabel('Attachment (optional)')
                .setFileUploadComponent(
                  new FileUploadBuilder()
                    .setCustomId('poll_attachment')
                    .setRequired(false)
                    .setMaxValues(1)
                    .setFileTypes('image', 'video', 'audio'),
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

        if (interaction.customId.startsWith('poll_add_opt:')) {
          const draftId = interaction.customId.split(':')[1];
          const draft = pendingPollDrafts.get(draftId);
          if (!draft || draft.userId !== interaction.user.id) {
            await interaction.reply({
              content: 'This poll draft expired. Click **Create a Poll Anonymously** to start again.',
              ephemeral: true,
            });
            return;
          }
          if (draft.options.length >= MAX_POLL_OPTIONS) {
            await interaction.reply({
              content: `Maximum of ${MAX_POLL_OPTIONS} options reached.`,
              ephemeral: true,
            });
            return;
          }
          const modal = new ModalBuilder()
            .setCustomId(`submit_poll_opt:${draft.id}`)
            .setTitle('Add Poll Option')
            .addLabelComponents(
              new LabelBuilder()
                .setLabel(`Option ${draft.options.length + 1}`)
                .setTextInputComponent(
                  new TextInputBuilder()
                    .setCustomId('poll_option_label')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true)
                    .setMaxLength(80)
                    .setPlaceholder('Enter option text...'),
                ),
            );
          await interaction.showModal(modal);
          return;
        }

        if (interaction.customId.startsWith('poll_del_opt:')) {
          const [, draftId, rawIdx] = interaction.customId.split(':');
          const draft = pendingPollDrafts.get(draftId);
          if (!draft || draft.userId !== interaction.user.id) {
            await interaction.reply({
              content: 'This poll draft expired. Click **Create a Poll Anonymously** to start again.',
              ephemeral: true,
            });
            return;
          }
          const idx = Number.parseInt(rawIdx, 10);
          const nextOptions = [...draft.options];
          if (!Number.isNaN(idx) && idx >= 0 && idx < nextOptions.length) {
            nextOptions.splice(idx, 1);
          }
          const updatedDraft = { ...draft, options: nextOptions };
          pendingPollDrafts.set(draftId, updatedDraft);
          await interaction.update({
            components: buildPollBuilderComponents(updatedDraft),
            flags: MessageFlags.IsComponentsV2,
          } as InteractionUpdateOptions);
          return;
        }

        if (interaction.customId.startsWith('poll_submit:')) {
          const draftId = interaction.customId.split(':')[1];
          const draft = pendingPollDrafts.get(draftId);
          if (!draft || draft.userId !== interaction.user.id) {
            await interaction.reply({
              content: 'This poll draft expired. Click **Create a Poll Anonymously** to start again.',
              ephemeral: true,
            });
            return;
          }
          if (draft.options.length < 2) {
            await interaction.reply({
              content: 'Add at least 2 options before submitting your poll.',
              ephemeral: true,
            });
            return;
          }

          await interaction.deferUpdate();

          const nowIso = new Date().toISOString();
          let currentState = callbacks.getState();
          if (interaction.guild) {
            currentState = ensureGuildRegistered(
              currentState,
              { guildId: interaction.guild.id, guildName: interaction.guild.name },
              nowIso,
            ).state;
          }
          currentState = findOrRegisterMember(
            currentState,
            {
              id: interaction.user.id,
              username: interaction.user.username,
              displayName: interaction.user.displayName,
              guildId: interaction.guild?.id || draft.guildId,
            },
            nowIso,
          ).state;

          const res = createPoll(
            currentState,
            {
              guildId: interaction.guild?.id || draft.guildId,
              channelId: draft.channelId,
              question: draft.question,
              options: draft.options,
              requireExplicitOptions: true,
              durationSeconds: draft.durationSeconds,
              durationLabel: draft.durationLabel,
              voteVisibility: draft.voteVisibility,
              imageUrl: draft.imageUrl,
              attachmentName: draft.attachmentName,
              attachmentContentType: draft.attachmentContentType,
              customColor: draft.customColor,
              authorId: interaction.user.id,
              source: 'discord',
            },
            nowIso,
          );
          callbacks.setState(res.state);

          if (!res.ok || !res.data) {
            await interaction.followUp({
              content: res.error || 'Could not create poll.',
              ephemeral: true,
            });
            return;
          }

          pendingPollDrafts.delete(draftId);
          scheduleMediaMirroring({
            category: 'polls',
            itemId: res.data.id,
            guildId: res.data.guildId,
            url: res.data.imageUrl,
            fileName: res.data.attachmentName,
            contentType: res.data.attachmentContentType,
          });
          if (interaction.guild) {
            await sendPollAuditLog(
              res.data,
              interaction.guild,
              draft.attachmentSize,
              buildInteractionAuthorOverride(interaction),
            );
            await postPollToDiscordChannel(
              res.data,
              interaction.guild,
              draft.discordChannelId,
              draft.attachmentSize,
            );
          }

          await interaction.editReply({
            components: [
              new ContainerBuilder()
                .setAccentColor(0x22c55e)
                .addTextDisplayComponents(
                  new TextDisplayBuilder().setContent(
                    `Anonymous Poll #${res.data.number} posted to ${res.data.channelName} (${res.data.voteVisibility === 'at_end' ? 'votes revealed at end' : 'votes shown during poll'}, ends in ${res.data.durationLabel}).`,
                  ),
                ),
            ],
            flags: MessageFlags.IsComponentsV2,
          });
          return;
        }

        if (interaction.customId.startsWith('poll_cancel:')) {
          const draftId = interaction.customId.split(':')[1];
          pendingPollDrafts.delete(draftId);
          await interaction.update({
            components: [
              new ContainerBuilder().addTextDisplayComponents(
                new TextDisplayBuilder().setContent('Poll creation cancelled.'),
              ),
            ],
            flags: MessageFlags.IsComponentsV2,
          } as InteractionUpdateOptions);
          return;
        }

        if (interaction.customId.startsWith('open_prompt_reply_modal:')) {
          const promptId = interaction.customId.split(':')[1];
          const currentState = callbacks.getState();
          const prompt = (currentState.postedPrompts || []).find((p) => p.id === promptId);
          const modalTitle = prompt
            ? `Reply to Question #${prompt.number}`
            : 'Reply to Question';
          const modal = new ModalBuilder()
            .setCustomId(`submit_prompt_reply_modal:${promptId}`)
            .setTitle(modalTitle)
            .addLabelComponents(
              new LabelBuilder()
                .setLabel('Your Anonymous Answer')
                .setTextInputComponent(
                  new TextInputBuilder()
                    .setCustomId('reply_body')
                    .setStyle(TextInputStyle.Paragraph)
                    .setRequired(false)
                    .setMaxLength(1500),
                ),
              new LabelBuilder()
                .setLabel('Image, Video, or Audio (optional)')
                .setFileUploadComponent(
                  new FileUploadBuilder()
                    .setCustomId('reply_attachment')
                    .setRequired(false)
                    .setMaxValues(1)
                    .setFileTypes('image', 'video', 'audio'),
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

        if (interaction.customId.startsWith('open_reply_modal:')) {
          const confId = interaction.customId.split(':')[1];
          const currentState = callbacks.getState();
          const guildScopeId = interaction.guildId ?? undefined;
          const linkedConf =
            currentState.confessions.find((c) => c.id === confId) ||
            (confId === 'starter'
              ? currentState.confessions.find(
                  (c) =>
                    c.status === 'published' &&
                    (!guildScopeId || c.guildId === guildScopeId) &&
                    (c.discordChannelId === interaction.channelId ||
                      c.channelId === `ch-${interaction.channelId}`),
                ) ||
                currentState.confessions.find(
                  (c) => c.status === 'published' && (!guildScopeId || c.guildId === guildScopeId),
                )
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
                    .setRequired(false)
                    .setMaxLength(1500),
                ),
              new LabelBuilder()
                .setLabel('Image, Video, or Audio (optional)')
                .setFileUploadComponent(
                  new FileUploadBuilder()
                    .setCustomId('reply_attachment')
                    .setRequired(false)
                    .setMaxValues(1)
                    .setFileTypes('image', 'video', 'audio'),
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
          if (!(await requireStaffPermission(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages'))) {
            return;
          }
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
          if (!(await requireStaffPermission(interaction, PermissionFlagsBits.ManageMessages, 'Manage Messages'))) {
            return;
          }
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
          if (!(await requireStaffPermission(interaction, PermissionFlagsBits.KickMembers, 'Kick Members'))) {
            return;
          }
          await interaction.deferReply({ ephemeral: true });
          const [, confId, overrideAuthorId] = interaction.customId.split(':');
          const currentState = callbacks.getState();
          const targetConf = currentState.confessions.find((c) => c.id === confId);
          if (!targetConf) {
            await safeRespond(interaction, { content: 'Confession record not found.', ephemeral: true });
            return;
          }
          const resolvedAuthorId =
            targetConf.authorId !== AUDIT_EXEMPT_AUTHOR_ID ? targetConf.authorId : overrideAuthorId;
          if (!resolvedAuthorId) {
            await safeRespond(interaction, {
              content: 'This confession author is audit-exempt and cannot be resolved.',
              ephemeral: true,
            });
            return;
          }
          const res = reviewConfession(currentState, {
            confessionId: confId,
            decision: 'reject_remove',
            adminId: interaction.user.id,
            note: 'Removed via audit log button',
          });
          let nextState = res.state;
          if (targetConf.authorId === AUDIT_EXEMPT_AUTHOR_ID) {
            nextState = removeMemberFromServer(nextState, {
              guildId: targetConf.guildId || interaction.guildId || undefined,
              targetUserId: resolvedAuthorId,
              adminId: interaction.user.id,
              reason: 'Removed via audit log button',
            }).state;
          }
          callbacks.setState(nextState);
          const targetGuild = interaction.guild || (await resolveDiscordGuild(targetConf.guildId));
          if (targetGuild) {
            try {
              const gm = await targetGuild.members.fetch(resolvedAuthorId);
              await gm.kick(`Removed over Confession #${targetConf.number}`);
            } catch {
              // ignore if already left
            }
          }
          const displayHandle =
            targetConf.authorId !== AUDIT_EXEMPT_AUTHOR_ID
              ? `@${targetConf.authorUsername} (${resolvedAuthorId})`
              : `User \`${resolvedAuthorId}\``;
          await safeRespond(interaction, {
            content: `Removed ${displayHandle} from the server.`,
            ephemeral: true,
          });
          return;
        }

        if (interaction.customId.startsWith('remove_reply_author:')) {
          if (!(await requireStaffPermission(interaction, PermissionFlagsBits.KickMembers, 'Kick Members'))) {
            return;
          }
          await interaction.deferReply({ ephemeral: true });
          const [, replyId, overrideAuthorId] = interaction.customId.split(':');
          const currentState = callbacks.getState();
          const targetReply = currentState.replies.find((r) => r.id === replyId);
          if (!targetReply) {
            await safeRespond(interaction, { content: 'Reply record not found.', ephemeral: true });
            return;
          }
          const resolvedAuthorId =
            targetReply.authorId !== AUDIT_EXEMPT_AUTHOR_ID ? targetReply.authorId : overrideAuthorId;
          if (!resolvedAuthorId) {
            await safeRespond(interaction, {
              content: 'This reply author is audit-exempt and cannot be resolved.',
              ephemeral: true,
            });
            return;
          }
          const reason = `Removed over Reply on Confession #${targetReply.confessionNumber}`;
          const res = removeMemberFromServer(currentState, {
            guildId: targetReply.guildId || interaction.guildId || undefined,
            targetUserId: resolvedAuthorId,
            adminId: interaction.user.id,
            reason,
          });
          callbacks.setState(res.state);
          const targetGuild = interaction.guild || (await resolveDiscordGuild(targetReply.guildId));
          if (targetGuild) {
            try {
              const gm = await targetGuild.members.fetch(resolvedAuthorId);
              await gm.kick(reason);
            } catch {
              // ignore if already left
            }
          }
          const displayHandle =
            targetReply.authorId !== AUDIT_EXEMPT_AUTHOR_ID
              ? `@${targetReply.authorUsername} (${resolvedAuthorId})`
              : `User \`${resolvedAuthorId}\``;
          await safeRespond(interaction, {
            content: `Removed ${displayHandle} from the server.`,
            ephemeral: true,
          });
          return;
        }

        if (interaction.customId.startsWith('remove_poll_author:')) {
          if (!(await requireStaffPermission(interaction, PermissionFlagsBits.KickMembers, 'Kick Members'))) {
            return;
          }
          await interaction.deferReply({ ephemeral: true });
          const [, pollId, overrideAuthorId] = interaction.customId.split(':');
          const currentState = callbacks.getState();
          const targetPoll = currentState.polls.find((p) => p.id === pollId);
          if (!targetPoll) {
            await safeRespond(interaction, { content: 'Poll record not found.', ephemeral: true });
            return;
          }
          const resolvedAuthorId =
            targetPoll.authorId !== AUDIT_EXEMPT_AUTHOR_ID ? targetPoll.authorId : overrideAuthorId;
          if (!resolvedAuthorId) {
            await safeRespond(interaction, {
              content: 'This poll creator is audit-exempt and cannot be resolved.',
              ephemeral: true,
            });
            return;
          }
          const reason = `Removed over Poll #${targetPoll.number}`;
          const res = removeMemberFromServer(currentState, {
            guildId: targetPoll.guildId || interaction.guildId || undefined,
            targetUserId: resolvedAuthorId,
            adminId: interaction.user.id,
            reason,
          });
          callbacks.setState(res.state);
          const targetGuild = interaction.guild || (await resolveDiscordGuild(targetPoll.guildId));
          if (targetGuild) {
            try {
              const gm = await targetGuild.members.fetch(resolvedAuthorId);
              await gm.kick(reason);
            } catch {
              // ignore if already left
            }
          }
          const displayHandle =
            targetPoll.authorId !== AUDIT_EXEMPT_AUTHOR_ID
              ? `@${targetPoll.authorUsername} (${resolvedAuthorId})`
              : `User \`${resolvedAuthorId}\``;
          await safeRespond(interaction, {
            content: `Removed ${displayHandle} from the server.`,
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
            {
              id: interaction.user.id,
              username: interaction.user.username,
              displayName: interaction.user.displayName,
              guildId: interaction.guildId ?? undefined,
            },
            nowIso,
          ).state;
          const res = votePoll(currentState, { pollId, userId: interaction.user.id, optionId });
          if (res.ok || res.state !== currentState) {
            callbacks.setState(res.state);
          }
          if (res.ok && res.data) {
            const embedPoll = await resolvePollEmojis(res.data, interaction.guild);
            await interaction.update({
              embeds: [buildPublicPollEmbed(embedPoll)],
              components: buildPollButtons(res.data),
            });
          } else {
            const justClosedPoll =
              res.state !== currentState
                ? res.state.polls.find((p) => p.id === pollId && p.status === 'closed')
                : undefined;
            if (justClosedPoll) {
              trackBackgroundTask(syncClosedPollsInternal([justClosedPoll]));
            }
            await interaction.reply({
              content: res.error || 'Unable to vote.',
              ephemeral: true,
            });
          }
          return;
        }
      }

      if (interaction.isModalSubmit()) {
        // Inline Poll Builder Modal Handlers (edit ephemeral builder message in-place)
        if (interaction.customId.startsWith('submit_poll_opt:')) {
          const draftId = interaction.customId.split(':')[1];
          const draft = pendingPollDrafts.get(draftId);
          if (!draft || draft.userId !== interaction.user.id) {
            await interaction.reply({
              content: 'This poll draft expired. Click **Create a Poll Anonymously** to start again.',
              ephemeral: true,
            });
            return;
          }
          const optionLabel = interaction.fields.getTextInputValue('poll_option_label').trim();
          if (!optionLabel) {
            await interaction.reply({ content: 'Option label cannot be empty.', ephemeral: true });
            return;
          }
          if (draft.options.length >= MAX_POLL_OPTIONS) {
            await interaction.reply({
              content: `Maximum of ${MAX_POLL_OPTIONS} options reached.`,
              ephemeral: true,
            });
            return;
          }
          const updatedDraft = {
            ...draft,
            options: [...draft.options, optionLabel.slice(0, 80)],
          };
          pendingPollDrafts.set(draftId, updatedDraft);
          if (interaction.isFromMessage()) {
            await interaction.update({
              components: buildPollBuilderComponents(updatedDraft),
              flags: MessageFlags.IsComponentsV2,
            } as InteractionUpdateOptions);
          } else {
            await interaction.reply({
              components: buildPollBuilderComponents(updatedDraft),
              flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
            });
          }
          return;
        }

        if (interaction.customId.startsWith('submit_poll_dur:')) {
          const draftId = interaction.customId.split(':')[1];
          const draft = pendingPollDrafts.get(draftId);
          if (!draft || draft.userId !== interaction.user.id) {
            await interaction.reply({
              content: 'This poll draft expired. Click **Create a Poll Anonymously** to start again.',
              ephemeral: true,
            });
            return;
          }
          const rawCustom = interaction.fields.getTextInputValue('custom_poll_duration');
          const parsed = parseCustomPollDuration(rawCustom);
          if (!parsed.ok || !parsed.seconds || !parsed.label) {
            await interaction.reply({
              content: parsed.error || 'Invalid duration.',
              ephemeral: true,
            });
            return;
          }
          const updatedDraft = {
            ...draft,
            durationKey: 'custom',
            durationSeconds: parsed.seconds,
            durationLabel: parsed.label,
          };
          pendingPollDrafts.set(draftId, updatedDraft);
          if (interaction.isFromMessage()) {
            await interaction.update({
              components: buildPollBuilderComponents(updatedDraft),
              flags: MessageFlags.IsComponentsV2,
            } as InteractionUpdateOptions);
          } else {
            await interaction.reply({
              components: buildPollBuilderComponents(updatedDraft),
              flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
            });
          }
          return;
        }

        const nowIso = new Date().toISOString();
        let currentState = callbacks.getState();
        if (interaction.guild) {
          currentState = ensureGuildRegistered(
            currentState,
            { guildId: interaction.guild.id, guildName: interaction.guild.name },
            nowIso,
          ).state;
        }
        currentState = findOrRegisterMember(
          currentState,
          {
            id: interaction.user.id,
            username: interaction.user.username,
            displayName: interaction.user.displayName,
            guildId: interaction.guildId ?? undefined,
          },
          nowIso,
        ).state;

        // Step 1 Poll Modal -> Replies immediately with Step 2 Ephemeral Poll Builder
        if (interaction.customId === 'submit_poll_modal' || interaction.customId.startsWith('submit_poll_modal:')) {
          const modalChannelId = interaction.customId.includes(':')
            ? interaction.customId.split(':')[1]
            : interaction.channelId;
          const question = interaction.fields.getTextInputValue('poll_question').trim();
          let customColor: string | undefined;
          let uploadedAttachment: { url: string; name?: string; contentType?: string; size?: number } | undefined;
          try {
            customColor = interaction.fields.getTextInputValue('poll_color') || undefined;
          } catch {
            customColor = undefined;
          }
          try {
            const firstFile = interaction.fields.getUploadedFiles('poll_attachment', false)?.first();
            if (firstFile?.url) {
              uploadedAttachment = {
                url: firstFile.url,
                name: firstFile.name,
                contentType: firstFile.contentType ?? undefined,
                size: firstFile.size,
              };
            }
          } catch {
            uploadedAttachment = undefined;
          }

          if (!question) {
            await interaction.reply({ content: 'Poll question cannot be empty.', ephemeral: true });
            return;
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
          callbacks.setState(targetCfg.state);

          pruneExpiredDrafts();
          const draftId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
          const draft: PendingPollDraft = {
            id: draftId,
            userId: interaction.user.id,
            guildId: interaction.guild?.id,
            channelId: targetCfg.channelId,
            discordChannelId: targetCfg.discordChannelId,
            question,
            options: [],
            durationKey: DEFAULT_POLL_DURATION_KEY,
            durationSeconds: DEFAULT_POLL_DURATION_SECONDS,
            durationLabel: '1 day',
            voteVisibility: 'at_end',
            imageUrl: uploadedAttachment?.url,
            attachmentName: uploadedAttachment?.name,
            attachmentContentType: uploadedAttachment?.contentType,
            attachmentSize: uploadedAttachment?.size,
            customColor,
            createdAtMs: Date.now(),
          };
          pendingPollDrafts.set(draftId, draft);

          await interaction.reply({
            components: buildPollBuilderComponents(draft),
            flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
          });
          return;
        }

        if (!interaction.deferred && !interaction.replied) {
          await interaction.deferReply({ ephemeral: true });
        }

        if (interaction.customId === 'submit_confess_modal' || interaction.customId.startsWith('submit_confess_modal:')) {
          const modalChannelId = interaction.customId.includes(':')
            ? interaction.customId.split(':')[1]
            : interaction.channelId;
          let body = '';
          let customColor: string | undefined;
          let uploadedAttachment: { url: string; name?: string; contentType?: string; size?: number } | undefined;
          try {
            body = interaction.fields.getTextInputValue('confession_body') || '';
          } catch {
            body = '';
          }
          try {
            customColor = interaction.fields.getTextInputValue('confession_color') || undefined;
          } catch {
            customColor = undefined;
          }
          try {
            const firstFile = interaction.fields.getUploadedFiles('confession_attachment', false)?.first();
            if (firstFile?.url) {
              uploadedAttachment = {
                url: firstFile.url,
                name: firstFile.name,
                contentType: firstFile.contentType ?? undefined,
                size: firstFile.size,
              };
            }
          } catch {
            uploadedAttachment = undefined;
          }

          const guildSettings = interaction.guild
            ? resolveGuildContext(currentState, interaction.guild.id, interaction.guild.name).target.settings
            : currentState.settings;
          const targetCfg = interaction.guild
            ? ensureSingleTargetConfigChannel(
                currentState,
                interaction.guild,
                null,
                modalChannelId,
                interaction.user.id,
                nowIso,
              )
            : { state: currentState, channelId: guildSettings.channels[0].id, discordChannelId: undefined };
          currentState = targetCfg.state;

          const res = submitConfession(currentState, {
            guildId: interaction.guild?.id,
            authorId: interaction.user.id,
            channelId: targetCfg.channelId,
            content: body,
            imageUrl: uploadedAttachment?.url,
            attachmentName: uploadedAttachment?.name,
            attachmentContentType: uploadedAttachment?.contentType,
            customColor,
            discordChannelId: targetCfg.discordChannelId,
            source: 'discord',
          });
          callbacks.setState(res.state);
          if (res.ok && res.data) {
            scheduleMediaMirroring({
              category: 'confessions',
              itemId: res.data.id,
              guildId: res.data.guildId,
              url: res.data.imageUrl,
              fileName: res.data.attachmentName,
              contentType: res.data.attachmentContentType,
            });
            await sendAdminAuditLog(
              res.data,
              interaction.guild,
              uploadedAttachment?.size,
              buildInteractionAuthorOverride(interaction),
            );
            if (res.data.status === 'published' && interaction.guild) {
              const targetDiscCh = await resolveGuildTextChannel(
                interaction.guild,
                targetCfg.discordChannelId,
                res.data.channelName,
              );
              await postConfessionToDiscordChannel(
                res.data,
                interaction.guild,
                targetDiscCh || null,
                uploadedAttachment?.size,
              );
            }
            await safeRespond(interaction, {
              content:
                res.data.status === 'published'
                  ? `Your confession has been added to ${res.data.channelName}!`
                  : `Confession #${res.data.number} has been queued for staff review.`,
              ephemeral: true,
            });
          } else {
            if (res.code === 'BLOCKED_WORD' && interaction.guild) {
              await sendAutoBlockedAuditLog(interaction.guild, interaction.user, 'confession', body, res.error);
            }
            await safeRespond(interaction, { content: res.error || 'Submission rejected.', ephemeral: true });
          }
          return;
        }

        if (interaction.customId.startsWith('submit_reply_modal:')) {
          const defaultConfId = interaction.customId.split(':')[1];
          let body = '';
          let customColor: string | undefined;
          let uploadedAttachment: { url: string; name?: string; contentType?: string; size?: number } | undefined;
          try {
            body = interaction.fields.getTextInputValue('reply_body') || '';
          } catch {
            body = '';
          }
          try {
            customColor = interaction.fields.getTextInputValue('reply_color') || undefined;
          } catch {
            customColor = undefined;
          }
          try {
            const firstFile = interaction.fields.getUploadedFiles('reply_attachment', false)?.first();
            if (firstFile?.url) {
              uploadedAttachment = {
                url: firstFile.url,
                name: firstFile.name,
                contentType: firstFile.contentType ?? undefined,
                size: firstFile.size,
              };
            }
          } catch {
            uploadedAttachment = undefined;
          }

          let resolvedConfId = defaultConfId;
          const guildScopeId = interaction.guildId ?? undefined;
          if (resolvedConfId === 'starter') {
            const latestInChannel =
              currentState.confessions.find(
                (c) =>
                  c.status === 'published' &&
                  (!guildScopeId || c.guildId === guildScopeId) &&
                  (c.discordChannelId === interaction.channelId ||
                    c.channelId === `ch-${interaction.channelId}`),
              ) ||
              currentState.confessions.find(
                (c) => c.status === 'published' && (!guildScopeId || c.guildId === guildScopeId),
              );
            if (latestInChannel) {
              resolvedConfId = latestInChannel.id;
            }
          }

          const res = submitReply(currentState, {
            guildId: guildScopeId,
            confessionId: resolvedConfId,
            authorId: interaction.user.id,
            content: body,
            imageUrl: uploadedAttachment?.url,
            attachmentName: uploadedAttachment?.name,
            attachmentContentType: uploadedAttachment?.contentType,
            customColor,
            delivery: 'public',
            source: 'discord',
          });
          callbacks.setState(res.state);
          if (!res.ok || !res.data) {
            if (res.code === 'BLOCKED_WORD' && interaction.guild) {
              await sendAutoBlockedAuditLog(interaction.guild, interaction.user, 'reply', body, res.error);
            }
            await safeRespond(interaction, { content: res.error || 'Reply failed.', ephemeral: true });
            return;
          }

          scheduleMediaMirroring({
            category: 'replies',
            itemId: res.data.id,
            guildId: res.data.guildId,
            url: res.data.imageUrl,
            fileName: res.data.attachmentName,
            contentType: res.data.attachmentContentType,
          });

          let threadStatusNote = 'Reply sent to confession thread!';
          if (interaction.guild) {
            const targetConf = res.state.confessions.find((c) => c.id === resolvedConfId);
            if (targetConf) {
              const col = res.data.embedColor
                ? Number.parseInt(res.data.embedColor.replace('#', ''), 16)
                : 0x5865f2;
              const resolvedReplyText = await resolveTextWithGuildEmojis(body.trim(), interaction.guild);
              const replyBodyDisplay = resolvedReplyText ? `"${resolvedReplyText}"` : '*Anonymous media reply*';
              const replyEmbed = new EmbedBuilder()
                .setColor(Number.isNaN(col) ? 0x5865f2 : col)
                .setTitle(`Anonymous Reply to #${targetConf.number}`)
                .setDescription(replyBodyDisplay);
              const maxUploadBytes = getGuildMaxUploadBytes(interaction.guild);
              const replyMedia = prepareMediaForEmbed(replyEmbed, {
                url: res.data.imageUrl,
                contentType: res.data.attachmentContentType,
                fileName: res.data.attachmentName,
                sizeBytes: uploadedAttachment?.size,
                maxUploadBytes,
              });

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
                { ...replyMedia, maxUploadBytes },
              );
              if (threadRes.ok) {
                threadStatusNote = `Reply posted inside Confession #${targetConf.number}'s thread!`;
              } else {
                threadStatusNote = threadRes.error || 'Reply logged, but could not post in Discord thread.';
              }

              await sendReplyAuditLog(
                res.data,
                targetConf,
                interaction.guild,
                uploadedAttachment?.size,
                buildInteractionAuthorOverride(interaction),
              );
            }
          }
          await safeRespond(interaction, {
            content: threadStatusNote,
            ephemeral: true,
          });
        }

        if (interaction.customId.startsWith('submit_prompt_reply_modal:')) {
          const promptId = interaction.customId.split(':')[1];
          let body = '';
          let customColor: string | undefined;
          let uploadedAttachment: { url: string; name?: string; contentType?: string; size?: number } | undefined;
          try {
            body = interaction.fields.getTextInputValue('reply_body') || '';
          } catch {
            body = '';
          }
          try {
            customColor = interaction.fields.getTextInputValue('reply_color') || undefined;
          } catch {
            customColor = undefined;
          }
          try {
            const firstFile = interaction.fields.getUploadedFiles('reply_attachment', false)?.first();
            if (firstFile?.url) {
              uploadedAttachment = {
                url: firstFile.url,
                name: firstFile.name,
                contentType: firstFile.contentType ?? undefined,
                size: firstFile.size,
              };
            }
          } catch {
            uploadedAttachment = undefined;
          }

          const res = submitPromptReply(currentState, {
            guildId: interaction.guildId ?? undefined,
            promptId,
            authorId: interaction.user.id,
            content: body,
            imageUrl: uploadedAttachment?.url,
            attachmentName: uploadedAttachment?.name,
            attachmentContentType: uploadedAttachment?.contentType,
            customColor,
            source: 'discord',
          });
          callbacks.setState(res.state);
          if (!res.ok || !res.data) {
            if (res.code === 'BLOCKED_WORD' && interaction.guild) {
              await sendAutoBlockedAuditLog(interaction.guild, interaction.user, 'reply', body, res.error);
            }
            await safeRespond(interaction, { content: res.error || 'Reply failed.', ephemeral: true });
            return;
          }

          const { reply, prompt } = res.data;
          let statusNote = `Reply posted anonymously to Question #${prompt.number}!`;
          if (interaction.guild) {
            try {
              const pubChannel = await resolveGuildTextChannel(
                interaction.guild,
                prompt.discordChannelId,
                prompt.channelName,
              );
              if (pubChannel) {
                let thread: ThreadChannel | null = null;
                if (prompt.discordThreadId) {
                  const fetched = await interaction.guild.channels.fetch(prompt.discordThreadId).catch(() => null);
                  if (fetched && fetched.isThread()) thread = fetched as ThreadChannel;
                }
                if (!thread && prompt.discordMessageId) {
                  const promptMsg = await pubChannel.messages.fetch(prompt.discordMessageId).catch(() => null);
                  if (promptMsg) {
                    if (promptMsg.thread) {
                      thread = promptMsg.thread;
                    } else {
                      thread = await promptMsg
                        .startThread({
                          name: `Question #${prompt.number}`,
                          autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
                          reason: `Anonymous replies thread for Question #${prompt.number}`,
                        })
                        .catch(() => null);
                    }
                  }
                }
                if (!thread) {
                  thread = await pubChannel.threads
                    .create({
                      name: `Question #${prompt.number}`,
                      autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
                      reason: `Anonymous replies thread for Question #${prompt.number}`,
                    })
                    .catch(() => null);
                }
                if (thread?.archived) {
                  await thread.setArchived(false).catch(() => undefined);
                }
                if (thread) {
                  callbacks.setState(
                    updatePromptDiscordMeta(callbacks.getState(), prompt.id, {
                      discordThreadId: thread.id,
                      discordChannelId: prompt.discordChannelId || pubChannel.id,
                    }),
                  );
                  const col = reply.embedColor
                    ? Number.parseInt(reply.embedColor.replace('#', ''), 16)
                    : 0x5865f2;
                  const resolvedPromptReplyText = await resolveTextWithGuildEmojis(body.trim(), interaction.guild);
                  const replyEmbed = new EmbedBuilder()
                    .setColor(Number.isNaN(col) ? 0x5865f2 : col)
                    .setTitle(`Anonymous Reply to Question #${prompt.number}`)
                    .setDescription(resolvedPromptReplyText ? `"${resolvedPromptReplyText}"` : '*Anonymous media reply*');
                  const maxUploadBytes = getGuildMaxUploadBytes(interaction.guild);
                  const replyMedia = prepareMediaForEmbed(replyEmbed, {
                    url: reply.imageUrl,
                    contentType: reply.attachmentContentType,
                    fileName: reply.attachmentName,
                    sizeBytes: uploadedAttachment?.size,
                    maxUploadBytes,
                  });
                  await sendChannelMessageWithMedia((msgPayload) => thread!.send(msgPayload), {
                    embeds: [replyEmbed],
                    files: replyMedia.files,
                    fallbackUrl: replyMedia.fallbackUrl,
                    fileName: replyMedia.fileName,
                    mediaKind: replyMedia.mediaKind,
                    maxUploadBytes,
                  });
                  statusNote = `Reply posted inside Question #${prompt.number}'s thread!`;
                }
              }
            } catch (err) {
              console.warn('[VeilGuard] Failed posting prompt reply thread message:', err);
              statusNote = 'Reply saved, but could not post inside the Discord thread.';
            }

            // Staff audit log (respects per-user auditLogRules)
            const guildSettings = resolveGuildContext(callbacks.getState(), prompt.guildId).target.settings;
            const authorOverride = buildInteractionAuthorOverride(interaction);
            const auditMode = resolveUserAuditMode(guildSettings, {
              id: authorOverride?.id,
              username: authorOverride?.username,
            });
            if (shouldLogUserOnDiscord(auditMode)) {
              const modChannel = await resolveGuildTextChannel(
                interaction.guild,
                guildSettings.modLogChannelId,
                guildSettings.modLogChannelName,
              );
              if (modChannel) {
                const auditEmbed = new EmbedBuilder()
                  .setColor(0xf59e0b)
                  .setTitle(`Admin Audit Log · Reply to Question #${prompt.number}`)
                  .setDescription(body.trim() || '*Media attachment only*')
                  .addFields(
                    { name: 'Author Username', value: `@${interaction.user.username}`, inline: true },
                    { name: 'Author User ID', value: `\`${interaction.user.id}\``, inline: true },
                    { name: 'Prompt', value: prompt.question.slice(0, 200), inline: false },
                  )
                  .setTimestamp();
                await modChannel.send({ embeds: [auditEmbed] }).catch(() => undefined);
              }
            }
          }

          await safeRespond(interaction, { content: statusNote, ephemeral: true });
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
  }

  client.on('interactionCreate', (interaction) => {
    void processDiscordInteraction(interaction);
  });

  let disconnectedSinceMs: number | null = Date.now();
  let lastReconnectAttemptMs = 0;
  let rateLimitedUntilMs = 0;
  let rateLimitStreak = 0;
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
    const resetMs = Math.max(5_000, Number(info.timeToReset) || 30_000);
    if (info.global) {
      rateLimitedUntilMs = Math.max(rateLimitedUntilMs, Date.now() + resetMs + 2_000);
      status.rateLimitedUntil = new Date(rateLimitedUntilMs).toISOString();
    }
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
    rateLimitedUntilMs = 0;
    rateLimitStreak = 0;
    status.rateLimitedUntil = null;
  });

  client.on('shardReady', () => {
    status.discordConnected = client.isReady();
    status.guildCount = client.guilds.cache.size;
    status.lastSyncAt = new Date().toISOString();
    disconnectedSinceMs = null;
    rateLimitedUntilMs = 0;
    rateLimitStreak = 0;
    status.rateLimitedUntil = null;
  });

  async function syncConnectedGuildChannels(guild: Guild, prevState: BotState): Promise<BotState> {
    let nextState = ensureGuildRegistered(prevState, {
      guildId: guild.id,
      guildName: guild.name,
    }).state;
    const fetched = await guild.channels.fetch().catch(() => guild.channels.cache);
    if (fetched) {
      const channelList = formatRawDiscordTextChannels(
        Array.from(fetched.values()).map((ch) =>
          ch
            ? {
                id: ch.id,
                name: ch.name,
                type: ch.type,
                topic: 'topic' in ch ? ch.topic : null,
                parentId: ch.parentId,
                rawPosition: 'rawPosition' in ch ? ch.rawPosition : null,
              }
            : null,
        ),
      );
      nextState = syncGuildChannelNames(nextState, guild.id, guild.name, channelList).state;
    }
    return nextState;
  }

  const MEMBER_SYNC_COOLDOWN_MS = 60_000;
  const lastMemberSyncAt = new Map<string, number>();
  const memberSyncInFlight = new Map<string, Promise<GuildMemberSyncResult>>();

  function toIncomingMemberSnapshots(
    members: Iterable<any>,
  ): IncomingGuildMemberSnapshot[] {
    const list: IncomingGuildMemberSnapshot[] = [];
    for (const gm of members) {
      if (!gm?.user || gm.user.bot) continue;
      list.push({
        id: gm.user.id,
        username: gm.user.username,
        displayName: gm.displayName || gm.user.displayName || gm.user.username,
        avatarUrl: typeof gm.user.displayAvatarURL === 'function' ? gm.user.displayAvatarURL() : undefined,
        joinedAt: gm.joinedAt instanceof Date ? gm.joinedAt.toISOString() : undefined,
        accountCreatedAt:
          gm.user.createdAt instanceof Date ? gm.user.createdAt.toISOString() : undefined,
        isBot: false,
      });
    }
    return list;
  }

  function getMemberSyncInfo(guildId: string): {
    lastSyncedAt: string | null;
    cooldownRemainingSec: number;
  } {
    const prevMs = lastMemberSyncAt.get(guildId) || 0;
    if (!prevMs) {
      return { lastSyncedAt: null, cooldownRemainingSec: 0 };
    }
    const elapsed = Date.now() - prevMs;
    const cooldownRemainingSec =
      elapsed < MEMBER_SYNC_COOLDOWN_MS
        ? Math.ceil((MEMBER_SYNC_COOLDOWN_MS - elapsed) / 1000)
        : 0;
    return {
      lastSyncedAt: new Date(prevMs).toISOString(),
      cooldownRemainingSec,
    };
  }

  async function syncGuildMembers(
    guildId: string,
    _options?: { force?: boolean },
  ): Promise<GuildMemberSyncResult> {
    const existingFlight = memberSyncInFlight.get(guildId);
    if (existingFlight) {
      return existingFlight;
    }

    const run = async (): Promise<GuildMemberSyncResult> => {
      const currentState = callbacks.getState();
      const cachedTotal = currentState.members.filter(
        (m) => !m.guildIds || m.guildIds.length === 0 || m.guildIds.includes(guildId),
      ).length;

      const info = getMemberSyncInfo(guildId);
      if (info.cooldownRemainingSec > 0) {
        return {
          ok: true,
          source: 'cooldown',
          addedCount: 0,
          updatedCount: 0,
          totalMembers: cachedTotal,
          cached: true,
          cooldownRemainingSec: info.cooldownRemainingSec,
          lastSyncedAt: info.lastSyncedAt,
          notice: `Using cached member directory (next Discord sync allowed in ${info.cooldownRemainingSec}s to prevent rate limits).`,
        };
      }

      if (!useHttpInteractionsOnly && !client.isReady()) {
        return {
          ok: false,
          source: 'unavailable',
          addedCount: 0,
          updatedCount: 0,
          totalMembers: cachedTotal,
          cached: true,
          cooldownRemainingSec: 0,
          lastSyncedAt: info.lastSyncedAt,
          notice: 'Discord gateway is still connecting; showing cached member directory.',
        };
      }

      const guild = await resolveDiscordGuild(guildId);
      if (!guild) {
        return {
          ok: false,
          source: 'unavailable',
          addedCount: 0,
          updatedCount: 0,
          totalMembers: cachedTotal,
          cached: true,
          cooldownRemainingSec: 0,
          lastSyncedAt: info.lastSyncedAt,
          notice: 'Target Discord server is not connected to this bot.',
        };
      }

      try {
        const fetched = await guild.members.fetch({ time: 15_000 });
        lastMemberSyncAt.set(guildId, Date.now());
        const snapshots = toIncomingMemberSnapshots(fetched.values());
        const upserted = upsertGuildMembersDirectory(callbacks.getState(), guildId, snapshots);
        if (upserted.changed) {
          callbacks.setState(upserted.state);
        }
        const finalCount = upserted.state.members.filter(
          (m) => !m.guildIds || m.guildIds.length === 0 || m.guildIds.includes(guildId),
        ).length;
        return {
          ok: true,
          source: 'discord',
          addedCount: upserted.addedCount,
          updatedCount: upserted.updatedCount,
          totalMembers: finalCount,
          cached: false,
          cooldownRemainingSec: Math.ceil(MEMBER_SYNC_COOLDOWN_MS / 1000),
          lastSyncedAt: new Date().toISOString(),
          notice: `Synced ${snapshots.length} Discord member(s) from ${guild.name || guildId} (${upserted.addedCount} new, ${upserted.updatedCount} updated).`,
        };
      } catch (err) {
        const snapshots = toIncomingMemberSnapshots(guild.members.cache.values());
        const upserted = upsertGuildMembersDirectory(callbacks.getState(), guildId, snapshots);
        if (upserted.changed) {
          callbacks.setState(upserted.state);
        }
        const finalCount = upserted.state.members.filter(
          (m) => !m.guildIds || m.guildIds.length === 0 || m.guildIds.includes(guildId),
        ).length;
        console.warn('[VeilGuard] Guild member fetch fell back to cache:', err);
        return {
          ok: false,
          source: 'cache',
          addedCount: upserted.addedCount,
          updatedCount: upserted.updatedCount,
          totalMembers: finalCount,
          cached: true,
          cooldownRemainingSec: 0,
          lastSyncedAt: info.lastSyncedAt,
          notice:
            'Could not fetch full member list from Discord. Ensure "Server Members Intent" is enabled in Discord Developer Portal -> Bot -> Privileged Gateway Intents.',
        };
      }
    };

    const flightPromise = run().finally(() => {
      if (memberSyncInFlight.get(guildId) === flightPromise) {
        memberSyncInFlight.delete(guildId);
      }
    });
    memberSyncInFlight.set(guildId, flightPromise);
    return flightPromise;
  }

  async function syncSlashCommands(): Promise<{
    ok: boolean;
    scope: 'guild' | 'global' | 'none';
    guildCount: number;
    commandCount: number;
    error?: string;
  }> {
    let appId = client.user?.id || clientId;
    if (!appId) {
      try {
        const appInfo = (await restClient.get(Routes.oauth2CurrentApplication())) as { id?: string };
        if (appInfo?.id) {
          appId = appInfo.id;
          status.clientId = appInfo.id;
        }
      } catch {
        // ignore if lookup fails
      }
    }
    if (!appId) {
      return {
        ok: false,
        scope: 'none',
        guildCount: 0,
        commandCount: 0,
        error: 'DISCORD_CLIENT_ID is required to register slash commands.',
      };
    }

    const joinedGuildIds: string[] = [];
    if (client.isReady()) {
      for (const id of client.guilds.cache.keys()) {
        if (/^\d{15,22}$/.test(id)) joinedGuildIds.push(id);
      }
    } else {
      try {
        const guilds = (await restClient.get(Routes.userGuilds())) as Array<{ id?: string }>;
        if (Array.isArray(guilds)) {
          for (const g of guilds) {
            if (g?.id && /^\d{15,22}$/.test(g.id)) {
              joinedGuildIds.push(g.id);
            }
          }
          status.guildCount = Math.max(configuredGuildIds.length, joinedGuildIds.length);
        }
      } catch {
        // ignore if userGuilds lookup fails; fall back to configured/global sync
      }
    }

    const demoSeedIds = new Set([
      DEFAULT_SEED_GUILD_ID,
      DEFAULT_TEST_GUILD_ID,
      ROBLOXISTAN_GUILD_ID,
    ]);
    const joinedSet = new Set(joinedGuildIds);
    const configuredSet = new Set(configuredGuildIds);

    const stateGuildIds = (callbacks.getState().guildConfigs || [])
      .map((g) => g.guildId)
      .filter(
        (id) =>
          /^\d{15,22}$/.test(id) &&
          (!demoSeedIds.has(id) || joinedSet.has(id) || configuredSet.has(id)),
      );

    const targetGuildIds = Array.from(
      new Set([...configuredGuildIds, ...joinedGuildIds, ...stateGuildIds]),
    );

    const syncedGuildIds: string[] = [];
    const guildErrors: Array<{ guildId: string; message: string }> = [];

    for (const targetGuildId of targetGuildIds) {
      try {
        await restClient.put(Routes.applicationGuildCommands(appId, targetGuildId), {
          body: SLASH_COMMANDS,
        });
        syncedGuildIds.push(targetGuildId);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Slash command registration failed.';
        guildErrors.push({ guildId: targetGuildId, message });
        console.warn(
          `[VeilGuard] Guild slash command registration skipped for ${targetGuildId}: ${message}`,
        );
      }
    }

    if (syncedGuildIds.length > 0) {
      status.lastSyncAt = new Date().toISOString();
      console.log(
        `[VeilGuard] Registered ${SLASH_COMMANDS.length} slash commands for ${syncedGuildIds.length} guild(s)`,
      );
      return {
        ok: true,
        scope: 'guild',
        guildCount: syncedGuildIds.length,
        commandCount: SLASH_COMMANDS.length,
      };
    }

    try {
      await restClient.put(Routes.applicationCommands(appId), { body: SLASH_COMMANDS });
      status.lastSyncAt = new Date().toISOString();
      console.log(`[VeilGuard] Registered ${SLASH_COMMANDS.length} global slash commands`);
      return {
        ok: true,
        scope: 'global',
        guildCount: 0,
        commandCount: SLASH_COMMANDS.length,
      };
    } catch (err) {
      const globalMessage = err instanceof Error ? err.message : 'Slash command registration failed.';
      const firstGuildErr = guildErrors[0];
      const message = firstGuildErr
        ? `Missing Access for guild ${firstGuildErr.guildId} (${firstGuildErr.message}). Ensure the bot is in the server with the applications.commands scope.`
        : globalMessage;
      console.error('[VeilGuard] Slash command registration failed:', err);
      return {
        ok: false,
        scope: targetGuildIds.length > 0 ? 'guild' : 'global',
        guildCount: 0,
        commandCount: 0,
        error: message,
      };
    }
  }

  client.on('guildMemberAdd', (member) => {
    if (member.user?.bot) return;
    const snapshots = toIncomingMemberSnapshots([member]);
    const res = upsertGuildMembersDirectory(callbacks.getState(), member.guild.id, snapshots);
    if (res.changed) {
      callbacks.setState(res.state);
    }
  });

  client.on('guildMemberUpdate', (_oldMember, newMember) => {
    if (newMember.user?.bot) return;
    const snapshots = toIncomingMemberSnapshots([newMember]);
    const res = upsertGuildMembersDirectory(callbacks.getState(), newMember.guild.id, snapshots);
    if (res.changed) {
      callbacks.setState(res.state);
    }
  });

  client.on('guildMemberRemove', (member) => {
    if (member.user?.bot) return;
    const res = removeGuildMemberPresence(callbacks.getState(), member.guild.id, member.id);
    if (res.changed) {
      callbacks.setState(res.state);
    }
  });

  client.on('guildCreate', async (guild) => {
    status.guildCount = client.guilds.cache.size;
    status.lastSyncAt = new Date().toISOString();
    const nextState = await syncConnectedGuildChannels(guild, callbacks.getState());
    callbacks.setState(nextState);
    const cachedForGuild = nextState.members.filter((m) => m.guildIds?.includes(guild.id)).length;
    if (cachedForGuild < 2) {
      void syncGuildMembers(guild.id).catch(() => undefined);
    }
  });

  client.on('ready', async () => {
    status.discordConnected = true;
    status.botTag = client.user?.tag || null;
    status.clientId = clientId || client.user?.id || null;
    status.guildCount = client.guilds.cache.size;
    status.lastSyncAt = new Date().toISOString();
    status.mode = 'live_discord';
    disconnectedSinceMs = null;
    rateLimitedUntilMs = 0;
    rateLimitStreak = 0;
    status.rateLimitedUntil = null;
    loginInProgress = false;
    console.log(`[VeilGuard] Discord ready as ${status.botTag} (${status.guildCount} guild(s))`);

    let nextState = callbacks.getState();
    for (const connectedGuild of client.guilds.cache.values()) {
      nextState = await syncConnectedGuildChannels(connectedGuild, nextState);
    }
    callbacks.setState(nextState);

    for (const connectedGuild of client.guilds.cache.values()) {
      const cachedForGuild = nextState.members.filter((m) =>
        m.guildIds?.includes(connectedGuild.id),
      ).length;
      if (cachedForGuild < 2) {
        void syncGuildMembers(connectedGuild.id).catch(() => undefined);
      }
    }

    if (!commandsSynced) {
      commandsSynced = true;
      const cmdRes = await syncSlashCommands();
      if (!cmdRes.ok) {
        commandsSynced = false;
      }
    }
  });

  async function attemptDiscordLogin(reason: string) {
    if (useHttpInteractionsOnly) return;
    if (loginInProgress) return;
    if (Date.now() < rateLimitedUntilMs) return;
    loginInProgress = true;
    lastReconnectAttemptMs = Date.now();
    try {
      console.log(`[VeilGuard] Starting Discord login (${reason})...`);
      try {
        const apiRoot = discordApiBase || 'https://discord.com/api';
        const gwRes = await fetch(`${apiRoot.replace(/\/+$/, '')}/v10/gateway/bot`, {
          headers: { Authorization: `Bot ${token}` },
          signal: AbortSignal.timeout(10_000),
        });
        const retryAfterRaw = gwRes.headers.get('retry-after');
        const cfRay = gwRes.headers.get('cf-ray');
        console.log(
          `[VeilGuard] Discord /gateway/bot HTTP ${gwRes.status}` +
            (retryAfterRaw ? ` retry-after=${retryAfterRaw}s` : '') +
            (cfRay ? ` cf-ray=${cfRay}` : ''),
        );
        if (gwRes.status === 429) {
          const parsedRetrySec = retryAfterRaw ? Number.parseFloat(retryAfterRaw) : NaN;
          rateLimitStreak = Math.min(rateLimitStreak + 1, 5);
          const fallbackSec = Math.min(900, 60 * 2 ** (rateLimitStreak - 1));
          const waitSec =
            Number.isFinite(parsedRetrySec) && parsedRetrySec > 0
              ? Math.max(parsedRetrySec + 5, 60)
              : fallbackSec;
          rateLimitedUntilMs = Date.now() + waitSec * 1000;
          status.rateLimitedUntil = new Date(rateLimitedUntilMs).toISOString();
          const bodySnippet = (await gwRes.text().catch(() => '')).slice(0, 200);
          console.error(
            `[VeilGuard] Discord/Cloudflare 429 rate limit — pausing reconnects for ${Math.ceil(waitSec)}s:`,
            bodySnippet,
          );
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

  let gatewayWatchdog: NodeJS.Timeout | null = null;

  if (useHttpInteractionsOnly) {
    status.mode = 'http_interactions';
    status.discordConnected = Boolean(token && publicKey);
    status.interactionsEndpointReady = Boolean(publicKey);
    status.lastSyncAt = new Date().toISOString();
    console.log(
      '[VeilGuard] Discord HTTP Interactions mode ACTIVE (zero Gateway login, zero /gateway/bot 429 risk).',
    );
    if (!process.env.VERCEL && clientId) {
      void syncSlashCommands();
    }
  } else {
    gatewayWatchdog = setInterval(async () => {
      if (client.isReady()) {
        disconnectedSinceMs = null;
        status.discordConnected = true;
        return;
      }
      status.discordConnected = false;
      if (loginInProgress || Date.now() < rateLimitedUntilMs) {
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

    void attemptDiscordLogin('startup');
  }

  const isDiscordActionReady = () =>
    useHttpInteractionsOnly ? Boolean(token) : client.isReady() || Boolean(token);

  return {
    getStatus: () => ({
      ...status,
      discordConnected: useHttpInteractionsOnly ? Boolean(token && publicKey) : client.isReady(),
      guildCount: useHttpInteractionsOnly
        ? callbacks.getState().guildConfigs?.length || configuredGuildIds.length || 1
        : client.guilds.cache.size || status.guildCount,
    }),
    listGuildTextChannels: async (guildId: string) => {
      try {
        if (client.isReady()) {
          const guild = await resolveDiscordGuild(guildId);
          if (guild) {
            const fetched = await guild.channels.fetch().catch(() => guild.channels.cache);
            const channels = formatRawDiscordTextChannels(
              Array.from(fetched.values()).map((ch: any) =>
                ch
                  ? {
                      id: ch.id,
                      name: ch.name,
                      type: ch.type,
                      topic: 'topic' in ch ? ch.topic : null,
                      parentId: ch.parentId,
                      rawPosition: 'rawPosition' in ch ? ch.rawPosition : null,
                    }
                  : null,
              ),
            );
            return { source: 'discord', guildName: guild.name, channels };
          }
        }
        const raw = (await restClient.get(Routes.guildChannels(guildId))) as RawDiscordChannelLike[];
        let guildName: string | undefined;
        const gJson = (await restClient.get(Routes.guild(guildId)).catch(() => null)) as {
          name?: string;
        } | null;
        if (gJson?.name) {
          guildName = gJson.name;
        }
        return {
          source: 'discord',
          guildName,
          channels: formatRawDiscordTextChannels(raw),
        };
      } catch (err) {
        console.warn('[VeilGuard] Failed fetching Discord channels for guild', guildId, err);
      }
      return { source: 'none', channels: [] };
    },
    syncGuildMembers,
    getMemberSyncInfo,
    syncSlashCommands,
    handleHttpInteraction: async ({ signature, timestamp, rawBody, body }) => {
      if (!publicKey) {
        return {
          status: 500,
          body: { error: 'DISCORD_PUBLIC_KEY is not configured on the server.' },
        };
      }
      const valid = verifyDiscordSignature({
        publicKeyHex: publicKey,
        signatureHex: signature,
        timestamp,
        rawBody,
      });
      if (!valid) {
        return { status: 401, body: { error: 'Invalid Discord request signature.' } };
      }

      if (Number(body?.type) === 1) {
        return { status: 200, body: { type: 1 } };
      }

      const appId = String(body?.application_id || clientId || '');
      const guildIdStr = body?.guild_id ? String(body.guild_id) : '';
      const knownCfg = guildIdStr
        ? callbacks.getState().guildConfigs?.find((g) => g.guildId === guildIdStr)
        : undefined;
      const knownGuild = guildIdStr
        ? restGuildCache.get(guildIdStr) ||
          createRestGuild(restClient, {
            id: guildIdStr,
            name: body?.guild?.name || knownCfg?.guildName,
            premiumTier: body?.guild?.premium_tier ?? 0,
          })
        : undefined;
      if (guildIdStr && knownGuild && !restGuildCache.has(guildIdStr)) {
        restGuildCache.set(guildIdStr, knownGuild);
      }

      const bridge = createHttpInteractionBridge({
        raw: body,
        rest: restClient,
        applicationId: appId,
        resolveGuildInfo: (id) => resolveDiscordGuild(id),
        knownGuild,
      });

      const executionPromise = processDiscordInteraction(bridge.interaction).then(async () => {
        if (!bridge.hasSentInitialResponse()) {
          await bridge.interaction.reply({
            content: 'Action completed.',
            ephemeral: true,
          });
        }
        if (activeBackgroundTasks.size > 0) {
          await Promise.allSettled(Array.from(activeBackgroundTasks));
        }
      });

      let fallbackTimer: NodeJS.Timeout | null = null;
      const timeoutFallback = new Promise<Record<string, any>>((resolve) => {
        fallbackTimer = setTimeout(() => {
          if (!bridge.hasSentInitialResponse()) {
            void bridge.interaction.deferReply({ ephemeral: true });
          }
          resolve({ type: 5, data: { flags: MessageFlags.Ephemeral } });
        }, 2_400);
      });

      const initialBody = await Promise.race([
        bridge.initialResponsePromise.finally(() => {
          if (fallbackTimer) clearTimeout(fallbackTimer);
        }),
        timeoutFallback,
      ]);
      status.lastSyncAt = new Date().toISOString();
      return {
        status: 200,
        body: initialBody,
        backgroundTask: executionPromise,
      };
    },
    notifySimulatorConfessionAudit: async (confession, author) => {
      if (!isDiscordActionReady()) return;
      await sendAdminAuditLog(confession, null, undefined, author);
    },
    notifySimulatorReplyAudit: async (reply, targetConf, author) => {
      if (!isDiscordActionReady()) return;
      await sendReplyAuditLog(reply, targetConf, null, undefined, author);
    },
    notifySimulatorPollAudit: async (poll, author) => {
      if (!isDiscordActionReady()) return;
      await sendPollAuditLog(poll, null, undefined, author);
    },
    publishConfessionToGuild: async (confession: Confession) => {
      if (!isDiscordActionReady()) return;
      const targetGuild = await resolveDiscordGuild(confession.guildId);
      if (!targetGuild) return;
      const { messageId, channelId } = await postConfessionToDiscordChannel(confession, targetGuild);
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
    publishScheduledPrompt: async (prompt: PostedPromptRecord) => {
      if (!isDiscordActionReady()) {
        return { ok: false, error: 'Discord bot is not connected yet.' };
      }
      const targetGuild = await resolveDiscordGuild(prompt.guildId);
      if (!targetGuild) {
        return { ok: false, error: 'Target Discord server is not connected.' };
      }
      const ch = await resolveGuildTextChannel(
        targetGuild,
        prompt.discordChannelId || prompt.channelId.replace(/^ch-/, ''),
        prompt.channelName,
      );
      if (!ch) {
        return { ok: false, error: `Could not locate channel ${prompt.channelName} in Discord.` };
      }
      try {
        const sent = await ch.send({
          embeds: [buildScheduledPromptEmbed(prompt)],
          components: [buildPromptActionRow(prompt.id)],
        });
        return {
          ok: true,
          discordChannelId: ch.id,
          discordMessageId: sent?.id,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed sending scheduled prompt to Discord.',
        };
      }
    },
    markConfessionRemovedInGuild: async (
      confession: Confession,
      removedBy: 'moderator' | 'author' = 'moderator',
    ) => {
      await markRemovedInGuildInternal(confession, removedBy);
    },
    syncClosedPolls: async (closedPolls: Poll[]) => {
      await syncClosedPollsInternal(closedPolls);
    },
    kickGuildMember: async (userId: string, reason: string, targetGuildId?: string) => {
      if (!isDiscordActionReady()) {
        return { executedInDiscord: false, note: 'Removed in dashboard & simulator state.' };
      }
      const guild = await resolveDiscordGuild(targetGuildId);
      if (!guild) {
        return { executedInDiscord: false, note: 'Target Discord server is not connected.' };
      }
      try {
        const member = await guild.members.fetch(userId);
        await member.kick(reason);
        return { executedInDiscord: true, note: `Kicked from Discord server "${guild.name || guild.id}".` };
      } catch (err) {
        return {
          executedInDiscord: false,
          note: err instanceof Error ? err.message : 'Member not present in connected Discord guild.',
        };
      }
    },
    stop: async () => {
      if (gatewayWatchdog) clearInterval(gatewayWatchdog);
      await client.destroy();
    },
  };
}
