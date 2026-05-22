import { NextRequest } from "next/server";
import { z } from "zod";

import { apiError, liveJson, parseJsonBody } from "@/lib/api";
import {
  getLiveSimulationState,
  setLiveSimulationState,
  stepLiveSimulation,
  tickLiveSimulation,
} from "@/lib/f1dash/bridge";

const simulationUpdateSchema = z.object({
  action: z.enum(["configure", "step", "tick"]).optional(),
  sessionKey: z.number().int().positive().optional(),
  lapNumber: z.number().int().positive().optional(),
  isPlaying: z.boolean().optional(),
  playbackSpeed: z.number().positive().optional(),
  direction: z.union([z.literal(1), z.literal(-1)]).optional(),
});

export async function GET() {
  try {
    const state = await getLiveSimulationState();
    return liveJson(state);
  } catch (error) {
    return apiError(error, "Failed to read simulation state.");
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = simulationUpdateSchema.parse(await parseJsonBody(request));

    if (body.action === "step") {
      const state = await stepLiveSimulation(body.direction === -1 ? -1 : 1);
      return liveJson(state);
    }

    if (body.action === "tick") {
      const state = await tickLiveSimulation();
      return liveJson(state);
    }

    const state = await setLiveSimulationState({
      sessionKey: body.sessionKey,
      lapNumber: body.lapNumber,
      isPlaying: body.isPlaying,
      playbackSpeed: body.playbackSpeed,
    });

    return liveJson(state);
  } catch (error) {
    return apiError(error, "Failed to update simulation state.");
  }
}
