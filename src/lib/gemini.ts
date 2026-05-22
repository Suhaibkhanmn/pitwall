import { GoogleGenAI } from "@google/genai";
import { createHash } from "crypto";
import { z } from "zod";

import { env } from "@/lib/env";
import type { ExplanationFactor } from "@/lib/types";

const explanationSchema = z.object({
  whatHappened: z.string().min(10),
  whyLikely: z.string().min(20),
  tradeoff: z.string().min(20),
  watchNext: z.array(z.string().min(4)).min(2).max(4),
});
const radioTranscriptSchema = z.object({
  transcript: z.string().min(2).max(1200),
  summary: z.string().min(8).max(280),
});
const chatAnswerSchema = z.object({
  answer: z.string().min(2).max(900),
});

let ai: GoogleGenAI | null = null;
const fallbackGeminiModels = [
  "gemini-2.5-flash-lite",
  "gemini-2.0-flash-lite",
  "gemini-2.5-flash",
];
const responseCache = new Map<string, { expiresAt: number; value: z.infer<typeof explanationSchema> }>();
const chatResponseCache = new Map<string, { expiresAt: number; value: string }>();
const minuteCalls: number[] = [];
const dailyCalls: number[] = [];
let nextAllowedAt = 0;
let cooldownUntil = 0;
let consecutiveFailures = 0;

function safeLimit(value: number, fallback: number) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function pruneBudget(now: number) {
  const minuteWindow = now - 60_000;
  while (minuteCalls[0] && minuteCalls[0] < minuteWindow) {
    minuteCalls.shift();
  }

  const dayWindow = now - 24 * 60 * 60 * 1000;
  while (dailyCalls[0] && dailyCalls[0] < dayWindow) {
    dailyCalls.shift();
  }
}

