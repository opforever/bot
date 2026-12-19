import type { PromptSpiceLevel } from './types.js';

export const DEFAULT_TOKENHARBOR_BASE_URL = 'https://tokenharbor.ai/v1';
export const DEFAULT_TOKENHARBOR_MODEL = 'deepseek-v4.1-flash:free';

export type ResolvedPromptSpiceTag = 'normal' | 'pg13' | 'nsfw';

export interface TokenHarborConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface GeneratePromptResult {
  ok: boolean;
  question?: string;
  spiceTag: ResolvedPromptSpiceTag;
  model: string;
  attempts?: number;
  error?: string;
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'in', 'on', 'at', 'to', 'of', 'for', 'with',
  'by', 'from', 'about', 'into', 'over', 'after', 'before', 'between', 'out', 'up', 'down',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'do', 'does', 'did', 'done',
  'have', 'has', 'had', 'will', 'would', 'could', 'should', 'can', 'may', 'might', 'must',
  'you', 'your', 'yours', 'yourself', 'me', 'my', 'mine', 'we', 'our', 'they', 'their', 'them',
  'he', 'she', 'his', 'her', 'it', 'its', 'this', 'that', 'these', 'those',
  'what', 'whats', 'who', 'whom', 'whose', 'which', 'where', 'when', 'why', 'how',
  'ever', 'never', 'always', 'still', 'just', 'really', 'actually', 'honestly', 'secretly',
  'most', 'more', 'less', 'best', 'worst', 'biggest', 'smallest', 'weirdest', 'wildest',
  'thing', 'things', 'time', 'times', 'something', 'anything', 'someone', 'anyone', 'everyone',
  'nobody', 'people', 'person', 'tell', 'say', 'said', 'confess', 'confession', 'question',
  'one', 'two', 'like', 'feel', 'felt', 'make', 'made', 'get', 'got', 'give', 'take', 'know',
  'think', 'thought', 'want', 'wanted', 'need', 'needed', 'done', 'doing', 'going', 'been',
]);

export const TOPIC_SEEDS: Record<ResolvedPromptSpiceTag, string[]> = {
  normal: [
    'a food opinion that would start a fight at the table',
    'something you stole or took as a kid and never felt bad about',
    'a friend you secretly stopped liking and why',
    'the worst lie you kept going for way too long',
    'a rumor about you that was actually true',
    'something everyone pretends to like that is actually trash',
    'a moment you realized you were the problem',
    'something you do alone that would ruin your reputation',
    'the dumbest way you ever got caught lying',
    'a secret grudge you still have not let go of',
    'a text you accidentally sent to the wrong person',
    'something you faked knowing until it got out of hand',
    'the pettiest reason you ever cut someone off',
    'something harmless you judge people way too hard for',
  ],
  pg13: [
    'someone you know right now you would hook up with if nobody found out',
    'the biggest lie you told someone you were talking to or dating',
    'a text sitting in your drafts you are too scared to send',
    'who you were actually thinking about when you entertained an ex',
    'a red flag you walked straight into anyway',
    'the sneakiest thing you hid from your parents or partner',
    'someone you stalk way too much on social media',
    'a time you cheated on something and got away with it',
    'the most jealous you have been over someone who was not even yours',
    'a secret you know about a friend that would start drama if it leaked',
    'someone you act cool with even though you cannot stand them',
    'a rebound or situationship you still regret',
    'the worst thing you said behind someone else’s back',
    'a 2am decision you woke up immediately regretting',
  ],
  nsfw: [
    'a turn-on you have that would shock your friends',
    'the fastest thing that ever killed the mood for you',
    'the riskiest place you have ever hooked up with someone',
    'something you tried in bed and immediately regretted',
    'a fantasy you would never say out loud in person',
    'your worst morning-after story',
    'someone off-limits you have thought about hooking up with',
    'a preference or kink you hide because people would judge you',
    'the dumbest reason you ever agreed to a hookup',
    'a sneaky late-night linkup that almost got caught',
    'something dirty you secretly wish someone would say or do to you',
    'the biggest lie you ever told about your experience or body count',
    'the wildest thing you did just because you were horny and bored',
    'a double standard you have when it comes to sex or dating',
  ],
};

