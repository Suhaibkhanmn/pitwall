import type { DriverSummary, ExplanationFactor, FocusContext, TimelineEvent } from "@/lib/types";
import { compact, median, round } from "@/lib/utils";

interface SessionAnalysisInput {
  event: TimelineEvent;
  focus: FocusContext;
  drivers: DriverSummary[];
  laps: Array<{
    driverNumber: number;
    lapNumber: number;
    lapDuration: number | null;
    isPitOutLap: boolean | null;
  }>;
  stints: Array<{
    driverNumber: number;
    stintNumber: number;
    lapStart: number | null;
    lapEnd: number | null;
    compound: string | null;
    tyreAgeAtStart: number | null;
  }>;
  intervals: Array<{
    driverNumber: number;
    date: string;
    gapToLeaderSeconds: number | null;
    gapToAheadSeconds: number | null;
  }>;
  weather: Array<{
    date: string;
    trackTemperature: number | null;
    rainfall: number | null;
  }>;
  raceControl: Array<{
    date: string;
    lapNumber: number | null;
    message: string;
  }>;
  timelineEvents: TimelineEvent[];
}

function compoundLifeThreshold(compound: string | null) {
  switch ((compound ?? "").toUpperCase()) {
    case "SOFT":
    case "C5":
    case "C4":
      return 13;
    case "MEDIUM":
    case "C3":
      return 22;
    case "HARD":
    case "C2":
    case "C1":
      return 30;
    case "INTERMEDIATE":
      return 18;
    case "WET":
      return 22;
    default:
      return 20;
  }
}

function buildDriverMap(drivers: DriverSummary[]) {
  return new Map(drivers.map((driver) => [driver.driverNumber, driver]));
}

