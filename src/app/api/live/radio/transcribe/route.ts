import { z } from "zod";

import { apiError, liveJson, parseJsonBody } from "@/lib/api";
import { transcribePendingTeamRadio } from "@/lib/radio-transcription";

const requestSchema = z.object({
  sessionKey: z.coerce.number().int().positive().nullable().optional(),
  limit: z.coerce.number().int().positive().max(3).optional(),
});

export async function POST(request: Request) {
  try {
    const payload = requestSchema.parse(await parseJsonBody(request));
    const result = await transcribePendingTeamRadio({
      sessionKey: payload.sessionKey ?? null,
      limit: payload.limit ?? 1,
    });
    return liveJson(result);
  } catch (error) {
    return apiError(error, "Failed to transcribe pending team radio.");
  }
}
