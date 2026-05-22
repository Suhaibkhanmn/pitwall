import type { SessionBundle } from "@/lib/feeds/types";
import { compact, median, parseNumericGap, round, toKey } from "@/lib/utils";
import type { TimelineEvent } from "@/lib/types";

type DriverMap = Map<number, SessionBundle["drivers"][number]>;
type TeamRadioTimelineRow = SessionBundle["teamRadio"][number] & {
  transcript_status?: string | null;
  transcript_text?: string | null;
  transcript_summary?: string | null;
};
type TeamRadioTimelineInput = Pick<SessionBundle, "drivers" | "laps" | "session"> & {
  teamRadio: TeamRadioTimelineRow[];
};

function buildDriverMap(bundle: Pick<SessionBundle, "drivers">): DriverMap {
  return new Map(bundle.drivers.map((driver) => [driver.driver_number, driver]));
}

function buildRaceControlKind(message: SessionBundle["raceControl"][number]): TimelineEvent["kind"] | null {
  const upperMessage = message.message.toUpperCase();
  const upperFlag = message.flag?.toUpperCase() ?? "";

  if (upperMessage.includes("VIRTUAL SAFETY CAR") || upperFlag.includes("VSC")) {
    return "virtual_safety_car";
  }

  if (upperMessage.includes("SAFETY CAR")) {
    return "safety_car";
  }

  if (upperFlag.includes("RED")) {
    return "red_flag";
  }

  if (upperFlag.includes("YELLOW")) {
    return "yellow_flag";
  }

  return null;
}

