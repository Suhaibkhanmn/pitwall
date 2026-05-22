import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { ensureSessionLoaded } from "@/lib/session-service";
import { incidentToSourceNote, sortRaceSourceNotes, telemetrySourceNotes, timingSourceNotes, weatherSourceNote } from "@/lib/live/source-notes";
import type { IncidentEvent, IncidentKind, IncidentStatus, LiveSimulationPayload, RaceSourceNote } from "@/lib/types";
import { prisma } from "@/lib/db";
import { compact, median, parseNumericGap, round } from "@/lib/utils";

import type { F1DashBridgeDriver, F1DashBridgeSnapshot, F1DashBridgeTrack } from "./types";

type BridgeSessionData = Awaited<ReturnType<typeof getSessionData>>;
const sessionDataCache = new Map<number, NonNullable<BridgeSessionData>>();

interface SimulationState {
  sessionKey: number | null;
  currentLap: number;
  currentElapsedMs: number;
  isPlaying: boolean;
  playbackSpeed: number;
  initialized: boolean;
  anchorElapsedMs: number;
  resumedAtMs: number | null;
}

const simulationStatePath = path.join(process.cwd(), ".pitwall", "live-simulation-state.json");

function defaultSimulationState(): SimulationState {
  return {
    sessionKey: null,
    currentLap: 1,
    currentElapsedMs: 0,
    isPlaying: false,
    playbackSpeed: 1,
    initialized: false,
    anchorElapsedMs: 0,
    resumedAtMs: null,
  };
}

let simulationState: SimulationState = defaultSimulationState();

function normalizeSimulationState(value: Partial<SimulationState>): SimulationState {
  return {
    sessionKey: typeof value.sessionKey === "number" ? value.sessionKey : null,
    currentLap: typeof value.currentLap === "number" ? value.currentLap : 1,
    currentElapsedMs: typeof value.currentElapsedMs === "number" ? value.currentElapsedMs : 0,
    isPlaying: Boolean(value.isPlaying),
    playbackSpeed: typeof value.playbackSpeed === "number" ? value.playbackSpeed : 1,
    initialized: Boolean(value.initialized),
    anchorElapsedMs: typeof value.anchorElapsedMs === "number" ? value.anchorElapsedMs : 0,
    resumedAtMs: typeof value.resumedAtMs === "number" ? value.resumedAtMs : null,
  };
}

async function loadSimulationState() {
  try {
    const raw = await readFile(simulationStatePath, "utf8");
    simulationState = normalizeSimulationState(JSON.parse(raw) as Partial<SimulationState>);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return;
    }

    simulationState = defaultSimulationState();
  }
}

async function saveSimulationState() {
  await mkdir(path.dirname(simulationStatePath), { recursive: true });
  await writeFile(simulationStatePath, JSON.stringify(simulationState, null, 2));
}

function nowIso() {
  return new Date().toISOString();
}

function raceDisplayName(session: { sessionName: string; circuitShortName: string; countryName: string; year?: number | null }) {
  const name = session.sessionName?.trim();
  if (name && name.toLowerCase() !== "race") return name;
  const circuit = session.circuitShortName?.trim();
  if (circuit) return `${circuit} Grand Prix`;
  return `${session.countryName} Grand Prix`;
}

function acronym(value: string | null | undefined, fallback: string) {
  return (value?.trim() || fallback).toUpperCase();
}

function makeDemoSnapshot(): F1DashBridgeSnapshot {
  return {
    session: {
      sessionName: "Bahrain Grand Prix",
      sessionType: "Race",
      countryName: "Bahrain",
      circuitShortName: "Sakhir",
      year: new Date().getUTCFullYear(),
      phase: "Green flag running",
      currentLap: 37,
      totalLaps: 57,
      trackStatus: "GREEN",
      timestamp: nowIso(),
    },
    track: {
      safetyCar: false,
      virtualSafetyCar: false,
      yellowFlag: false,
      redFlag: false,
      rainfall: 0,
      trackTemperature: 34.6,
    },
    drivers: [
      {
        driverNumber: 81,
        fullName: "Oscar Piastri",
        nameAcronym: "PIA",
        teamName: "McLaren",
        teamColour: "#FF8000",
        position: 1,
        compound: "MEDIUM",
        tyreAge: 19,
        gapToLeaderSeconds: 0,
        gapToAheadSeconds: null,
        lastLapTime: 95.632,
        bestLapTime: 95.201,
        pitStops: 1,
        recentDelta: 0.22,
        stintTimeline: [
          { compound: "SOFT", lapStart: 1, lapEnd: 14 },
          { compound: "MEDIUM", lapStart: 15, lapEnd: 33 },
          { compound: "HARD", lapStart: 34, lapEnd: 57 },
        ],
      },
      {
        driverNumber: 16,
        fullName: "Charles Leclerc",
        nameAcronym: "LEC",
        teamName: "Ferrari",
        teamColour: "#DC0000",
        position: 2,
        compound: "HARD",
        tyreAge: 4,
        gapToLeaderSeconds: 1.4,
        gapToAheadSeconds: 1.4,
        lastLapTime: 95.011,
        bestLapTime: 94.988,
        pitStops: 2,
        recentDelta: -1.18,
        stintTimeline: [
          { compound: "SOFT", lapStart: 1, lapEnd: 11 },
          { compound: "HARD", lapStart: 12, lapEnd: 31 },
          { compound: "MEDIUM", lapStart: 32, lapEnd: 57 },
        ],
      },
    ],
  };
}

