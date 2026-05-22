import { apiError, liveJson, parseJsonBody } from "@/lib/api";
import { explainLiveMoment } from "@/lib/live-service";
import { liveExplainRequestSchema } from "@/lib/schemas";

export async function POST(request: Request) {
  try {
    const payload = liveExplainRequestSchema.parse(await parseJsonBody(request));
    const explanation = await explainLiveMoment(payload);
    return liveJson(explanation);
  } catch (error) {
    return apiError(error, "Failed to explain the live moment.");
  }
}