function pruneCache(now: number) {
  for (const [key, entry] of responseCache) {
    if (entry.expiresAt <= now) {
      responseCache.delete(key);
    }
  }

  for (const [key, entry] of chatResponseCache) {
    if (entry.expiresAt <= now) {
      chatResponseCache.delete(key);
    }
  }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }

  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
    .join(",")}}`;
}

function cacheKeyFor(value: unknown) {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function canSpendGeminiCall() {
  const now = Date.now();
  pruneBudget(now);

  if (now < cooldownUntil || now < nextAllowedAt) {
    return false;
  }

  if (minuteCalls.length >= safeLimit(env.geminiMaxRpm, 4)) {
    return false;
  }

  if (dailyCalls.length >= safeLimit(env.geminiMaxDaily, 18)) {
    return false;
  }

  minuteCalls.push(now);
  dailyCalls.push(now);
  nextAllowedAt = now + safeLimit(env.geminiMinIntervalMs, 1500);
  return true;
}

function recordGeminiFailure() {
  consecutiveFailures += 1;
  if (consecutiveFailures >= 2) {
    cooldownUntil = Date.now() + Math.min(5 * 60_000, consecutiveFailures * 30_000);
  }
}

function recordGeminiSuccess() {
  consecutiveFailures = 0;
  cooldownUntil = 0;
}

function isLikelyQuotaError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /429|quota|resource_exhausted|too many requests|rate[-_\s]?limit/i.test(message);
}

function sanitizeChatAnswer(answer: string) {
  return answer
    .replace(/[°º]\s*C/gi, " C")
    .replace(/\?+\s*C\b/g, " C")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeWatchNext(value: unknown) {
  if (Array.isArray(value)) {
    return value;
  }

  if (typeof value === "string") {
    const steps = value
      .split(/(?<=[.!?])\s+/)
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, 4);

    if (steps.length >= 2) {
      return steps;
    }

    return [value];
  }

  return value;
}

function normalizeExplanationPayload(value: unknown) {
  if (!value || typeof value !== "object") {
    return value;
  }

  const payload = value as Record<string, unknown>;
  return {
    ...payload,
    watchNext: normalizeWatchNext(payload.watchNext),
  };
}

const allowedStandaloneF1Terms = new Set([
  "DRS",
  "ERS",
  "FIA",
  "ICE",
  "VSC",
  "SC",
]);

function uppercaseTokens(value: unknown) {
  return Array.from(stableStringify(value).matchAll(/\b[A-Z0-9]{2,4}\b/g), (match) => match[0]);
}

export function validateGeminiExplanationGrounding(
  payload: z.infer<typeof explanationSchema>,
  groundingInput: unknown,
) {
  const allowed = new Set([
    ...allowedStandaloneF1Terms,
    ...uppercaseTokens(groundingInput).map((token) => token.toUpperCase()),
  ]);
  const output = stableStringify(payload);
  const unsupportedAcronyms = uppercaseTokens(output)
    .map((token) => token.toUpperCase())
    .filter((token, index, array) =>
      token.length === 3 &&
      array.indexOf(token) === index &&
      !allowed.has(token),
    );

  return {
    ok: unsupportedAcronyms.length === 0,
    unsupportedAcronyms,
  };
}

function getClient() {
  if (!env.geminiApiKey) {
    return null;
  }

  ai ??= new GoogleGenAI({ apiKey: env.geminiApiKey });
  return ai;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timeout: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(label)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function rewriteChatAnswerWithGemini(input: {
  question: string;
  draftAnswer: string;
  factText: string;
  intent: string;
  confidence: string;
  timeoutMs?: number;
}) {
  const client = getClient();

  if (!client) {
    return null;
  }

  const compactInput = {
    question: input.question.trim(),
    draftAnswer: input.draftAnswer.trim(),
    factText: input.factText.slice(0, 1600),
    intent: input.intent,
    confidence: input.confidence,
  };
  const cacheKey = cacheKeyFor({
    model: env.geminiModel,
    promptVersion: "pitwall-chat-v3-human-grounded-context",
    input: compactInput,
  });
  const now = Date.now();
  pruneCache(now);
  const cached = chatResponseCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  if (!canSpendGeminiCall()) {
    return null;
  }

  const primaryModel = env.geminiModel || "gemini-2.5-flash-lite";
  const totalBudgetMs = Math.max(250, Math.min(1500, input.timeoutMs ?? env.geminiChatTimeoutMs));
  const rawModelsToTry = totalBudgetMs <= 1000 ? [primaryModel] : [primaryModel, ...fallbackGeminiModels];
  const modelsToTry = rawModelsToTry.filter(
    (model, index, array): model is string => Boolean(model) && array.indexOf(model) === index,
  );
  const startedAt = Date.now();

  for (const model of modelsToTry) {
    const remainingMs = totalBudgetMs - (Date.now() - startedAt);
    if (remainingMs < 180) break;
    const attemptTimeoutMs = Math.min(remainingMs, totalBudgetMs <= 1000 ? remainingMs : model === modelsToTry[0] ? 1800 : 2600);

    try {
      const response = await withTimeout(
        client.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: [
                    "Rewrite this Pitwall chat answer in plain, natural English.",
                    "Be direct, helpful, and race-smart. No report tone.",
                    "Use only the draft and fact pack. Do not add any new driver, lap, tyre, stop, cause, damage, weather, radio, penalty, or telemetry detail.",
                    "Answer the exact question first. Usually 1-2 sentences.",
                    "If something is not known, say it plainly.",
                    "Do not cite sources unless the user asks for sources.",
                    "Avoid robotic phrases: that matters, key read, evidence, tradeoff, what happens next, strategy effect is simple, source confidence.",
                    "Do not say: Under the 2026 rules, engineering layer, temperature and energy machine, the feed says, source says, confirmed by.",
                    "Use full driver names when available. ASCII only.",
                    "Return strict JSON with one key: answer.",
                    `Intent: ${compactInput.intent}`,
                    `Confidence: ${compactInput.confidence}`,
                    `User question: ${compactInput.question}`,
                    `Draft answer: ${compactInput.draftAnswer}`,
                    `Fact pack: ${compactInput.factText}`,
                  ].join("\n"),
                },
              ],
            },
          ],
          config: {
            responseMimeType: "application/json",
            temperature: 0.15,
          },
        }),
        attemptTimeoutMs,
        `gemini chat timeout: ${model}`,
      );

      const text = response.text;
      if (!text) continue;
      const parsed = chatAnswerSchema.safeParse(JSON.parse(text));
      if (!parsed.success) continue;
      const answer = sanitizeChatAnswer(parsed.data.answer);

      recordGeminiSuccess();
      chatResponseCache.set(cacheKey, {
        expiresAt: Date.now() + safeLimit(env.geminiCacheTtlMs, 30 * 60 * 1000),
        value: answer,
      });
      return answer;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/timeout/i.test(message)) {
        console.warn(`[pitwall][gemini] chat polish timed out on ${model}; trying fallback if budget remains.`);
        continue;
      }

      console.warn(`[pitwall][gemini] chat polish failed on ${model}.`, error);
      if (isLikelyQuotaError(error)) {
        cooldownUntil = Date.now() + 5 * 60_000;
        return null;
      }
    }
  }

  recordGeminiFailure();
  return null;
}

export async function rewriteExplanationWithGemini(input: {
  eventTitle: string;
  eventSummary: string;
  focusLabel: string;
  manualQuestion?: string;
  conversationHistory?: Array<{ role: "user" | "assistant"; text: string }>;
  factors: ExplanationFactor[];
}) {
  const client = getClient();

  if (!client) {
    return null;
  }

  const compactInput = {
    eventTitle: input.eventTitle,
    eventSummary: input.eventSummary,
    focusLabel: input.focusLabel,
    manualQuestion: input.manualQuestion?.trim() || null,
    conversationHistory: (input.conversationHistory ?? [])
      .slice(-6)
      .map((item) => ({
        role: item.role,
        text: item.text.slice(0, 420),
      })),
    factors: input.factors
      .slice(0, 4)
      .map((factor) => ({
        id: factor.id,
        label: factor.label,
        score: factor.score,
        summary: factor.summary,
        evidence: factor.evidence.slice(0, 3),
      })),
  };
  const cacheKey = cacheKeyFor({
    model: env.geminiModel,
    promptVersion: "f1-strategy-v2-ascii",
    input: compactInput,
  });
  const now = Date.now();
  pruneCache(now);
  const cached = responseCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  if (!canSpendGeminiCall()) {
    console.warn("[pitwall][gemini] budget guard skipped rewrite; using template response.");
    return null;
  }

  const modelsToTry = [env.geminiModel, ...fallbackGeminiModels].filter(
    (model, index, array) => Boolean(model) && array.indexOf(model) === index,
  );

  for (const model of modelsToTry) {
    try {
      const response = await client.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              {
                text: [
                  "You explain Formula 1 strategy to a fan who understands the race but not the engineering logic behind the call.",
                  "Use only the supplied facts and scored factors.",
                  "Do not invent telemetry, rival gaps, tyre ages, radio messages, weather changes, or strategy motives that were not provided.",
                  "Write like the smartest friend on the couch during an F1 race: clear first, strategy second.",
                  "The goal is that the fan thinks: 'I get it now.'",
                  "Use Formula 1 terms only when they help. Explain them plainly and do not overuse 'stint' or 'clean air'.",
                  "If the event is pressure, threat, or an opening, do not describe it as a completed pit stop or finished move.",
                  "Avoid dashboard words, system words, and vague phrases like 'strategic adjustment', 'pivotal moment', 'developing read', or 'race story'.",
                  "Do not say 'pressure is building' unless you say pressure from whom, on whom, and why.",
                  "Be direct about what happened, why it matters, what the team is trying to do, and what would confirm it next.",
                  "If projection factors are supplied, explain them as a strategy read, not as guaranteed team intent.",
                  "If the supplied signal is weak, sound calm and human: say the race is still settling, then explain what clues matter. Do not mention detection, signal, or missing pit/tyre calls.",
                  "For quiet phases, say what the viewer should watch in plain race language. Do not use the phrase 'what happens next'.",
                  "Do not use robotic phrases in the output: 'that matters', 'key read', 'evidence', 'tradeoff', 'strategy effect is simple', 'source confidence'.",
                  "When the evidence is strong, the tone can become sharper and more commentator-like, but never forced or cringe.",
                  "Use short sentences. Do not repeat the same idea across fields.",
                  "Use ASCII text only; write temperatures like '42 C' instead of using a degree symbol.",
                  "Return strict JSON with keys whatHappened, whyLikely, tradeoff, watchNext.",
                  `Focus: ${compactInput.focusLabel}`,
                  `Event title: ${compactInput.eventTitle}`,
                  `Event summary: ${compactInput.eventSummary}`,
                  compactInput.manualQuestion ? `User question: ${compactInput.manualQuestion}` : null,
                  compactInput.conversationHistory.length > 0
                    ? `Recent chat context: ${JSON.stringify(compactInput.conversationHistory)}`
                    : null,
                  `Factors: ${JSON.stringify(compactInput.factors)}`,
                ]
                  .filter(Boolean)
                  .join("\n"),
              },
            ],
          },
        ],
        config: {
          responseMimeType: "application/json",
          temperature: 0.2,
        },
      });

      const text = response.text;
      if (!text) {
        console.warn(`[pitwall][gemini] ${model} returned no text.`);
        continue;
      }

      const parsed = explanationSchema.safeParse(normalizeExplanationPayload(JSON.parse(text)));
      if (parsed.success) {
        const grounding = validateGeminiExplanationGrounding(parsed.data, compactInput);
        if (!grounding.ok) {
          console.warn(`[pitwall][gemini] ${model} introduced unsupported acronyms; keeping template.`, grounding);
          continue;
        }

        recordGeminiSuccess();
        responseCache.set(cacheKey, {
          expiresAt: Date.now() + safeLimit(env.geminiCacheTtlMs, 30 * 60 * 1000),
          value: parsed.data,
        });
        return parsed.data;
      }

      console.warn(`[pitwall][gemini] ${model} returned JSON that failed schema validation.`, {
        issues: parsed.error.issues,
        text,
      });
    } catch (error) {
      console.warn(`[pitwall][gemini] ${model} rewrite failed.`, error);
      if (isLikelyQuotaError(error)) {
        cooldownUntil = Date.now() + 5 * 60_000;
        break;
      }
      continue;
    }
  }

  recordGeminiFailure();
  return null;
}

function mimeTypeForAudio(url: string, contentType: string | null) {
  if (contentType?.startsWith("audio/")) return contentType.split(";")[0];
  if (/\.m4a(\?|$)/i.test(url)) return "audio/m4a";
  if (/\.aac(\?|$)/i.test(url)) return "audio/aac";
  if (/\.ogg(\?|$)/i.test(url)) return "audio/ogg";
  if (/\.wav(\?|$)/i.test(url)) return "audio/wav";
  return "audio/mpeg";
}

export async function transcribeRadioWithGemini(input: {
  recordingUrl: string;
  driverLabel: string;
}) {
  const client = getClient();
  if (!client || !canSpendGeminiCall()) {
    return null;
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    const response = await fetch(input.recordingUrl, {
      cache: "no-store",
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      throw new Error(`radio fetch failed: ${response.status} ${response.statusText}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > 5_000_000) {
      throw new Error("radio clip is too large to transcribe in the live path");
    }

    const model = env.geminiModel || "gemini-2.5-flash-lite";
    const result = await client.models.generateContent({
      model,
      contents: [
        {
          role: "user",
          parts: [
            {
              text: [
                "Transcribe this Formula 1 team radio clip.",
                "Return strict JSON with keys transcript and summary.",
                "If the audio is unclear, say unclear in the transcript instead of guessing.",
                "The summary must mention only what the audio supports.",
                `Driver: ${input.driverLabel}`,
              ].join("\n"),
            },
            {
              inlineData: {
                mimeType: mimeTypeForAudio(input.recordingUrl, response.headers.get("content-type")),
                data: buffer.toString("base64"),
              },
            },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        temperature: 0,
      },
    });

    const text = result.text;
    if (!text) return null;
    const parsed = radioTranscriptSchema.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    recordGeminiSuccess();
    return parsed.data;
  } catch (error) {
    console.warn("[pitwall][gemini] radio transcription failed.", error);
    recordGeminiFailure();
    return null;
  }
}