function trackStatusFromMessages(messages: Array<{ message: string; flag: string | null }>): string {
  const combined = messages.map((message) => `${message.flag ?? ""} ${message.message}`.toUpperCase()).join(" ");

  if (combined.includes("RED")) return "RED";
  if (combined.includes("VIRTUAL SAFETY CAR") || combined.includes("VSC")) return "VSC";
  if (combined.includes("SAFETY CAR")) return "SC";
  if (combined.includes("YELLOW")) return "YELLOW";
  return "GREEN";
}

function buildTrackState(input: {
  rainfall: number | null;
  trackTemperature: number | null;
  messages: Array<{ message: string; flag: string | null }>;
}): F1DashBridgeTrack {
  const text = input.messages.map((message) => `${message.flag ?? ""} ${message.message}`.toUpperCase()).join(" ");

  return {
    safetyCar: text.includes("SAFETY CAR") && !text.includes("VIRTUAL SAFETY CAR"),
    virtualSafetyCar: text.includes("VIRTUAL SAFETY CAR") || text.includes("VSC"),
    yellowFlag: text.includes("YELLOW"),
    redFlag: text.includes("RED"),
    rainfall: input.rainfall,
    trackTemperature: input.trackTemperature,
  };
}

function buildRecentDelta(laps: Array<{ lapDuration: number | null }>) {
  const valid = compact(laps.map((lap) => lap.lapDuration));
  if (valid.length < 2) return null;

  const baseline = median(valid.slice(0, -1));
  const latest = valid.at(-1) ?? null;
  if (baseline === null || latest === null) return null;

  return round(latest - baseline, 2);
}

function bestLap(laps: Array<{ lapDuration: number | null }>) {
  const valid = compact(laps.map((lap) => lap.lapDuration));
  return valid.length > 0 ? Math.min(...valid) : null;
}

function clampLap(value: number, totalLaps: number) {
  return Math.max(1, Math.min(totalLaps, value));
}

function clampElapsed(value: number, raceDurationMs: number) {
  return Math.max(0, Math.min(raceDurationMs, value));
}

function timingFromSessionData(data: NonNullable<BridgeSessionData>) {
  const lapStarts = new Map<number, number>();
  let raceStartMs = Number.POSITIVE_INFINITY;
  let raceEndMs = 0;

  for (const lap of data.laps) {
    if (!lap.dateStart) {
      continue;
    }

    const startMs = lap.dateStart.getTime();
    raceStartMs = Math.min(raceStartMs, startMs);

    const knownStart = lapStarts.get(lap.lapNumber);
    if (knownStart === undefined || startMs < knownStart) {
      lapStarts.set(lap.lapNumber, startMs);
    }

    const endMs = startMs + Math.max(0, Math.round((lap.lapDuration ?? 0) * 1000));
    raceEndMs = Math.max(raceEndMs, endMs || startMs);
  }

  if (!Number.isFinite(raceStartMs)) {
    const fallbackStart = data.session.dateStart.getTime();
    return {
      raceStartMs: fallbackStart,
      raceEndMs: fallbackStart,
      raceDurationMs: 0,
      lapTimeline: [{ lapNumber: 1, elapsedStartMs: 0 }],
    };
  }

  const lapTimeline = Array.from(lapStarts.entries())
    .sort((left, right) => left[0] - right[0])
    .map(([lapNumber, startMs]) => ({
      lapNumber,
      elapsedStartMs: Math.max(0, startMs - raceStartMs),
    }));

  const fallbackEndMs = lapTimeline.at(-1)?.elapsedStartMs ?? 0;
  const raceDurationMs = Math.max(0, (raceEndMs || raceStartMs) - raceStartMs, fallbackEndMs);

  return {
    raceStartMs,
    raceEndMs: raceStartMs + raceDurationMs,
    raceDurationMs,
    lapTimeline,
  };
}

function lapForElapsedMs(
  lapTimeline: Array<{ lapNumber: number; elapsedStartMs: number }>,
  elapsedMs: number,
) {
  const match = lapTimeline.findLast((lap) => lap.elapsedStartMs <= elapsedMs);
  return match?.lapNumber ?? lapTimeline[0]?.lapNumber ?? 1;
}

function elapsedMsForLap(
  lapTimeline: Array<{ lapNumber: number; elapsedStartMs: number }>,
  lapNumber: number,
) {
  return lapTimeline.find((lap) => lap.lapNumber === lapNumber)?.elapsedStartMs ?? 0;
}

function phaseForLap(input: {
  markerLap: number;
  totalLaps: number;
  pitStops: Array<{ lapNumber: number | null }>;
}) {
  if (input.pitStops.some((pit) => pit.lapNumber !== null && Math.abs((pit.lapNumber ?? 0) - input.markerLap) <= 1)) {
    return "Strategy pit cycle unfolding";
  }

  if (input.markerLap <= 5) return "Opening race phase";
  if (input.markerLap >= Math.max(1, Math.round(input.totalLaps * 0.85))) return "Late-race strategy window";
  if (input.markerLap >= Math.max(1, Math.round(input.totalLaps * 0.55))) return "Mid-race strategy phase";
  return "Green flag running";
}