export function deriveTimelineEvents(bundle: SessionBundle): TimelineEvent[] {
  const driverMap = buildDriverMap(bundle);
  const events: TimelineEvent[] = [];

  for (const pit of bundle.pitStops) {
    const driver = driverMap.get(pit.driver_number);
    const previousStint = bundle.stints.find(
      (stint) =>
        stint.driver_number === pit.driver_number &&
        (stint.lap_start ?? 0) <= Math.max(1, (pit.lap_number ?? 0) - 1) &&
        ((stint.lap_end ?? Number.MAX_SAFE_INTEGER) >= Math.max(1, (pit.lap_number ?? 0) - 1)),
    );
    const nextStint = bundle.stints.find(
      (stint) =>
        stint.driver_number === pit.driver_number &&
        [pit.lap_number ?? 0, (pit.lap_number ?? 0) + 1].includes(stint.lap_start ?? Number.MAX_SAFE_INTEGER),
    );

    events.push({
      eventId: toKey(["pit", pit.session_key, pit.driver_number, pit.lap_number, pit.date]),
      sessionKey: pit.session_key,
      kind: "pit_stop",
      sortKey: (pit.lap_number ?? 0) * 1000 + 100,
      date: pit.date,
      lapNumber: pit.lap_number,
      driverNumber: pit.driver_number,
      teamName: driver?.team_name ?? null,
      title: `${driver?.name_acronym ?? pit.driver_number} pitted`,
      summary: `Stopped on lap ${pit.lap_number ?? "?"}${nextStint?.compound ? ` and switched to ${nextStint.compound}` : ""}.`,
      compoundFrom: previousStint?.compound ?? null,
      compoundTo: nextStint?.compound ?? null,
      payload: {
        laneDuration: pit.lane_duration,
        pitDuration: pit.pit_duration,
        stopDuration: pit.stop_duration,
      },
    });

    if (previousStint?.compound && nextStint?.compound && previousStint.compound !== nextStint.compound) {
      events.push({
        eventId: toKey([
          "compound",
          pit.session_key,
          pit.driver_number,
          pit.lap_number,
          previousStint.compound,
          nextStint.compound,
        ]),
        sessionKey: pit.session_key,
        kind: "compound_change",
        sortKey: (pit.lap_number ?? 0) * 1000 + 110,
        date: pit.date,
        lapNumber: pit.lap_number,
        driverNumber: pit.driver_number,
        teamName: driver?.team_name ?? null,
        title: `${driver?.name_acronym ?? pit.driver_number} changed tyres`,
        summary: `${previousStint.compound} to ${nextStint.compound} at the stop.`,
        compoundFrom: previousStint.compound,
        compoundTo: nextStint.compound,
        payload: {
          oldStintLaps:
            previousStint.lap_end !== null && previousStint.lap_start !== null
              ? previousStint.lap_end - previousStint.lap_start + 1
              : null,
          newTyreAgeAtStart: nextStint.tyre_age_at_start,
        },
      });
    }
  }

  for (const stint of bundle.stints) {
    if (!stint.lap_start) {
      continue;
    }

    const driver = driverMap.get(stint.driver_number);

    events.push({
      eventId: toKey(["stint", stint.session_key, stint.driver_number, stint.stint_number]),
      sessionKey: stint.session_key,
      kind: "stint_start",
      sortKey: stint.lap_start * 1000 + 90,
      date:
        bundle.pitStops.find(
          (pit) => pit.driver_number === stint.driver_number && pit.lap_number === stint.lap_start,
        )?.date ?? bundle.session.date_start,
      lapNumber: stint.lap_start,
      driverNumber: stint.driver_number,
      teamName: driver?.team_name ?? null,
      title: `${driver?.name_acronym ?? stint.driver_number} started a ${stint.compound ?? "new"} stint`,
      summary: `Stint ${stint.stint_number} began on lap ${stint.lap_start}.`,
      compoundFrom: null,
      compoundTo: stint.compound,
      payload: {
        tyreAgeAtStart: stint.tyre_age_at_start,
        lapEnd: stint.lap_end,
      },
    });
  }

  for (const message of bundle.raceControl) {
    const kind = buildRaceControlKind(message);
    if (!kind) {
      continue;
    }

    events.push({
      eventId: toKey(["rc", message.session_key, message.date, kind]),
      sessionKey: message.session_key,
      kind,
      sortKey: ((message.lap_number ?? 0) * 1000) + 10,
      date: message.date,
      lapNumber: message.lap_number,
      driverNumber: message.driver_number,
      teamName: null,
      title: message.message,
      summary: `${kind.replaceAll("_", " ")} from race control.`,
      compoundFrom: null,
      compoundTo: null,
      payload: {
        flag: message.flag,
        scope: message.scope,
        sector: message.sector,
      },
    });
  }

  events.push(...deriveTeamRadioTimelineEvents(bundle));

  const lapsByDriver = new Map<number, SessionBundle["laps"]>();

  for (const lap of bundle.laps) {
    const bucket = lapsByDriver.get(lap.driver_number) ?? [];
    bucket.push(lap);
    lapsByDriver.set(lap.driver_number, bucket);
  }

  for (const [driverNumber, laps] of lapsByDriver) {
    const driver = driverMap.get(driverNumber);
    const sortedLaps = laps
      .filter((lap) => lap.lap_duration && !lap.is_pit_out_lap)
      .sort((left, right) => left.lap_number - right.lap_number);

    for (let index = 3; index < sortedLaps.length; index += 1) {
      const currentLap = sortedLaps[index];
      const window = sortedLaps.slice(Math.max(0, index - 3), index);
      const baseline = median(compact(window.map((lap) => lap.lap_duration ?? null)));
      if (!baseline || !currentLap.lap_duration) {
        continue;
      }

      const delta = currentLap.lap_duration - baseline;

      if (delta < 1.2) {
        continue;
      }

      events.push({
        eventId: toKey(["pace", currentLap.session_key, driverNumber, currentLap.lap_number]),
        sessionKey: currentLap.session_key,
        kind: "pace_drop",
        sortKey: currentLap.lap_number * 1000 + 700,
        date: currentLap.date_start ?? bundle.session.date_start,
        lapNumber: currentLap.lap_number,
        driverNumber,
        teamName: driver?.team_name ?? null,
        title: `${driver?.name_acronym ?? driverNumber} lost pace`,
        summary: `Lap ${currentLap.lap_number} was ${round(delta, 2)}s slower than the recent baseline.`,
        compoundFrom: null,
        compoundTo: null,
        payload: {
          baselineLap: baseline,
          lapDuration: currentLap.lap_duration,
          delta,
        },
      });
    }
  }

  const positionsByDriver = new Map<number, SessionBundle["positions"]>();

  for (const position of bundle.positions) {
    const bucket = positionsByDriver.get(position.driver_number) ?? [];
    bucket.push(position);
    positionsByDriver.set(position.driver_number, bucket);
  }

  for (const [driverNumber, samples] of positionsByDriver) {
    const driver = driverMap.get(driverNumber);
    const sortedSamples = [...samples].sort((left, right) => left.date.localeCompare(right.date));

    for (let index = 1; index < sortedSamples.length; index += 1) {
      const previous = sortedSamples[index - 1];
      const current = sortedSamples[index];
      const delta = previous.position - current.position;

      if (Math.abs(delta) < 2) {
        continue;
      }

      events.push({
        eventId: toKey(["position", current.session_key, driverNumber, current.date]),
        sessionKey: current.session_key,
        kind: "position_change",
        sortKey: index + 2000000,
        date: current.date,
        lapNumber: null,
        driverNumber,
        teamName: driver?.team_name ?? null,
        title: `${driver?.name_acronym ?? driverNumber} moved ${delta > 0 ? "up" : "down"} the order`,
        summary: `Position changed from P${previous.position} to P${current.position}.`,
        compoundFrom: null,
        compoundTo: null,
        payload: {
          previousPosition: previous.position,
          currentPosition: current.position,
        },
      });
    }
  }

  const intervalsByDriver = new Map<number, SessionBundle["intervals"]>();

  for (const interval of bundle.intervals) {
    const bucket = intervalsByDriver.get(interval.driver_number) ?? [];
    bucket.push(interval);
    intervalsByDriver.set(interval.driver_number, bucket);
  }

  for (const [driverNumber, samples] of intervalsByDriver) {
    const driver = driverMap.get(driverNumber);
    const sortedSamples = [...samples].sort((left, right) => left.date.localeCompare(right.date));

    for (const sample of sortedSamples) {
      const gap = parseNumericGap(sample.interval);

      if (gap === null || gap > 1.25) {
        continue;
      }

      events.push({
        eventId: toKey(["attack", sample.session_key, driverNumber, sample.date]),
        sessionKey: sample.session_key,
        kind: "overtake_window",
        sortKey: new Date(sample.date).getTime() % 1000000000,
        date: sample.date,
        lapNumber: null,
        driverNumber,
        teamName: driver?.team_name ?? null,
        title: `${driver?.name_acronym ?? driverNumber} entered attack range`,
        summary: `Gap to the car ahead shrank to around ${round(gap, 2)}s.`,
        compoundFrom: null,
        compoundTo: null,
        payload: {
          gapToAheadSeconds: gap,
          gapToLeaderSeconds: parseNumericGap(sample.gap_to_leader),
        },
      });
    }
  }

  const seen = new Set<string>();
  return events
    .sort((left, right) => left.sortKey - right.sortKey || left.date.localeCompare(right.date))
    .filter((event) => {
      if (seen.has(event.eventId)) {
        return false;
      }

      seen.add(event.eventId);
      return true;
    });
}

