import { env } from "@/lib/env";
import type { IncidentEvent, IncidentKind, IncidentSource, IncidentStatus, RaceSourceNote } from "@/lib/types";
import type { F1DashBridgeDriver, F1DashBridgeSnapshot } from "@/lib/f1dash/types";

type UnknownRecord = Record<string, unknown>;

let socket: WebSocket | null = null;
let cachedSnapshot: { value: F1DashBridgeSnapshot; receivedAt: number } | null = null;
let connecting = false;
let reconnectAt = 0;
const localSnapshotTtlMs = 30_000;

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function pickRecord(value: unknown, keys: string[]) {
  if (!isRecord(value)) return null;
  for (const key of keys) {
    const item = value[key];
    if (isRecord(item)) return item;
  }
  return null;
}

function pickArray(value: unknown, keys: string[]) {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return [];
  for (const key of keys) {
    const item = value[key];
    if (Array.isArray(item)) return item;
    if (isRecord(item)) return Object.values(item);
  }
  return [];
}

function stringValue(value: unknown, fallback = "") {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number") return String(value);
  return fallback;
}

function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/^[+]/, ""));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function boolValue(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return /true|1|yes|active/i.test(value);
  return false;
}

function arrayNumbers(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map(numberValue).filter((item): item is number => item !== null);
}

function incidentKind(value: unknown): IncidentKind {
  const normalized = stringValue(value, "incident").toLowerCase().replaceAll("-", "_");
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
  return known.includes(normalized as IncidentKind) ? normalized as IncidentKind : "position_loss";
}

function incidentStatus(value: unknown): IncidentStatus {
  const normalized = stringValue(value, "confirmed").toLowerCase().replaceAll("-", "_");
  if (normalized === "confirmed" || normalized === "probable" || normalized === "unconfirmed" || normalized === "resolved") {
    return normalized;
  }
  return "confirmed";
}

function incidentSource(value: unknown): IncidentSource {
  const normalized = stringValue(value, "timing").toLowerCase().replaceAll("-", "_");
  if (
    normalized === "race_control" ||
    normalized === "fia_document" ||
    normalized === "team_radio" ||
    normalized === "telemetry" ||
    normalized === "timing" ||
    normalized === "replay_annotation"
  ) {
    return normalized;
  }
  return "timing";
}

function transcriptStatus(value: unknown) {
  const normalized = stringValue(value).toLowerCase().replaceAll("-", "_");
  if (normalized === "none" || normalized === "pending" || normalized === "ready" || normalized === "failed") {
    return normalized as IncidentEvent["transcriptStatus"];
  }
  return null;
}

function incidentFromUnknown(value: unknown): IncidentEvent | null {
  if (!isRecord(value)) return null;
  const headline = stringValue(value.headline ?? value.title ?? value.message);
  const summary = stringValue(value.summary ?? value.description ?? value.message);
  if (!headline || !summary) return null;
  const kind = incidentKind(value.kind ?? value.type);
  const source = incidentSource(value.source ?? (kind === "radio" ? "team_radio" : undefined));
  const recordingUrl = stringValue(value.recordingUrl ?? value.recording_url ?? value.url, "") || null;
  const status = transcriptStatus(value.transcriptStatus ?? value.transcript_status);
  const isRadio = kind === "radio" || source === "team_radio" || Boolean(recordingUrl);

  return {
    id: stringValue(value.id ?? value.eventId ?? value.event_id, `live-incident-${headline}-${value.date ?? value.timestamp}`),
    lapNumber: numberValue(value.lapNumber ?? value.lap_number ?? value.lap),
    timestamp: stringValue(value.timestamp ?? value.date ?? value.time, new Date().toISOString()),
    driverNumbers: arrayNumbers(value.driverNumbers ?? value.driver_numbers ?? value.drivers),
    kind: isRadio ? "radio" : kind,
    status: incidentStatus(value.status),
    source: isRadio ? "team_radio" : source,
    confidence: numberValue(value.confidence) ?? 0.72,
    headline,
    summary,
    cause: stringValue(value.cause ?? value.reason, "") || null,
    recordingUrl,
    transcriptStatus: isRadio ? status ?? "pending" : undefined,
    transcriptText: stringValue(value.transcriptText ?? value.transcript_text, "") || null,
  };
}

