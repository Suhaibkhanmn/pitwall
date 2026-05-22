import type {
  AssistantMoment,
  FocusContext,
  LiveDriverState,
  LiveSessionState,
  RaceDirectorPayload,
  StrategyTriggerKind,
} from "@/lib/types";

function driverLabel(driver: LiveDriverState | null | undefined) {
  return driver?.nameAcronym?.toUpperCase() ?? null;
}

function cleanGapEvidence(value: string) {
  return value.replace(/^Gap ahead:\s*/i, "").trim();
}

function orderedDrivers(drivers: LiveDriverState[]) {
  return drivers
    .filter((driver) => driver.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
}

function momentPriority(moment: AssistantMoment) {
  const kindWeight: Record<StrategyTriggerKind, number> = {
    incident: 9,
    penalty: 8,
    investigation: 8,
    neutralized_stop: 7,
    weather_shift: 7,
    radio_message: 6,
    pit_stop: 6,
    compound_change: 5,
    undercut_window: 5,
    pace_cliff: 4,
    traffic_risk: 3,
    attack_phase: 2,
    cover_stop: 2,
    overcut_window: 2,
    defend_phase: 1,
  };

  return (kindWeight[moment.kind] ?? 0) + moment.confidence;
}

function isNoisyFieldMoment(moment: AssistantMoment, session: LiveSessionState) {
  const lap = session.currentLap ?? 0;
  if (
    lap <= 5 &&
    moment.kind !== "incident" &&
    moment.kind !== "investigation" &&
    moment.kind !== "penalty" &&
    moment.kind !== "neutralized_stop" &&
    moment.kind !== "compound_change" &&
    moment.kind !== "attack_phase"
  ) {
    return true;
  }
  if (moment.confidence < 0.76) return true;
  return false;
}

function isRaceComplete(session: LiveSessionState) {
  return Boolean(
    session.currentLap !== null &&
      session.totalLaps !== null &&
      session.currentLap >= session.totalLaps,
  );
}

function topRelevantMoments(input: {
  focus: FocusContext;
  session: LiveSessionState;
  moments: AssistantMoment[];
}) {
  const { focus, session, moments } = input;
  const filtered =
    focus.type === "field"
      ? moments.filter((moment) => !isNoisyFieldMoment(moment, session))
      : moments;

  return filtered.slice().sort((left, right) => momentPriority(right) - momentPriority(left));
}

function nearbyDriverNumbers(input: {
  drivers: LiveDriverState[];
  anchorDriverNumber: number | null;
  count?: number;
}) {
  const ordered = orderedDrivers(input.drivers);
  if (!input.anchorDriverNumber) {
    return ordered.slice(0, input.count ?? 8).map((driver) => driver.driverNumber);
  }

  const anchor = ordered.find((driver) => driver.driverNumber === input.anchorDriverNumber);
  if (!anchor || anchor.position === null) {
    return ordered.slice(0, input.count ?? 8).map((driver) => driver.driverNumber);
  }

  return ordered
    .filter((driver) => driver.position !== null && Math.abs(driver.position - anchor.position!) <= 3)
    .slice(0, input.count ?? 8)
    .map((driver) => driver.driverNumber);
}

function driverAheadNumber(input: {
  drivers: LiveDriverState[];
  driverNumber: number | null | undefined;
}) {
  if (!input.driverNumber) return null;
  const ordered = orderedDrivers(input.drivers);
  const driver = ordered.find((item) => item.driverNumber === input.driverNumber);
  if (!driver || driver.position === null || driver.position <= 1) return null;
  return ordered.find((item) => item.position === driver.position! - 1)?.driverNumber ?? null;
}

function uniqueDriverNumbers(values: Array<number | null | undefined>) {
  return Array.from(new Set(values.filter((value): value is number => typeof value === "number")));
}

function limitWithRequired(input: {
  base: number[];
  required: number[];
  count: number;
}) {
  const merged = uniqueDriverNumbers([...input.required, ...input.base]);
  return merged.slice(0, input.count);
}

function referencedDriverNumbers(input: {
  moments: AssistantMoment[];
  drivers: LiveDriverState[];
}) {
  const driverByCode = new Map(
    input.drivers.map((driver) => [driver.nameAcronym.toUpperCase(), driver.driverNumber]),
  );
  const text = input.moments
    .flatMap((moment) => [
      moment.title,
      moment.summary,
      ...moment.triggers.flatMap((trigger) => [trigger.summary, ...trigger.evidence]),
    ])
    .join(" ")
    .toUpperCase();

  return uniqueDriverNumbers(
    Array.from(driverByCode.entries())
      .filter(([code]) => new RegExp(`\\b${code}\\b`).test(text))
      .map(([, driverNumber]) => driverNumber),
  );
}

function fieldSummaryFromMoments(input: {
  moments: AssistantMoment[];
  drivers: LiveDriverState[];
  session: LiveSessionState;
  visibleDriverNumbers?: number[];
}) {
  const { moments, drivers, session, visibleDriverNumbers = [] } = input;
  const ordered = orderedDrivers(drivers);
  const leader = driverLabel(ordered[0]) ?? "the leader";
  const lap = session.currentLap ?? 0;

  if (moments.length === 0) {
    if (isRaceComplete(session)) {
      return `${leader} takes the final reference point. The race is complete, so Pitwall is showing final order and the strategy choices that shaped the result.`;
    }

    if (lap <= 1) {
      return `${leader} gets the clean launch. Behind, the pack is still messy while tyres and brakes come alive.`;
    }

    if (lap <= 2) {
      return `${leader} has undisturbed airflow, but the fun is in the pack behind. The closest gaps are where the race is moving.`;
    }

    if (lap <= 5) {
      return "The race is alive in the one-second gaps. That is where passes happen, tyres heat up, and drivers start asking for free air.";
    }

    return "The field is between clear strategy calls. The useful watch is whether gaps, traffic, or tyre age force the next reaction.";
  }

  const [lead, secondMoment] = moments;
  if (lead.kind === "attack_phase" && lap <= 7) {
    const secondDriver = driverLabel(drivers.find((driver) => driver.driverNumber === secondMoment?.driverNumber));
    const secondGap = secondMoment?.triggers[0]?.evidence?.find((item) => /^Gap ahead:/i.test(item));
    const secondRead =
      secondDriver && secondGap && visibleDriverNumbers.includes(secondMoment?.driverNumber ?? -1)
        ? `${secondDriver} is live too, only ${cleanGapEvidence(secondGap)} back.`
        : "";

    return [lead.summary, secondRead].filter(Boolean).join(" ");
  }

  if (!secondMoment) return lead.summary;
  if (secondMoment.driverNumber && !visibleDriverNumbers.includes(secondMoment.driverNumber)) {
    return lead.summary;
  }
  const secondDriver = driverLabel(drivers.find((driver) => driver.driverNumber === secondMoment.driverNumber));
  const secondEvidence = secondMoment.triggers[0]?.evidence
    ?.slice(0, 2)
    .map((item) => item.replace(/^Estimated /i, "").replace(/^Projected /i, ""))
    .join("; ");
  const secondRead = secondDriver && secondEvidence
    ? `Keep ${secondDriver} in view too: ${secondEvidence}.`
    : secondDriver
      ? `Keep ${secondDriver} in view too.`
      : "";

  return [lead.summary, secondRead].filter(Boolean).join(" ");
}

function fieldHeadline(moments: AssistantMoment[], session: LiveSessionState) {
  const lap = session.currentLap ?? 0;
  const kinds = new Set(moments.slice(0, 3).map((moment) => moment.kind));

  if (isRaceComplete(session)) return "Race finished";
  if (kinds.has("incident")) return lap <= 1 ? "Lap 1 incident on track" : `Lap ${lap} incident on track`;
  if (kinds.has("investigation") || kinds.has("penalty")) return "Race control changes the picture";
  if (session.trackStatus === "SC" || session.trackStatus === "VSC") return "Safety car changes the maths";
  if (moments.length === 0 && lap <= 2) return "Launch phase";
  if (moments.length === 0 && lap <= 5) return "The pack is bunching up";
  if (lap <= 7 && kinds.has("attack_phase")) return "Opening battle for track position";
  if (kinds.has("compound_change")) return "Pit cycle is reshaping the field";
  if (kinds.has("undercut_window")) return "Stop windows are opening";
  if (kinds.has("pace_cliff")) return "Tyre fade is starting to matter";
  if (kinds.has("attack_phase")) return "Traffic is shaping the next call";
  return "The field is between calls";
}

export function directRace(input: {
  focus: FocusContext;
  session: LiveSessionState;
  drivers: LiveDriverState[];
  moments: AssistantMoment[];
}): RaceDirectorPayload {
  const { focus, session, drivers, moments } = input;
  const relevant = isRaceComplete(session) ? [] : topRelevantMoments({ focus, session, moments });
  const ordered = orderedDrivers(drivers);
  const suppressMomentIds = moments
    .filter((moment) => !relevant.some((item) => item.momentId === moment.momentId))
    .map((moment) => moment.momentId);

  if (focus.type === "field") {
    const featured = relevant[0] ?? null;
    const spotlightDriverNumber = featured?.driverNumber ?? null;
    const referencedNumbers = referencedDriverNumbers({ moments: relevant.slice(0, 2), drivers });
    const featuredTargetNumber = driverAheadNumber({ drivers, driverNumber: spotlightDriverNumber });
    const tableDriverNumbers =
      featured && featured.kind !== "compound_change"
        ? limitWithRequired({
            base: nearbyDriverNumbers({ drivers, anchorDriverNumber: spotlightDriverNumber, count: 10 }),
            required: uniqueDriverNumbers([spotlightDriverNumber, featuredTargetNumber, ...referencedNumbers]),
            count: 10,
          })
        : limitWithRequired({
            base: ordered.slice(0, 10).map((driver) => driver.driverNumber),
            required: uniqueDriverNumbers([spotlightDriverNumber, featuredTargetNumber, ...referencedNumbers]),
            count: 10,
          });
    const timelineDriverNumbers =
      featured?.kind === "compound_change"
        ? limitWithRequired({
            base: relevant
              .filter((moment) => moment.kind === "compound_change" && moment.driverNumber !== null)
              .map((moment) => moment.driverNumber!),
            required: uniqueDriverNumbers([spotlightDriverNumber, featuredTargetNumber, ...referencedNumbers]),
            count: 4,
          })
        : limitWithRequired({
            base: tableDriverNumbers,
            required: uniqueDriverNumbers([spotlightDriverNumber, featuredTargetNumber, ...referencedNumbers]),
            count: 4,
          });

    return {
      framing: featured ? "field_story" : "quiet_field",
      headline: fieldHeadline(relevant, session),
      summary: fieldSummaryFromMoments({
        moments: relevant,
        drivers,
        session,
        visibleDriverNumbers: tableDriverNumbers,
      }),
      rationale: featured
        ? "Showing the clearest field-level strategy read, while keeping nearby race order visible."
        : "Suppressing weak single-car reads until the field gives a cleaner strategy signal.",
      featuredMomentId: featured?.momentId ?? null,
      spotlightDriverNumber,
      tableDriverNumbers,
      timelineDriverNumbers,
      suppressMomentIds,
      chatPrompt: featured ? "Ask about this field-level read..." : "Ask what matters across the field...",
    };
  }

  const featured = relevant[0] ?? null;
  const driverNumber =
    focus.type === "driver" && focus.value ? Number(focus.value) : featured?.driverNumber ?? null;
  const tableDriverNumbers = nearbyDriverNumbers({ drivers, anchorDriverNumber: driverNumber, count: 8 });
  const focusDriver = drivers.find((driver) => driver.driverNumber === driverNumber) ?? null;
  const subject = focus.type === "team" ? focus.label : driverLabel(focusDriver) ?? focus.label;

  if (isRaceComplete(session)) {
    return {
      framing: "quiet_field",
      headline: "Race finished",
      summary: `${subject} has reached the flag. The useful read is now the completed strategy: stint length, pit timing, traffic, and final track position.`,
      rationale: "Suppressing live strategy calls because the race is complete.",
      featuredMomentId: null,
      spotlightDriverNumber: driverNumber,
      tableDriverNumbers,
      timelineDriverNumbers: tableDriverNumbers.slice(0, 4),
      suppressMomentIds,
      chatPrompt: "Ask why this strategy worked...",
    };
  }

  return {
    framing: "spotlight",
    headline: featured?.title ?? (focusDriver ? `${subject} is holding P${focusDriver.position ?? "?"}` : `${focus.label} is in a waiting phase`),
    summary:
      featured?.summary ??
      (focusDriver
        ? `${subject} is P${focusDriver.position ?? "?"}${
            focusDriver.gapToAheadSeconds !== null && focusDriver.gapToAheadSeconds > 0
              ? `, ${focusDriver.gapToAheadSeconds.toFixed(1)}s from the car ahead`
              : ""
          }. No stop call yet; the useful read is whether they can close the gap without overheating the tyres in dirty air.`
        : `${focus.label} is not forcing a stop call yet, so Pitwall is watching gap movement, tyre temperature, and traffic.`),
    rationale: "Showing the selected focus and nearest relevant race-order context.",
    featuredMomentId: featured?.momentId ?? null,
    spotlightDriverNumber: driverNumber,
    tableDriverNumbers,
    timelineDriverNumbers: tableDriverNumbers.slice(0, 4),
    suppressMomentIds,
    chatPrompt: featured ? "Ask why this call makes sense..." : "Ask what could matter next...",
  };
}