function tokenizeContent(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return [];
  return normalized
    .split(' ')
    .map((word) => word.replace(/(ing|ed|es|s)$/, (suffix) => (word.length > suffix.length + 2 ? '' : suffix)))
    .filter((word) => word.length >= 2 && !STOPWORDS.has(word));
}

function charBigrams(text: string): Set<string> {
  const compact = text.toLowerCase().replace(/[^a-z0-9]/g, '');
  const set = new Set<string>();
  if (compact.length < 2) {
    if (compact) set.add(compact);
    return set;
  }
  for (let i = 0; i < compact.length - 1; i++) {
    set.add(compact.slice(i, i + 2));
  }
  return set;
}

export function normalizeComparableText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeQuestionSimilarity(a: string, b: string): number {
  const normA = normalizeComparableText(a);
  const normB = normalizeComparableText(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const tokensA = new Set(tokenizeContent(a));
  const tokensB = new Set(tokenizeContent(b));

  let jaccard = 0;
  let overlap = 0;
  if (tokensA.size > 0 && tokensB.size > 0) {
    let shared = 0;
    for (const t of tokensA) {
      if (tokensB.has(t)) shared += 1;
    }
    const union = tokensA.size + tokensB.size - shared;
    jaccard = union > 0 ? shared / union : 0;
    const minSize = Math.min(tokensA.size, tokensB.size);
    overlap = minSize >= 2 ? shared / minSize : 0;
  }

  const bigramsA = charBigrams(normA);
  const bigramsB = charBigrams(normB);
  let sharedBi = 0;
  for (const bg of bigramsA) {
    if (bigramsB.has(bg)) sharedBi += 1;
  }
  const dice = bigramsA.size + bigramsB.size > 0 ? (2 * sharedBi) / (bigramsA.size + bigramsB.size) : 0;

  return Math.max(jaccard, overlap * 0.85, dice * 0.9);
}

export function findSimilarExisting(candidate: string, existingTexts: string[]): string | null {
  const normCand = normalizeComparableText(candidate);
  if (!normCand) return null;

  for (const item of existingTexts) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const normItem = normalizeComparableText(trimmed);
    if (!normItem) continue;
    if (normCand === normItem) return trimmed;

    const tokensA = new Set(tokenizeContent(candidate));
    const tokensB = new Set(tokenizeContent(trimmed));
    if (tokensA.size > 0 && tokensB.size > 0) {
      let shared = 0;
      for (const t of tokensA) {
        if (tokensB.has(t)) shared += 1;
      }
      const union = tokensA.size + tokensB.size - shared;
      const jaccard = union > 0 ? shared / union : 0;
      const minSize = Math.min(tokensA.size, tokensB.size);
      const overlap = minSize >= 2 ? shared / minSize : 0;
      if (jaccard >= 0.45 || overlap >= 0.65) return trimmed;
    }

    const bigramsA = charBigrams(normCand);
    const bigramsB = charBigrams(normItem);
    let sharedBi = 0;
    for (const bg of bigramsA) {
      if (bigramsB.has(bg)) sharedBi += 1;
    }
    const dice = bigramsA.size + bigramsB.size > 0 ? (2 * sharedBi) / (bigramsA.size + bigramsB.size) : 0;
    if (dice >= 0.72) return trimmed;
  }
  return null;
}

export function isTooSimilarQuestion(candidate: string, existingTexts: string[]): boolean {
  return Boolean(findSimilarExisting(candidate, existingTexts));
}