function parseJsonPayload(value: string | null | undefined): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function stringValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function numberArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is number => typeof item === "number" && Number.isFinite(item))
    : [];
}

function incidentKind(value: string | null | undefined, fallback: IncidentKind = "position_loss"): IncidentKind {
  const normalized = (value ?? "").toLowerCase().replaceAll("-", "_");
  const known: IncidentKind[] = [
    "spin",
    "contact",
    "damage",
    "off_track",
    "warning",
    "investigation",
    "penalty",
    "no_further_action",
    "yellow_flag",
    "safety_car",
    "position_loss",
    "position_gain",
    "radio",
    "weather",
  ];
  return known.includes(normalized as IncidentKind) ? normalized as IncidentKind : fallback;
}

function incidentStatus(value: string | null | undefined): IncidentStatus {
  const normalized = (value ?? "").toLowerCase().replaceAll("-", "_");
  if (normalized === "confirmed" || normalized === "probable" || normalized === "unconfirmed" || normalized === "resolved") {
    return normalized;
  }
  return "confirmed";
}

function raceControlDriverNumbers(text: string, explicitDriverNumber: number | null | undefined) {
  const numbers = new Set<number>();
  if (typeof explicitDriverNumber === "number") numbers.add(explicitDriverNumber);

  for (const match of text.matchAll(/\b(?:CAR|CARS)\s+(\d{1,3})\b/gi)) {
    numbers.add(Number(match[1]));
  }

  for (const match of text.matchAll(/\b(\d{1,3})\s*\([A-Z]{2,4}\)/g)) {
    numbers.add(Number(match[1]));
  }

  return Array.from(numbers).filter((number) => Number.isFinite(number));
}

function incidentFromTimelineEvent(input: {
  event: NonNullable<BridgeSessionData>["timelineEvents"][number];
  referenceLap: number;
  radioClips?: NonNullable<BridgeSessionData>["teamRadio"];
}): IncidentEvent | null {
  const { event, referenceLap } = input;
  const rawKind = event.kind.toLowerCase().replaceAll("-", "_");
  const timelineIncidentKinds: IncidentKind[] = [
    "spin",
    "contact",
    "damage",
    "off_track",
    "warning",
    "investigation",
    "penalty",
    "no_further_action",
    "yellow_flag",
    "safety_car",
    "position_loss",
    "position_gain",
    "radio",
    "weather",
  ];
  const timelineKindIsIncident = rawKind === "incident" || timelineIncidentKinds.includes(rawKind as IncidentKind);
  if (!timelineKindIsIncident) return null;

  const payload = parseJsonPayload(event.payload);
  const kind = rawKind === "incident"
    ? incidentKind(stringValue(payload.kind), "position_loss")
    : incidentKind(rawKind, "position_loss");
  const driverNumbers = [
    ...numberArray(payload.driverNumbers),
    ...(typeof event.driverNumber === "number" ? [event.driverNumber] : []),
  ].filter((driverNumber, index, array) => array.indexOf(driverNumber) === index);
  const status = incidentStatus(stringValue(payload.status));
  const confidence =
    typeof payload.confidence === "number" && Number.isFinite(payload.confidence)
      ? Math.max(0.2, Math.min(0.99, payload.confidence))
      : status === "confirmed" || status === "resolved"
        ? 0.95
        : status === "probable"
          ? 0.78
          : 0.58;
  const radioClip = kind === "radio"
    ? input.radioClips?.find((clip) =>
        clip.driverNumber === event.driverNumber &&
        Math.abs(clip.date.getTime() - event.date.getTime()) <= 1500,
      ) ?? null
    : null;
  const transcriptReady = radioClip?.transcriptStatus === "ready" && Boolean(radioClip.transcriptText);
  const radioSummary = transcriptReady
    ? radioClip?.transcriptSummary ?? `Team radio: "${radioClip?.transcriptText}"`
    : null;

  return {
    id: event.eventId,
    lapNumber: event.lapNumber ?? referenceLap,
    timestamp: event.date.toISOString(),
    driverNumbers,
    kind,
    status,
    source: kind === "radio" ? "team_radio" : "replay_annotation",
    confidence,
    headline: stringValue(payload.headline) ?? event.title,
    summary: radioSummary ?? stringValue(payload.summary) ?? event.summary,
    cause: transcriptReady ? "Team radio transcript" : stringValue(payload.cause),
    recordingUrl: radioClip?.recordingUrl ?? stringValue(payload.recordingUrl),
    transcriptStatus: kind === "radio" ? (radioClip?.transcriptStatus as IncidentEvent["transcriptStatus"] | undefined) ?? "pending" : undefined,
    transcriptText: transcriptReady ? radioClip?.transcriptText ?? null : null,
  } satisfies IncidentEvent;
}

