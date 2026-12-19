import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TOKENHARBOR_BASE_URL,
  DEFAULT_TOKENHARBOR_MODEL,
  TOPIC_SEEDS,
  cleanGeneratedQuestion,
  findSimilarExisting,
  generateConfessionPrompt,
  getTokenHarborConfigFromEnv,
  isTokenHarborConfigured,
  isTooSimilarQuestion,
  pickFreshTopicSeed,
  resolveEffectiveSpiceTag,
  validateTokenHarborBaseUrl,
} from './promptGenerator';

test('validateTokenHarborBaseUrl enforces https and blocks local/private hosts', () => {
  assert.equal(validateTokenHarborBaseUrl('https://tokenharbor.ai/v1/'), 'https://tokenharbor.ai/v1');
  assert.throws(() => validateTokenHarborBaseUrl('http://tokenharbor.ai/v1'), /https/i);
  assert.throws(() => validateTokenHarborBaseUrl('https://localhost:3000/v1'), /private|local/i);
  assert.throws(() => validateTokenHarborBaseUrl('https://127.0.0.1/v1'), /private|local/i);
  assert.throws(() => validateTokenHarborBaseUrl('https://169.254.169.254/latest/meta-data'), /private|local/i);
  assert.throws(() => validateTokenHarborBaseUrl('https://192.168.1.5/v1'), /private|local/i);
  assert.throws(() => validateTokenHarborBaseUrl('https://10.0.0.2/v1'), /private|local/i);
});

test('getTokenHarborConfigFromEnv applies Token Harbor and deepseek-v4.1-flash:free defaults', () => {
  assert.equal(getTokenHarborConfigFromEnv({} as NodeJS.ProcessEnv), null);
  assert.equal(isTokenHarborConfigured({} as NodeJS.ProcessEnv), false);

  const cfg = getTokenHarborConfigFromEnv({
    TOKENHARBOR_API_KEY: 'th-test-secret',
  } as NodeJS.ProcessEnv);
  assert.ok(cfg);
  assert.equal(cfg.baseUrl, DEFAULT_TOKENHARBOR_BASE_URL);
  assert.equal(cfg.model, DEFAULT_TOKENHARBOR_MODEL);
  assert.equal(isTokenHarborConfigured({ TOKENHARBOR_API_KEY: 'th-test-secret' } as NodeJS.ProcessEnv), true);
});

test('resolveEffectiveSpiceTag rotates mixed mode across normal, pg13, and nsfw', () => {
  assert.equal(resolveEffectiveSpiceTag('normal', 0.99), 'normal');
  assert.equal(resolveEffectiveSpiceTag('pg13', 0.01), 'pg13');
  assert.equal(resolveEffectiveSpiceTag('nsfw', 0.2), 'nsfw');
  assert.equal(resolveEffectiveSpiceTag('mixed', 0.1), 'normal');
  assert.equal(resolveEffectiveSpiceTag('mixed', 0.5), 'pg13');
  assert.equal(resolveEffectiveSpiceTag('mixed', 0.9), 'nsfw');
});

test('cleanGeneratedQuestion strips reasoning blocks, quotes, prefixes, and caps length', () => {
  assert.equal(
    cleanGeneratedQuestion('<think>brainstorming spicy idea</think>\n"Question: What secret text do you regret sending?"'),
    'What secret text do you regret sending?',
  );
  assert.equal(
    cleanGeneratedQuestion("Sure! Here's a question:\n1. **What's your biggest harmless lie?**"),
    "What's your biggest harmless lie?",
  );
  const longText = cleanGeneratedQuestion('a'.repeat(500));
  assert.equal(longText.length, 400);
  assert.ok(longText.endsWith('...'));
});

test('similarity detection catches exact matches and close paraphrases while allowing genuinely distinct questions', () => {
  const existing = [
    'What unpopular food opinion will you defend forever?',
    'What is the most embarrassing text you accidentally sent late at night?',
  ];

  // Exact match (case / punctuation insensitive)
  assert.equal(
    isTooSimilarQuestion('what unpopular food opinion will you defend forever', existing),
    true,
  );
  // Paraphrase / rewording
  assert.equal(
    isTooSimilarQuestion('Honestly, which unpopular food opinion do you defend?', existing),
    true,
  );
  assert.equal(
    findSimilarExisting('Tell us about an embarrassing text you sent late at night.', existing),
    existing[1],
  );
  // Completely different theme passes cleanly
  assert.equal(
    isTooSimilarQuestion('What dumb money purchase do you still regret making?', existing),
    false,
  );

  // Topic seed picker avoids overlapping seeds
  const seed = pickFreshTopicSeed(
    'normal',
    ['What food opinion would start a fight at the dinner table?'],
    new Set(),
    0,
  );
  assert.notEqual(seed, TOPIC_SEEDS.normal[0]);
});