export function pickFreshTopicSeed(
  tag: ResolvedPromptSpiceTag,
  recentTexts: string[],
  excludeSeeds: Set<string> = new Set(),
  randomValue: number = Math.random(),
): string {
  const pool = TOPIC_SEEDS[tag].filter((seed) => !excludeSeeds.has(seed));
  const candidates = pool.length > 0 ? pool : TOPIC_SEEDS[tag];
  const recentWindow = recentTexts.slice(0, 20);

  const scored = candidates.map((seed) => {
    let maxSim = 0;
    for (const prev of recentWindow) {
      const sim = computeQuestionSimilarity(seed, prev);
      if (sim > maxSim) maxSim = sim;
    }
    return { seed, maxSim };
  });

  scored.sort((a, b) => a.maxSim - b.maxSim);
  const lowestScore = scored[0]?.maxSim ?? 0;
  const freshest = scored.filter((item) => item.maxSim <= lowestScore + 0.12);
  const pickIdx = Math.min(freshest.length - 1, Math.max(0, Math.floor(randomValue * freshest.length)));
  return freshest[pickIdx]?.seed || candidates[0];
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower === '0.0.0.0') return true;
  if (lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
    return true;
  }
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export function validateTokenHarborBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:') {
    throw new Error('TOKENHARBOR_BASE_URL must use https://');
  }
  if (isBlockedHostname(parsed.hostname)) {
    throw new Error('TOKENHARBOR_BASE_URL cannot point to a private or local address.');
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

export function getTokenHarborConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): TokenHarborConfig | null {
  const apiKey = env.TOKENHARBOR_API_KEY?.trim() || '';
  if (!apiKey) return null;
  const rawBase = env.TOKENHARBOR_BASE_URL?.trim() || DEFAULT_TOKENHARBOR_BASE_URL;
  const model = env.TOKENHARBOR_MODEL?.trim() || DEFAULT_TOKENHARBOR_MODEL;
  return {
    apiKey,
    baseUrl: validateTokenHarborBaseUrl(rawBase),
    model,
  };
}

export function isTokenHarborConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    return Boolean(getTokenHarborConfigFromEnv(env));
  } catch {
    return false;
  }
}

export function resolveEffectiveSpiceTag(
  spiceLevel: PromptSpiceLevel,
  randomValue: number = Math.random(),
): ResolvedPromptSpiceTag {
  if (spiceLevel === 'normal' || spiceLevel === 'pg13' || spiceLevel === 'nsfw') {
    return spiceLevel;
  }
  if (randomValue < 0.34) return 'normal';
  if (randomValue < 0.67) return 'pg13';
  return 'nsfw';
}

function buildStyleInstructions(tag: ResolvedPromptSpiceTag): string {
  if (tag === 'normal') {
    return [
      'Vibe: casual, real, slightly unhinged everyday truth (not wholesome or corporate).',
      'Tone examples (DO NOT copy these, just match the blunt short style):',
      '- "What rumor about you was actually true?"',
      '- "Who did you quietly stop liking and what was the final straw?"',
      '- "What is the dumbest thing you lied about that went way too far?"',
    ].join('\n');
  }
  if (tag === 'pg13') {
    return [
      'Vibe: messy, direct, juicy, late-night group chat energy. Ask real drama/crush/lie questions.',
      'Tone examples (DO NOT copy these, just match the blunt short style):',
      '- "Who do you act cool with that you actually cannot stand?"',
      '- "What text is sitting in your drafts that you will never send?"',
      '- "What secret do you know about a friend that would ruin everything?"',
    ].join('\n');
  }
  return [
    'Vibe: blunt, unapologetic 18+ adult confession prompt (consensual adults only). No corny euphemisms, no playful "oopsie/squeak/hilarious" phrasing—ask like a real adult in a late-night server.',
    'Keep it strictly consensual, legal, and about adults — never involve minors, violence, self-harm, or non-consensual content.',
    'Tone examples (DO NOT copy these, just match the blunt short style):',
    '- "What is the riskiest place you have hooked up with someone?"',
    '- "What turn-on do you have that would shock everyone here?"',
    '- "What is the dumbest reason you agreed to a hookup?"',
  ].join('\n');
}

