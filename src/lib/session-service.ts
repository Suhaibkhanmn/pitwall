import { prisma } from "@/lib/db";
import type { SessionBundle } from "@/lib/feeds/types";
import { rewriteExplanationWithGemini } from "@/lib/gemini";
import { OpenF1HistoricalAdapter } from "@/lib/openf1/adapter";
import { buildTemplateExplanation, scoreExplanationFactors, summarizeFocusLabel } from "@/lib/strategy/engine";
import { openF1TeamRadioClip, upsertTeamRadioClips } from "@/lib/team-radio-ingestion";
import { deriveTeamRadioTimelineEvents, deriveTimelineEvents } from "@/lib/timeline";
import type {
  ExplanationResponse,
  FocusContext,
  ReplayableSession,
  SessionContextPayload,
  SessionLoadResult,
  TimelineEvent,
} from "@/lib/types";
import { chunkArray, parseNumericGap } from "@/lib/utils";

const adapter = new OpenF1HistoricalAdapter();
const sessionLoadLocks = new Map<number, Promise<SessionLoadResult>>();
const teamRadioBackfillCooldownUntil = new Map<number, number>();

function toUserFacingLoadError(error: unknown) {
  if (error instanceof Error && error.message.includes("404")) {
    return new Error("Replay data is not available for this session yet.");
  }

  return error instanceof Error ? error : new Error("Failed to load session data.");
}

function serializeTimelineEvent(event: {
  eventId: string;
  sessionKey: number;
  kind: string;
  sortKey: number;
  date: Date;
  lapNumber: number | null;
  driverNumber: number | null;
  teamName: string | null;
  title: string;
  summary: string;
  compoundFrom: string | null;
  compoundTo: string | null;
  payload: string | null;
}): TimelineEvent {
  return {
    eventId: event.eventId,
    sessionKey: event.sessionKey,
    kind: event.kind as TimelineEvent["kind"],
    sortKey: event.sortKey,
    date: event.date.toISOString(),
    lapNumber: event.lapNumber,
    driverNumber: event.driverNumber,
    teamName: event.teamName,
    title: event.title,
    summary: event.summary,
    compoundFrom: event.compoundFrom,
    compoundTo: event.compoundTo,
    payload: event.payload ? (JSON.parse(event.payload) as Record<string, unknown>) : null,
  };
}

async function createManyInChunks<T extends object>(rows: T[], insert: (chunk: T[]) => Promise<unknown>) {
  for (const chunk of chunkArray(rows)) {
    await insert(chunk);
  }
}

function dbSessionToOpenF1Session(session: {
  sessionKey: number;
  meetingKey: number;
  sessionName: string;
  sessionType: string;
  dateStart: Date;
  dateEnd: Date | null;
  circuitKey: number | null;
  circuitShortName: string;
  countryKey: number | null;
  countryCode: string | null;
  countryName: string;
  location: string;
  gmtOffset: string | null;
  year: number;
}) {
  return {
    session_key: session.sessionKey,
    meeting_key: session.meetingKey,
    session_name: session.sessionName,
    session_type: session.sessionType,
    date_start: session.dateStart.toISOString(),
    date_end: session.dateEnd?.toISOString() ?? null,
    circuit_key: session.circuitKey ?? 0,
    circuit_short_name: session.circuitShortName,
    country_key: session.countryKey ?? 0,
    country_code: session.countryCode ?? "",
    country_name: session.countryName,
    location: session.location,
    gmt_offset: session.gmtOffset,
    year: session.year,
  };
}

