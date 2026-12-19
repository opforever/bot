export type MemberRole = 'member' | 'moderator' | 'admin';

export interface GuildRestrictionState {
  confessionBanned: boolean;
  removedFromServer: boolean;
  banReason?: string;
  bannedAt?: string;
  bannedConfessionNumber?: number;
  bannedConfessionContent?: string;
  bannedConfessionChannelId?: string;
  bannedConfessionMessageId?: string;
  removedReason?: string;
  removedAt?: string;
  warningCount: number;
}

export interface GuildMember {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  joinedAt: string;
  accountCreatedAt: string;
  role: MemberRole;
  confessionBanned: boolean;
  removedFromServer: boolean;
  banReason?: string;
  bannedAt?: string;
  bannedConfessionNumber?: number;
  bannedConfessionContent?: string;
  bannedConfessionChannelId?: string;
  bannedConfessionMessageId?: string;
  removedReason?: string;
  removedAt?: string;
  warningCount: number;
  guildIds?: string[];
  guildRestrictions?: Record<string, GuildRestrictionState>;
}

export type ConfessionStatus = 'published' | 'pending' | 'rejected' | 'deleted';

export interface Confession {
  id: string;
  number: number;
  guildId: string;
  channelId: string;
  channelName: string;
  content: string;
  imageUrl?: string;
  attachmentName?: string;
  attachmentContentType?: string;
  authorId: string;
  authorUsername: string;
  authorDisplayName: string;
  authorAvatarUrl: string;
  authorAccountCreatedAt: string;
  authorJoinedAt: string;
  status: ConfessionStatus;
  flaggedKeywords: string[];
  createdAt: string;
  publishedAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  embedColor: string;
  repliesCount: number;
  discordMessageId?: string;
  discordChannelId?: string;
  discordThreadId?: string;
  auditExcludedFromWeb?: boolean;
  source: 'discord' | 'simulator';
}

export interface ConfessionReply {
  id: string;
  guildId?: string;
  confessionId: string;
  confessionNumber: number;
  content: string;
  imageUrl?: string;
  attachmentName?: string;
  attachmentContentType?: string;
  embedColor?: string;
  delivery?: 'public' | 'dm';
  authorId: string;
  authorUsername: string;
  authorDisplayName: string;
  authorAvatarUrl: string;
  status: 'published' | 'rejected' | 'deleted';
  flaggedKeywords: string[];
  createdAt: string;
  auditExcludedFromWeb?: boolean;
  source: 'discord' | 'simulator';
}

export interface PollOption {
  id: string;
  label: string;
  votes: number;
}

export interface PollVoterRecord {
  userId: string;
  username: string;
  optionId: string;
  votedAt: string;
}

export type PollVoteVisibility = 'during' | 'at_end';

export interface Poll {
  id: string;
  guildId?: string;
  number: number;
  channelId: string;
  channelName: string;
  question: string;
  imageUrl?: string;
  attachmentName?: string;
  attachmentContentType?: string;
  embedColor?: string;
  options: PollOption[];
  voterRecords: PollVoterRecord[];
  anonymousVoterHashes?: Array<{ hash: string; optionId: string }>;
  allowMultiple: boolean;
  voteVisibility: PollVoteVisibility;
  durationSeconds?: number;
  durationLabel?: string;
  endsAt?: string;
  closedAt?: string;
  resultsMessageId?: string;
  resultsPostedAt?: string;
  resultsPending?: boolean;
  discordMessageId?: string;
  discordChannelId?: string;
  status: 'active' | 'closed';
  authorId: string;
  authorUsername: string;
  auditExcludedFromWeb?: boolean;
  createdAt: string;
  source: 'discord' | 'simulator';
}

export interface Report {
  id: string;
  guildId?: string;
  confessionId: string;
  confessionNumber: number;
  reporterId: string;
  reporterUsername: string;
  reason: string;
  status: 'open' | 'resolved' | 'dismissed';
  resolvedBy?: string;
  resolutionAction?: string;
  createdAt: string;
  resolvedAt?: string;
}

export type ModerationActionType =
  | 'confession_submitted'
  | 'confession_approved'
  | 'confession_rejected'
  | 'confession_deleted'
  | 'reply_submitted'
  | 'poll_created'
  | 'report_filed'
  | 'report_resolved'
  | 'confess_banned'
  | 'confess_unbanned'
  | 'member_removed'
  | 'member_restored'
  | 'settings_updated'
  | 'prompt_posted'
  | 'auto_blocked';