function looksClicheOrRobotic(text: string): boolean {
  // Catch BuzzFeed / LLM em-dash example lists like "...breakup—deleted X, unfollowed Y, ate Z?"
  if (/[—–]|--/.test(text) && /,/.test(text)) return true;
  if (/\b(?:bedroom fail|off-script|laugh about now|ate the leftovers|you can laugh)\b/i.test(text)) {
    return true;
  }
  if (text.split(/\s+/).length > 24) return true;
  return false;
}

export function cleanGeneratedQuestion(raw: string): string {
  let text = raw
    // Strip reasoning blocks some flash/reasoning models emit
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  // Take only the first non-empty line if the model adds extra commentary
  const firstMeaningfulLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !/^(sure|here(?:'s| is)|prompt:|question:)/i.test(line));
  if (firstMeaningfulLine) {
    text = firstMeaningfulLine;
  }

  // Strip common wrappers like quotes, numbering, bold markers
  text = text
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/^(?:question|prompt)\s*[:\-]\s*/i, '')
    .replace(/^\d+[.)]\s*/, '')
    .replace(/^\*\*|\*\*$/g, '')
    .replace(/^[-*•]\s+/, '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length > 400) {
    text = `${text.slice(0, 397).trimEnd()}...`;
  }
  return text;
}

