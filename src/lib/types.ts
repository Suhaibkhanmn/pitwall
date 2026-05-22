export interface FocusContext {
  type: "field" | "team" | "driver";
  value: string | null;
  label: string;
}

export interface ReplayableSession {
  sessionKey: number;
  meetingKey: number;
  sessionName: string;
  sessionType: string;
  dateStart: string;
  dateEnd: string | null;
  circuitShortName: string;
  countryName: string;
  countryCode: string | null;
  location: string;
  year: number;
  cached?: boolean;
  cachedAt?: string;
}

export interface DriverSummary {
  driverNumber: number;
  broadcastName?: string | null;
  fullName: string;
  nameAcronym: string;
  teamName: string;
  teamColour: string | null;
  headshotUrl: string | null;
  countryCode?: string | null;
}

export type TimelineEventKind =
  | "pit_stop"
  | "compound_change"
  | "pace_drop"
  | "attack_phase"
  | "defend_phase"
  | "safety_car"
  | "virtual_safety_car"
  | "yellow_flag"
  | "red_flag"
  | "race_control"
  | "radio"
  | "weather"
  | "position_change"
  | "incident"
  | "spin"
  | "contact"
  | "damage"
  | "penalty"
  | "investigation"
  | "warning"
  | "no_further_action"
  | "stint_start"
  | "overtake_window";

export interface TimelineEvent {
  eventId: string;
  sessionKey: number;
  kind: TimelineEventKind;
  sortKey: number;
  date: string;
  lapNumber: number | null;
  driverNumber: number | null;
  teamName: string | null;
  title: string;
  summary: string;
  compoundFrom: string | null;
  compoundTo: string | null;
  payload: Record<string, unknown> | null;
}

export interface ExplanationFactor {
  id: string;
  label: string;
  score: number;
  summary: string;
  evidence: string[];
}

export interface ExplanationResponse {
  whatHappened: string;
  whyLikely: string;
  tradeoff: string;
  watchNext: string[];
  confidence: number;
  source: "template" | "gemini" | "template-fallback";
  factors: ExplanationFactor[];
}

export interface SessionLoadResult {
  sessionKey: number;
  loaded: boolean;
  counts: Partial<Record<"drivers" | "laps" | "stints" | "pitStops" | "positions" | "startingGrid" | "intervals" | "weather" | "raceControl" | "teamRadio" | "timelineEvents", number>>;
}

export interface SessionContextPayload {
  session: ReplayableSession;
  drivers: DriverSummary[];
  timeline?: TimelineEvent[];
  timelineEvents: TimelineEvent[];
  focusOptions: FocusContext[];
  selectedFocus?: FocusContext;
  currentExplanation?: TimelineEvent | null;
  analysis?: {
    factors: ExplanationFactor[];
    explanation: ExplanationResponse;
  } | null;
}

export type LiveFeedHealth = "live" | "demo" | "degraded" | "disconnected";

export interface LiveSessionState {
  provider: string;
  health: LiveFeedHealth;
  connectionMessage: string;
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
  lastUpdated: string;
}

export interface LiveDriverState {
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
  strategyProjection?: StrategyProjection;
}

export interface StrategyProjection {
  pitLossSeconds: number | null;
  projectedRejoinPosition: number | null;
  projectedRejoinGapAheadSeconds: number | null;
  rejoinTrafficRisk: "low" | "medium" | "high";
  undercutThreatFrom: string | null;
  projectedFreshTyreGainSeconds: number | null;
  stintLifeRemainingLaps: number | null;
  stopUrgency: "wait" | "watch" | "box-soon" | "box-now";
  summary: string;
}

export interface LiveTrackState {
  safetyCar: boolean;
  virtualSafetyCar: boolean;
  yellowFlag: boolean;
  redFlag: boolean;
  rainfall: number | null;
  trackTemperature: number | null;
}

export type StrategyTriggerKind =
  | "pit_stop"
  | "compound_change"
  | "cover_stop"
  | "undercut_window"
  | "overcut_window"
  | "neutralized_stop"
  | "pace_cliff"
  | "attack_phase"
  | "defend_phase"
  | "traffic_risk"
  | "incident"
  | "investigation"
  | "penalty"
  | "weather_shift"
  | "radio_message";

export interface StrategyTrigger {
  id: string;
  kind: StrategyTriggerKind;
  label: string;
  score: number;
  summary: string;
  evidence: string[];
}

export interface AssistantMoment {
  momentId: string;
  kind: StrategyTriggerKind;
  title: string;
  summary: string;
  occurredAt: string;
  lapNumber: number | null;
  driverNumber: number | null;
  driverNumbers?: number[];
  teamName: string | null;
  confidence: number;
  triggers: StrategyTrigger[];
  watchNext: string[];
}

