import { apiError, liveJson, parseFocus } from "@/lib/api";
import { getLiveContext } from "@/lib/live-service";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const context = await getLiveContext(parseFocus(searchParams));
    return liveJson(context);
  } catch (error) {
    return apiError(error, "Failed to load live context.");
  }
}