function incidentFromRaceControl(input: {
  message: NonNullable<BridgeSessionData>["raceControl"][number];
}): IncidentEvent | null {
  const text = input.message.message.trim();
  const normalized = text.toUpperCase();
  let kind: IncidentKind | null = null;
  let status: IncidentStatus = "confirmed";

  if (normalized.includes("NO FURTHER ACTION") || normalized.includes("NO FURTHER INVESTIGATION")) {
    kind = "no_further_action";
    status = "resolved";
  } else if (normalized.includes("PENALTY")) {
    kind = "penalty";
    status = "resolved";
  } else if (normalized.includes("INVESTIGAT")) {
    kind = "investigation";
    status = "unconfirmed";
  } else if (normalized.includes("NOTED")) {
    kind = "investigation";
    status = "unconfirmed";
  } else if (normalized.includes("WARNING") || normalized.includes("BLACK AND WHITE")) {
    kind = "warning";
    status = "confirmed";
  } else if (normalized.includes("YELLOW")) {
    kind = "yellow_flag";
  } else if (normalized.includes("SAFETY CAR") || normalized.includes("VSC")) {
    kind = "safety_car";
  } else if (normalized.includes("CONTACT") || normalized.includes("COLLISION")) {
    kind = "contact";
    status = "unconfirmed";
  }

  if (!kind) return null;

  return {
    id: `race-control-${input.message.id}`,
    lapNumber: input.message.lapNumber ?? null,
    timestamp: input.message.date.toISOString(),
    driverNumbers: raceControlDriverNumbers(text, input.message.driverNumber),
    kind,
    status,
    source: "race_control",
    confidence: status === "resolved" ? 0.98 : status === "confirmed" ? 0.9 : 0.68,
    headline: text.replace(/\s+/g, " "),
    summary:
      status === "unconfirmed"
        ? `${text}. Race control has opened the review flow; this is not a penalty unless a later decision confirms it.`
        : text,
    cause: null,
  } satisfies IncidentEvent;
}

const timelineIncidentVisibleMs = 180_000;
const raceControlVisibleMs = 180_000;

function hasEventReachedReplayClock(input: {
  eventDate: Date;
  referenceDate: Date;
  hasPreciseElapsed: boolean;
  visibleForMs: number;
}) {
  if (!input.hasPreciseElapsed) return true;

  const ageMs = input.referenceDate.getTime() - input.eventDate.getTime();
  return ageMs >= 0 && ageMs <= input.visibleForMs;
}

function incidentsForSnapshot(input: {
  data: NonNullable<BridgeSessionData>;
  lap: number;
  referenceDate: Date;
  hasPreciseElapsed: boolean;
  nearbyMessages: NonNullable<BridgeSessionData>["raceControl"];
}) {
  const timelineIncidents = input.data.timelineEvents
    .filter((event) => {
      const lap = event.lapNumber ?? input.lap;
      return (
        lap <= input.lap &&
        input.lap - lap <= 2 &&
        hasEventReachedReplayClock({
          eventDate: event.date,
          referenceDate: input.referenceDate,
          hasPreciseElapsed: input.hasPreciseElapsed,
          visibleForMs: timelineIncidentVisibleMs,
        })
      );
    })
    .map((event) => incidentFromTimelineEvent({ event, referenceLap: input.lap, radioClips: input.data.teamRadio }))
    .filter((event): event is IncidentEvent => Boolean(event));
  const raceControlIncidents = input.nearbyMessages
    .filter((message) => {
      const isLapRelevant =
        message.lapNumber === null ||
        (message.lapNumber <= input.lap && input.lap - message.lapNumber <= 2);
      return (
        isLapRelevant &&
        hasEventReachedReplayClock({
          eventDate: message.date,
          referenceDate: input.referenceDate,
          hasPreciseElapsed: input.hasPreciseElapsed,
          visibleForMs: raceControlVisibleMs,
        })
      );
    })
    .map((message) => incidentFromRaceControl({ message }))
    .filter((event): event is IncidentEvent => Boolean(event));

  return [...timelineIncidents, ...raceControlIncidents]
    .filter((incident, index, array) => array.findIndex((item) => item.id === incident.id) === index)
    .sort((left, right) => right.confidence - left.confidence);
}

function incidentsForRaceMemory(input: {
  data: NonNullable<BridgeSessionData>;
  lap: number;
  referenceDate: Date;
  hasPreciseElapsed: boolean;
}) {
  const timelineIncidents = input.data.timelineEvents
    .filter((event) => {
      const lap = event.lapNumber ?? input.lap;
      if (input.hasPreciseElapsed) return event.date.getTime() <= input.referenceDate.getTime();
      return lap <= input.lap;
    })
    .map((event) => incidentFromTimelineEvent({ event, referenceLap: event.lapNumber ?? input.lap, radioClips: input.data.teamRadio }))
    .filter((event): event is IncidentEvent => Boolean(event));

  const raceControlIncidents = input.data.raceControl
    .filter((message) => {
      if (input.hasPreciseElapsed) return message.date.getTime() <= input.referenceDate.getTime();
      return message.lapNumber === null || message.lapNumber <= input.lap;
    })
    .map((message) => incidentFromRaceControl({ message }))
    .filter((event): event is IncidentEvent => Boolean(event));

  return [...timelineIncidents, ...raceControlIncidents]
    .filter((incident, index, array) => array.findIndex((item) => item.id === incident.id) === index)
    .sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime());
}

