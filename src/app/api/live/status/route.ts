import { apiError, liveJson } from "@/lib/api";
import { getLiveStatus } from "@/lib/live-service";

export async function GET() {
  try {
    const status = await getLiveStatus();
    return liveJson(status);
  } catch (error) {
    return apiError(error, "Failed to read live status.");
  }
}