function sourceNoteFromUnknown(value: unknown): RaceSourceNote | null {
  if (!isRecord(value)) return null;
  const headline = stringValue(value.headline ?? value.title);
  const summary = stringValue(value.summary ?? value.description ?? value.headline ?? value.title);
  const rawKind = stringValue(value.kind ?? value.source, "timing").toLowerCase().replaceAll("-", "_");
  const kind = rawKind === "team_radio" || rawKind === "radio" ? "team_radio" : rawKind;
  const rawCategory = stringValue(value.category, kind === "team_radio" ? "radio" : "timing").toLowerCase().replaceAll("-", "_");
  const category = kind === "team_radio" || rawCategory === "radio" ? "radio" : rawCategory;
  const recordingUrl = stringValue(value.recordingUrl ?? value.recording_url ?? value.url, "") || null;
  const status = transcriptStatus(value.transcriptStatus ?? value.transcript_status);
  if (!headline || !summary) return null;
  return {
    id: stringValue(value.id, `live-note-${headline}-${value.date ?? value.timestamp}`),
    kind: kind as RaceSourceNote["kind"],
    category: category as RaceSourceNote["category"],
    status: incidentStatus(value.status),
    lapNumber: numberValue(value.lapNumber ?? value.lap_number ?? value.lap),
    timestamp: stringValue(value.timestamp ?? value.date, new Date().toISOString()),
    driverNumbers: arrayNumbers(value.driverNumbers ?? value.driver_numbers ?? value.drivers),
    headline,
    summary,
    confidence: numberValue(value.confidence) ?? 0.72,
    sourceLabel: stringValue(value.sourceLabel ?? value.source_label, kind === "team_radio" ? "Team radio" : "Timing"),
    transcriptStatus: kind === "team_radio" ? status ?? "pending" : status ?? undefined,
    transcriptText: stringValue(value.transcriptText ?? value.transcript_text, "") || null,
    recordingUrl,
  };
}

function pitStopHistoryFromUnknown(value: unknown): F1DashBridgeDriver["pitStopHistory"] {
  const rawStops = Array.isArray(value) ? value : [];

  const stops = rawStops
    .map((stop) => {
      if (!isRecord(stop)) {
        return null;
      }

      const lapNumber = numberValue(
        stop.lapNumber ?? stop.lap_number ?? stop.lap ?? stop.pitLap ?? stop.pit_lap,
      );

      if (lapNumber === null) {
        return null;
      }

      return {
        lapNumber,
        pitDuration: numberValue(stop.pitDuration ?? stop.pit_duration),
        stopDuration: numberValue(stop.stopDuration ?? stop.stop_duration),
        laneDuration: numberValue(stop.laneDuration ?? stop.lane_duration),
      };
    })
    .filter((stop): stop is NonNullable<typeof stop> => stop !== null);

  return stops.length ? stops : undefined;
}

