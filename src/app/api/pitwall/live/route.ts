import { NextResponse } from "next/server";

import { apiError } from "@/lib/api";
import { getBridgeSnapshot } from "@/lib/f1dash/bridge";

export async function GET() {
  try {
    const snapshot = await getBridgeSnapshot();
    return NextResponse.json(snapshot);
  } catch (error) {
    return apiError(error, "Failed to build the Pitwall bridge snapshot.");
  }
}