async function rebuildTeamRadioTimeline(sessionKey: number) {
  const [session, drivers, laps, teamRadio] = await Promise.all([
    prisma.session.findUnique({ where: { sessionKey } }),
    prisma.driver.findMany({ where: { sessionKey }, orderBy: { driverNumber: "asc" } }),
    prisma.lap.findMany({ where: { sessionKey }, orderBy: [{ driverNumber: "asc" }, { lapNumber: "asc" }] }),
    prisma.teamRadio.findMany({ where: { sessionKey }, orderBy: [{ driverNumber: "asc" }, { date: "asc" }] }),
  ]);

  if (!session || teamRadio.length === 0) {
    return 0;
  }

  const events = deriveTeamRadioTimelineEvents({
    session: dbSessionToOpenF1Session(session),
    drivers: drivers.map((driver) => ({
      session_key: driver.sessionKey,
      driver_number: driver.driverNumber,
      meeting_key: driver.meetingKey,
      broadcast_name: driver.broadcastName,
      full_name: driver.fullName,
      name_acronym: driver.nameAcronym ?? `#${driver.driverNumber}`,
      team_name: driver.teamName,
      team_colour: driver.teamColour,
      first_name: driver.firstName,
      last_name: driver.lastName,
      headshot_url: driver.headshotUrl,
      country_code: driver.countryCode,
    })),
    laps: laps.map((lap) => ({
      session_key: lap.sessionKey,
      driver_number: lap.driverNumber,
      lap_number: lap.lapNumber,
      date_start: lap.dateStart?.toISOString() ?? null,
      lap_duration: lap.lapDuration,
      duration_sector_1: lap.durationSector1,
      duration_sector_2: lap.durationSector2,
      duration_sector_3: lap.durationSector3,
      is_pit_out_lap: lap.isPitOutLap,
      i1_speed: lap.i1Speed,
      i2_speed: lap.i2Speed,
      st_speed: lap.stSpeed,
    })),
    teamRadio: teamRadio.map((radio) => ({
      session_key: radio.sessionKey,
      driver_number: radio.driverNumber,
      meeting_key: radio.meetingKey,
      date: radio.date.toISOString(),
      recording_url: radio.recordingUrl,
      transcript_status: radio.transcriptStatus,
      transcript_text: radio.transcriptText,
      transcript_summary: radio.transcriptSummary,
    })),
  });

  await prisma.$transaction(async (tx) => {
    await tx.timelineEvent.deleteMany({ where: { sessionKey, kind: "radio" } });
    await createManyInChunks(events, (chunk) =>
      tx.timelineEvent.createMany({
        data: chunk.map((event) => ({
          eventId: event.eventId,
          sessionKey: event.sessionKey,
          kind: event.kind,
          sortKey: event.sortKey,
          date: new Date(event.date),
          lapNumber: event.lapNumber,
          driverNumber: event.driverNumber,
          teamName: event.teamName,
          title: event.title,
          summary: event.summary,
          compoundFrom: event.compoundFrom,
          compoundTo: event.compoundTo,
          payload: event.payload ? JSON.stringify(event.payload) : null,
        })),
      }),
    );
  });

  return events.length;
}

async function ensureCachedTeamRadio(sessionKey: number, counts: { teamRadio: number; timelineRadio: number }) {
  const fixedStatuses = await prisma.teamRadio.updateMany({
    where: { sessionKey, transcriptStatus: null },
    data: { transcriptStatus: "pending" },
  });

  const teamRadio = counts.teamRadio;
  let timelineRadio = counts.timelineRadio;

  if (teamRadio === 0) {
    const now = Date.now();
    const cooldownUntil = teamRadioBackfillCooldownUntil.get(sessionKey) ?? 0;
    if (cooldownUntil > now) {
      return {
        teamRadio,
        timelineRadio,
        fixedTeamRadioStatuses: fixedStatuses.count,
      };
    }

    teamRadioBackfillCooldownUntil.set(sessionKey, now + 30 * 60_000);
    void (async () => {
      try {
        const remoteTeamRadio = await adapter.loadTeamRadio(sessionKey);
        if (remoteTeamRadio.length > 0) {
          await upsertTeamRadioClips(remoteTeamRadio.map(openF1TeamRadioClip));
          await rebuildTeamRadioTimeline(sessionKey);
        }
        teamRadioBackfillCooldownUntil.delete(sessionKey);
      } catch (error) {
        console.warn("[pitwall][radio] cached replay team radio backfill failed.", error);
      }
    })();
  } else if (timelineRadio === 0 || fixedStatuses.count > 0) {
    timelineRadio = await rebuildTeamRadioTimeline(sessionKey);
  }

  return {
    teamRadio,
    timelineRadio,
    fixedTeamRadioStatuses: fixedStatuses.count,
  };
}