function radioSourceNoteFromClip(input: {
  clip: NonNullable<BridgeSessionData>["teamRadio"][number];
  lapNumber: number | null;
}): RaceSourceNote {
  const transcriptReady = input.clip.transcriptStatus === "ready" && Boolean(input.clip.transcriptText);
  const summary = transcriptReady
    ? input.clip.transcriptSummary ?? input.clip.transcriptText ?? "Team radio transcript available."
    : "Team radio clip available; transcript is not ready yet.";

  return {
    id: `radio-memory-${input.clip.id}`,
    kind: "team_radio",
    category: "radio",
    status: transcriptReady ? "confirmed" : "unconfirmed",
    lapNumber: input.lapNumber,
    timestamp: input.clip.date.toISOString(),
    driverNumbers: [input.clip.driverNumber],
    headline: transcriptReady ? "Team radio transcript" : "Team radio clip",
    summary,
    confidence: transcriptReady ? 0.82 : 0.52,
    sourceLabel: "Team radio",
    transcriptStatus: (input.clip.transcriptStatus as RaceSourceNote["transcriptStatus"] | undefined) ?? "pending",
    transcriptText: input.clip.transcriptText ?? null,
    recordingUrl: input.clip.recordingUrl,
  };
}

async function getSessionData(sessionKey: number) {
  const session = await prisma.session.findUnique({
    where: { sessionKey },
  });

  if (!session) return null;

  const [drivers, laps, stints, positions, startingGrid, intervals, pitStops, weather, raceControl, teamRadio, timelineEvents] = await Promise.all([
    prisma.driver.findMany({ where: { sessionKey }, orderBy: { driverNumber: "asc" } }),
    prisma.lap.findMany({
      where: { sessionKey },
      orderBy: [{ driverNumber: "asc" }, { lapNumber: "asc" }],
    }),
    prisma.stint.findMany({
      where: { sessionKey },
      orderBy: [{ driverNumber: "asc" }, { stintNumber: "asc" }],
    }),
    prisma.positionSample.findMany({
      where: { sessionKey },
      orderBy: [{ driverNumber: "asc" }, { date: "asc" }],
    }),
    prisma.startingGrid.findMany({
      where: { sessionKey },
      orderBy: { position: "asc" },
    }),
    prisma.intervalSample.findMany({
      where: { sessionKey },
      orderBy: [{ driverNumber: "asc" }, { date: "asc" }],
    }),
    prisma.pitStop.findMany({
      where: { sessionKey },
      orderBy: [{ driverNumber: "asc" }, { date: "asc" }],
    }),
    prisma.weatherSample.findMany({
      where: { sessionKey },
      orderBy: { date: "asc" },
    }),
    prisma.raceControlMessage.findMany({
      where: { sessionKey },
      orderBy: { date: "asc" },
    }),
    prisma.teamRadio.findMany({
      where: { sessionKey },
      orderBy: [{ driverNumber: "asc" }, { date: "asc" }],
    }),
    prisma.timelineEvent.findMany({
      where: { sessionKey },
      orderBy: { sortKey: "asc" },
    }),
  ]);

  return { session, drivers, laps, stints, positions, startingGrid, intervals, pitStops, weather, raceControl, teamRadio, timelineEvents };
}

async function ensureSimulationInitialized() {
  await loadSimulationState();

  if (simulationState.initialized && simulationState.sessionKey !== null) {
    return;
  }

  const session = await prisma.session.findFirst({
    orderBy: { dateStart: "desc" },
  });

  if (!session) {
    simulationState.initialized = true;
    simulationState.sessionKey = null;
    simulationState.currentLap = 1;
    simulationState.currentElapsedMs = 0;
    simulationState.isPlaying = false;
    simulationState.playbackSpeed = 1;
    simulationState.anchorElapsedMs = 0;
    simulationState.resumedAtMs = null;
    await saveSimulationState();
    return;
  }

  const totalLaps =
    (await prisma.lap.aggregate({
      where: { sessionKey: session.sessionKey },
      _max: { lapNumber: true },
    }))._max.lapNumber ?? 1;

  simulationState.initialized = true;
  simulationState.sessionKey = session.sessionKey;
  simulationState.currentLap = clampLap(1, totalLaps);
  simulationState.currentElapsedMs = 0;
  simulationState.isPlaying = false;
  simulationState.playbackSpeed = 1;
  simulationState.anchorElapsedMs = 0;
  simulationState.resumedAtMs = null;
  await saveSimulationState();
}

async function ensureSimulationSession(sessionKey: number) {
  await ensureSessionLoaded(sessionKey);
  const cached = sessionDataCache.get(sessionKey);
  if (cached) {
    return cached;
  }

  const data = await getSessionData(sessionKey);
  if (!data) {
    throw new Error("Simulation session data is not available yet.");
  }

  sessionDataCache.set(sessionKey, data);
  return data;
}