export function scoreExplanationFactors(input: SessionAnalysisInput): ExplanationFactor[] {
  const { event } = input;
  const driverMap = buildDriverMap(input.drivers);
  const driver = event.driverNumber ? driverMap.get(event.driverNumber) : null;
  const factors: ExplanationFactor[] = [];
  const lapNumber = event.lapNumber ?? 0;

  const currentStint = input.stints.find(
    (stint) =>
      stint.driverNumber === event.driverNumber &&
      (stint.lapStart ?? 0) <= lapNumber &&
      (stint.lapEnd ?? Number.MAX_SAFE_INTEGER) >= lapNumber,
  );

  const previousStint = input.stints.find(
    (stint) =>
      stint.driverNumber === event.driverNumber &&
      (stint.lapEnd ?? -1) === Math.max(0, lapNumber - 1),
  );
  const stintForOldTyre =
    previousStint ??
    (currentStint && currentStint.compound === event.compoundFrom ? currentStint : null);

  const previousLaps = input.laps
    .filter(
      (lap) =>
        lap.driverNumber === event.driverNumber &&
        !lap.isPitOutLap &&
        lap.lapDuration &&
        lap.lapNumber < lapNumber,
    )
    .slice(-6);

  const baseline = median(compact(previousLaps.slice(0, -1).map((lap) => lap.lapDuration ?? null)));
  const latestLap = previousLaps.at(-1)?.lapDuration ?? null;

  const recentRivals = input.timelineEvents.filter(
    (timelineEvent) =>
      timelineEvent.kind === "pit_stop" &&
      timelineEvent.driverNumber !== event.driverNumber &&
      timelineEvent.lapNumber !== null &&
      Math.abs((timelineEvent.lapNumber ?? 0) - lapNumber) <= 2,
  );

  const nearestWeather = [...input.weather]
    .sort(
      (left, right) =>
        Math.abs(new Date(left.date).getTime() - new Date(event.date).getTime()) -
        Math.abs(new Date(right.date).getTime() - new Date(event.date).getTime()),
    )
    .at(0);

  const recentRaceControl = input.raceControl.filter((message) => {
    if (message.lapNumber === null || event.lapNumber === null) {
      return message.message.toUpperCase().includes("SAFETY CAR");
    }

    return Math.abs(message.lapNumber - event.lapNumber) <= 2;
  });

  if (event.kind === "pit_stop" || event.kind === "compound_change" || event.kind === "stint_start") {
    const oldCompound = event.compoundFrom ?? previousStint?.compound ?? null;
    const newCompound = event.compoundTo ?? currentStint?.compound ?? null;
    const previousTyreAge =
      stintForOldTyre && stintForOldTyre.lapStart !== null
        ? (stintForOldTyre.tyreAgeAtStart ?? 0) + Math.max(0, lapNumber - stintForOldTyre.lapStart + 1)
        : currentStint?.tyreAgeAtStart ?? null;

    if (oldCompound || newCompound) {
      factors.push({
        id: "compound_tradeoff",
        label: "Tyre compound tradeoff",
        score:
          oldCompound && newCompound && oldCompound !== newCompound
            ? 0.84
            : 0.62,
        summary: `${driver?.nameAcronym ?? "The driver"} likely balanced grip, warm-up, and durability when switching from ${oldCompound ?? "the old tyre"} to ${newCompound ?? "the next tyre"}.`,
        evidence: compact([
          oldCompound ? `Previous compound: ${oldCompound}` : null,
          newCompound ? `New compound: ${newCompound}` : null,
        ]),
      });
    }

    if (previousTyreAge !== null) {
      const threshold = compoundLifeThreshold(oldCompound);
      const score = Math.min(0.96, 0.4 + previousTyreAge / Math.max(threshold, 1) * 0.4);

      factors.push({
        id: "degradation_pressure",
        label: "Stint age and degradation",
        score,
        summary: `${driver?.nameAcronym ?? "The driver"} had already done about ${previousTyreAge} laps on that set, so tyre life was becoming a bigger strategic constraint.`,
        evidence: [
          `Estimated tyre age: ${previousTyreAge} laps`,
          `Typical life target for ${oldCompound ?? "that compound"} is around ${threshold} laps`,
        ],
      });
    }

    const usedDryCompounds = new Set(
      input.stints
        .filter((stint) => stint.driverNumber === event.driverNumber)
        .map((stint) => stint.compound?.toUpperCase() ?? "")
        .filter((compound) => ["SOFT", "MEDIUM", "HARD", "C1", "C2", "C3", "C4", "C5"].includes(compound)),
    );

    if (usedDryCompounds.size >= 2 && oldCompound !== newCompound) {
      factors.push({
        id: "rule_compliance",
        label: "Dry-race compound rule",
        score: 0.67,
        summary: "Using more than one dry compound keeps a normal dry-race strategy legal, so the compound swap can also satisfy the rulebook.",
        evidence: [
          `Dry compounds seen for this driver: ${Array.from(usedDryCompounds).join(", ")}`,
        ],
      });
    }

    if (recentRaceControl.some((message) => message.message.toUpperCase().includes("SAFETY CAR"))) {
      factors.push({
        id: "cheap_stop",
        label: "Cheap stop under neutralisation",
        score: 0.92,
        summary: "A safety car or VSC reduces the time lost in the pit lane, which often makes an immediate stop attractive.",
        evidence: recentRaceControl.slice(0, 2).map((message) => message.message),
      });
    }

    if (recentRivals.length > 0) {
      factors.push({
        id: "rival_reaction",
        label: "Reacting to rival strategy",
        score: 0.74,
        summary: "Teams often pit around direct rivals to avoid losing track position to an undercut or to attempt an overcut of their own.",
        evidence: recentRivals.slice(0, 3).map((rival) => `${rival.title} on lap ${rival.lapNumber ?? "?"}`),
      });
    }

    const latestInterval = [...input.intervals]
      .filter((interval) => interval.driverNumber === event.driverNumber && new Date(interval.date) <= new Date(event.date))
      .sort((left, right) => right.date.localeCompare(left.date))
      .at(0);

    if ((latestInterval?.gapToAheadSeconds ?? Number.MAX_SAFE_INTEGER) < 2.5) {
      factors.push({
        id: "traffic_management",
        label: "Traffic management",
        score: 0.72,
        summary: "The team may have been trying to avoid getting stuck behind another car or to rejoin into cleaner air.",
        evidence: [
          `Gap to car ahead around the stop: ${round(latestInterval?.gapToAheadSeconds ?? 0, 2)}s`,
        ],
      });
    }
  }

  if (latestLap !== null && baseline !== null && latestLap - baseline > 0.8) {
    factors.push({
      id: "pace_drop",
      label: "Pace drop",
      score: 0.7,
      summary: "The recent lap pace had started to slip, which is a classic trigger for a pit stop or strategy change.",
      evidence: [
        `Latest representative lap: ${round(latestLap, 3)}s`,
        `Recent baseline: ${round(baseline, 3)}s`,
      ],
    });
  }

  if (nearestWeather && (nearestWeather.rainfall ?? 0) > 0) {
    factors.push({
      id: "weather_risk",
      label: "Weather risk",
      score: 0.66,
      summary: "Weather can push teams toward a safer compound choice or an earlier stop if the window looks unstable.",
      evidence: compact([
        `Rainfall sample: ${nearestWeather.rainfall}`,
        nearestWeather.trackTemperature !== null
          ? `Track temperature: ${round(nearestWeather.trackTemperature, 1)}°C`
          : null,
      ]),
    });
  } else if (nearestWeather && (nearestWeather.trackTemperature ?? 0) >= 42) {
    factors.push({
      id: "thermal_management",
      label: "Track temperature management",
      score: 0.57,
      summary: "A hot track increases degradation and overheating risk, which can make the harder tyre or an earlier stop more attractive.",
      evidence: [`Track temperature: ${round(nearestWeather.trackTemperature ?? 0, 1)}°C`],
    });
  }

  if (event.kind === "overtake_window") {
    const interval = input.intervals
      .filter((sample) => sample.driverNumber === event.driverNumber && sample.date <= event.date)
      .sort((left, right) => right.date.localeCompare(left.date))
      .at(0);

    factors.push({
      id: "attack_window",
      label: "Attack window",
      score: 0.8,
      summary: "Being within roughly one second of the car ahead usually opens an attack window, so strategy can become more aggressive.",
      evidence: compact([
        interval?.gapToAheadSeconds !== null && interval?.gapToAheadSeconds !== undefined
          ? `Gap to the car ahead: ${round(interval.gapToAheadSeconds, 2)}s`
          : null,
      ]),
    });
  }

  if (event.kind === "position_change") {
    factors.push({
      id: "track_position",
      label: "Track position swing",
      score: 0.64,
      summary: "Position changes often reflect how tyre life, pit timing, and clean air are interacting rather than pure pace alone.",
      evidence: [event.summary],
    });
  }

  if (event.kind === "radio") {
    factors.push({
      id: "radio_trigger",
      label: "Team radio trigger",
      score: 0.58,
      summary: "Radio tends to coincide with tyre complaints, traffic warnings, or strategy pivots, so it often explains why a call happens right after.",
      evidence: [event.summary],
    });
  }

  if (factors.length === 0) {
    factors.push({
      id: "contextual_reasoning",
      label: "General strategy context",
      score: 0.45,
      summary:
        "There is not enough direct telemetry around this moment to pin down one cause, so the best explanation comes from the broader race context.",
      evidence: [event.summary],
    });
  }

  return factors.sort((left, right) => right.score - left.score).slice(0, 5);
}