async function replaceSessionData(bundle: SessionBundle): Promise<SessionLoadResult> {
  const sessionKey = bundle.session.session_key;
  const timelineEvents = deriveTimelineEvents(bundle);

  await prisma.$transaction(async (tx) => {
    await tx.explanation.deleteMany({ where: { sessionKey } });
    await tx.timelineEvent.deleteMany({ where: { sessionKey } });
    await tx.teamRadio.deleteMany({ where: { sessionKey } });
    await tx.raceControlMessage.deleteMany({ where: { sessionKey } });
    await tx.weatherSample.deleteMany({ where: { sessionKey } });
    await tx.intervalSample.deleteMany({ where: { sessionKey } });
    await tx.startingGrid.deleteMany({ where: { sessionKey } });
    await tx.positionSample.deleteMany({ where: { sessionKey } });
    await tx.pitStop.deleteMany({ where: { sessionKey } });
    await tx.stint.deleteMany({ where: { sessionKey } });
    await tx.lap.deleteMany({ where: { sessionKey } });
    await tx.driver.deleteMany({ where: { sessionKey } });
    await tx.session.deleteMany({ where: { sessionKey } });

    await tx.session.create({
      data: {
        sessionKey,
        sessionType: bundle.session.session_type,
        sessionName: bundle.session.session_name,
        dateStart: new Date(bundle.session.date_start),
        dateEnd: bundle.session.date_end ? new Date(bundle.session.date_end) : null,
        meetingKey: bundle.session.meeting_key,
        circuitKey: bundle.session.circuit_key,
        circuitShortName: bundle.session.circuit_short_name,
        countryKey: bundle.session.country_key,
        countryCode: bundle.session.country_code,
        countryName: bundle.session.country_name,
        location: bundle.session.location,
        gmtOffset: bundle.session.gmt_offset,
        year: bundle.session.year,
      },
    });

    await createManyInChunks(bundle.drivers, (chunk) =>
      tx.driver.createMany({
        data: chunk.map((driver) => ({
          sessionKey: driver.session_key,
          driverNumber: driver.driver_number,
          meetingKey: driver.meeting_key,
          broadcastName: driver.broadcast_name,
          fullName: driver.full_name,
          nameAcronym: driver.name_acronym,
          teamName: driver.team_name,
          teamColour: driver.team_colour,
          firstName: driver.first_name,
          lastName: driver.last_name,
          headshotUrl: driver.headshot_url,
          countryCode: driver.country_code,
        })),
      }),
    );

    await createManyInChunks(bundle.laps, (chunk) =>
      tx.lap.createMany({
        data: chunk.map((lap) => ({
          sessionKey: lap.session_key,
          driverNumber: lap.driver_number,
          lapNumber: lap.lap_number,
          dateStart: lap.date_start ? new Date(lap.date_start) : null,
          lapDuration: lap.lap_duration,
          durationSector1: lap.duration_sector_1,
          durationSector2: lap.duration_sector_2,
          durationSector3: lap.duration_sector_3,
          isPitOutLap: lap.is_pit_out_lap,
          i1Speed: lap.i1_speed,
          i2Speed: lap.i2_speed,
          stSpeed: lap.st_speed,
        })),
      }),
    );

    await createManyInChunks(bundle.stints, (chunk) =>
      tx.stint.createMany({
        data: chunk.map((stint) => ({
          sessionKey: stint.session_key,
          driverNumber: stint.driver_number,
          stintNumber: stint.stint_number,
          meetingKey: stint.meeting_key,
          lapStart: stint.lap_start,
          lapEnd: stint.lap_end,
          compound: stint.compound,
          tyreAgeAtStart: stint.tyre_age_at_start,
        })),
      }),
    );

    await createManyInChunks(bundle.pitStops, (chunk) =>
      tx.pitStop.createMany({
        data: chunk.map((pit) => ({
          id: `pit-${pit.session_key}-${pit.driver_number}-${pit.lap_number ?? "x"}-${pit.date}`,
          sessionKey: pit.session_key,
          driverNumber: pit.driver_number,
          meetingKey: pit.meeting_key,
          date: new Date(pit.date),
          lapNumber: pit.lap_number,
          pitDuration: pit.pit_duration,
          laneDuration: pit.lane_duration,
          stopDuration: pit.stop_duration,
        })),
      }),
    );

    await createManyInChunks(bundle.positions, (chunk) =>
      tx.positionSample.createMany({
        data: chunk.map((position) => ({
          id: `position-${position.session_key}-${position.driver_number}-${position.date}`,
          sessionKey: position.session_key,
          driverNumber: position.driver_number,
          meetingKey: position.meeting_key,
          date: new Date(position.date),
          position: position.position,
        })),
      }),
    );

    await createManyInChunks(bundle.startingGrid, (chunk) =>
      tx.startingGrid.createMany({
        data: chunk.map((grid) => ({
          id: `grid-${grid.session_key}-${grid.driver_number}`,
          sessionKey: grid.session_key,
          driverNumber: grid.driver_number,
          meetingKey: grid.meeting_key,
          position: grid.position,
          lapDuration: grid.lap_duration,
        })),
      }),
    );

    await createManyInChunks(bundle.intervals, (chunk) =>
      tx.intervalSample.createMany({
        data: chunk.map((interval) => ({
          id: `interval-${interval.session_key}-${interval.driver_number}-${interval.date}`,
          sessionKey: interval.session_key,
          driverNumber: interval.driver_number,
          meetingKey: interval.meeting_key,
          date: new Date(interval.date),
          intervalToLeader: interval.gap_to_leader === null ? null : String(interval.gap_to_leader),
          gapToLeaderSeconds: parseNumericGap(interval.gap_to_leader),
          gapToAheadSeconds: parseNumericGap(interval.interval),
          aheadDriverNumber: null,
        })),
      }),
    );

    await createManyInChunks(bundle.weather, (chunk) =>
      tx.weatherSample.createMany({
        data: chunk.map((weather) => ({
          id: `weather-${weather.session_key}-${weather.date}`,
          sessionKey: weather.session_key,
          meetingKey: weather.meeting_key,
          date: new Date(weather.date),
          airTemperature: weather.air_temperature,
          humidity: weather.humidity,
          pressure: weather.pressure,
          rainfall: weather.rainfall,
          trackTemperature: weather.track_temperature,
          windDirection: weather.wind_direction,
          windSpeed: weather.wind_speed,
        })),
      }),
    );

    await createManyInChunks(bundle.raceControl, (chunk) =>
      tx.raceControlMessage.createMany({
        data: chunk.map((message) => ({
          id: `rc-${message.session_key}-${message.date}-${message.message}`,
          sessionKey: message.session_key,
          meetingKey: message.meeting_key,
          date: new Date(message.date),
          category: message.category,
          flag: message.flag,
          scope: message.scope,
          sector: message.sector,
          lapNumber: message.lap_number,
          driverNumber: message.driver_number,
          qualifyingPhase: message.qualifying_phase,
          message: message.message,
        })),
      }),
    );

    await createManyInChunks(bundle.teamRadio, (chunk) =>
      tx.teamRadio.createMany({
        data: chunk.map((radio) => ({
          id: `radio-${radio.session_key}-${radio.driver_number}-${radio.date}`,
          sessionKey: radio.session_key,
          driverNumber: radio.driver_number,
          meetingKey: radio.meeting_key,
          date: new Date(radio.date),
          recordingUrl: radio.recording_url,
          transcriptStatus: "pending",
        })),
      }),
    );

    await createManyInChunks(timelineEvents, (chunk) =>
      tx.timelineEvent.createMany({
        data: chunk.map((event) => ({
          eventId: event.eventId,
          sessionKey: event.sessionKey,
          kind: event.kind,
          sortKey: event.sortKey,
          date: new Date(event.date),
          lapNumber: event.lapNumber,
          driverNumber: event.driverNumber,
          teamName: event.teamName,
          title: event.title,
          summary: event.summary,
          compoundFrom: event.compoundFrom,
          compoundTo: event.compoundTo,
          payload: event.payload ? JSON.stringify(event.payload) : null,
        })),
      }),
    );
  }, {
    maxWait: 10_000,
    timeout: 30_000,
  });

  return {
    sessionKey,
    loaded: true,
    counts: {
      drivers: bundle.drivers.length,
      laps: bundle.laps.length,
      stints: bundle.stints.length,
      pitStops: bundle.pitStops.length,
      positions: bundle.positions.length,
      startingGrid: bundle.startingGrid.length,
      intervals: bundle.intervals.length,
      weather: bundle.weather.length,
      raceControl: bundle.raceControl.length,
      teamRadio: bundle.teamRadio.length,
      timelineEvents: timelineEvents.length,
    },
  };
}

