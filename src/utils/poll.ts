import type { Poll, PollVoteVisibility } from '../bot/types.js';

export interface PollDurationPreset {
  key: string;
  label: string;
  selectLabel: string;
  seconds: number;
}

export const POLL_DURATION_PRESETS: PollDurationPreset[] = [
  { key: '5m', label: '5 minutes', selectLabel: 'Ends in 5 minutes', seconds: 5 * 60 },
  { key: '10m', label: '10 minutes', selectLabel: 'Ends in 10 minutes', seconds: 10 * 60 },
  { key: '20m', label: '20 minutes', selectLabel: 'Ends in 20 minutes', seconds: 20 * 60 },
  { key: '30m', label: '30 minutes', selectLabel: 'Ends in 30 minutes', seconds: 30 * 60 },
  { key: '40m', label: '40 minutes', selectLabel: 'Ends in 40 minutes', seconds: 40 * 60 },
  { key: '50m', label: '50 minutes', selectLabel: 'Ends in 50 minutes', seconds: 50 * 60 },
  { key: '60m', label: '60 minutes', selectLabel: 'Ends in 60 minutes', seconds: 60 * 60 },
  { key: '1h', label: '1 hour', selectLabel: 'Ends in 1 hour', seconds: 60 * 60 },
  { key: '2h', label: '2 hours', selectLabel: 'Ends in 2 hours', seconds: 2 * 60 * 60 },
  { key: '6h', label: '6 hours', selectLabel: 'Ends in 6 hours', seconds: 6 * 60 * 60 },
  { key: '1d', label: '1 day', selectLabel: 'Ends in 1 day', seconds: 24 * 60 * 60 },
  { key: '3d', label: '3 days', selectLabel: 'Ends in 3 days', seconds: 3 * 24 * 60 * 60 },
  { key: '7d', label: '7 days', selectLabel: 'Ends in 7 days', seconds: 7 * 24 * 60 * 60 },
];

export const DEFAULT_POLL_DURATION_KEY = '1d';
export const DEFAULT_POLL_DURATION_SECONDS = 24 * 60 * 60;
export const MAX_POLL_OPTIONS = 10;
export const MIN_POLL_DURATION_SECONDS = 60;
export const MAX_POLL_DURATION_SECONDS = 30 * 24 * 60 * 60;

export const POLL_VISIBILITY_OPTIONS: Array<{
  value: PollVoteVisibility;
  label: string;
  description: string;
}> = [
  {
    value: 'at_end',
    label: 'Reveal votes at end of poll',
    description: 'Hide vote counts until the poll ends',
  },
  {
    value: 'during',
    label: 'Show votes during poll',
    description: 'Show live vote counts and percentages while voting',
  },
];

export function getDurationPresetByKey(key: string): PollDurationPreset | undefined {
  return POLL_DURATION_PRESETS.find((p) => p.key === key);
}

export function formatDurationLabel(seconds: number): string {
  const safe = Math.max(60, Math.round(seconds));
  if (safe % 86400 === 0) {
    const days = safe / 86400;
    return days === 1 ? '1 day' : `${days} days`;
  }
  if (safe % 3600 === 0) {
    const hours = safe / 3600;
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  if (safe % 60 === 0) {
    const mins = safe / 60;
    return mins === 1 ? '1 minute' : `${mins} minutes`;
  }
  return `${Math.round(safe / 60)} minutes`;
}

export function parseCustomPollDuration(raw: string): {
  ok: boolean;
  seconds?: number;
  label?: string;
  error?: string;
} {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) {
    return { ok: false, error: 'Enter a duration such as 15m, 4h, 2d, or minutes (e.g. 90).' };
  }

  const preset = POLL_DURATION_PRESETS.find(
    (p) => p.key === cleaned || p.label.toLowerCase() === cleaned,
  );
  if (preset) {
    return { ok: true, seconds: preset.seconds, label: preset.label };
  }

  const match = cleaned.match(
    /^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)?$/,
  );
  if (!match) {
    return {
      ok: false,
      error: 'Invalid duration. Use examples like 15m, 90, 2h, 1.5h, or 3d.',
    };
  }

  const amount = Number.parseFloat(match[1]);
  const unit = match[2] || 'm';
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'Duration must be greater than 0.' };
  }

  let seconds: number;
  if (unit.startsWith('d')) {
    seconds = Math.round(amount * 86400);
  } else if (unit.startsWith('h')) {
    seconds = Math.round(amount * 3600);
  } else {
    seconds = Math.round(amount * 60);
  }

  if (seconds < MIN_POLL_DURATION_SECONDS) {
    return { ok: false, error: 'Minimum poll duration is 1 minute (1m).' };
  }
  if (seconds > MAX_POLL_DURATION_SECONDS) {
    return { ok: false, error: 'Maximum poll duration is 30 days (30d).' };
  }

  return {
    ok: true,
    seconds,
    label: formatDurationLabel(seconds),
  };
}

export function isPollExpired(poll: Poll, nowMs: number = Date.now()): boolean {
  if (poll.status === 'closed') return true;
  if (!poll.endsAt) return false;
  const endsMs = Date.parse(poll.endsAt);
  return !Number.isNaN(endsMs) && endsMs <= nowMs;
}

export function shouldRevealPollVotes(poll: Poll, nowMs: number = Date.now()): boolean {
  const visibility = poll.voteVisibility || 'during';
  if (visibility === 'during') return true;
  return isPollExpired(poll, nowMs);
}

export function formatRemainingPollTime(endsAt?: string, nowMs: number = Date.now()): string {
  if (!endsAt) return 'No expiration';
  const endsMs = Date.parse(endsAt);
  if (Number.isNaN(endsMs)) return 'Active';
  const diffSec = Math.round((endsMs - nowMs) / 1000);
  if (diffSec <= 0) return 'Ended';
  if (diffSec < 60) return `Ends in ${diffSec}s`;
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `Ends in ${mins}m`;
  const hours = Math.round(diffSec / 3600);
  if (hours < 48) return hours === 1 ? 'Ends in 1 hour' : `Ends in ${hours} hours`;
  const days = Math.round(diffSec / 86400);
  return days === 1 ? 'Ends in 1 day' : `Ends in ${days} days`;
}
