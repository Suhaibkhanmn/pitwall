import type { LiveDriverState, LiveSessionState, LiveTrackState, StrategyProjection } from "@/lib/types";
import { round } from "@/lib/utils";

function compoundLifeTarget(compound: string | null) {
  switch ((compound ?? "").toUpperCase()) {
    case "SOFT":
    case "C5":
    case "C4":
      return 16;
    case "MEDIUM":
    case "C3":
      return 25;
    case "HARD":
    case "C2":
    case "C1":
      return 34;
    case "INTERMEDIATE":
      return 20;
    case "WET":
      return 24;
    default:
      return 24;
  }
}

function estimatePitLossSeconds(track: LiveTrackState) {
  if (track.safetyCar) return 11;
  if (track.virtualSafetyCar) return 15;
  return 22;
}

function tyreGainEstimate(driver: LiveDriverState) {
  const age = driver.tyreAge ?? 0;
  const recentFade = Math.max(0, driver.recentDelta ?? 0);
  const ageGain = Math.max(0, age - 8) * 0.045;
  const compoundGain =
    (driver.compound ?? "").toUpperCase() === "SOFT"
      ? 0.05
      : (driver.compound ?? "").toUpperCase() === "HARD"
        ? 0.22
        : 0.14;

  return round(Math.min(1.8, ageGain + recentFade * 0.65 + compoundGain), 2);
}

function gapToLeaderAfterStop(driver: LiveDriverState, pitLossSeconds: number) {
  if (driver.position === 1) {
    return pitLossSeconds;
  }

  if (driver.gapToLeaderSeconds !== null) {
    return driver.gapToLeaderSeconds + pitLossSeconds;
  }

  return null;
}

function projectionSummary(input: {
  driver: LiveDriverState;
  pitLossSeconds: number | null;
  projectedRejoinPosition: number | null;
  rejoinTrafficRisk: StrategyProjection["rejoinTrafficRisk"];
  undercutThreatFrom: string | null;
  projectedFreshTyreGainSeconds: number | null;
  stopUrgency: StrategyProjection["stopUrgency"];
}) {
  const {
    driver,
    pitLossSeconds,
    projectedRejoinPosition,
    rejoinTrafficRisk,
    undercutThreatFrom,
    projectedFreshTyreGainSeconds,
    stopUrgency,
  } = input;
  const subject = driver.nameAcronym || `#${driver.driverNumber}`;
  const tyreAge = driver.tyreAge !== null ? `${driver.tyreAge}-lap` : "ageing";
  const tyreGain =
    projectedFreshTyreGainSeconds !== null ? ` with about ${projectedFreshTyreGainSeconds}s/lap of fresh-tyre gain` : "";

  if (stopUrgency === "box-now") {
    return `${subject} is in a high-pressure stop window on ${tyreAge} tyres: projected pit loss is ${pitLossSeconds ?? "unknown"}s and rejoin traffic risk is ${rejoinTrafficRisk}${tyreGain}.`;
  }

  if (undercutThreatFrom) {
    return `${subject} is vulnerable on ${tyreAge} tyres if ${undercutThreatFrom} stops first and gets fresh-tyre pace on free road${tyreGain}.`;
  }

  if (projectedRejoinPosition !== null) {
    return `${subject} would project to rejoin around P${projectedRejoinPosition}, with ${rejoinTrafficRisk} traffic risk${tyreGain}.`;
  }

  return `${subject} does not yet have a clean projected stop window.`;
}

export function enrichStrategyProjections(input: {
  session: LiveSessionState;
  track: LiveTrackState;
  drivers: LiveDriverState[];
}) {
  const { session, track, drivers } = input;
  const currentLap = session.currentLap ?? 0;
  const ordered = drivers
    .filter((driver) => driver.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
  const pitLossSeconds = estimatePitLossSeconds(track);

  return drivers.map((driver) => {
    const projectedGap = gapToLeaderAfterStop(driver, pitLossSeconds);
    let projectedRejoinPosition: number | null = null;
    let projectedRejoinGapAheadSeconds: number | null = null;

    if (projectedGap !== null) {
      const aheadAfterStop = ordered.filter(
        (candidate) =>
          candidate.driverNumber !== driver.driverNumber &&
          (candidate.gapToLeaderSeconds ?? (candidate.position === 1 ? 0 : Number.POSITIVE_INFINITY)) < projectedGap,
      );
      projectedRejoinPosition = aheadAfterStop.length + 1;
      const projectedCarAhead = aheadAfterStop.at(-1) ?? null;
      if (projectedCarAhead) {
        projectedRejoinGapAheadSeconds = round(
          projectedGap - (projectedCarAhead.gapToLeaderSeconds ?? 0),
          2,
        );
      }
    }

    const rejoinTrafficRisk: StrategyProjection["rejoinTrafficRisk"] =
      projectedRejoinGapAheadSeconds !== null && projectedRejoinGapAheadSeconds < 1.5
        ? "high"
        : projectedRejoinGapAheadSeconds !== null && projectedRejoinGapAheadSeconds < 3.5
          ? "medium"
          : "low";

    const immediateBehind = ordered.find((candidate) => candidate.position === (driver.position ?? 0) + 1) ?? null;
    const undercutThreatFrom =
      immediateBehind &&
      immediateBehind.gapToAheadSeconds !== null &&
      immediateBehind.gapToAheadSeconds <= 3.2 &&
      (driver.tyreAge ?? 0) - (immediateBehind.tyreAge ?? 0) >= 4
        ? immediateBehind.nameAcronym
        : null;

    const targetLife = compoundLifeTarget(driver.compound);
    const stintLifeRemainingLaps =
      driver.tyreAge === null ? null : Math.max(0, targetLife - driver.tyreAge);
    const projectedFreshTyreGainSeconds = tyreGainEstimate(driver);
    const stopPressure =
      (stintLifeRemainingLaps !== null && stintLifeRemainingLaps <= 2 ? 2 : 0) +
      (undercutThreatFrom ? 2 : 0) +
      (projectedFreshTyreGainSeconds >= 0.9 ? 2 : projectedFreshTyreGainSeconds >= 0.55 ? 1 : 0) +
      (rejoinTrafficRisk === "high" ? -1 : rejoinTrafficRisk === "low" ? 1 : 0) +
      (track.safetyCar || track.virtualSafetyCar ? 2 : 0);
    const rawStopUrgency: StrategyProjection["stopUrgency"] =
      stopPressure >= 5 ? "box-now" : stopPressure >= 3 ? "box-soon" : stopPressure >= 1 ? "watch" : "wait";
    const stopUrgency: StrategyProjection["stopUrgency"] =
      currentLap <= 5 && !track.safetyCar && !track.virtualSafetyCar && rawStopUrgency !== "wait"
        ? "watch"
        : rawStopUrgency;

    const strategyProjection: StrategyProjection = {
      pitLossSeconds,
      projectedRejoinPosition,
      projectedRejoinGapAheadSeconds,
      rejoinTrafficRisk,
      undercutThreatFrom,
      projectedFreshTyreGainSeconds,
      stintLifeRemainingLaps,
      stopUrgency,
      summary: projectionSummary({
        driver,
        pitLossSeconds,
        projectedRejoinPosition,
        rejoinTrafficRisk,
        undercutThreatFrom,
        projectedFreshTyreGainSeconds,
        stopUrgency,
      }),
    };

    return {
      ...driver,
      strategyProjection,
    };
  });
}