export type IncidentKind =
  | "spin"
  | "contact"
  | "damage"
  | "off_track"
  | "warning"
  | "investigation"
  | "penalty"
  | "no_further_action"
  | "yellow_flag"
  | "safety_car"
  | "position_loss"
  | "position_gain"
  | "radio"
  | "weather";

export type IncidentStatus = "confirmed" | "probable" | "unconfirmed" | "resolved";
export type IncidentSource = "race_control" | "fia_document" | "team_radio" | "telemetry" | "timing" | "replay_annotation";

export interface IncidentEvent {
  id: string;
  lapNumber: number | null;
  timestamp: string;
  driverNumbers: number[];
  kind: IncidentKind;
  status: IncidentStatus;
  source: IncidentSource;
  confidence: number;
  headline: string;
  summary: string;
  cause: string | null;
  recordingUrl?: string | null;
  transcriptStatus?: "none" | "pending" | "ready" | "failed";
  transcriptText?: string | null;
}

export type RaceSourceNoteKind =
  | "race_control"
  | "team_radio"
  | "weather"
  | "timing"
  | "telemetry"
  | "fia_document"
  | "replay_annotation";
export type RaceSourceNoteCategory =
  | "incident"
  | "strategy"
  | "weather"
  | "radio"
  | "timing"
  | "telemetry"
  | "race_control"
  | "fia_document";

export interface RaceSourceNote {
  id: string;
  kind: RaceSourceNoteKind;
  category: RaceSourceNoteCategory;
  status: IncidentStatus;
  lapNumber: number | null;
  timestamp: string;
  driverNumbers: number[];
  headline: string;
  summary: string;
  confidence: number;
  sourceLabel: string;
  transcriptStatus?: "none" | "pending" | "ready" | "failed";
  transcriptText?: string | null;
  recordingUrl?: string | null;
}

export type DriverRaceArcPhase =
  | "leading"
  | "front_fight"
  | "recovery"
  | "post_stop_recovery"
  | "damaged"
  | "falling_back"
  | "quiet";

export interface DriverRaceArc {
  driverNumber: number;
  driverCode: string;
  driverName: string;
  teamName: string;
  startingPosition: number | null;
  currentPosition: number | null;
  netPositionChange: number | null;
  highestPosition: number | null;
  lowestPosition: number | null;
  pitStops: number;
  latestPitLap: number | null;
  currentCompound: string | null;
  tyreAge: number | null;
  incidentKinds: IncidentKind[];
  incidentLapNumbers: number[];
  incidentSummary: string | null;
  spinLap: number | null;
  contactLap: number | null;
  damageLap: number | null;
  hasDamageNote: boolean;
  hasSpinNote: boolean;
  hasContactNote: boolean;
  phase: DriverRaceArcPhase;
  headlineContext: string;
  shortContext: string;
  unresolvedQuestion: string | null;
}

export interface LiveSetupPayload {
  mode: "demo" | "external_bridge" | "local_bridge" | "socket_only";
  ready: boolean;
  bridgeUrl: string | null;
  liveSocketUrl: string | null;
  liveSourceUrl?: string | null;
  openF1BaseUrl?: string;
  socketConnected?: boolean;
  summary: string;
  nextSteps: string[];
}

export interface LiveSimulationPayload {
  sessionKey: number | null;
  sessionName: string;
  currentLap: number;
  totalLaps: number | null;
  raceElapsedMs: number | null;
  raceDurationMs: number | null;
  isPlaying: boolean;
  playbackSpeed: number;
  availableSessions?: ReplayableSession[];
}

export interface LiveStatusPayload {
  session: LiveSessionState;
}

export interface LiveContextPayload {
  session: LiveSessionState;
  track: LiveTrackState;
  focusOptions: FocusContext[];
  selectedFocus: FocusContext;
  drivers: LiveDriverState[];
  incidents: IncidentEvent[];
  sourceNotes: RaceSourceNote[];
  driverRaceArcs: DriverRaceArc[];
  currentExplanation: AssistantMoment | null;
}

export interface LiveMomentsPayload {
  session: LiveSessionState;
  selectedFocus: FocusContext;
  moments: AssistantMoment[];
}

export interface RaceDirectorPayload {
  framing: "field_story" | "quiet_field" | "spotlight";
  headline: string;
  summary: string;
  rationale: string;
  phaseLabel?: string;
  priority?: "low" | "medium" | "high";
  featuredMomentId: string | null;
  spotlightDriverNumber: number | null;
  tableDriverNumbers: number[];
  timelineDriverNumbers: number[];
  suppressMomentIds: string[];
  chatPrompt: string;
}

export interface LiveDashboardPayload {
  status: LiveStatusPayload;
  setup: LiveSetupPayload;
  simulation: LiveSimulationPayload;
  director: RaceDirectorPayload;
  context: LiveContextPayload;
  moments: LiveMomentsPayload;
}
