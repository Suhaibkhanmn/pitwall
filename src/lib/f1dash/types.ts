import type { IncidentEvent, RaceSourceNote, ReplayableSession } from "@/lib/types";

export interface F1DashBridgeTrack {
  safetyCar: boolean;
  virtualSafetyCar: boolean;
  yellowFlag: boolean;
  redFlag: boolean;
  rainfall: number | null;
  trackTemperature: number | null;
}

export interface F1DashBridgeDriver {
  driverNumber: number;
  fullName: string;
  nameAcronym: string;
  teamName: string;
  teamColour: string | null;
  position: number | null;
  startingPosition?: number | null;
  compound: string | null;
  tyreAge: number | null;
  gapToLeaderSeconds: number | null;
  gapToAheadSeconds: number | null;
  lastLapTime: number | null;
  bestLapTime: number | null;
  pitStops: number;
  pitStopHistory?: Array<{
    lapNumber: number | null;
    pitDuration: number | null;
    stopDuration: number | null;
    laneDuration: number | null;
  }>;
  recentDelta: number | null;
  stintTimeline?: Array<{
    compound: string | null;
    lapStart: number;
    lapEnd: number;
  }>;
}

export interface F1DashBridgeSnapshot {
  session: {
    sessionKey?: number | null;
    meetingKey?: number | null;
    sessionName: string;
    sessionType: string;
    countryName: string;
    circuitShortName: string;
    year?: number | null;
    phase: string;
    currentLap: number | null;
    totalLaps: number | null;
    trackStatus: string;
    timestamp: string;
  };
  track: F1DashBridgeTrack;
  drivers: F1DashBridgeDriver[];
  incidents?: IncidentEvent[];
  sourceNotes?: RaceSourceNote[];
  replay?: {
    sessionKey: number | null;
    currentElapsedMs: number;
    raceDurationMs: number;
    isPlaying: boolean;
    playbackSpeed: number;
    availableSessions: ReplayableSession[];
  };
}
