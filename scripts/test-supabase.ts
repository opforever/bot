import 'dotenv/config';
import { getSupabaseConfigFromEnv, SupabaseStore } from '../src/bot/supabaseStore';

async function main() {
  const config = getSupabaseConfigFromEnv(process.env);
  if (!config) {
    console.error(
      'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment (.env or Secrets).',
    );
    process.exit(1);
  }

  console.log(`[Supabase Test] Connecting to ${config.url} ...`);
  const store = new SupabaseStore(config);
  const result = await store.runConnectionSelfTest();

  if (!result.schema.ok) {
    console.error(`[Supabase Test] Schema check failed: ${result.schema.error}`);
    process.exit(1);
  }

  console.log('[Supabase Test] All 8 VeilGuard tables verified.');
  console.log('[Supabase Test] Write -> Read -> Cleanup probe passed.');

  const existing = await store.loadSnapshot();
  if (existing) {
    console.log(
      `[Supabase Test] Snapshot found (${existing.guildConfigs?.length || 1} servers, ${existing.confessions.length} confessions, ${existing.polls.length} polls).`,
    );
  } else {
    console.log('[Supabase Test] Connection healthy. Snapshot will auto-seed on first server boot.');
  }
}

main().catch((err) => {
  console.error('[Supabase Test] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
