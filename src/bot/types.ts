export type MemberRole = 'member' | 'moderator' | 'admin';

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
  removedReason?: string;
  removedAt?: string;
  warningCount: number;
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
  source: 'discord' | 'simulator';
}

export interface ConfessionReply {
  id: string;
  confessionId: string;
  confessionNumber: number;
  content: string;
  imageUrl?: string;
  embedColor?: string;
  delivery?: 'public' | 'dm';
  authorId: string;
  authorUsername: string;
  authorDisplayName: string;
  authorAvatarUrl: string;
  status: 'published' | 'rejected' | 'deleted';
  flaggedKeywords: string[];
  createdAt: string;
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

export interface Poll {
  id: string;
  number: number;
  channelId: string;
  channelName: string;
  question: string;
  imageUrl?: string;
  embedColor?: string;
  options: PollOption[];
  voterRecords: PollVoterRecord[];
  allowMultiple: boolean;
  status: 'active' | 'closed';
  authorId: string;
  authorUsername: string;
  createdAt: string;
  source: 'discord' | 'simulator';
}

export interface Report {
  id: string;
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
  | 'auto_blocked';

export interface ModerationLog {
  id: string;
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
  name: string;
  topic: string;
  allowImages: boolean;
  allowReplies: boolean;
}

export interface BotSettings {
  guildId: string;
  guildName: string;
  channels: ConfessionChannel[];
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
}

export interface BotRuntimeStatus {
  discordConnected: boolean;
  botTag: string | null;
  clientId: string | null;
  guildCount: number;
  commandsRegistered: number;
  lastSyncAt: string | null;
  mode: 'live_discord' | 'simulator_and_api';
}

export interface BotState {
  nextConfessionNumber: number;
  nextPollNumber: number;
  settings: BotSettings;
  members: GuildMember[];
  confessions: Confession[];
  replies: ConfessionReply[];
  polls: Poll[];
  reports: Report[];
  moderationLogs: ModerationLog[];
}

export interface EngineResult<T = unknown> {
  ok: boolean;
  error?: string;
  code?: 'BANNED' | 'REMOVED' | 'BLOCKED_WORD' | 'COOLDOWN' | 'VALIDATION' | 'NOT_FOUND' | 'DISABLED';
  state: BotState;
  data?: T;
}