function syncSimulationClock(data: NonNullable<BridgeSessionData>) {
  const timing = timingFromSessionData(data);

  if (simulationState.isPlaying && simulationState.resumedAtMs !== null) {
    const wallDelta = Date.now() - simulationState.resumedAtMs;
    const targetElapsed =
      simulationState.anchorElapsedMs + Math.max(0, Math.round(wallDelta * simulationState.playbackSpeed));

    simulationState.currentElapsedMs = clampElapsed(targetElapsed, timing.raceDurationMs);
    simulationState.currentLap = clampLap(
      lapForElapsedMs(timing.lapTimeline, simulationState.currentElapsedMs),
      data.laps.reduce((max, lap) => Math.max(max, lap.lapNumber), 0) || 1,
    );

    if (simulationState.currentElapsedMs >= timing.raceDurationMs) {
      simulationState.isPlaying = false;
      simulationState.anchorElapsedMs = simulationState.currentElapsedMs;
      simulationState.resumedAtMs = null;
    }
  } else {
    simulationState.currentElapsedMs = clampElapsed(simulationState.currentElapsedMs, timing.raceDurationMs);
    simulationState.currentLap = clampLap(
      lapForElapsedMs(timing.lapTimeline, simulationState.currentElapsedMs),
      data.laps.reduce((max, lap) => Math.max(max, lap.lapNumber), 0) || 1,
    );
  }

  return timing;
}

function buildSnapshotForLap(
  data: NonNullable<BridgeSessionData>,
  markerLap: number,
  elapsedMs?: number,
): F1DashBridgeSnapshot {
  const maxLap = data.laps.reduce((max, lap) => Math.max(max, lap.lapNumber), 0);
  const totalLaps = maxLap || 1;
  const clampedLap = clampLap(markerLap, totalLaps);
  const timing = timingFromSessionData(data);
  const clampedElapsedMs =
    elapsedMs === undefined ? elapsedMsForLap(timing.lapTimeline, clampedLap) : clampElapsed(elapsedMs, timing.raceDurationMs);
  const hasPreciseElapsed = elapsedMs !== undefined;
  const referenceDate = new Date(timing.raceStartMs + clampedElapsedMs);
  const nearbyMessages = data.raceControl.filter((message) => {
    if (message.lapNumber !== null) {
      return Math.abs(message.lapNumber - clampedLap) <= 1;
    }

    return Math.abs(message.date.getTime() - referenceDate.getTime()) <= 90_000;
  });
  const sampleWeather =
    data.weather.findLast((item) => item.date <= referenceDate) ?? data.weather.at(-1) ?? null;
  const incidents = incidentsForSnapshot({
    data,
    lap: clampedLap,
    referenceDate,
    hasPreciseElapsed,
    nearbyMessages,
  });

  const startingPositionByDriver = new Map<number, number>();
  for (const grid of data.startingGrid) {
    startingPositionByDriver.set(grid.driverNumber, grid.position);
  }

  for (const driver of data.drivers) {
    if (startingPositionByDriver.has(driver.driverNumber)) {
      continue;
    }
    const firstPosition = data.positions
      .filter((position) => position.driverNumber === driver.driverNumber)
      .sort((left, right) => left.date.getTime() - right.date.getTime())[0];
    if (firstPosition?.position) {
      startingPositionByDriver.set(driver.driverNumber, firstPosition.position);
    }
  }

  const snapshotDrivers: F1DashBridgeDriver[] = data.drivers.map((driver) => {
    const driverLaps = data.laps.filter(
      (lap) => lap.driverNumber === driver.driverNumber && lap.lapNumber <= clampedLap,
    );
    const latestLap = driverLaps.at(-1) ?? null;
    const recentWindow = driverLaps.slice(-4);
    const driverPitStops = data.pitStops.filter(
      (pit) => pit.driverNumber === driver.driverNumber && (pit.lapNumber ?? 0) <= clampedLap,
    );
    const latestPitThisLap = driverPitStops.findLast((pit) => pit.lapNumber === clampedLap) ?? null;
    const currentStint =
      data.stints.find(
        (stint) =>
          stint.driverNumber === driver.driverNumber &&
          (stint.lapStart ?? 1) <= clampedLap &&
          (stint.lapEnd ?? totalLaps) >= clampedLap,
      ) ??
      data.stints
        .filter((stint) => stint.driverNumber === driver.driverNumber && (stint.lapStart ?? 1) <= clampedLap)
        .at(-1) ??
      null;
    const nextStintAfterPit =
      latestPitThisLap
        ? data.stints
            .filter(
              (stint) =>
                stint.driverNumber === driver.driverNumber &&
                stint.lapStart !== null &&
                stint.lapStart !== undefined &&
                stint.lapStart > clampedLap,
            )
            .sort((left, right) => (left.lapStart ?? 99) - (right.lapStart ?? 99))[0] ?? null
        : null;
    const effectiveStint = currentStint ?? nextStintAfterPit;
    const driverPositions = data.positions.filter((position) => position.driverNumber === driver.driverNumber);
    const driverIntervals = data.intervals.filter((interval) => interval.driverNumber === driver.driverNumber);
    const latestPosition =
      driverPositions.findLast((position) => position.date <= referenceDate) ??
      driverPositions.find((position) => position.date >= referenceDate) ??
      null;
    const latestInterval =
      driverIntervals.findLast((interval) => interval.date <= referenceDate) ??
      driverIntervals.find((interval) => interval.date >= referenceDate) ??
      null;
    const pitCount = driverPitStops.length;
    const tyreAge =
      effectiveStint?.lapStart !== null && effectiveStint?.lapStart !== undefined
        ? (effectiveStint.tyreAgeAtStart ?? 0) + Math.max(0, clampedLap - effectiveStint.lapStart)
        : null;

    return {
      driverNumber: driver.driverNumber,
      fullName: driver.fullName,
      nameAcronym: acronym(driver.nameAcronym, `#${driver.driverNumber}`),
      teamName: driver.teamName,
      teamColour: driver.teamColour,
      position: latestPosition?.position ?? null,
      startingPosition: startingPositionByDriver.get(driver.driverNumber) ?? null,
      compound: effectiveStint?.compound ?? null,
      tyreAge,
      gapToLeaderSeconds: latestInterval?.gapToLeaderSeconds ?? parseNumericGap(latestInterval?.intervalToLeader),
      gapToAheadSeconds: latestInterval?.gapToAheadSeconds ?? null,
      lastLapTime: latestLap?.lapDuration ?? null,
      bestLapTime: bestLap(driverLaps),
      pitStops: pitCount,
      pitStopHistory: driverPitStops.map((pit) => ({
        lapNumber: pit.lapNumber ?? null,
        pitDuration: null,
        stopDuration: null,
        laneDuration: null,
      })),
      recentDelta: buildRecentDelta(recentWindow),
      stintTimeline: data.stints
        .filter((stint) => stint.driverNumber === driver.driverNumber)
        .map((stint) => ({
          compound: stint.compound,
          lapStart: stint.lapStart ?? 1,
          lapEnd: stint.lapEnd ?? totalLaps,
        })),
    };
  });
  const orderedSnapshotDrivers = snapshotDrivers.sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
  const weatherNote = weatherSourceNote({
    lapNumber: clampedLap,
    timestamp: referenceDate.toISOString(),
    rainfall: sampleWeather?.rainfall ?? null,
    trackTemperature: sampleWeather?.trackTemperature ?? null,
  });
  const sourceNotes = sortRaceSourceNotes([
    ...incidents.map(incidentToSourceNote),
    ...(weatherNote ? [weatherNote] : []),
    ...telemetrySourceNotes({
      lapNumber: clampedLap,
      timestamp: referenceDate.toISOString(),
      drivers: orderedSnapshotDrivers,
      laps: data.laps,
    }),
    ...timingSourceNotes({
      lapNumber: clampedLap,
      timestamp: referenceDate.toISOString(),
      drivers: orderedSnapshotDrivers.map((driver) => ({
        ...driver,
        startingPosition: startingPositionByDriver.get(driver.driverNumber) ?? null,
      })),
    }),
  ]);

  return {
    session: {
      sessionKey: data.session.sessionKey,
      meetingKey: data.session.meetingKey,
      sessionName: raceDisplayName(data.session),
      sessionType: data.session.sessionType,
      countryName: data.session.countryName,
      circuitShortName: data.session.circuitShortName,
      year: data.session.year,
      phase: phaseForLap({ markerLap: clampedLap, totalLaps, pitStops: data.pitStops }),
      currentLap: clampedLap,
      totalLaps,
      trackStatus: trackStatusFromMessages(nearbyMessages),
      timestamp: nowIso(),
    },
    track: buildTrackState({
      rainfall: sampleWeather?.rainfall ?? null,
      trackTemperature: sampleWeather?.trackTemperature ?? null,
      messages: nearbyMessages.map((message) => ({ message: message.message, flag: message.flag })),
    }),
    drivers: orderedSnapshotDrivers,
    incidents,
    sourceNotes,
  };
}

