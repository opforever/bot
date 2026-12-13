import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hashAdminPassword,
  issueAdminSessionToken,
  resolveAdminAuthConfig,
  stripSensitiveStateFields,
  verifyAdminCredential,
  verifyAdminPasswordHash,
  verifyAdminSessionToken,
} from './adminAuth';
import { createInitialSeedState } from './seed';
import { createVeilGuardApp } from '../serverApp';

test('hashAdminPassword & verifyAdminPasswordHash use salted scrypt and verify in constant time', async () => {
  const hash1 = await hashAdminPassword('correct-horse-battery-staple');
  const hash2 = await hashAdminPassword('correct-horse-battery-staple');
  assert.ok(hash1.startsWith('scrypt$'));
  assert.notEqual(hash1, hash2, 'Salts must be random per hash');

  assert.equal(await verifyAdminPasswordHash('correct-horse-battery-staple', hash1), true);
  assert.equal(await verifyAdminPasswordHash('wrong-password', hash1), false);
  assert.equal(await verifyAdminPasswordHash('correct-horse-battery-staple', 'invalid-hash'), false);
});

test('ADMIN_ACCESS_PASSWORD env overrides claimed state hash and invalidates prior tokens', async () => {
  const state = createInitialSeedState();
  state.adminPasswordHash = await hashAdminPassword('initial-claimed-pass');

  const cfgFromState = resolveAdminAuthConfig(state, {});
  assert.equal(cfgFromState.source, 'state');
  assert.equal(cfgFromState.needsSetup, false);

  const stateToken = issueAdminSessionToken(state, {});
  assert.equal(verifyAdminSessionToken(stateToken, state, {}), true);

  const envWithOverride = { ADMIN_ACCESS_PASSWORD: 'env-override-password' };
  const cfgFromEnv = resolveAdminAuthConfig(state, envWithOverride);
  assert.equal(cfgFromEnv.source, 'env');
  assert.equal(
    verifyAdminSessionToken(stateToken, state, envWithOverride),
    false,
    'Token signed under previous password must be rejected when env password changes',
  );
  assert.equal(await verifyAdminCredential('env-override-password', state, envWithOverride), true);
  assert.equal(await verifyAdminCredential('initial-claimed-pass', state, envWithOverride), false);
});

test('stripSensitiveStateFields omits adminPasswordHash from API payloads', async () => {
  const state = createInitialSeedState();
  state.adminPasswordHash = await hashAdminPassword('secret-pass-123');
  const sanitized = stripSensitiveStateFields(state);
  assert.equal('adminPasswordHash' in sanitized, false);
  assert.equal(sanitized.settings.guildId, state.settings.guildId);
});

test('Server enforces admin auth on console/API routes while keeping /api/health and Discord interactions public', async () => {
  const prevEnv = {
    ADMIN_ACCESS_PASSWORD: process.env.ADMIN_ACCESS_PASSWORD,
    DISCORD_BOT_TOKEN: process.env.DISCORD_BOT_TOKEN,
    DISCORD_PUBLIC_KEY: process.env.DISCORD_PUBLIC_KEY,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.ADMIN_ACCESS_PASSWORD = 'test-admin-passcode-999';
  delete process.env.DISCORD_BOT_TOKEN;
  delete process.env.DISCORD_PUBLIC_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  const runtime = await createVeilGuardApp({ serverless: true });
  const server = runtime.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Public health endpoint stays accessible
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as { ok: boolean };
    assert.equal(healthJson.ok, true);

    // 2. Public Discord interactions endpoint still routes normally (returns 503 when bot token unset, NOT 401 web auth)
    const discordRes = await fetch(`${baseUrl}/api/discord/interactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 1 }),
    });
    assert.equal(discordRes.status, 503);

    // 3. Unauthenticated web console routes are blocked with 401
    for (const [method, endpoint] of [
      ['GET', '/api/state'],
      ['POST', '/api/discord/sync-commands'],
      ['POST', '/api/confessions'],
      ['PATCH', '/api/settings'],
      ['POST', '/api/reset-demo'],
    ] as const) {
      const blockedRes = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(method !== 'GET' ? { body: JSON.stringify({}) } : {}),
      });
      assert.equal(blockedRes.status, 401, `${method} ${endpoint} must require auth`);
    }

    // 4. Auth status reports locked & setup already satisfied by env
    const statusBefore = (await (await fetch(`${baseUrl}/api/auth/status`)).json()) as {
      authenticated: boolean;
      needsSetup: boolean;
    };
    assert.equal(statusBefore.authenticated, false);
    assert.equal(statusBefore.needsSetup, false);

    // 5. Setup endpoint rejects overwrite when env password is configured
    const setupOverwrite = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'attacker-password-123' }),
    });
    assert.equal(setupOverwrite.status, 409);

    // 6. Wrong password is rejected
    const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' }),
    });
    assert.equal(badLogin.status, 401);

    // 7. Correct password returns Bearer token granting access to protected endpoints
    const goodLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-admin-passcode-999' }),
    });
    assert.equal(goodLogin.status, 200);
    const { token } = (await goodLogin.json()) as { ok: boolean; token: string };
    assert.ok(token.includes('.'));

    const stateRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(stateRes.status, 200);
    const stateBody = (await stateRes.json()) as { state: Record<string, unknown> };
    assert.equal('adminPasswordHash' in stateBody.state, false);

    // 8. Tampered token is rejected
    const tamperedRes = await fetch(`${baseUrl}/api/state`, {
      headers: { Authorization: `Bearer ${token.slice(0, -4)}aaaa` },
    });
    assert.equal(tamperedRes.status, 401);
  } finally {
    await runtime.shutdown();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
