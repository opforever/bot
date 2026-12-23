import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  REST,
  TextDisplayBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import express from 'express';
import {
  buildScheduledPromptEmbed,
  hasUnresolvedEmojiShortcode,
  resolveCustomEmojiShortcodes,
  startDiscordBot,
} from './discordClient';
import {
  createHttpInteractionBridge,
  serializeDiscordPayload,
  verifyDiscordSignature,
} from './discordHttp';
import { createInitialSeedState } from './seed';
import type { BotState } from './types';

const TEST_GUILD_ID = '900000000000000001';
const TEST_CHANNEL_ID = '900000000000000010';
const TEST_MOD_CHANNEL_ID = '900000000000000011';
const TEST_APP_ID = '900000000000000099';

function createEd25519TestPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const rawPublicKeyHex = Buffer.from(spkiDer).subarray(-32).toString('hex');
  return { rawPublicKeyHex, privateKey };
}

function signDiscordPayload(
  privateKey: crypto.KeyObject,
  rawBody: string | Buffer,
  timestamp = String(Math.floor(Date.now() / 1000)),
) {
  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const msgBuf = Buffer.concat([Buffer.from(timestamp, 'utf8'), bodyBuf]);
  const signatureHex = crypto.sign(null, msgBuf, privateKey).toString('hex');
  return { timestamp, signatureHex };
}

test('verifyDiscordSignature validates genuine Ed25519 signatures and rejects tampering', () => {
  const { rawPublicKeyHex, privateKey } = createEd25519TestPair();
  const payload = JSON.stringify({ type: 1 });
  const { timestamp, signatureHex } = signDiscordPayload(privateKey, payload);

  assert.equal(
    verifyDiscordSignature({
      publicKeyHex: rawPublicKeyHex,
      signatureHex,
      timestamp,
      rawBody: payload,
    }),
    true,
  );

  assert.equal(
    verifyDiscordSignature({
      publicKeyHex: rawPublicKeyHex,
      signatureHex,
      timestamp,
      rawBody: JSON.stringify({ type: 2 }),
    }),
    false,
  );

  assert.equal(
    verifyDiscordSignature({
      publicKeyHex: rawPublicKeyHex,
      signatureHex,
      timestamp: '1700000000',
      rawBody: payload,
    }),
    false,
  );

  assert.equal(
    verifyDiscordSignature({
      publicKeyHex: 'bad-hex',
      signatureHex,
      timestamp,
      rawBody: payload,
    }),
    false,
  );
});

test('serializeDiscordPayload serializes builders, Components V2 containers, and ephemeral flags', () => {
  const embed = new EmbedBuilder().setTitle('Test Confession').setColor(0x6366f1);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('open_confess_modal')
      .setLabel('Submit Confession Anonymously')
      .setStyle(ButtonStyle.Primary),
  );
  const res1 = serializeDiscordPayload({
    embeds: [embed],
    components: [row],
    ephemeral: true,
  });

  assert.equal(res1.body.flags, MessageFlags.Ephemeral);
  assert.equal(res1.body.embeds[0].title, 'Test Confession');
  assert.equal(res1.body.components[0].components[0].custom_id, 'open_confess_modal');

  const container = new ContainerBuilder().addTextDisplayComponents(
    new TextDisplayBuilder().setContent('Builder Step 2'),
  );
  const res2 = serializeDiscordPayload({
    components: [container],
    flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
  });
  assert.equal(
    res2.body.flags,
    MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
  );
  assert.ok(Array.isArray(res2.body.components));

  const modal = new ModalBuilder()
    .setCustomId('m1')
    .setTitle('Modal')
    .addActionRowComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder().setCustomId('field').setLabel('Field').setStyle(TextInputStyle.Short),
      ),
    );
  assert.equal(typeof modal.toJSON, 'function');

  const res3 = serializeDiscordPayload({
    embeds: [embed],
    reply: { messageReference: '123456789012345678', failIfNotExists: false },
    allowedMentions: { repliedUser: false },
  });
  assert.deepEqual(res3.body.message_reference, {
    message_id: '123456789012345678',
    fail_if_not_exists: false,
  });
  assert.deepEqual(res3.body.allowed_mentions, {
    replied_user: false,
  });
});

test('createHttpInteractionBridge extracts slash options, Components V2 Label modal inputs, and uploads', async () => {
  const restCalls: Array<{ method: string; route: string; body: any }> = [];
  const fakeRest = {
    post: async (route: string, opts: any) => {
      restCalls.push({ method: 'POST', route, body: opts?.body });
      return { id: 'msg-1', channel_id: TEST_CHANNEL_ID };
    },
    patch: async (route: string, opts: any) => {
      restCalls.push({ method: 'PATCH', route, body: opts?.body });
      return { id: 'msg-1', channel_id: TEST_CHANNEL_ID };
    },
    get: async () => ({}),
  } as unknown as REST;

  const modalBridge = createHttpInteractionBridge({
    raw: {
      id: 'int-modal-1',
      type: 5,
      token: 'tok-modal',
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: {
        joined_at: '2024-01-01T00:00:00.000Z',
        user: { id: '444444444444444444', username: 'alice', global_name: 'Alice' },
      },
      data: {
        custom_id: `submit_confess_modal:${TEST_CHANNEL_ID}`,
        resolved: {
          attachments: {
            'att-1': {
              id: 'att-1',
              url: 'https://cdn.discordapp.com/attachments/1/2/photo.png',
              filename: 'photo.png',
              content_type: 'image/png',
              size: 1024,
            },
          },
        },
        components: [
          {
            type: 18,
            component: { type: 4, custom_id: 'confession_body', value: 'Hello via HTTP modal' },
          },
          {
            type: 18,
            component: { type: 19, custom_id: 'confession_attachment', values: ['att-1'] },
          },
        ],
      },
    },
    rest: fakeRest,
    applicationId: TEST_APP_ID,
    resolveGuildInfo: async () => undefined,
  });

  assert.equal(modalBridge.interaction.isModalSubmit(), true);
  assert.equal(
    modalBridge.interaction.fields.getTextInputValue('confession_body'),
    'Hello via HTTP modal',
  );
  const uploaded = modalBridge.interaction.fields.getUploadedFiles('confession_attachment')?.first();
  assert.equal(uploaded?.name, 'photo.png');
  assert.equal(uploaded?.contentType, 'image/png');

  await modalBridge.interaction.deferReply({ ephemeral: true });
  const initial = await modalBridge.initialResponsePromise;
  assert.equal(initial.type, 5);
  assert.equal(initial.data?.flags, MessageFlags.Ephemeral);

  await modalBridge.interaction.editReply({ content: 'Saved!' });
  assert.equal(restCalls[0].method, 'PATCH');
  assert.equal(restCalls[0].body.content, 'Saved!');
});