export async function getLiveSimulationState(): Promise<LiveSimulationPayload> {
  await ensureSimulationInitialized();

  if (simulationState.sessionKey === null) {
    return {
      sessionKey: null,
      sessionName: "Demo race",
      currentLap: 1,
      totalLaps: null,
      raceElapsedMs: null,
      raceDurationMs: null,
      isPlaying: false,
      playbackSpeed: 1,
    };
  }

  const data = await ensureSimulationSession(simulationState.sessionKey);
  const timing = syncSimulationClock(data);
  const totalLaps = data.laps.reduce((max, lap) => Math.max(max, lap.lapNumber), 0) || 1;
  simulationState.currentLap = clampLap(simulationState.currentLap, totalLaps);
  await saveSimulationState();

  return {
    sessionKey: data.session.sessionKey,
    sessionName: raceDisplayName(data.session).includes(String(data.session.year))
      ? raceDisplayName(data.session)
      : `${raceDisplayName(data.session)} ${data.session.year}`,
    currentLap: simulationState.currentLap,
    totalLaps,
    raceElapsedMs: simulationState.currentElapsedMs,
    raceDurationMs: timing.raceDurationMs,
    isPlaying: simulationState.isPlaying,
    playbackSpeed: simulationState.playbackSpeed,
  };
}