export async function listReplayableSessions(): Promise<ReplayableSession[]> {
  const [remoteSessions, cachedSessions] = await Promise.all([
    adapter.listRaceSessions(),
    prisma.session.findMany({
      select: {
        sessionKey: true,
        meetingKey: true,
        sessionName: true,
        sessionType: true,
        dateStart: true,
        dateEnd: true,
        circuitShortName: true,
        countryName: true,
        countryCode: true,
        location: true,
        year: true,
      },
    }),
  ]);

  const cached = new Set(cachedSessions.map((session) => session.sessionKey));
  const remoteKeys = new Set(remoteSessions.map((session) => session.sessionKey));
  const remote = remoteSessions.map((session) => ({ ...session, cached: cached.has(session.sessionKey) }));
  const localOnly = cachedSessions
    .filter((session) => !remoteKeys.has(session.sessionKey))
    .map((session) => ({
      sessionKey: session.sessionKey,
      meetingKey: session.meetingKey,
      sessionName: session.sessionName,
      sessionType: session.sessionType,
      dateStart: session.dateStart.toISOString(),
      dateEnd: session.dateEnd?.toISOString() ?? null,
      circuitShortName: session.circuitShortName,
      countryName: session.countryName,
      countryCode: session.countryCode,
      location: session.location,
      year: session.year,
      cached: true,
    }));

  return [...localOnly, ...remote].sort((left, right) => right.dateStart.localeCompare(left.dateStart));
}

