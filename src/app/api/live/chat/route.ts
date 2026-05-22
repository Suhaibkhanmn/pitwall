import { apiError, liveJson, parseJsonBody } from "@/lib/api";
import { answerLiveChatQuestion } from "@/lib/live-service";
import { liveChatRequestSchema } from "@/lib/schemas";

export async function POST(request: Request) {
  try {
    const payload = liveChatRequestSchema.parse(await parseJsonBody(request));
    const answer = await answerLiveChatQuestion(payload);
    return liveJson(answer);
  } catch (error) {
    return apiError(error, "Failed to answer the live chat question.");
  }
}