test('Discord HTTP Interactions end-to-end: PING, Confess button/modal, Reply button/modal, 2-step Poll builder, Vote button, and Privacy Rules', async () => {
  const { rawPublicKeyHex, privateKey } = createEd25519TestPair();
  const recordedDiscordRequests: Array<{ method: string; path: string; body: any }> = [];
  let messageSeq = 100;

  // Spin up an in-process mock Discord v10 REST API server
  const mockDiscordServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawText = Buffer.concat(chunks).toString('utf8');
      let parsedBody: any = null;
      try {
        parsedBody = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsedBody = rawText;
      }
      const reqPath = (req.url || '/').split('?')[0];
      recordedDiscordRequests.push({
        method: req.method || 'GET',
        path: reqPath,
        body: parsedBody,
      });

      res.setHeader('Content-Type', 'application/json');

      // Guild channels list
      if (req.method === 'GET' && reqPath === `/v10/guilds/${TEST_GUILD_ID}/channels`) {
        res.end(
          JSON.stringify([
            {
              id: TEST_CHANNEL_ID,
              name: 'confessions',
              type: 0,
              guild_id: TEST_GUILD_ID,
              topic: 'Confessions channel',
              position: 0,
            },
            {
              id: TEST_MOD_CHANNEL_ID,
              name: 'confession-logs',
              type: 0,
              guild_id: TEST_GUILD_ID,
              topic: 'Staff audit logs',
              position: 1,
            },
          ]),
        );
        return;
      }

      // Single channel lookup
      if (req.method === 'GET' && reqPath === `/v10/channels/${TEST_CHANNEL_ID}`) {
        res.end(
          JSON.stringify({
            id: TEST_CHANNEL_ID,
            name: 'confessions',
            type: 0,
            guild_id: TEST_GUILD_ID,
          }),
        );
        return;
      }
      if (req.method === 'GET' && reqPath === `/v10/channels/${TEST_MOD_CHANNEL_ID}`) {
        res.end(
          JSON.stringify({
            id: TEST_MOD_CHANNEL_ID,
            name: 'confession-logs',
            type: 0,
            guild_id: TEST_GUILD_ID,
          }),
        );
        return;
      }

      // Guild info
      if (req.method === 'GET' && reqPath === `/v10/guilds/${TEST_GUILD_ID}`) {
        res.end(JSON.stringify({ id: TEST_GUILD_ID, name: 'Test Server', premium_tier: 0 }));
        return;
      }

      // Guild custom emojis
      if (req.method === 'GET' && reqPath === `/v10/guilds/${TEST_GUILD_ID}/emojis`) {
        res.end(
          JSON.stringify([
            { id: '111222333444555666', name: '438340meinchambles', animated: false },
            { id: '222333444555666777', name: 'partyblob', animated: true },
          ]),
        );
        return;
      }

      // Bot joined guilds list
      if (req.method === 'GET' && reqPath === '/v10/users/@me/guilds') {
        res.end(JSON.stringify([{ id: TEST_GUILD_ID, name: 'Test Server' }]));
        return;
      }

      // Single channel message fetch (for markRemovedInGuildInternal)
      if (req.method === 'GET' && /\/v10\/channels\/\d+\/messages\/\d+$/.test(reqPath)) {
        const parts = reqPath.split('/');
        const chId = parts[3];
        const msgId = parts[5];
        res.end(
          JSON.stringify({
            id: msgId,
            channel_id: chId,
            author: { id: TEST_APP_ID, username: 'Confessions' },
            components: [
              {
                type: 1,
                components: [
                  { type: 2, custom_id: 'open_confess_modal', label: 'Submit Confession Anonymously', style: 1 },
                  { type: 2, custom_id: 'open_poll_modal', label: 'Create a Poll Anonymously', style: 1 },
                ],
              },
            ],
          }),
        );
        return;
      }

      // Recent channel messages (clearPreviousButtons)
      if (req.method === 'GET' && reqPath.endsWith('/messages')) {
        res.end(JSON.stringify([]));
        return;
      }

      // Post message to channel
      if (req.method === 'POST' && /\/v10\/channels\/\d+\/messages$/.test(reqPath)) {
        const chId = reqPath.split('/')[3];
        messageSeq += 1;
        res.end(
          JSON.stringify({
            id: `700000000000000${messageSeq}`,
            channel_id: chId,
            author: { id: TEST_APP_ID, username: 'Confessions' },
            components: parsedBody?.components || [],
          }),
        );
        return;
      }

      // Start thread on confession message
      if (req.method === 'POST' && reqPath.endsWith('/threads')) {
        res.end(
          JSON.stringify({
            id: '800000000000000501',
            name: parsedBody?.name || 'Confession Thread',
            type: 11,
            guild_id: TEST_GUILD_ID,
          }),
        );
        return;
      }

      // Edit message / webhook editReply / followUp / commands PUT
      if (req.method === 'PATCH' || req.method === 'POST' || req.method === 'PUT') {
        res.end(
          JSON.stringify({
            id: '700000000000000999',
            channel_id: TEST_CHANNEL_ID,
            author: { id: TEST_APP_ID, username: 'Confessions' },
            components: [],
          }),
        );
        return;
      }

      res.end(JSON.stringify({}));
    });
  });

  await new Promise<void>((resolve) => mockDiscordServer.listen(0, '127.0.0.1', resolve));
  const address = mockDiscordServer.address();
  assert.ok(address && typeof address === 'object');
  const mockApiBase = `http://127.0.0.1:${address.port}`;

  const prevEnv = {
    DISCORD_BOT_TOKEN: process.env.DISCORD_BOT_TOKEN,
    DISCORD_PUBLIC_KEY: process.env.DISCORD_PUBLIC_KEY,
    DISCORD_CLIENT_ID: process.env.DISCORD_CLIENT_ID,
    DISCORD_INTERACTIONS_MODE: process.env.DISCORD_INTERACTIONS_MODE,
    DISCORD_API_BASE: process.env.DISCORD_API_BASE,
    VERCEL: process.env.VERCEL,
  };

  process.env.DISCORD_BOT_TOKEN = 'test-token-for-http-interactions';
  process.env.DISCORD_PUBLIC_KEY = rawPublicKeyHex;
  process.env.DISCORD_CLIENT_ID = TEST_APP_ID;
  process.env.DISCORD_INTERACTIONS_MODE = 'http';
  process.env.DISCORD_API_BASE = mockApiBase;
  process.env.VERCEL = '1'; // skip cold-start command PUT during test init

  let state: BotState = createInitialSeedState();
  state = {
    ...state,
    activeGuildId: TEST_GUILD_ID,
    settings: {
      ...state.settings,
      guildId: TEST_GUILD_ID,
      guildName: 'Test Server',
      modLogChannelId: TEST_MOD_CHANNEL_ID,
      modLogChannelName: '#confession-logs',
      channels: [
        {
          id: `ch-${TEST_CHANNEL_ID}`,
          discordChannelId: TEST_CHANNEL_ID,
          name: '#confessions',
          topic: 'Confessions',
          allowImages: true,
          allowReplies: true,
        },
      ],
      auditLogRules: [
        {
          id: 'rule-ghost',
          username: 'ghost_hidden',
          mode: 'none',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    },
    guildConfigs: [
      {
        guildId: TEST_GUILD_ID,
        guildName: 'Test Server',
        settings: {
          ...state.settings,
          guildId: TEST_GUILD_ID,
          guildName: 'Test Server',
          modLogChannelId: TEST_MOD_CHANNEL_ID,
          modLogChannelName: '#confession-logs',
          channels: [
            {
              id: `ch-${TEST_CHANNEL_ID}`,
              discordChannelId: TEST_CHANNEL_ID,
              name: '#confessions',
              topic: 'Confessions',
              allowImages: true,
              allowReplies: true,
            },
          ],
          auditLogRules: [
            {
              id: 'rule-ghost',
              username: 'ghost_hidden',
              mode: 'none',
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          ],
        },
        nextConfessionNumber: 1,
        nextPollNumber: 1,
      },
    ],
  };

  const bot = await startDiscordBot({
    getState: () => state,
    setState: (next) => {
      state = next;
    },
  });

  const testApp = express();
  testApp.use(
    express.json({
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  testApp.post('/api/discord/interactions', async (req, res) => {
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody || Buffer.from('');
    const result = await bot.handleHttpInteraction({
      signature: req.header('x-signature-ed25519') || undefined,
      timestamp: req.header('x-signature-timestamp') || undefined,
      rawBody,
      body: req.body,
    });
    if (result.backgroundTask) {
      await result.backgroundTask;
    }
    res.status(result.status).json(result.body);
  });

  const httpServer = testApp.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => httpServer.once('listening', resolve));
  const appAddr = httpServer.address();
  assert.ok(appAddr && typeof appAddr === 'object');
  const baseUrl = `http://127.0.0.1:${appAddr.port}`;

  const postSignedInteraction = async (payload: Record<string, any>) => {
    const raw = JSON.stringify(payload);
    const { timestamp, signatureHex } = signDiscordPayload(privateKey, raw);
    const res = await fetch(`${baseUrl}/api/discord/interactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-signature-ed25519': signatureHex,
        'x-signature-timestamp': timestamp,
      },
      body: raw,
    });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };

  try {
    // 0. Runtime mode checks
    const runtime = bot.getStatus();
    assert.equal(runtime.mode, 'http_interactions');
    assert.equal(runtime.discordConnected, true);
    assert.equal(runtime.interactionsEndpointReady, true);

    // 1. Invalid signature is rejected with 401
    const badRes = await fetch(`${baseUrl}/api/discord/interactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-signature-ed25519': '0'.repeat(128),
        'x-signature-timestamp': '1700000000',
      },
      body: JSON.stringify({ type: 1 }),
    });
    assert.equal(badRes.status, 401);

    // 2. PING succeeds
    const pingRes = await postSignedInteraction({ type: 1 });
    assert.equal(pingRes.status, 200);
    assert.deepEqual(pingRes.json, { type: 1 });

    // 3. Clicking "Submit Confession Anonymously" button returns Confession Modal (type 9)
    const openConfessRes = await postSignedInteraction({
      id: 'int-1',
      type: 3,
      token: 'tok-1',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: { user: { id: '555000000000000001', username: 'ghost_hidden' } },
      data: { component_type: 2, custom_id: 'open_confess_modal' },
    });
    assert.equal(openConfessRes.status, 200);
    assert.equal(openConfessRes.json.type, 9);
    assert.equal(openConfessRes.json.data.custom_id, `submit_confess_modal:${TEST_CHANNEL_ID}`);

    // 4. Submitting Confession Modal creates Confession #1 and obeys privacy rule ("none" -> scrubbed & NO Discord mod log)
    const modLogsBefore = recordedDiscordRequests.filter((r) =>
      r.path.includes(`/channels/${TEST_MOD_CHANNEL_ID}/messages`),
    ).length;

    const submitConfessRes = await postSignedInteraction({
      id: 'int-2',
      type: 5,
      token: 'tok-2',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: { user: { id: '555000000000000001', username: 'ghost_hidden' } },
      data: {
        custom_id: `submit_confess_modal:${TEST_CHANNEL_ID}`,
        components: [
          {
            type: 18,
            component: {
              type: 4,
              custom_id: 'confession_body',
              value: 'Anonymous confession over HTTP Interactions!',
            },
          },
        ],
      },
    });
    assert.equal(submitConfessRes.status, 200);
    assert.equal(submitConfessRes.json.type, 5); // deferred ephemeral reply
    const createdConf = state.confessions.find(
      (c) => c.content === 'Anonymous confession over HTTP Interactions!',
    );
    assert.ok(createdConf, 'Confession should be saved in state');
    assert.equal(createdConf.auditExcludedFromWeb, true);
    assert.equal(createdConf.authorUsername, 'hidden');
    assert.notEqual(createdConf.authorId, '555000000000000001');

    const modLogsAfter = recordedDiscordRequests.filter((r) =>
      r.path.includes(`/channels/${TEST_MOD_CHANNEL_ID}/messages`),
    ).length;
    assert.equal(modLogsAfter, modLogsBefore, 'Rule "none" must NOT log to Discord mod channel');

    // Public confession post was sent to Discord with action buttons intact
    const publicPosts = recordedDiscordRequests.filter(
      (r) => r.method === 'POST' && r.path === `/v10/channels/${TEST_CHANNEL_ID}/messages`,
    );
    assert.equal(publicPosts.length, 1);
    const postedButtons = publicPosts[0].body.components.flatMap((row: any) => row.components || []);
    assert.ok(postedButtons.some((b: any) => b.custom_id === 'open_confess_modal'));
    assert.ok(postedButtons.some((b: any) => b.custom_id === 'open_poll_modal'));
    assert.ok(postedButtons.some((b: any) => b.custom_id === `open_reply_modal:${createdConf.id}`));

    // 5. Clicking "Reply to Confession Anonymously" button returns Reply Modal with #number
    const openReplyRes = await postSignedInteraction({
      id: 'int-3',
      type: 3,
      token: 'tok-3',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: { component_type: 2, custom_id: `open_reply_modal:${createdConf.id}` },
    });
    assert.equal(openReplyRes.status, 200);
    assert.equal(openReplyRes.json.type, 9);
    assert.equal(openReplyRes.json.data.title, `Reply to Confession #${createdConf.number}`);
    assert.equal(openReplyRes.json.data.custom_id, `submit_reply_modal:${createdConf.id}`);

    // 6. Submitting Reply Modal saves reply to state
    const submitReplyRes = await postSignedInteraction({
      id: 'int-4',
      type: 5,
      token: 'tok-4',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: {
        custom_id: `submit_reply_modal:${createdConf.id}`,
        components: [
          {
            type: 18,
            component: { type: 4, custom_id: 'reply_body', value: 'First anonymous reply!' },
          },
        ],
      },
    });
    assert.equal(submitReplyRes.status, 200);
    assert.ok(
      state.replies.some(
        (r) => r.confessionId === createdConf.id && r.content === 'First anonymous reply!',
      ),
    );

    // 7. Clicking "Create a Poll Anonymously" button opens Step 1 Poll Modal
    const openPollRes = await postSignedInteraction({
      id: 'int-5',
      type: 3,
      token: 'tok-5',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: { component_type: 2, custom_id: 'open_poll_modal' },
    });
    assert.equal(openPollRes.status, 200);
    assert.equal(openPollRes.json.type, 9);
    assert.equal(openPollRes.json.data.custom_id, `submit_poll_modal:${TEST_CHANNEL_ID}`);

    // 8. Submitting Step 1 Poll Modal creates persisted draft & returns Step 2 Builder
    const submitPollStep1 = await postSignedInteraction({
      id: 'int-6',
      type: 5,
      token: 'tok-6',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: {
        custom_id: `submit_poll_modal:${TEST_CHANNEL_ID}`,
        components: [
          {
            type: 18,
            component: { type: 4, custom_id: 'poll_question', value: 'Best snack?' },
          },
        ],
      },
    });
    assert.equal(submitPollStep1.status, 200);
    assert.equal(submitPollStep1.json.type, 4);
    assert.equal((state.pollDrafts || []).length, 1);
    const draftId = state.pollDrafts![0].id;

    // 9. Adding 2 poll options and setting vote visibility persists draft updates
    await postSignedInteraction({
      id: 'int-7',
      type: 5,
      token: 'tok-7',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      message: { id: 'ephemeral-msg-1' },
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: {
        custom_id: `submit_poll_opt:${draftId}`,
        components: [
          { type: 18, component: { type: 4, custom_id: 'poll_option_label', value: 'Pizza' } },
        ],
      },
    });
    await postSignedInteraction({
      id: 'int-8',
      type: 5,
      token: 'tok-8',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      message: { id: 'ephemeral-msg-1' },
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: {
        custom_id: `submit_poll_opt:${draftId}`,
        components: [
          { type: 18, component: { type: 4, custom_id: 'poll_option_label', value: 'Tacos' } },
        ],
      },
    });
    const visRes = await postSignedInteraction({
      id: 'int-9',
      type: 3,
      token: 'tok-9',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      message: { id: 'ephemeral-msg-1' },
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: {
        component_type: 3,
        custom_id: `poll_vis:${draftId}`,
        values: ['during'],
      },
    });
    assert.equal(visRes.status, 200);
    assert.equal(visRes.json.type, 7);
    assert.deepEqual(state.pollDrafts![0].options, ['Pizza', 'Tacos']);
    assert.equal(state.pollDrafts![0].voteVisibility, 'during');

    // 10. Submitting final Poll publishes it and clears draft
    const submitPollFinal = await postSignedInteraction({
      id: 'int-10',
      type: 3,
      token: 'tok-10',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      message: { id: 'ephemeral-msg-1' },
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: { component_type: 2, custom_id: `poll_submit:${draftId}` },
    });
    assert.equal(submitPollFinal.status, 200);
    assert.equal((state.pollDrafts || []).length, 0);
    const createdPoll = state.polls.find((p) => p.question === 'Best snack?');
    assert.ok(createdPoll);
    assert.equal(createdPoll.options.length, 2);

    // 11. Clicking Vote button updates poll vote counts cleanly
    const voteRes = await postSignedInteraction({
      id: 'int-11',
      type: 3,
      token: 'tok-11',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      message: { id: '700000000000000105' },
      member: { user: { id: '555000000000000003', username: 'voter_user' } },
      data: {
        component_type: 2,
        custom_id: `vote_poll:${createdPoll.id}:${createdPoll.options[0].id}`,
      },
    });
    assert.equal(voteRes.status, 200);
    assert.equal(voteRes.json.type, 7);
    const updatedPoll = state.polls.find((p) => p.id === createdPoll.id)!;
    assert.equal(updatedPoll.options[0].votes, 1);
    assert.equal(updatedPoll.voterRecords.length, 1);

    // 12. syncSlashCommands ignores unjoined seed guilds and syncs real joined guilds without Missing Access
    const seedState = createInitialSeedState();
    state = {
      ...state,
      guildConfigs: [...(seedState.guildConfigs || []), ...(state.guildConfigs || [])],
    };
    const syncRes = await bot.syncSlashCommands();
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.scope, 'guild');
    assert.equal(syncRes.guildCount, 1);
    assert.ok(syncRes.commandCount >= 11);
    assert.equal(
      recordedDiscordRequests.some(
        (r) =>
          r.method === 'PUT' &&
          r.path.includes('/guilds/982410442190233600/commands'),
      ),
      false,
      'Demo seed guild IDs must not be sent PUT commands when not joined',
    );

    // 13. Staff permission enforcement: normal users (permissions: "0") are strictly blocked from all moderation/admin commands
    const normalPerms = '0';
    for (const cmdPayload of [
      {
        name: 'delete',
        options: [{ type: 3, name: 'confession', value: '1' }],
      },
      {
        name: 'confessban',
        options: [
          {
            type: 1,
            name: 'list',
            options: [],
          },
        ],
      },
      {
        name: 'confessunban',
        options: [{ type: 3, name: 'confession', value: '1' }],
      },
      {
        name: 'remove_member',
        options: [{ type: 4, name: 'confession_id', value: 1 }],
      },
      {
        name: 'audit',
        options: [{ type: 4, name: 'confession_id', value: 1 }],
      },
      {
        name: 'setup',
        options: [],
      },
      {
        name: 'config',
        options: [{ type: 1, name: 'review', options: [{ type: 5, name: 'enabled', value: true }] }],
      },
    ]) {
      const token = `tok-deny-${cmdPayload.name}`;
      const denyRes = await postSignedInteraction({
        id: `int-deny-${cmdPayload.name}`,
        type: 2,
        token,
        application_id: TEST_APP_ID,
        guild_id: TEST_GUILD_ID,
        channel_id: TEST_CHANNEL_ID,
        member: {
          permissions: normalPerms,
          user: { id: '555000000000000002', username: 'normal_member' },
        },
        data: cmdPayload,
      });
      assert.equal(denyRes.status, 200);
      const editReq = recordedDiscordRequests.find(
        (r) =>
          r.method === 'PATCH' &&
          (r.path.includes(`/${token}/messages/@original`) ||
            r.path.includes(`/${token}/messages/%40original`)),
      );
      const replyText = editReq ? String(editReq.body?.content || '') : String(denyRes.json.data?.content || '');
      assert.match(replyText, /Permission denied/i, `Expected normal user to be blocked on /${cmdPayload.name}`);
    }

    // 14. Submit a visible (non-exempt) confession #2 for /confessban confession & /delete tests
    const submitVisibleRes = await postSignedInteraction({
      id: 'int-vis-conf',
      type: 5,
      token: 'tok-vis-conf',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: {
        permissions: normalPerms,
        user: { id: '555000000000000009', username: 'bad_actor', global_name: 'Bad Actor' },
      },
      data: {
        custom_id: `submit_confess_modal:${TEST_CHANNEL_ID}`,
        components: [
          {
            type: 18,
            component: { type: 4, custom_id: 'confession_body', value: 'hii' },
          },
        ],
      },
    });
    assert.equal(submitVisibleRes.status, 200);
    const conf2 = state.confessions.find((c) => c.content === 'hii')!;
    assert.ok(conf2);
    assert.ok(conf2.discordMessageId);

    // 15. Moderator runs /delete on Confession #1 -> marks deleted and updates Discord embed while preserving quick-action buttons
    const modPerms = (
      PermissionFlagsBits.ManageMessages |
      PermissionFlagsBits.ModerateMembers
    ).toString();
    const deleteRes = await postSignedInteraction({
      id: 'int-mod-delete',
      type: 2,
      token: 'tok-mod-delete',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: {
        permissions: modPerms,
        user: { id: '555000000000000010', username: 'mod_staff', global_name: 'Mod Staff' },
      },
      data: {
        name: 'delete',
        options: [
          { type: 3, name: 'confession', value: `#${createdConf.number}` },
          { type: 3, name: 'reason', value: 'Off-topic' },
        ],
      },
    });
    assert.equal(deleteRes.status, 200);
    assert.equal(state.confessions.find((c) => c.id === createdConf.id)?.status, 'deleted');
    const conf1EditReq = recordedDiscordRequests.find(
      (r) =>
        r.method === 'PATCH' &&
        r.path === `/v10/channels/${TEST_CHANNEL_ID}/messages/${createdConf.discordMessageId}` &&
        Array.isArray(r.body?.embeds),
    );
    assert.ok(conf1EditReq, 'Expected Discord embed edit for deleted confession #1');
    assert.equal(
      conf1EditReq.body.embeds[0].description,
      'This confession was removed by a server moderator.',
    );

    // 16. Moderator runs /confessban confession on Confession #2 -> bans author, removes Confession #2 embed (preserving bottom quick-action buttons), & replies ephemerally
    const banConfRes = await postSignedInteraction({
      id: 'int-mod-ban-conf',
      type: 2,
      token: 'tok-mod-ban-conf',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: {
        permissions: modPerms,
        user: { id: '555000000000000010', username: 'mod_staff', global_name: 'Mod Staff' },
      },
      data: {
        name: 'confessban',
        options: [
          {
            type: 1,
            name: 'confession',
            options: [
              {
                type: 3,
                name: 'confession',
                value: `https://discord.com/channels/${TEST_GUILD_ID}/${TEST_CHANNEL_ID}/${conf2.discordMessageId}`,
              },
              { type: 3, name: 'reason', value: 'Spamming' },
            ],
          },
        ],
      },
    });
    assert.equal(banConfRes.status, 200);
    assert.equal(state.confessions.find((c) => c.id === conf2.id)?.status, 'deleted');
    const conf2EditReq = recordedDiscordRequests.find(
      (r) =>
        r.method === 'PATCH' &&
        r.path === `/v10/channels/${TEST_CHANNEL_ID}/messages/${conf2.discordMessageId}` &&
        Array.isArray(r.body?.embeds),
    );
    assert.ok(conf2EditReq, 'Expected Discord embed edit for removed confession #2');
    assert.equal(
      conf2EditReq.body.embeds[0].description,
      'This confession was removed by a server moderator.',
    );
    assert.ok(
      conf2EditReq.body.components?.[0]?.components?.some(
        (b: any) => b.custom_id === 'open_confess_modal',
      ),
      'Quick action buttons should remain intact on deleted bottom confession message',
    );
    const bannedMember = state.members.find((m) => m.id === '555000000000000009')!;
    assert.equal(bannedMember.confessionBanned, true);
    assert.equal(bannedMember.bannedConfessionNumber, conf2.number);
    assert.equal(bannedMember.bannedConfessionContent, 'hii');
    const banReplyReq = recordedDiscordRequests.find(
      (r) =>
        r.method === 'PATCH' &&
        (r.path.includes('/tok-mod-ban-conf/messages/@original') ||
          r.path.includes('/tok-mod-ban-conf/messages/%40original')),
    );
    assert.match(
      String(banReplyReq?.body?.content || ''),
      /The user who submitted \[this confession\]\(https:\/\/discord\.com\/channels\/.*\) \(.*@bad_actor.*555000000000000009.*\) can no longer post confessions on this server\./,
    );

    // 17. Moderator runs /confessban list -> returns embed with Blocked Users/Confessions (1/1), Confession #, and user details
    const listRes = await postSignedInteraction({
      id: 'int-mod-ban-list',
      type: 2,
      token: 'tok-mod-ban-list',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: {
        permissions: modPerms,
        user: { id: '555000000000000010', username: 'mod_staff', global_name: 'Mod Staff' },
      },
      data: {
        name: 'confessban',
        options: [{ type: 1, name: 'list', options: [] }],
      },
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.type, 4);
    const listEmbed = listRes.json.data.embeds[0];
    assert.equal(listEmbed.title, 'Blocked Users/Confessions (1/1)');
    assert.match(listEmbed.description, new RegExp(`Confession #${conf2.number}`));
    assert.match(listEmbed.description, /Content: "hii"/);
    assert.match(listEmbed.description, /@bad_actor/);
    assert.match(listEmbed.description, /555000000000000009/);

    // 18. Moderator runs /confessunban using confession number -> unbans member
    const unbanRes = await postSignedInteraction({
      id: 'int-mod-unban',
      type: 2,
      token: 'tok-mod-unban',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: {
        permissions: modPerms,
        user: { id: '555000000000000010', username: 'mod_staff', global_name: 'Mod Staff' },
      },
      data: {
        name: 'confessunban',
        options: [{ type: 3, name: 'confession', value: String(conf2.number) }],
      },
    });
    assert.equal(unbanRes.status, 200);
    assert.match(String(unbanRes.json.data?.content || ''), /Restored confession permissions/);
    assert.equal(
      state.members.find((m) => m.id === '555000000000000009')?.confessionBanned,
      false,
    );

    // 19. Closing a poll edits the original message (locks buttons), posts a NEW results announcement replying without ping, and never double-posts
    const pollBeforeClose = state.polls.find((p) => p.id === createdPoll.id)!;
    const closedPoll = {
      ...pollBeforeClose,
      status: 'closed' as const,
      closedAt: new Date().toISOString(),
      resultsPending: true,
    };
    state = {
      ...state,
      polls: state.polls.map((p) => (p.id === closedPoll.id ? closedPoll : p)),
    };
    const postsBeforeResults = recordedDiscordRequests.filter(
      (r) => r.method === 'POST' && r.path === `/v10/channels/${TEST_CHANNEL_ID}/messages`,
    ).length;

    await bot.syncClosedPolls([closedPoll]);

    const postsAfterFirst = recordedDiscordRequests.filter(
      (r) => r.method === 'POST' && r.path === `/v10/channels/${TEST_CHANNEL_ID}/messages`,
    );
    assert.equal(postsAfterFirst.length, postsBeforeResults + 1);
    const resultsPost = postsAfterFirst[postsAfterFirst.length - 1];
    assert.equal(resultsPost.body.embeds[0].title, `📊 Poll Results (#${closedPoll.number})`);
    assert.match(String(resultsPost.body.embeds[0].description), /🏆 \*\*Winner:\*\* Pizza — \*\*1 vote \(100%\)\*\*/);
    assert.equal(resultsPost.body.message_reference?.message_id, closedPoll.discordMessageId);
    assert.equal(resultsPost.body.message_reference?.fail_if_not_exists, false);
    assert.equal(resultsPost.body.allowed_mentions?.replied_user, false);

    const originalPollEdit = recordedDiscordRequests.find(
      (r) =>
        r.method === 'PATCH' &&
        r.path === `/v10/channels/${TEST_CHANNEL_ID}/messages/${closedPoll.discordMessageId}` &&
        Array.isArray(r.body?.embeds),
    );
    assert.ok(originalPollEdit, 'Expected original poll message to be edited on close');
    assert.ok(
      originalPollEdit.body.components
        .flatMap((row: any) => row.components || [])
        .every((btn: any) => btn.disabled === true),
      'Expected vote buttons to be disabled on closed poll',
    );

    const persistedClosedPoll = state.polls.find((p) => p.id === closedPoll.id)!;
    assert.ok(persistedClosedPoll.resultsMessageId);
    assert.ok(persistedClosedPoll.resultsPostedAt);
    assert.equal(persistedClosedPoll.resultsPending, false);

    // Second sync call must NOT double-post results
    await bot.syncClosedPolls([closedPoll]);
    const postsAfterSecond = recordedDiscordRequests.filter(
      (r) => r.method === 'POST' && r.path === `/v10/channels/${TEST_CHANNEL_ID}/messages`,
    ).length;
    assert.equal(postsAfterSecond, postsBeforeResults + 1);

    // 20. Scheduled AI Prompt publishing + Reply Anonymously button -> modal -> thread reply + audit log
    const nsfwEmbed = buildScheduledPromptEmbed({
      id: 'prompt-e2e-1',
      guildId: TEST_GUILD_ID,
      number: 1,
      question: 'What is your wildest consensual late-night story?',
      spiceTag: 'nsfw',
      channelId: `ch-${TEST_CHANNEL_ID}`,
      channelName: '#confessions',
      discordChannelId: TEST_CHANNEL_ID,
      repliesCount: 0,
      createdAt: new Date().toISOString(),
      model: 'deepseek-v4.1-flash:free',
    }).toJSON();
    assert.equal(nsfwEmbed.title, 'Anonymous Question (#1)');
    assert.equal(nsfwEmbed.color, 0x5865f2);
    assert.equal(nsfwEmbed.footer?.text, 'Replies are anonymous');
    assert.doesNotMatch(JSON.stringify(nsfwEmbed), /NSFW|PG-13|Spicy|General|Scheduled Prompt/i);
    assert.equal(nsfwEmbed.description, '**What is your wildest consensual late-night story?**');
    assert.doesNotMatch(String(nsfwEmbed.description), /Click \*\*Reply Anonymously\*\*/i);

    const e2ePrompt = {
      id: 'prompt-e2e-1',
      guildId: TEST_GUILD_ID,
      number: 1,
      question: 'What is your wildest consensual late-night story?',
      spiceTag: 'nsfw' as const,
      channelId: `ch-${TEST_CHANNEL_ID}`,
      channelName: '#confessions',
      discordChannelId: TEST_CHANNEL_ID,
      repliesCount: 0,
      createdAt: new Date().toISOString(),
      model: 'deepseek-v4.1-flash:free',
    };
    state = { ...state, postedPrompts: [e2ePrompt] };

    const pubPromptRes = await bot.publishScheduledPrompt(e2ePrompt);
    assert.equal(pubPromptRes.ok, true);
    assert.ok(pubPromptRes.discordMessageId);
    state = {
      ...state,
      postedPrompts: state.postedPrompts!.map((p) =>
        p.id === e2ePrompt.id
          ? { ...p, discordMessageId: pubPromptRes.discordMessageId, discordChannelId: pubPromptRes.discordChannelId }
          : p,
      ),
    };
    const promptPostReq = recordedDiscordRequests.find(
      (r) =>
        r.method === 'POST' &&
        r.path === `/v10/channels/${TEST_CHANNEL_ID}/messages` &&
        Array.isArray(r.body?.components) &&
        r.body.components[0]?.components?.some(
          (b: any) => b.custom_id === 'open_prompt_reply_modal:prompt-e2e-1',
        ),
    );
    assert.ok(promptPostReq, 'Expected scheduled prompt message with Reply Anonymously button');

    // Click "Reply Anonymously" button on the prompt
    const openPromptReplyRes = await postSignedInteraction({
      id: 'int-prompt-reply-btn',
      type: 3,
      token: 'tok-prompt-reply-btn',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: { component_type: 2, custom_id: 'open_prompt_reply_modal:prompt-e2e-1' },
    });
    assert.equal(openPromptReplyRes.status, 200);
    assert.equal(openPromptReplyRes.json.type, 9);
    assert.equal(openPromptReplyRes.json.data.title, 'Reply to Question #1');
    assert.equal(openPromptReplyRes.json.data.custom_id, 'submit_prompt_reply_modal:prompt-e2e-1');

    // Submit reply modal -> increments repliesCount & posts into thread
    const modLogsBeforePromptReply = recordedDiscordRequests.filter(
      (r) => r.method === 'POST' && r.path === `/v10/channels/${TEST_MOD_CHANNEL_ID}/messages`,
    ).length;
    const submitPromptReplyRes = await postSignedInteraction({
      id: 'int-prompt-reply-submit',
      type: 5,
      token: 'tok-prompt-reply-submit',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: {
        custom_id: 'submit_prompt_reply_modal:prompt-e2e-1',
        components: [
          {
            type: 18,
            component: {
              type: 4,
              custom_id: 'reply_body',
              value: 'Sneaking onto the rooftop at 2am with music.',
            },
          },
        ],
      },
    });
    assert.equal(submitPromptReplyRes.status, 200);
    assert.equal(state.postedPrompts?.find((p) => p.id === 'prompt-e2e-1')?.repliesCount, 1);
    const modLogsAfterPromptReply = recordedDiscordRequests.filter(
      (r) => r.method === 'POST' && r.path === `/v10/channels/${TEST_MOD_CHANNEL_ID}/messages`,
    ).length;
    assert.equal(modLogsAfterPromptReply, modLogsBeforePromptReply + 1);

    // 21. Custom server :emoji_name: shortcode resolution (static, animated, adjacent, untouched default/existing)
    const sampleEmojis = [
      { id: '111222333444555666', name: '438340meinchambles', animated: false },
      { id: '222333444555666777', name: 'partyblob', animated: true },
    ];
    assert.equal(hasUnresolvedEmojiShortcode(':438340meinchambles:'), true);
    assert.equal(hasUnresolvedEmojiShortcode('<:438340meinchambles:111222333444555666>'), false);
    assert.equal(
      resolveCustomEmojiShortcodes(
        ':438340meinchambles::PARTYBLOB: :happy: <:438340meinchambles:111222333444555666>',
        sampleEmojis,
      ),
      '<:438340meinchambles:111222333444555666><a:partyblob:222333444555666777> :happy: <:438340meinchambles:111222333444555666>',
    );

    const emojiConfSubmit = await postSignedInteraction({
      id: 'int-emoji-conf-1',
      type: 5,
      token: 'tok-emoji-conf-1',
      application_id: TEST_APP_ID,
      guild_id: TEST_GUILD_ID,
      channel_id: TEST_CHANNEL_ID,
      member: { user: { id: '555000000000000002', username: 'normal_member' } },
      data: {
        custom_id: 'submit_confess_modal',
        components: [
          {
            type: 18,
            component: {
              type: 4,
              custom_id: 'confession_body',
              value: ':438340meinchambles: :partyblob: :happy:',
            },
          },
        ],
      },
    });
    assert.equal(emojiConfSubmit.status, 200);
    const emojiConfMsg = recordedDiscordRequests.find(
      (r) =>
        r.method === 'POST' &&
        r.path === `/v10/channels/${TEST_CHANNEL_ID}/messages` &&
        String(r.body?.embeds?.[0]?.description || '').includes('111222333444555666'),
    );
    assert.ok(emojiConfMsg, 'Expected confession embed to resolve custom server emojis');
    assert.equal(
      emojiConfMsg.body.embeds[0].description,
      '"<:438340meinchambles:111222333444555666> <a:partyblob:222333444555666777> :happy:"',
    );
    // Database retains the raw confession text cleanly
    const savedEmojiConf = state.confessions.find(
      (c) => c.content === ':438340meinchambles: :partyblob: :happy:',
    );
    assert.ok(savedEmojiConf?.discordMessageId, 'Expected raw confession record to retain discordMessageId');
  } finally {
    await bot.stop();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockDiscordServer.close(() => resolve()));

    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