async function ensureSessionLoadedUnlocked(sessionKey: number) {
  const [existing, timelineEvents, teamRadio, timelineRadio] = await Promise.all([
    prisma.session.findUnique({ where: { sessionKey }, select: { sessionKey: true } }),
    prisma.timelineEvent.count({ where: { sessionKey } }),
    prisma.teamRadio.count({ where: { sessionKey } }),
    prisma.timelineEvent.count({ where: { sessionKey, kind: "radio" } }),
  ]);

  if (existing && timelineEvents > 0) {
    const radio = await ensureCachedTeamRadio(sessionKey, { teamRadio, timelineRadio });
    return {
      sessionKey,
      loaded: false,
      counts: {
        timelineEvents: Math.max(timelineEvents, timelineEvents - timelineRadio + radio.timelineRadio),
        teamRadio: radio.teamRadio,
      },
    };
  }

  try {
    return replaceSessionData(await adapter.loadRaceSessionBundle(sessionKey));
  } catch (error) {
    throw toUserFacingLoadError(error);
  }
}

export async function ensureSessionLoaded(sessionKey: number) {
  const existingLoad = sessionLoadLocks.get(sessionKey);
  if (existingLoad) {
    return existingLoad;
  }

  const load = ensureSessionLoadedUnlocked(sessionKey).finally(() => {
    sessionLoadLocks.delete(sessionKey);
  });
  sessionLoadLocks.set(sessionKey, load);
  return load;
}

export async function getSessionContext(sessionKey: number): Promise<SessionContextPayload> {
  await ensureSessionLoaded(sessionKey);

  const [session, drivers, timelineEvents] = await Promise.all([
    prisma.session.findUniqueOrThrow({ where: { sessionKey } }),
    prisma.driver.findMany({ where: { sessionKey }, orderBy: { driverNumber: "asc" } }),
    prisma.timelineEvent.findMany({ where: { sessionKey }, orderBy: { sortKey: "asc" } }),
  ]);

  const teams = Array.from(new Set(drivers.map((driver) => driver.teamName))).sort();

  return {
    session: {
      sessionKey: session.sessionKey,
      meetingKey: session.meetingKey,
      sessionName: session.sessionName,
      sessionType: session.sessionType,
      dateStart: session.dateStart.toISOString(),
      dateEnd: session.dateEnd?.toISOString() ?? null,
      circuitShortName: session.circuitShortName,
      countryName: session.countryName,
      countryCode: session.countryCode,
      location: session.location,
      year: session.year,
      cached: true,
      cachedAt: session.cachedAt.toISOString(),
    },
    drivers: drivers.map((driver) => ({
      driverNumber: driver.driverNumber,
      fullName: driver.fullName,
      nameAcronym: driver.nameAcronym ?? `#${driver.driverNumber}`,
      teamName: driver.teamName,
      teamColour: driver.teamColour,
      headshotUrl: driver.headshotUrl,
    })),
    focusOptions: [
      { type: "field" as const, value: null, label: "Whole field" },
      ...teams.map((team) => ({ type: "team" as const, value: team, label: team })),
      ...drivers.map((driver) => ({
        type: "driver" as const,
        value: String(driver.driverNumber),
        label: `${driver.nameAcronym ?? `#${driver.driverNumber}`} · ${driver.teamName}`,
      })),
    ].map((option) =>
      option.type === "driver" ? { ...option, label: option.label.replace(/\s+\S+\s+/, " - ") } : option,
    ),
    timelineEvents: timelineEvents.map(serializeTimelineEvent),
  };
}