function driverFromUnknown(value: unknown): F1DashBridgeDriver | null {
  if (!isRecord(value)) return null;
  const driverNumber = numberValue(value.driverNumber ?? value.driver_number ?? value.racingNumber ?? value.number);
  if (driverNumber === null) return null;
  const firstName = stringValue(value.firstName ?? value.first_name);
  const lastName = stringValue(value.lastName ?? value.last_name);
  const acronym = stringValue(value.nameAcronym ?? value.name_acronym ?? value.tla ?? value.acronym, `#${driverNumber}`).toUpperCase();
  const fullName = stringValue(value.fullName ?? value.full_name ?? value.broadcastName ?? value.broadcast_name, `${firstName} ${lastName}`.trim() || acronym);

  return {
    driverNumber,
    fullName,
    nameAcronym: acronym,
    teamName: stringValue(value.teamName ?? value.team_name ?? value.team, "Unknown team"),
    teamColour: stringValue(value.teamColour ?? value.team_colour ?? value.teamColor, "") || null,
    position: numberValue(value.position ?? value.pos),
    startingPosition: numberValue(value.startingPosition ?? value.starting_position ?? value.gridPosition ?? value.grid_position),
    compound: stringValue(value.compound ?? value.tyreCompound ?? value.tireCompound, "") || null,
    tyreAge: numberValue(value.tyreAge ?? value.tireAge ?? value.tyre_age ?? value.stintAge),
    gapToLeaderSeconds: numberValue(value.gapToLeaderSeconds ?? value.gap_to_leader ?? value.gapToLeader),
    gapToAheadSeconds: numberValue(value.gapToAheadSeconds ?? value.interval ?? value.gapToAhead),
    lastLapTime: numberValue(value.lastLapTime ?? value.last_lap_time ?? value.lastLap),
    bestLapTime: numberValue(value.bestLapTime ?? value.best_lap_time ?? value.bestLap),
    pitStops: numberValue(value.pitStops ?? value.pit_stops ?? value.stops) ?? 0,
    pitStopHistory: pitStopHistoryFromUnknown(
      value.pitStopHistory ?? value.pit_stop_history ?? value.pitStopsHistory ?? value.pit_stops_history,
    ),
    recentDelta: numberValue(value.recentDelta ?? value.recent_delta ?? value.delta),
  };
}

function normalizeLivePayload(payload: unknown): F1DashBridgeSnapshot | null {
  const root = pickRecord(payload, ["snapshot", "race", "data"]) ?? (isRecord(payload) ? payload : null);
  if (!root) return null;
  const sessionSource = pickRecord(root, ["session", "sessionInfo", "raceSession"]) ?? root;
  const trackSource = pickRecord(root, ["track", "trackStatus", "weather"]) ?? {};
  const drivers = pickArray(root, ["drivers", "timing", "classification", "cars"])
    .map(driverFromUnknown)
    .filter((driver): driver is F1DashBridgeDriver => Boolean(driver))
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));

  if (drivers.length === 0) return null;
  const incidents = pickArray(root, ["incidents", "incidentFeed", "raceControl", "race_control"])
    .map(incidentFromUnknown)
    .filter((incident): incident is IncidentEvent => Boolean(incident));
  const sourceNotes = pickArray(root, ["sourceNotes", "source_notes", "raceNotes", "notes"])
    .map(sourceNoteFromUnknown)
    .filter((note): note is RaceSourceNote => Boolean(note));

  const trackStatus = stringValue(
    sessionSource.trackStatus ?? sessionSource.track_status ?? trackSource.status ?? trackSource.flag,
    "GREEN",
  ).toUpperCase();

  return {
    session: {
      sessionKey: numberValue(sessionSource.sessionKey ?? sessionSource.session_key),
      meetingKey: numberValue(sessionSource.meetingKey ?? sessionSource.meeting_key),
      sessionName: stringValue(sessionSource.sessionName ?? sessionSource.session_name ?? sessionSource.name, "Live Grand Prix"),
      sessionType: stringValue(sessionSource.sessionType ?? sessionSource.session_type ?? sessionSource.type, "Race"),
      countryName: stringValue(sessionSource.countryName ?? sessionSource.country_name ?? sessionSource.country, "Live"),
      circuitShortName: stringValue(sessionSource.circuitShortName ?? sessionSource.circuit_short_name ?? sessionSource.circuit, "Circuit"),
      year: numberValue(sessionSource.year ?? sessionSource.season),
      phase: stringValue(sessionSource.phase ?? sessionSource.status, trackStatus === "GREEN" ? "Green flag running" : trackStatus),
      currentLap: numberValue(sessionSource.currentLap ?? sessionSource.current_lap ?? sessionSource.lap),
      totalLaps: numberValue(sessionSource.totalLaps ?? sessionSource.total_laps ?? sessionSource.laps),
      trackStatus,
      timestamp: stringValue(sessionSource.timestamp ?? sessionSource.lastUpdated ?? sessionSource.date, new Date().toISOString()),
    },
    track: {
      safetyCar: trackStatus === "SC" || boolValue(trackSource.safetyCar ?? trackSource.safety_car),
      virtualSafetyCar: trackStatus === "VSC" || boolValue(trackSource.virtualSafetyCar ?? trackSource.virtual_safety_car),
      yellowFlag: trackStatus.includes("YELLOW") || boolValue(trackSource.yellowFlag ?? trackSource.yellow_flag),
      redFlag: trackStatus.includes("RED") || boolValue(trackSource.redFlag ?? trackSource.red_flag),
      rainfall: numberValue(trackSource.rainfall ?? root.rainfall),
      trackTemperature: numberValue(trackSource.trackTemperature ?? trackSource.track_temperature ?? root.trackTemperature),
    },
    drivers,
    incidents: incidents.length > 0 ? incidents : undefined,
    sourceNotes: sourceNotes.length > 0 ? sourceNotes : undefined,
  };
}

