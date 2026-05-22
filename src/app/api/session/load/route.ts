import { NextResponse } from "next/server";

import { apiError, parseJsonBody } from "@/lib/api";
import { sessionLoadSchema } from "@/lib/schemas";
import { ensureSessionLoaded } from "@/lib/session-service";

export async function POST(request: Request) {
  try {
    const payload = sessionLoadSchema.parse(await parseJsonBody(request));
    const result = await ensureSessionLoaded(payload.sessionKey);
    return NextResponse.json(result);
  } catch (error) {
    return apiError(error, "Failed to load session.");
  }
}
