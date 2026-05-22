import { z } from "zod";

const numberFromEnv = (fallback: number) =>
  z.coerce.number().finite().positive().catch(fallback);

const envSchema = z.object({
  databaseUrl: z.string().min(1).catch("file:./prisma/dev.db"),
  geminiApiKey: z.string().catch(""),
  geminiModel: z.string().min(1).catch("gemini-2.5-flash-lite"),
  geminiMaxRpm: numberFromEnv(10),
  geminiMaxDaily: numberFromEnv(900),
  geminiMinIntervalMs: numberFromEnv(4500),
  geminiCacheTtlMs: numberFromEnv(30 * 60 * 1000),
  geminiChatTimeoutMs: numberFromEnv(750),
  openF1BaseUrl: z.string().url().catch("https://api.openf1.org/v1"),
  openF1TimeoutMs: numberFromEnv(10_000),
  f1DashApiUrl: z.union([z.literal(""), z.string().url()]).catch(""),
  f1DashLiveUrl: z.union([z.literal(""), z.string().url()]).catch(""),
  f1DashLiveToken: z.string().catch(""),
  f1DashTimeoutMs: numberFromEnv(5_000),
  pitwallLiveIngestToken: z.string().catch(""),
});

export const env = envSchema.parse({
  databaseUrl: process.env.DATABASE_URL,
  geminiApiKey: process.env.GEMINI_API_KEY,
  geminiModel: process.env.GEMINI_MODEL,
  geminiMaxRpm: process.env.GEMINI_MAX_RPM,
  geminiMaxDaily: process.env.GEMINI_MAX_DAILY,
  geminiMinIntervalMs: process.env.GEMINI_MIN_INTERVAL_MS,
  geminiCacheTtlMs: process.env.GEMINI_CACHE_TTL_MS,
  geminiChatTimeoutMs: process.env.GEMINI_CHAT_TIMEOUT_MS,
  openF1BaseUrl: process.env.OPENF1_BASE_URL,
  openF1TimeoutMs: process.env.OPENF1_TIMEOUT_MS,
  f1DashApiUrl: process.env.F1_DASH_API_URL,
  f1DashLiveUrl: process.env.F1_DASH_LIVE_URL,
  f1DashLiveToken: process.env.F1_DASH_LIVE_TOKEN,
  f1DashTimeoutMs: process.env.F1_DASH_TIMEOUT_MS,
  pitwallLiveIngestToken: process.env.PITWALL_LIVE_INGEST_TOKEN,
});