async function fetchHttpSnapshot(url: string) {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    Number.isFinite(env.f1DashTimeoutMs) ? env.f1DashTimeoutMs : 5_000,
  );

  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (env.f1DashLiveToken) {
      headers.Authorization = `Bearer ${env.f1DashLiveToken}`;
    }

    const response = await fetch(url, {
      headers,
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`f1-dash live source failed: ${response.status} ${response.statusText}`);
    }
    const snapshot = normalizeLivePayload(await response.json());
    if (!snapshot) {
      throw new Error("f1-dash live source did not include recognizable driver timing data.");
    }
    return snapshot;
  } finally {
    clearTimeout(timeout);
  }
}

function connectWebSocket(url: string) {
  if (connecting || (socket && socket.readyState <= WebSocket.OPEN) || Date.now() < reconnectAt) return;
  connecting = true;
  socket = new WebSocket(url);

  socket.addEventListener("message", (event) => {
    try {
      const snapshot = normalizeLivePayload(JSON.parse(String(event.data)));
      if (snapshot) {
        cachedSnapshot = { value: snapshot, receivedAt: Date.now() };
      }
    } catch {
      // Ignore malformed live frames; the next valid frame refreshes the cache.
    }
  });
  socket.addEventListener("open", () => {
    connecting = false;
  });
  socket.addEventListener("close", () => {
    connecting = false;
    socket = null;
    reconnectAt = Date.now() + 3_000;
  });
  socket.addEventListener("error", () => {
    connecting = false;
    reconnectAt = Date.now() + 3_000;
  });
}

export async function getLiveSourceSnapshot() {
  if (!env.f1DashLiveUrl) {
    return getCachedLiveSourceSnapshot();
  }

  if (/^https?:\/\//i.test(env.f1DashLiveUrl)) {
    return fetchHttpSnapshot(env.f1DashLiveUrl);
  }

  if (/^wss?:\/\//i.test(env.f1DashLiveUrl)) {
    connectWebSocket(env.f1DashLiveUrl);
    if (cachedSnapshot && Date.now() - cachedSnapshot.receivedAt < 30_000) {
      return cachedSnapshot.value;
    }
    throw new Error("Waiting for the f1-dash live socket to deliver its first usable timing frame.");
  }

  throw new Error("F1_DASH_LIVE_URL must be an http(s) snapshot endpoint or ws(s) JSON stream.");
}

export function ingestLiveSourceSnapshot(payload: unknown) {
  const snapshot = normalizeLivePayload(payload);
  if (!snapshot) {
    throw new Error("Live source payload did not include recognizable driver timing data.");
  }

  cachedSnapshot = { value: snapshot, receivedAt: Date.now() };
  return snapshot;
}

export function getCachedLiveSourceSnapshot() {
  if (cachedSnapshot && Date.now() - cachedSnapshot.receivedAt < localSnapshotTtlMs) {
    return cachedSnapshot.value;
  }

  return null;
}

export function getLiveSourceStatus() {
  return {
    configuredUrl: Boolean(env.f1DashLiveUrl),
    hasCachedSnapshot: Boolean(getCachedLiveSourceSnapshot()),
    receivedAt: cachedSnapshot?.receivedAt ?? null,
    ageMs: cachedSnapshot ? Date.now() - cachedSnapshot.receivedAt : null,
    ttlMs: localSnapshotTtlMs,
  };
}

export const liveSourceInternals = {
  normalizeLivePayload,
};
