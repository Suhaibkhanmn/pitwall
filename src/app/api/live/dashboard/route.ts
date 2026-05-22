import { apiError, liveJson, parseFocus } from "@/lib/api";
import { getLiveDashboard } from "@/lib/live-service";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const dashboard = await getLiveDashboard(parseFocus(searchParams));
    return liveJson(dashboard);
  } catch (error) {
    return apiError(error, "Failed to load the live dashboard.");
  }
}