export async function explainMoment(input: {
  sessionKey: number;
  focusContext: FocusContext;
  eventId?: string;
  manualQuestion?: string;
}): Promise<ExplanationResponse> {
  await ensureSessionLoaded(input.sessionKey);

  const [drivers, timelineEvents, laps, stints, intervals, weather, raceControl] = await Promise.all([
    prisma.driver.findMany({ where: { sessionKey: input.sessionKey }, orderBy: { driverNumber: "asc" } }),
    prisma.timelineEvent.findMany({ where: { sessionKey: input.sessionKey }, orderBy: { sortKey: "asc" } }),
    prisma.lap.findMany({ where: { sessionKey: input.sessionKey }, orderBy: [{ driverNumber: "asc" }, { lapNumber: "asc" }] }),
    prisma.stint.findMany({ where: { sessionKey: input.sessionKey }, orderBy: [{ driverNumber: "asc" }, { stintNumber: "asc" }] }),
    prisma.intervalSample.findMany({ where: { sessionKey: input.sessionKey }, orderBy: { date: "asc" } }),
    prisma.weatherSample.findMany({ where: { sessionKey: input.sessionKey }, orderBy: { date: "asc" } }),
    prisma.raceControlMessage.findMany({ where: { sessionKey: input.sessionKey }, orderBy: { date: "asc" } }),
  ]);

  const selectedEvent = timelineEvents.find((event) => event.eventId === input.eventId) ?? timelineEvents[0];
  if (!selectedEvent) {
    throw new Error("No timeline events found for this session.");
  }

  const event = serializeTimelineEvent(selectedEvent);
  const factors = scoreExplanationFactors({
    event,
    focus: input.focusContext,
    drivers: drivers.map((driver) => ({
      driverNumber: driver.driverNumber,
      fullName: driver.fullName,
      nameAcronym: driver.nameAcronym ?? `#${driver.driverNumber}`,
      teamName: driver.teamName,
      teamColour: driver.teamColour,
      headshotUrl: driver.headshotUrl,
    })),
    laps: laps.map((lap) => ({
      driverNumber: lap.driverNumber,
      lapNumber: lap.lapNumber,
      lapDuration: lap.lapDuration,
      isPitOutLap: lap.isPitOutLap,
    })),
    stints: stints.map((stint) => ({
      driverNumber: stint.driverNumber,
      stintNumber: stint.stintNumber,
      lapStart: stint.lapStart,
      lapEnd: stint.lapEnd,
      compound: stint.compound,
      tyreAgeAtStart: stint.tyreAgeAtStart,
    })),
    intervals: intervals.map((interval) => ({
      driverNumber: interval.driverNumber,
      date: interval.date.toISOString(),
      gapToLeaderSeconds: interval.gapToLeaderSeconds,
      gapToAheadSeconds: interval.gapToAheadSeconds,
    })),
    weather: weather.map((sample) => ({
      date: sample.date.toISOString(),
      trackTemperature: sample.trackTemperature,
      rainfall: sample.rainfall,
    })),
    raceControl: raceControl.map((message) => ({
      date: message.date.toISOString(),
      lapNumber: message.lapNumber,
      message: message.message,
    })),
    timelineEvents: timelineEvents.map(serializeTimelineEvent),
  });

  const base = buildTemplateExplanation(event, factors, input.focusContext);
  const rewritten = await rewriteExplanationWithGemini({
    eventTitle: event.title,
    eventSummary: event.summary,
    focusLabel: summarizeFocusLabel(input.focusContext),
    manualQuestion: input.manualQuestion,
    factors,
  });

  const explanation: ExplanationResponse = {
    ...base,
    ...(rewritten ?? {}),
    factors,
    source: rewritten ? "gemini" : "template",
  };

  await prisma.explanation.create({
    data: {
      sessionKey: input.sessionKey,
      eventId: event.eventId,
      focusType: input.focusContext.type,
      focusValue: input.focusContext.value,
      manualQuestion: input.manualQuestion,
      whatHappened: explanation.whatHappened,
      whyLikely: explanation.whyLikely,
      tradeoff: explanation.tradeoff,
      confidence: explanation.confidence,
      watchNext: JSON.stringify(explanation.watchNext),
      factors: JSON.stringify(explanation.factors),
    },
  });

  return explanation;
}
