import { z } from "zod";

export const focusContextSchema = z.object({
  type: z.enum(["field", "team", "driver"]),
  value: z.string().nullable(),
  label: z.string(),
});

const strategyTriggerSchema = z.object({
  id: z.string().min(1),
  kind: z.enum([
    "pit_stop",
    "compound_change",
    "cover_stop",
    "undercut_window",
    "overcut_window",
    "neutralized_stop",
    "pace_cliff",
    "attack_phase",
    "defend_phase",
    "traffic_risk",
    "incident",
    "investigation",
    "penalty",
    "weather_shift",
    "radio_message",
  ]),
  label: z.string().min(1),
  score: z.coerce.number(),
  summary: z.string().min(1),
  evidence: z.array(z.string()).max(8),
});

const assistantMomentSchema = z.object({
  momentId: z.string().min(1),
  kind: strategyTriggerSchema.shape.kind,
  title: z.string().min(1),
  summary: z.string().min(1),
  occurredAt: z.string().min(1),
  lapNumber: z.coerce.number().int().nullable(),
  driverNumber: z.coerce.number().int().nullable(),
  driverNumbers: z.array(z.coerce.number().int()).optional(),
  teamName: z.string().nullable(),
  confidence: z.coerce.number(),
  triggers: z.array(strategyTriggerSchema).max(8),
  watchNext: z.array(z.string()).max(8),
});

export const sessionLoadSchema = z.object({
  sessionKey: z.coerce.number().int().positive(),
});

export const explainRequestSchema = z
  .object({
    sessionKey: z.coerce.number().int().positive(),
    focusContext: focusContextSchema,
    eventId: z.string().optional(),
    manualQuestion: z.string().trim().min(3).max(280).optional(),
  })
  .refine((value) => value.eventId || value.manualQuestion, {
    message: "Provide either an eventId or a manualQuestion.",
    path: ["eventId"],
  });

export const liveExplainRequestSchema = z
  .object({
    focusContext: focusContextSchema,
    momentId: z.string().optional(),
    momentSnapshot: assistantMomentSchema.optional(),
    manualQuestion: z.string().trim().min(3).max(280).optional(),
    conversationHistory: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          text: z.string().trim().min(1).max(800),
        }),
      )
      .max(8)
      .optional(),
  })
  .refine((value) => value.momentId || value.momentSnapshot || value.manualQuestion, {
    message: "Provide either a momentId, momentSnapshot, or a manualQuestion.",
    path: ["momentId"],
  });

export const liveChatRequestSchema = z.object({
  focusContext: focusContextSchema,
  question: z.string().trim().min(2).max(280),
  contextDriverNumber: z.coerce.number().int().positive().nullable().optional(),
  contextDriverLabel: z.string().trim().max(500).nullable().optional(),
  conversationHistory: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        text: z.string().trim().min(1).max(800),
      }),
    )
    .max(8)
    .optional(),
});