test('generateConfessionPrompt avoids repeats against prompts & confessions locally without leaking confessions to external API', async () => {
  // Missing key returns clear error without throwing
  const missing = await generateConfessionPrompt({ spiceLevel: 'normal', config: null });
  assert.equal(missing.ok, false);
  assert.match(String(missing.error), /TOKENHARBOR_API_KEY/);

  // 1st attempt paraphrases a previous prompt, 2nd attempt overlaps a member confession, 3rd attempt is fresh & accepted
  const calls: Array<{ url: string; auth: string | null; body: any }> = [];
  const responses = [
    '<think>thinking...</think>What is the biggest instant turn-off that kills the mood?',
    'Have you ever snuck onto a school rooftop with friends at 2am?',
    'Which wildly specific green flag makes you instantly trust someone new?',
  ];
  let idx = 0;
  const mockFetch: typeof fetch = async (url, init) => {
    const headers = init?.headers as Record<string, string>;
    calls.push({
      url: String(url),
      auth: headers?.Authorization || null,
      body: JSON.parse(String(init?.body || '{}')),
    });
    const content = responses[idx++] || responses[responses.length - 1];
    return new Response(
      JSON.stringify({ choices: [{ message: { content } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const privateConfessionText = 'I snuck onto the school rooftop with friends at 2am last summer';
  const okRes = await generateConfessionPrompt({
    spiceLevel: 'nsfw',
    recentQuestions: ['What instant turn-off kills the mood for you?'],
    recentConfessions: [privateConfessionText],
    config: {
      apiKey: 'th-unit-key',
      baseUrl: DEFAULT_TOKENHARBOR_BASE_URL,
      model: DEFAULT_TOKENHARBOR_MODEL,
    },
    fetchImpl: mockFetch,
    maxAttempts: 3,
  });

  assert.equal(okRes.ok, true);
  assert.equal(okRes.attempts, 3);
  assert.equal(okRes.spiceTag, 'nsfw');
  assert.equal(okRes.model, 'deepseek-v4.1-flash:free');
  assert.equal(okRes.question, 'Which wildly specific green flag makes you instantly trust someone new?');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, 'https://tokenharbor.ai/v1/chat/completions');
  assert.equal(calls[0].auth, 'Bearer th-unit-key');
  assert.equal(calls[0].body.model, 'deepseek-v4.1-flash:free');
  // Verify private member confession content was NEVER sent out in the external request body
  for (const call of calls) {
    assert.equal(
      JSON.stringify(call.body).includes(privateConfessionText),
      false,
      'Member confession text must remain strictly local and never be sent to Token Harbor',
    );
  }
  // Verify each attempt used a different topic direction
  assert.notEqual(calls[0].body.messages[1].content, calls[1].body.messages[1].content);

  // If every attempt repeats an existing question, fails cleanly instead of posting a duplicate
  const allRepeat = await generateConfessionPrompt({
    spiceLevel: 'normal',
    recentQuestions: ['What dumb purchase do you regret the most?'],
    config: {
      apiKey: 'th-unit-key',
      baseUrl: DEFAULT_TOKENHARBOR_BASE_URL,
      model: DEFAULT_TOKENHARBOR_MODEL,
    },
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: 'What dumb purchase do you regret?' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    maxAttempts: 3,
  });
  assert.equal(allRepeat.ok, false);
  assert.equal(allRepeat.attempts, 3);
  assert.match(String(allRepeat.error), /too similar/i);

  // HTTP error returns clean failure message without retrying forever on 401
  let authAttempts = 0;
  const failRes = await generateConfessionPrompt({
    spiceLevel: 'pg13',
    config: {
      apiKey: 'th-bad-key',
      baseUrl: DEFAULT_TOKENHARBOR_BASE_URL,
      model: DEFAULT_TOKENHARBOR_MODEL,
    },
    fetchImpl: async () => {
      authAttempts += 1;
      return new Response('Unauthorized', { status: 401 });
    },
  });
  assert.equal(failRes.ok, false);
  assert.equal(authAttempts, 1);
  assert.match(String(failRes.error), /HTTP 401/);

  // HTTP 200 with a JSON error payload still fails cleanly with no question to post
  const bodyErrRes = await generateConfessionPrompt({
    spiceLevel: 'normal',
    config: {
      apiKey: 'th-bad-key',
      baseUrl: DEFAULT_TOKENHARBOR_BASE_URL,
      model: DEFAULT_TOKENHARBOR_MODEL,
    },
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: { message: 'Invalid API token' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    maxAttempts: 2,
  });
  assert.equal(bodyErrRes.ok, false);
  assert.equal(bodyErrRes.question, undefined);
  assert.match(String(bodyErrRes.error), /Invalid API token/i);

  // Robotic BuzzFeed em-dash draft retries for a shorter, blunter question
  const clicheResponses = [
    'What is the most petty thing you did after a breakup—deleted their playlist, unfollowed their mom, ate the leftovers?',
    'Who do you pretend to like even though you cannot stand them?',
  ];
  let clicheIdx = 0;
  let sawRewriteHint = false;
  const clicheRes = await generateConfessionPrompt({
    spiceLevel: 'pg13',
    config: {
      apiKey: 'th-unit-key',
      baseUrl: DEFAULT_TOKENHARBOR_BASE_URL,
      model: DEFAULT_TOKENHARBOR_MODEL,
    },
    fetchImpl: async (_url, init) => {
      const payload = JSON.parse(String(init?.body || '{}'));
      if (String(payload?.messages?.[1]?.content || '').includes('Rewrite shorter and blunter')) {
        sawRewriteHint = true;
      }
      const content = clicheResponses[clicheIdx++] || clicheResponses[clicheResponses.length - 1];
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    maxAttempts: 3,
  });
  assert.equal(clicheRes.ok, true);
  assert.equal(clicheRes.attempts, 2);
  assert.equal(sawRewriteHint, true);
  assert.equal(clicheRes.question, 'Who do you pretend to like even though you cannot stand them?');
});