export interface ModerationLog {
  id: string;
  guildId?: string;
  action: ModerationActionType;
  actorId: string;
  actorUsername: string;
  targetUserId?: string;
  targetUsername?: string;
  targetConfessionNumber?: number;
  summary: string;
  details: string;
  createdAt: string;
}

export interface ConfessionChannel {
  id: string;
  discordChannelId?: string;
  name: string;
  topic: string;
  allowImages: boolean;
  allowReplies: boolean;
}

export interface DiscordTextChannelInfo {
  id: string;
  name: string;
  rawName: string;
  topic: string;
  parentName?: string;
  position: number;
}

export type UserAuditLogMode = 'both' | 'discord_only' | 'web_only' | 'none';

export interface AuditLogRule {
  id: string;
  userId?: string;
  username: string;
  displayName?: string;
  mode: UserAuditLogMode;
  createdAt: string;
  updatedAt: string;
}

export type PromptSpiceLevel = 'mixed' | 'normal' | 'pg13' | 'nsfw';

export interface ScheduledPromptSettings {
  enabled: boolean;
  intervalMinutes: number;
  channelId?: string;
  channelName?: string;
  spiceLevel: PromptSpiceLevel;
  lastPostedAt?: string;
  nextPostAt?: string;
  lastError?: string;
}

export interface PostedPromptRecord {
  id: string;
  guildId: string;
  number: number;
  question: string;
  spiceTag: 'normal' | 'pg13' | 'nsfw';
  channelId: string;
  channelName: string;
  discordChannelId?: string;
  discordMessageId?: string;
  discordThreadId?: string;
  repliesCount: number;
  createdAt: string;
  model: string;
}

export interface BotSettings {
  guildId: string;
  guildName: string;
  channels: ConfessionChannel[];
  modLogChannelId?: string;
  modLogChannelName: string;
  reviewMode: boolean;
  autoFlagKeywords: string[];
  autoBlockKeywords: string[];
  cooldownSeconds: number;
  embedColor: string;
  randomEmbedColors: boolean;
  footerText: string;
  notifyUsersOfAuditLogs: boolean;
  allowImages: boolean;
  allowReplies: boolean;
  allowPolls: boolean;
  maxConfessionLength: number;
  auditLogRules?: AuditLogRule[];
  scheduledPrompts?: ScheduledPromptSettings;
}

export interface GuildConfigEntry {
  guildId: string;
  guildName: string;
  nextConfessionNumber: number;
  nextPollNumber: number;
  nextPromptNumber?: number;
  settings: BotSettings;
}

export interface PendingPollDraft {
  id: string;
  userId: string;
  guildId?: string;
  channelId: string;
  discordChannelId?: string;
  question: string;
  options: string[];
  durationKey: string;
  durationSeconds: number;
  durationLabel: string;
  voteVisibility: PollVoteVisibility;
  imageUrl?: string;
  attachmentName?: string;
  attachmentContentType?: string;
  attachmentSize?: number;
  customColor?: string;
  createdAtMs: number;
}

export interface BotRuntimeStatus {
  discordConnected: boolean;
  botTag: string | null;
  clientId: string | null;
  guildCount: number;
  commandsRegistered: number;
  lastSyncAt: string | null;
  mode: 'live_discord' | 'http_interactions' | 'simulator_and_api';
  interactionsEndpointReady?: boolean;
  rateLimitedUntil?: string | null;
}

export interface BotState {
  activeGuildId?: string;
  nextConfessionNumber: number;
  nextPollNumber: number;
  settings: BotSettings;
  guildConfigs?: GuildConfigEntry[];
  members: GuildMember[];
  confessions: Confession[];
  replies: ConfessionReply[];
  polls: Poll[];
  reports: Report[];
  moderationLogs: ModerationLog[];
  pollDrafts?: PendingPollDraft[];
  postedPrompts?: PostedPromptRecord[];
  adminPasswordHash?: string;
}

export interface EngineResult<T = unknown> {
  ok: boolean;
  error?: string;
  code?: 'BANNED' | 'REMOVED' | 'BLOCKED_WORD' | 'COOLDOWN' | 'VALIDATION' | 'NOT_FOUND' | 'DISABLED';
  state: BotState;
  data?: T;
}
