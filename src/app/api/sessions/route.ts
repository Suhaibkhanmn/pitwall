import { NextResponse } from "next/server";

import { apiError } from "@/lib/api";
import { listReplayableSessions } from "@/lib/session-service";

export async function GET() {
  try {
    const sessions = await listReplayableSessions();
    return NextResponse.json({ sessions });
  } catch (error) {
    return apiError(error, "Failed to list sessions.");
  }
}
