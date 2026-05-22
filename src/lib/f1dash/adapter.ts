import { env } from "@/lib/env";
import type { LiveRaceFeedAdapter, LiveSnapshot } from "@/lib/feeds/types";
import { buildLiveFocusOptions, detectAssistantMoments } from "@/lib/live/engine";
import { incidentToSourceNote } from "@/lib/live/source-notes";
import { enrichStrategyProjections } from "@/lib/live/projections";
import type { LiveDriverState, LiveFeedHealth, LiveSessionState, LiveTrackState } from "@/lib/types";
import { getBridgeSnapshot } from "@/lib/f1dash/bridge";
import { getLiveSourceSnapshot } from "@/lib/f1dash/live-source";
import { getLiveSetupState } from "@/lib/f1dash/setup";
import { upsertTeamRadioClips, type TeamRadioClipInput } from "@/lib/team-radio-ingestion";

import type { F1DashBridgeSnapshot } from "./types";

const liveRadioPersistMs = new Map<string, number>();

function nowIso() {
  return new Date().toISOString();
}

function buildDemoDrivers(): LiveDriverState[] {
  return [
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
    },
    {
      driverNumber: 4,
      fullName: "Lando Norris",
      nameAcronym: "NOR",
      teamName: "McLaren",
      teamColour: "#FF8000",
      position: 3,
      compound: "MEDIUM",
      tyreAge: 16,
      gapToLeaderSeconds: 3.2,
      gapToAheadSeconds: 1.8,
      lastLapTime: 95.444,
      bestLapTime: 95.102,
      pitStops: 1,
      recentDelta: 0.51,
    },
    {
      driverNumber: 1,
      fullName: "Max Verstappen",
      nameAcronym: "VER",
      teamName: "Red Bull",
      teamColour: "#3671C6",
      position: 4,
      compound: "HARD",
      tyreAge: 13,
      gapToLeaderSeconds: 5.5,
      gapToAheadSeconds: 2.3,
      lastLapTime: 95.872,
      bestLapTime: 95.109,
      pitStops: 1,
      recentDelta: 0.34,
    },
  ];
}

function buildDemoSnapshot(): LiveSnapshot {
  const session: LiveSessionState = {
    provider: "f1-dash demo",
    health: "demo",
    connectionMessage: "No self-hosted f1-dash services detected. Showing demo live state.",
    sessionName: "Bahrain Grand Prix",
    sessionType: "Race",
    countryName: "Bahrain",
    circuitShortName: "Sakhir",
    year: new Date().getUTCFullYear(),
    phase: "Green flag running",
    currentLap: 37,
    totalLaps: 57,
    trackStatus: "GREEN",
    lastUpdated: nowIso(),
  };

  const track: LiveTrackState = {
    safetyCar: false,
    virtualSafetyCar: false,
    yellowFlag: false,
    redFlag: false,
    rainfall: 0,
    trackTemperature: 34.6,
  };

  const drivers = buildDemoDrivers();
  const moments = detectAssistantMoments({ session, track, drivers });

  return {
    session,
    track,
    drivers,
    focusOptions: buildLiveFocusOptions(drivers),
    moments,
    incidents: [],
    sourceNotes: [],
  };
}