export async function generateConfessionPrompt(options: {
  spiceLevel: PromptSpiceLevel;
  recentQuestions?: string[];
  recentConfessions?: string[];
  config?: TokenHarborConfig | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  randomValue?: number;
  maxAttempts?: number;
}): Promise<GeneratePromptResult> {
  const spiceTag = resolveEffectiveSpiceTag(options.spiceLevel, options.randomValue);
  let config: TokenHarborConfig | null = null;
  try {
    config = options.config !== undefined ? options.config : getTokenHarborConfigFromEnv();
  } catch (err) {
    return {
      ok: false,
      spiceTag,
      model: DEFAULT_TOKENHARBOR_MODEL,
      error: err instanceof Error ? err.message : 'Invalid Token Harbor configuration.',
    };
  }

  if (!config) {
    return {
      ok: false,
      spiceTag,
      model: DEFAULT_TOKENHARBOR_MODEL,
      error: 'TOKENHARBOR_API_KEY is not configured on the server.',
    };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  // Only the bot's own previous public AI questions are sent to Token Harbor.
  // Member confession text is checked strictly locally for similarity (privacy-first).
  const recentPublicQuestions = (options.recentQuestions || [])
    .map((q) => q.trim())
    .filter(Boolean)
    .slice(0, 150);
  const recentPromptExamples = recentPublicQuestions.slice(0, 30);
  const localComparisonTexts = [
    ...recentPublicQuestions,
    ...(options.recentConfessions || []).map((c) => c.trim()).filter(Boolean).slice(0, 100),
  ];

  const systemPrompt = [
    'You write one short, blunt anonymous confession question for a Discord server.',
    buildStyleInstructions(spiceTag),
    'Strict rules:',
    '- Output ONLY the question itself (1 short direct sentence, 6 to 18 words max).',
    '- Sound like a real human typing in Discord—NOT an AI, podcast host, or BuzzFeed article.',
    '- NEVER use em-dashes (—) or tack on a list of examples at the end like "did you X, Y, or Z?".',
    '- NEVER use corny filler words like "hilarious", "awkward fail", "off-script", or "laugh about now".',
    '- No quotes, no hashtags, no numbering, no emojis, no labels like NSFW or PG-13.',
    '- Do not repeat or rephrase any previously asked question.',
  ].join('\n');

  const maxAttempts = Math.max(1, Math.min(4, options.maxAttempts ?? 3));
  const usedSeeds = new Set<string>();
  const rejectedCandidates: string[] = [];
  let pendingRetryReason: string | undefined;

  const attemptOnce = async (topicSeed: string, retryReason?: string): Promise<GeneratePromptResult> => {
    const promptLines = [
      `Loose topic angle: ${topicSeed}.`,
      'Write one short, blunt, natural question inspired by it (do NOT copy the angle word-for-word, no em-dashes, no example lists).',
    ];
    if (recentPromptExamples.length > 0) {
      promptLines.push(
        `Do NOT repeat, rephrase, or ask about the same idea as any of these previous questions:\n${recentPromptExamples
          .map((q) => `- ${q}`)
          .join('\n')}`,
      );
    }
    if (retryReason) {
      promptLines.push(retryReason);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
    try {
      const response = await fetchFn(`${config!.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config!.apiKey}`,
        },
        body: JSON.stringify({
          model: config!.model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: promptLines.join('\n\n') },
          ],
          temperature: 0.95,
          max_tokens: 120,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => '');
        return {
          ok: false,
          spiceTag,
          model: config!.model,
          error: `Token Harbor returned HTTP ${response.status}${bodyText ? `: ${bodyText.slice(0, 160)}` : ''}`,
        };
      }

      const data = (await response.json()) as {
        error?: { message?: string; code?: string | number } | string;
        choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
      };
      if (data?.error) {
        const providerErr =
          typeof data.error === 'string'
            ? data.error
            : data.error.message || JSON.stringify(data.error);
        return {
          ok: false,
          spiceTag,
          model: config!.model,
          error: `Token Harbor error: ${providerErr.slice(0, 180)}`,
        };
      }
      const rawContent = data?.choices?.[0]?.message?.content;
      const text =
        typeof rawContent === 'string'
          ? rawContent
          : Array.isArray(rawContent)
            ? rawContent.map((part) => (typeof part?.text === 'string' ? part.text : '')).join(' ')
            : '';

      const cleaned = cleanGeneratedQuestion(text);
      if (!cleaned || cleaned.length < 8) {
        return {
          ok: false,
          spiceTag,
          model: config!.model,
          error: 'Token Harbor returned an empty or invalid prompt.',
        };
      }
      return {
        ok: true,
        question: cleaned,
        spiceTag,
        model: config!.model,
      };
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'Token Harbor request timed out.'
          : err instanceof Error
            ? err.message
            : 'Token Harbor request failed.';
      return {
        ok: false,
        spiceTag,
        model: config!.model,
        error: message,
      };
    } finally {
      clearTimeout(timer);
    }
  };

  let lastError = 'Could not generate a unique question right now.';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const seed = pickFreshTopicSeed(
      spiceTag,
      [...localComparisonTexts, ...rejectedCandidates],
      usedSeeds,
      options.randomValue !== undefined ? ((options.randomValue + (attempt - 1) * 0.37) % 1) : Math.random(),
    );
    usedSeeds.add(seed);

    const result = await attemptOnce(seed, pendingRetryReason);
    if (!result.ok || !result.question) {
      lastError = result.error || lastError;
      if (
        attempt === maxAttempts ||
        /HTTP 401|HTTP 403|HTTP 404|invalid.*(?:api|key|token)|unauthorized|forbidden/i.test(lastError)
      ) {
        return { ...result, attempts: attempt };
      }
      continue;
    }

    const matchedSimilar = findSimilarExisting(result.question, [
      ...localComparisonTexts,
      ...rejectedCandidates,
    ]);
    if (matchedSimilar) {
      rejectedCandidates.push(result.question);
      pendingRetryReason = `Your previous candidate(s) were too similar to earlier posts (${rejectedCandidates
        .map((q) => `"${q.slice(0, 90)}"`)
        .join(', ')}). Pick a completely different theme and wording.`;
      lastError = 'Generated question was too similar to a previous question or confession.';
      continue;
    }

    if (attempt < maxAttempts && looksClicheOrRobotic(result.question)) {
      rejectedCandidates.push(result.question);
      pendingRetryReason =
        `Rewrite shorter and blunter without any em-dash, example list, or corny wording. Rejected draft: "${result.question.slice(0, 100)}".`;
      lastError = 'Generated question sounded too long or robotic.';
      continue;
    }

    return { ...result, attempts: attempt };
  }

  return {
    ok: false,
    spiceTag,
    model: config.model,
    attempts: maxAttempts,
    error: `${lastError} Please try again.`,
  };
}