export function deriveTeamRadioTimelineEvents(input: TeamRadioTimelineInput): TimelineEvent[] {
  const driverMap = buildDriverMap(input);

  return input.teamRadio.map((radio) => {
    const driver = driverMap.get(radio.driver_number);
    const transcriptStatus = radio.transcript_status?.trim() || "pending";
    const transcriptReady = transcriptStatus === "ready" && Boolean(radio.transcript_text);
    const nearestLap =
      input.laps
        .filter((lap) => lap.driver_number === radio.driver_number && lap.date_start)
        .sort(
          (left, right) =>
            Math.abs(new Date(left.date_start ?? input.session.date_start).getTime() - new Date(radio.date).getTime()) -
            Math.abs(new Date(right.date_start ?? input.session.date_start).getTime() - new Date(radio.date).getTime()),
        )[0]?.lap_number ?? null;

    return {
      eventId: toKey(["radio", radio.session_key, radio.driver_number, radio.date]),
      sessionKey: radio.session_key,
      kind: "radio",
      sortKey: ((nearestLap ?? 0) * 1000) + 500,
      date: radio.date,
      lapNumber: nearestLap,
      driverNumber: radio.driver_number,
      teamName: driver?.team_name ?? null,
      title: `${driver?.name_acronym ?? radio.driver_number} radio`,
      summary: transcriptReady
        ? radio.transcript_summary ?? "Team radio transcript is ready for this moment."
        : "Team radio clip is available for this moment. Transcript status: pending.",
      compoundFrom: null,
      compoundTo: null,
      payload: {
        recordingUrl: radio.recording_url,
        transcriptStatus,
        transcriptText: transcriptReady ? radio.transcript_text ?? null : null,
      },
    } satisfies TimelineEvent;
  });
}
