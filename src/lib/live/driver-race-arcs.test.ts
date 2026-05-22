import { describe, expect, it } from "vitest";

import { buildDriverRaceArcs } from "@/lib/live/driver-race-arcs";
import { buildSpotlightCandidates } from "@/lib/live/spotlight";
import type { FocusContext, LiveDriverState, LiveSessionState, LiveTrackState, RaceSourceNote } from "@/lib/types";

const session: LiveSessionState = {
  provider: "test",
  health: "demo",
  connectionMessage: "test",
  sessionName: "Miami Grand Prix",
  sessionType: "Race",
  countryName: "United States",
  circuitShortName: "Miami",
  year: 2026,
  phase: "race",
  currentLap: 12,
  totalLaps: 57,
  trackStatus: "GREEN",
  lastUpdated: "2026-05-10T20:00:00.000Z",
};

const track: LiveTrackState = {
  safetyCar: false,
  virtualSafetyCar: false,
  yellowFlag: false,
  redFlag: false,
  rainfall: 0,
  trackTemperature: 42,
};

const focus: FocusContext = {
  type: "field",
  label: "Whole field",
  value: "field",
};

function driver(overrides: Partial<LiveDriverState>): LiveDriverState {
  return {
    driverNumber: 1,
    fullName: "Max VERSTAPPEN",
    nameAcronym: "VER",
    teamName: "Red Bull Racing",
    teamColour: null,
    position: 15,
    startingPosition: 2,
    compound: "HARD",
    tyreAge: 2,
    gapToLeaderSeconds: 28,
    gapToAheadSeconds: 1.1,
    lastLapTime: null,
    bestLapTime: null,
    pitStops: 1,
    pitStopHistory: [{ lapNumber: 10, pitDuration: null, stopDuration: null, laneDuration: null }],
    recentDelta: null,
    ...overrides,
  };
}

const spinNote: RaceSourceNote = {
  id: "lap-1-ver-spin",
  kind: "replay_annotation",
  category: "incident",
  status: "confirmed",
  lapNumber: 1,
  timestamp: "2026-05-10T20:01:00.000Z",
  driverNumbers: [1],
  headline: "Max Verstappen spun",
  summary: "Max Verstappen started P2 but spun on lap 1 and dropped into traffic.",
  confidence: 0.98,
  sourceLabel: "replay annotation",
};

describe("driver race arcs", () => {
  it("remembers an earlier spin and stop as recovery context", () => {
    const arcs = buildDriverRaceArcs({
      session,
      drivers: [driver({})],
      sourceNotes: [spinNote],
    });

    expect(arcs[0]).toMatchObject({
      driverNumber: 1,
      spinLap: 1,
      latestPitLap: 10,
      hasSpinNote: true,
      phase: "post_stop_recovery",
    });
    expect(arcs[0].shortContext).toContain("spun on lap 1");
  });

  it("links race-control text to a driver even when driverNumbers are missing", () => {
    const note: RaceSourceNote = {
      id: "race-control-ham-col",
      kind: "race_control",
      category: "race_control",
      status: "unconfirmed",
      lapNumber: 3,
      timestamp: "2026-05-10T20:03:00.000Z",
      driverNumbers: [],
      headline: "TURN 11 INCIDENT INVOLVING CARS 43 (COL) AND 44 (HAM) NOTED - CAUSING A COLLISION",
      summary: "TURN 11 INCIDENT INVOLVING CARS 43 (COL) AND 44 (HAM) NOTED - CAUSING A COLLISION",
      confidence: 0.68,
      sourceLabel: "Race control",
    };
    const arcs = buildDriverRaceArcs({
      session: { ...session, currentLap: 3 },
      drivers: [
        driver({
          driverNumber: 44,
          fullName: "Lewis HAMILTON",
          nameAcronym: "HAM",
          position: 6,
          startingPosition: 6,
          pitStops: 0,
          pitStopHistory: [],
        }),
      ],
      sourceNotes: [note],
    });

    expect(arcs[0].hasContactNote).toBe(true);
    expect(arcs[0].contactLap).toBe(3);
  });

  it("feeds race arc context into position-gain hero copy", () => {
    const current = driver({ position: 15 });
    const previous = driver({ position: 16 });
    const ahead = driver({
      driverNumber: 31,
      fullName: "Esteban OCON",
      nameAcronym: "OCO",
      teamName: "Haas",
      position: 14,
      startingPosition: 14,
      pitStops: 0,
      pitStopHistory: [],
      compound: "HARD",
      tyreAge: 12,
    });
    const arcs = buildDriverRaceArcs({
      session,
      drivers: [ahead, current],
      sourceNotes: [spinNote],
    });
    const candidates = buildSpotlightCandidates({
      session,
      track,
      drivers: [ahead, current],
      previousDrivers: [ahead, previous],
      focus,
      driverRaceArcs: arcs,
    });

    const verstappenMove = candidates.find((candidate) => candidate.id === "big-mover-1");
    expect(verstappenMove?.answer).toContain("lap-1 spin");
    expect(verstappenMove?.answer).toContain("stopping on lap 10");
  });
});
