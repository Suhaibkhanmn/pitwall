import { NextResponse } from "next/server";

import { apiError, parseJsonBody } from "@/lib/api";
import { explainMoment } from "@/lib/session-service";
import { explainRequestSchema } from "@/lib/schemas";

export async function POST(request: Request) {
  try {
    const payload = explainRequestSchema.parse(await parseJsonBody(request));
    const explanation = await explainMoment(payload);
    return NextResponse.json(explanation);
  } catch (error) {
    return apiError(error, "Failed to explain the moment.");
  }
}