export function buildTemplateExplanation(
  event: TimelineEvent,
  factors: ExplanationFactor[],
  focus: FocusContext,
) {
  const lead = factors[0];
  const whatHappened = event.summary;
  const whyLikely = lead
    ? `${lead.summary} ${focus.type === "field" ? "In F1, teams usually stack several of these reasons together rather than betting on only one." : "That is usually only part of the story, but it is the strongest signal in this moment."}`
    : "This looks like a strategic reaction to the race context rather than a random stop.";

  const tradeoff = factors[1]
    ? factors[1].summary
    : "Every stop trades track position now against tyre life, pace, or flexibility later in the race.";

  const watchNext = [
    "Watch the next 3 to 5 laps for immediate lap-time gain or loss.",
    "Check whether direct rivals respond with a stop of their own.",
    event.compoundTo ? `See how quickly the ${event.compoundTo.toLowerCase()} tyre comes up to temperature.` : null,
  ].filter(Boolean) as string[];

  const confidence = lead ? round(Math.min(0.97, lead.score + 0.08), 2) : 0.45;

  return {
    whatHappened,
    whyLikely,
    tradeoff,
    watchNext,
    confidence,
  };
}

export function summarizeFocusLabel(focus: FocusContext) {
  if (focus.type === "field") {
    return "the whole field";
  }

  return focus.label;
}
