import type { Confession } from '../bot/types.js';

export function formatShortTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatAccountAgeDays(createdIso: string, nowMs: number = Date.now()): number {
  const createdMs = Date.parse(createdIso);
  if (Number.isNaN(createdMs)) return 0;
  return Math.max(0, Math.floor((nowMs - createdMs) / (1000 * 60 * 60 * 24)));
}

export function buildDiscordInviteUrl(clientId: string): string {
  const clean = clientId.trim();
  if (!clean) return '';
  // Permissions: Kick Members (2) + Manage Channels (16) + View Channel (1024) + Send Messages (2048)
  // + Manage Messages (8192) + Embed Links (16384) + Attach Files (32768) + Read Message History (65536)
  // + Use External Emojis (262144) + Create Public Threads (34359738368) + Send Messages in Threads (274877906944)
  // + Moderate Members (1099511627776) => 1409152936978
  const permissions = '1409152936978';
  return `https://discord.com/api/oauth2/authorize?client_id=${encodeURIComponent(clean)}&permissions=${permissions}&scope=bot%20applications.commands`;
}

export function buildAuditCsv(confessions: Confession[]): string {
  const headers = [
    'Number',
    'Status',
    'Channel',
    'AuthorUsername',
    'AuthorID',
    'AccountCreated',
    'ServerJoined',
    'FlaggedKeywords',
    'CreatedAt',
    'Content',
  ];
  const escape = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes('"') || str.includes(',') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const rows = confessions.map((c) =>
    [
      c.number,
      c.status,
      c.channelName,
      c.authorUsername,
      c.authorId,
      c.authorAccountCreatedAt,
      c.authorJoinedAt,
      c.flaggedKeywords.join('; '),
      c.createdAt,
      c.content,
    ]
      .map(escape)
      .join(','),
  );
  return [headers.join(','), ...rows].join('\n');
}
