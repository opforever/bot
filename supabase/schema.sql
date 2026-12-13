-- VeilGuard Confessions — Supabase PostgreSQL Schema
-- Run this entire script in your Supabase Dashboard -> SQL Editor -> New Query.

-- 1. Full state snapshot table (fast startup hydration & atomic persistence)
create table if not exists public.veilguard_state (
  id text primary key,
  active_guild_id text,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

-- 2. Per-server configuration & numbering counters
create table if not exists public.veilguard_guilds (
  guild_id text primary key,
  guild_name text not null,
  next_confession_number integer not null default 1,
  next_poll_number integer not null default 1,
  mod_log_channel_id text,
  mod_log_channel_name text not null default '#mod-audit-logs',
  review_mode boolean not null default false,
  settings jsonb not null,
  updated_at timestamptz not null default now()
);

-- 3. Server members & per-guild restriction state
create table if not exists public.veilguard_members (
  id text primary key,
  username text not null,
  display_name text not null,
  avatar_url text not null default '',
  role text not null default 'member',
  confession_banned boolean not null default false,
  removed_from_server boolean not null default false,
  warning_count integer not null default 0,
  guild_ids jsonb not null default '[]'::jsonb,
  guild_restrictions jsonb not null default '{}'::jsonb,
  joined_at timestamptz not null default now(),
  account_created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Confessions (with full staff audit metadata)
create table if not exists public.veilguard_confessions (
  id text primary key,
  guild_id text not null,
  number integer not null,
  channel_id text not null,
  channel_name text not null,
  content text not null default '',
  image_url text,
  attachment_name text,
  attachment_content_type text,
  author_id text not null,
  author_username text not null,
  author_display_name text not null,
  status text not null default 'published',
  flagged_keywords jsonb not null default '[]'::jsonb,
  embed_color text not null default '#5865F2',
  replies_count integer not null default 0,
  discord_message_id text,
  discord_channel_id text,
  discord_thread_id text,
  source text not null default 'discord',
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  published_at timestamptz
);

create index if not exists idx_veilguard_confessions_guild_number
  on public.veilguard_confessions (guild_id, number desc);

-- 5. Anonymous confession thread replies
create table if not exists public.veilguard_replies (
  id text primary key,
  guild_id text,
  confession_id text not null,
  confession_number integer not null,
  content text not null default '',
  image_url text,
  attachment_name text,
  attachment_content_type text,
  embed_color text,
  delivery text not null default 'public',
  author_id text not null,
  author_username text not null,
  author_display_name text not null,
  status text not null default 'published',
  flagged_keywords jsonb not null default '[]'::jsonb,
  source text not null default 'discord',
  created_at timestamptz not null default now()
);

create index if not exists idx_veilguard_replies_confession
  on public.veilguard_replies (confession_id, created_at desc);

-- 6. Anonymous polls & vote records
create table if not exists public.veilguard_polls (
  id text primary key,
  guild_id text,
  number integer not null,
  channel_id text not null,
  channel_name text not null,
  question text not null,
  image_url text,
  attachment_name text,
  attachment_content_type text,
  embed_color text,
  options jsonb not null default '[]'::jsonb,
  voter_records jsonb not null default '[]'::jsonb,
  allow_multiple boolean not null default false,
  vote_visibility text not null default 'during',
  duration_seconds integer,
  duration_label text,
  ends_at timestamptz,
  closed_at timestamptz,
  discord_message_id text,
  discord_channel_id text,
  status text not null default 'active',
  author_id text not null,
  author_username text not null,
  source text not null default 'discord',
  created_at timestamptz not null default now()
);

create index if not exists idx_veilguard_polls_guild_created
  on public.veilguard_polls (guild_id, created_at desc);

-- 7. Member reports
create table if not exists public.veilguard_reports (
  id text primary key,
  guild_id text,
  confession_id text not null,
  confession_number integer not null,
  reporter_id text not null,
  reporter_username text not null,
  reason text not null,
  status text not null default 'open',
  resolved_by text,
  resolution_action text,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists idx_veilguard_reports_guild_status
  on public.veilguard_reports (guild_id, status);

-- 8. Staff moderation & audit logs
create table if not exists public.veilguard_moderation_logs (
  id text primary key,
  guild_id text,
  action text not null,
  actor_id text not null,
  actor_username text not null,
  target_user_id text,
  target_username text,
  target_confession_number integer,
  summary text not null,
  details text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_veilguard_logs_guild_created
  on public.veilguard_moderation_logs (guild_id, created_at desc);

-- Lock down public/anon API access via Row Level Security.
-- The VeilGuard server uses SUPABASE_SERVICE_ROLE_KEY on the backend only.
alter table public.veilguard_state enable row level security;
alter table public.veilguard_guilds enable row level security;
alter table public.veilguard_members enable row level security;
alter table public.veilguard_confessions enable row level security;
alter table public.veilguard_replies enable row level security;
alter table public.veilguard_polls enable row level security;
alter table public.veilguard_reports enable row level security;
alter table public.veilguard_moderation_logs enable row level security;

-- Private storage bucket for permanent media mirroring (images, videos, audio).
insert into storage.buckets (id, name, public, file_size_limit)
values ('veilguard-media', 'veilguard-media', false, 52428800)
on conflict (id) do update
set public = false,
    file_size_limit = 52428800;

