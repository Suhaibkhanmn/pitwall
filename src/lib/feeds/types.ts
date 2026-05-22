import type {
  AssistantMoment,
  FocusContext,
  IncidentEvent,
  LiveDriverState,
  LiveSessionState,
  LiveTrackState,
  RaceSourceNote,
  ReplayableSession,
} from "@/lib/types";
import type {
  OpenF1Driver,
  OpenF1Interval,
  OpenF1Lap,
  OpenF1Pit,
  OpenF1Position,
  OpenF1RaceControl,
  OpenF1Session,
  OpenF1StartingGrid,
  OpenF1Stint,
  OpenF1TeamRadio,
  OpenF1Weather,
} from "@/lib/openf1/types";

export interface SessionBundle {
  session: OpenF1Session;
  drivers: OpenF1Driver[];
  laps: OpenF1Lap[];
  stints: OpenF1Stint[];
  pitStops: OpenF1Pit[];
  positions: OpenF1Position[];
  startingGrid: OpenF1StartingGrid[];
  intervals: OpenF1Interval[];
  weather: OpenF1Weather[];
  raceControl: OpenF1RaceControl[];
  teamRadio: OpenF1TeamRadio[];
}

export interface RaceFeedAdapter {
  listRaceSessions(): Promise<ReplayableSession[]>;
  loadRaceSessionBundle(sessionKey: number): Promise<SessionBundle>;
}

export interface LiveSnapshot {
  session: LiveSessionState;
  track: LiveTrackState;
  focusOptions: FocusContext[];
  drivers: LiveDriverState[];
  moments: AssistantMoment[];
  incidents?: IncidentEvent[];
  sourceNotes?: RaceSourceNote[];
}

export interface LiveRaceFeedAdapter {
  getSnapshot(): Promise<LiveSnapshot>;
}