async function fetchJson<T>(baseUrl: string, path: string): Promise<T> {
  const url = new URL(path, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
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
      throw new Error(`f1-dash request failed: ${response.status} ${response.statusText}`);
    }

    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("f1-dash request timed out.");
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function mapHealth(connected: boolean, stale: boolean): LiveFeedHealth {
  if (!connected) {
    return "disconnected";
  }

  return stale ? "degraded" : "live";
}

function normalizeSnapshot(snapshot: F1DashBridgeSnapshot): LiveSnapshot {
  const stale = Date.now() - new Date(snapshot.session.timestamp).getTime() > 30_000;

  const session: LiveSessionState = {
    provider: "self-hosted f1-dash",
    health: mapHealth(true, stale),
    connectionMessage: stale ? "Live feed is connected but lagging behind." : "Connected to self-hosted f1-dash live services.",
    sessionKey: snapshot.session.sessionKey ?? null,
    meetingKey: snapshot.session.meetingKey ?? null,
    sessionName: snapshot.session.sessionName,
    sessionType: snapshot.session.sessionType,
    countryName: snapshot.session.countryName,
    circuitShortName: snapshot.session.circuitShortName,
    year: snapshot.session.year ?? null,
    phase: snapshot.session.phase,
    currentLap: snapshot.session.currentLap,
    totalLaps: snapshot.session.totalLaps,
    trackStatus: snapshot.session.trackStatus,
    lastUpdated: snapshot.session.timestamp,
  };

  const track: LiveTrackState = { ...snapshot.track };
  const drivers = enrichStrategyProjections({
    session,
    track,
    drivers: snapshot.drivers.map((driver) => ({ ...driver })),
  });
  const moments = detectAssistantMoments({
    session,
    track,
    drivers,
    incidents: snapshot.incidents ?? [],
  });

  return {
    session,
    track,
    drivers,
    focusOptions: buildLiveFocusOptions(drivers),
    moments,
    incidents: snapshot.incidents ?? [],
    sourceNotes: snapshot.sourceNotes ?? (snapshot.incidents ?? []).map(incidentToSourceNote),
  };
}

function radioClipsFromSnapshot(snapshot: F1DashBridgeSnapshot): TeamRadioClipInput[] {
  const sessionKey = snapshot.session.sessionKey;
  if (!sessionKey) return [];
  const meetingKey = snapshot.session.meetingKey ?? 0;
  const clips: TeamRadioClipInput[] = [];
  const pushClip = (input: {
    driverNumbers: number[];
    timestamp: string;
    recordingUrl?: string | null;
    transcriptStatus?: string | null;
    transcriptText?: string | null;
    transcriptSummary?: string | null;
  }) => {
    const driverNumber = input.driverNumbers[0];
    if (!driverNumber || !input.recordingUrl) return;

    clips.push({
      sessionKey,
      meetingKey,
      driverNumber,
      date: input.timestamp,
      recordingUrl: input.recordingUrl,
      transcriptStatus: input.transcriptStatus ?? "pending",
      transcriptText: input.transcriptText,
      transcriptSummary: input.transcriptSummary,
    });
  };

  for (const incident of snapshot.incidents ?? []) {
    if (incident.kind !== "radio" && incident.source !== "team_radio") continue;
    pushClip({
      driverNumbers: incident.driverNumbers,
      timestamp: incident.timestamp,
      recordingUrl: incident.recordingUrl,
      transcriptStatus: incident.transcriptStatus,
      transcriptText: incident.transcriptText,
      transcriptSummary: incident.transcriptText ? incident.summary : null,
    });
  }

  for (const note of snapshot.sourceNotes ?? []) {
    if (note.kind !== "team_radio" && note.category !== "radio") continue;
    pushClip({
      driverNumbers: note.driverNumbers,
      timestamp: note.timestamp,
      recordingUrl: note.recordingUrl,
      transcriptStatus: note.transcriptStatus,
      transcriptText: note.transcriptText,
      transcriptSummary: note.transcriptText ? note.summary : null,
    });
  }

  return clips;
}

async function persistLiveTeamRadio(snapshot: F1DashBridgeSnapshot) {
  const now = Date.now();
  const clips = radioClipsFromSnapshot(snapshot).filter((clip) => {
    const key = `${clip.sessionKey}:${clip.driverNumber}:${clip.date}:${clip.recordingUrl}`;
    const last = liveRadioPersistMs.get(key) ?? 0;
    if (now - last < 30_000) return false;
    liveRadioPersistMs.set(key, now);
    return true;
  });

  if (clips.length === 0) return;

  try {
    await upsertTeamRadioClips(clips);
  } catch (error) {
    console.warn("[pitwall][radio] live team radio persistence failed.", error);
  }
}

export class F1DashLiveAdapter implements LiveRaceFeedAdapter {
  async getSnapshot(): Promise<LiveSnapshot> {
    if (!env.f1DashApiUrl) {
      try {
        const liveSourceSnapshot = await getLiveSourceSnapshot();
        if (liveSourceSnapshot) {
          await persistLiveTeamRadio(liveSourceSnapshot);
          const snapshot = normalizeSnapshot(liveSourceSnapshot);
          return {
            ...snapshot,
            session: {
              ...snapshot.session,
              provider: "f1-dash live source",
              connectionMessage: env.f1DashLiveUrl
                ? "Connected directly to the configured f1-dash live source."
                : "Connected to the local Pitwall live ingest endpoint.",
            },
          };
        }
      } catch (error) {
        if (env.f1DashLiveUrl) {
          const fallback = normalizeSnapshot(await getBridgeSnapshot());
          const message = error instanceof Error ? error.message : "Failed to read the configured f1-dash live source.";

          return {
            ...fallback,
            session: {
              ...fallback.session,
              provider: "f1-dash live source pending; local bridge fallback",
              health: "degraded",
              connectionMessage: `${message} Using the local replay-backed bridge until the live source sends usable data.`,
            },
          };
        }
      }

      const snapshot = normalizeSnapshot(await getBridgeSnapshot());
      const setup = getLiveSetupState();

      return {
        ...snapshot,
        session: {
          ...snapshot.session,
          provider: setup.mode === "socket_only" ? "f1-dash socket pending bridge" : "pitwall local bridge",
          health: setup.mode === "socket_only" ? "degraded" : snapshot.session.health,
          connectionMessage: setup.summary,
        },
      };
    }

    try {
      const snapshot = await fetchJson<F1DashBridgeSnapshot>(env.f1DashApiUrl, "pitwall/live");
      await persistLiveTeamRadio(snapshot);
      return normalizeSnapshot(snapshot);
    } catch (error) {
      const demo = buildDemoSnapshot();
      const message = error instanceof Error ? error.message : "Failed to reach self-hosted f1-dash services.";

      return {
        ...demo,
        session: {
          ...demo.session,
          provider: "f1-dash fallback",
          health: "degraded",
          connectionMessage: `${message} Showing demo live state until the live backend is reachable.`,
        },
      };
    }
  }
}
