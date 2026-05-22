import { apiError, liveJson, parseFocus } from "@/lib/api";
import { getLiveMoments } from "@/lib/live-service";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const payload = await getLiveMoments(parseFocus(searchParams));
    return liveJson(payload);
  } catch (error) {
    return apiError(error, "Failed to load live moments.");
  }
}
