import { NextResponse } from "next/server";
import { z } from "zod";

import { apiError } from "@/lib/api";
import { getSessionContext } from "@/lib/session-service";

const sessionContextQuerySchema = z.object({
  sessionKey: z.coerce.number().int().positive(),
});

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const { sessionKey } = sessionContextQuerySchema.parse({
      sessionKey: searchParams.get("sessionKey"),
    });

    const context = await getSessionContext(sessionKey);
    return NextResponse.json(context);
  } catch (error) {
    return apiError(error, "Failed to get session context.");
  }
}