export async function setLiveSimulationState(input: {
  sessionKey?: number;
  lapNumber?: number;
  isPlaying?: boolean;
  playbackSpeed?: number;
}) {
  await ensureSimulationInitialized();
  const hasExplicitPosition = input.sessionKey !== undefined || input.lapNumber !== undefined;

  if (input.sessionKey !== undefined) {
    const data = await ensureSimulationSession(input.sessionKey);
    const totalLaps = data.laps.reduce((max, lap) => Math.max(max, lap.lapNumber), 0) || 1;
    const timing = timingFromSessionData(data);
    simulationState.sessionKey = input.sessionKey;
    simulationState.currentLap = clampLap(input.lapNumber ?? 1, totalLaps);
    simulationState.currentElapsedMs = elapsedMsForLap(timing.lapTimeline, simulationState.currentLap);
    simulationState.anchorElapsedMs = simulationState.currentElapsedMs;
    simulationState.resumedAtMs = null;
  }

  if (simulationState.sessionKey !== null && input.lapNumber !== undefined && input.sessionKey === undefined) {
    const data = await ensureSimulationSession(simulationState.sessionKey);
    const totalLaps = data.laps.reduce((max, lap) => Math.max(max, lap.lapNumber), 0) || 1;
    const timing = timingFromSessionData(data);
    simulationState.currentLap = clampLap(input.lapNumber, totalLaps);
    simulationState.currentElapsedMs = elapsedMsForLap(timing.lapTimeline, simulationState.currentLap);
    simulationState.anchorElapsedMs = simulationState.currentElapsedMs;
    simulationState.resumedAtMs = null;
  }

  if (input.isPlaying !== undefined) {
    if (simulationState.sessionKey !== null && !hasExplicitPosition) {
      const data = await ensureSimulationSession(simulationState.sessionKey);
      syncSimulationClock(data);
    }

    simulationState.isPlaying = input.isPlaying;
    if (input.isPlaying) {
      simulationState.anchorElapsedMs = simulationState.currentElapsedMs;
      simulationState.resumedAtMs = Date.now();
    } else {
      simulationState.anchorElapsedMs = simulationState.currentElapsedMs;
      simulationState.resumedAtMs = null;
    }
  }

  if (input.playbackSpeed !== undefined) {
    if (simulationState.sessionKey !== null && !hasExplicitPosition) {
      const data = await ensureSimulationSession(simulationState.sessionKey);
      syncSimulationClock(data);
    }
    simulationState.playbackSpeed = Math.max(1, Math.min(60, input.playbackSpeed));
    if (simulationState.isPlaying) {
      simulationState.anchorElapsedMs = simulationState.currentElapsedMs;
      simulationState.resumedAtMs = Date.now();
    }
  }

  await saveSimulationState();
  return getLiveSimulationState();
}

export async function stepLiveSimulation(direction: 1 | -1 = 1) {
  await ensureSimulationInitialized();

  if (simulationState.sessionKey === null) {
    return getLiveSimulationState();
  }

  const data = await ensureSimulationSession(simulationState.sessionKey);
  const timing = timingFromSessionData(data);
  const totalLaps = data.laps.reduce((max, lap) => Math.max(max, lap.lapNumber), 0) || 1;
  simulationState.currentLap = clampLap(simulationState.currentLap + direction, totalLaps);
  simulationState.currentElapsedMs = elapsedMsForLap(timing.lapTimeline, simulationState.currentLap);
  simulationState.anchorElapsedMs = simulationState.currentElapsedMs;
  simulationState.resumedAtMs = null;
  simulationState.isPlaying = false;

  await saveSimulationState();
  return getLiveSimulationState();
}

export async function tickLiveSimulation() {
  await ensureSimulationInitialized();

  if (simulationState.sessionKey === null || !simulationState.isPlaying) {
    return getLiveSimulationState();
  }

  const data = await ensureSimulationSession(simulationState.sessionKey);
  syncSimulationClock(data);

  await saveSimulationState();
  return getLiveSimulationState();
}

export async function getBridgeRaceMemory(): Promise<{ incidents: IncidentEvent[]; sourceNotes: RaceSourceNote[] }> {
  await ensureSimulationInitialized();

  if (simulationState.sessionKey === null) {
    return { incidents: [], sourceNotes: [] };
  }

  const data = await ensureSimulationSession(simulationState.sessionKey);
  const timing = syncSimulationClock(data);
  const totalLaps = data.laps.reduce((max, lap) => Math.max(max, lap.lapNumber), 0) || 1;
  const elapsedMs = clampElapsed(simulationState.currentElapsedMs, timing.raceDurationMs);
  const lap = clampLap(lapForElapsedMs(timing.lapTimeline, elapsedMs), totalLaps);
  const referenceDate = new Date(timing.raceStartMs + elapsedMs);

  const incidents = incidentsForRaceMemory({
    data,
    lap,
    referenceDate,
    hasPreciseElapsed: true,
  });

  const radioNotes = data.teamRadio
    .filter((clip) => clip.date.getTime() <= referenceDate.getTime())
    .map((clip) =>
      radioSourceNoteFromClip({
        clip,
        lapNumber: lapForElapsedMs(timing.lapTimeline, Math.max(0, clip.date.getTime() - timing.raceStartMs)),
      }),
    );

  await saveSimulationState();

  return {
    incidents,
    sourceNotes: sortRaceSourceNotes([...incidents.map(incidentToSourceNote), ...radioNotes]),
  };
}

export async function getBridgeSnapshot(): Promise<F1DashBridgeSnapshot> {
  await ensureSimulationInitialized();

  if (simulationState.sessionKey === null) {
    return makeDemoSnapshot();
  }

  const data = await ensureSimulationSession(simulationState.sessionKey);
  const timing = syncSimulationClock(data);
  await saveSimulationState();
  return buildSnapshotForLap(data, simulationState.currentLap, clampElapsed(simulationState.currentElapsedMs, timing.raceDurationMs));
}
