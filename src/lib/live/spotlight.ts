import type {
  AssistantMoment,
  DriverRaceArc,
  FocusContext,
  LiveDriverState,
  LiveSessionState,
  LiveTrackState,
} from "@/lib/types";

export type SpotlightKind =
  | "quiet"
  | "safety_car"
  | "overtake"
  | "position_loss"
  | "close_battle"
  | "gap_swing"
  | "incident"
  | "pit_rejoin"
  | "fresh_attack"
  | "tyre_fade"
  | "strategy_pressure";

export type SpotlightQuestionKind =
  | "leader_breakaway"
  | "attack_window"
  | "pack_shuffle"
  | "big_mover"
  | "cheap_stop"
  | "rejoin_risk"
  | "tyre_fade"
  | "radio_call"
  | "race_complete"
  | "quiet";

export type SpotlightPublishability = "change" | "risk" | "decision" | "consequence" | "none";
export type SpotlightStoryFamily =
  | "leader"
  | "front_pack"
  | "midfield_pack"
  | "lower_pack"
  | "pit_cycle"
  | "neutralized_race"
  | "tyre_phase"
  | "race_complete"
  | "quiet";
export type SpotlightEventStrength = "quiet" | "developing" | "publishable" | "major";
export type SpotlightStrategyAngle =
  | "pace_control"
  | "attack_pressure"
  | "track_position"
  | "pit_cycle"
  | "tyre_management"
  | "neutralized";
export type SpotlightPublishMode = "scheduled_read" | "major_interrupt" | "focus_event" | "race_complete";

export interface SpotlightCandidate {
  id: string;
  kind: SpotlightKind;
  questionKind: SpotlightQuestionKind;
  driverNumber: number | null;
  teamName: string | null;
  question: string;
  answer: string;
  stakes: string;
  headline: string;
  summary: string;
  why: string;
  score: number;
  priority: number;
  confidence: number;
  immediate: boolean;
  involvedDriverNumbers: number[];
  publishability: SpotlightPublishability;
  publishReason: string;
  evidence: string[];
  storyFamily: SpotlightStoryFamily;
  eventStrength: SpotlightEventStrength;
  interruptReason: string | null;
  leaderDriverNumber: number | null;
  primaryPressureDriverNumber: number | null;
  primaryTargetDriverNumber: number | null;
  strategyAngle: SpotlightStrategyAngle;
  copyVariantKey: string;
  normalizedCopyKey: string;
  movementProgress?: { driverNumber: number; position: number; direction: "up" | "down" };
}

export interface SpotlightStory {
  storyId: string;
  questionKind: SpotlightQuestionKind;
  kind: SpotlightKind;
  lapNumber: number | null;
  question: string;
  answer: string;
  stakes: string;
  publishability: SpotlightPublishability;
  publishReason: string;
  evidence: string[];
  score: number;
  priority: number;
  immediate: boolean;
  driverNumber: number | null;
  teamName: string | null;
  involvedDriverNumbers: number[];
  storyFamily: SpotlightStoryFamily;
  eventStrength: SpotlightEventStrength;
  interruptReason: string | null;
  leaderDriverNumber: number | null;
  primaryPressureDriverNumber: number | null;
  primaryTargetDriverNumber: number | null;
  strategyAngle: SpotlightStrategyAngle;
  copyVariantKey: string;
  normalizedCopyKey: string;
  publishMode?: SpotlightPublishMode;
  publishWindow?: { minMs: number; maxMs: number; startedAtMs: number };
  focusMode?: FocusContext["type"];
  copyFamilyKey?: string;
  movementProgress?: { driverNumber: number; position: number; direction: "up" | "down" };
  startedAtMs: number;
  updatedAtMs: number;
}

export interface SpotlightDecisionState {
  activeStory: SpotlightStory | null;
  pendingStory: SpotlightStory | null;
  pendingCandidateScore: number;
  pendingQueuedAtMs: number;
  windowStartedAtMs: number;
  lastPublishedAtMs: number;
  lastMajorEventAtMs: number;
  publishedWindowStartMs: number;
  publishedCountInWindow: number;
  seenStoryIds: Record<string, number>;
  recentCopyKeys: string[];
  recentStoryKeys: string[];
  driverProgress: Record<number, { lastPosition: number; lastLap: number; direction: "up" | "down" }>;
}

export type SpotlightDecisionKind = "keep" | "update" | "publish" | "interrupt";

export function createSpotlightDecisionState(): SpotlightDecisionState {
  return {
    activeStory: null,
    pendingStory: null,
    pendingCandidateScore: 0,
    pendingQueuedAtMs: 0,
    windowStartedAtMs: 0,
    lastPublishedAtMs: 0,
    lastMajorEventAtMs: 0,
    publishedWindowStartMs: 0,
    publishedCountInWindow: 0,
    seenStoryIds: {},
    recentCopyKeys: [],
    recentStoryKeys: [],
    driverProgress: {},
  };
}

export const createSpotlightMemory = createSpotlightDecisionState;

function code(driver: LiveDriverState | null | undefined) {
  return driver?.nameAcronym?.toUpperCase() ?? "CAR";
}

function humanName(value: string) {
  return value
    .trim()
    .split(/\s+/)
    .map((part) =>
      part
        .split("-")
        .map((piece) => (piece ? `${piece[0].toUpperCase()}${piece.slice(1).toLowerCase()}` : piece))
        .join("-"),
    )
    .join(" ");
}

function driverName(driver: LiveDriverState | null | undefined) {
  if (!driver) return "the driver";
  const acronym = code(driver);
  const fullName = driver.fullName?.trim();
  return fullName && fullName.toUpperCase() !== acronym ? `${humanName(fullName)} (${acronym})` : acronym;
}

function isRaceComplete(session: LiveSessionState) {
  return Boolean(session.currentLap !== null && session.totalLaps !== null && session.currentLap >= session.totalLaps);
}

function lap(session: LiveSessionState) {
  return session.currentLap ?? 0;
}

function isOpeningPhase(session: LiveSessionState) {
  return lap(session) >= 1 && lap(session) <= 5;
}

function orderedDrivers(drivers: LiveDriverState[]) {
  return drivers
    .filter((driver) => driver.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
}

function focusMatches(candidateDrivers: number[], teamName: string | null, focus: FocusContext) {
  if (focus.type === "field") return false;
  if (focus.type === "team") return Boolean(teamName && teamName === focus.value);
  return candidateDrivers.some((driverNumber) => String(driverNumber) === focus.value);
}

function podiumBoost(driver: LiveDriverState) {
  const position = driver.position ?? 99;
  if (position <= 1) return 12;
  if (position <= 3) return 9;
  if (position <= 6) return 5;
  return 0;
}

function formatGap(value: number) {
  return `${value.toFixed(value < 1 ? 2 : 1)}s`;
}

function storyCode(driver: LiveDriverState | null | undefined) {
  return driverName(driver);
}

function stableHash(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function variantIndex(key: string, count: number) {
  return count <= 1 ? 0 : stableHash(key) % count;
}

function normalizeCopyKey(value: string) {
  return value
    .replace(/\b[A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*)+\s+\([A-Z0-9]{2,4}\)/g, "DRIVER")
    .replace(/\b[A-Z0-9]{2,4}\b/g, "DRIVER")
    .toLowerCase()
    .replace(/\b[a-z][a-z.'-]*(?:\s+[a-z][a-z.'-]*)+\s+\([a-z0-9]{2,4}\)/g, "driver")
    .replace(/\blap\s+\d+\b/g, "lap")
    .replace(/\bp\d+\b/g, "pos")
    .replace(/\b\d+(?:\.\d+)?s\b/g, "gap")
    .replace(/\b\d+(?:\.\d+)?\b/g, "num")
    .replace(/\b[A-Z]{3}\b/g, "drv")
    .replace(/\b[a-z]{3}\b/g, (match) =>
      ["the", "and", "for", "but", "not", "now", "car", "gap"].includes(match) ? match : "drv",
    )
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function recentCopyKeysWith(state: SpotlightDecisionState, story: SpotlightStory) {
  return [...state.recentCopyKeys.filter((key) => key !== story.normalizedCopyKey), story.normalizedCopyKey].slice(-14);
}

function storyRepeatKey(input: Pick<SpotlightCandidate | SpotlightStory, "storyFamily" | "strategyAngle" | "questionKind">) {
  return `${input.storyFamily}:${input.strategyAngle}:${input.questionKind}`;
}

function storyLaneKey(input: Pick<SpotlightCandidate | SpotlightStory, "kind" | "strategyAngle" | "questionKind">) {
  const lane =
    input.kind === "close_battle" || input.questionKind === "attack_window"
      ? "close_battle"
      : input.questionKind;
  return `lane:${input.strategyAngle}:${lane}`;
}

function recentStoryKeysWith(state: SpotlightDecisionState, story: SpotlightStory) {
  const key = storyRepeatKey(story);
  const laneKey = storyLaneKey(story);
  return [...state.recentStoryKeys.filter((item) => item !== key && item !== laneKey), key, laneKey].slice(-10);
}

function driverProgressWith(state: SpotlightDecisionState, story: SpotlightStory) {
  if (!story.movementProgress || story.lapNumber === null) return state.driverProgress;
  const progress = story.movementProgress;
  return {
    ...state.driverProgress,
    [progress.driverNumber]: {
      lastPosition: progress.position,
      lastLap: story.lapNumber,
      direction: progress.direction,
    },
  };
}

function isCopyRepeat(candidate: SpotlightCandidate, state: SpotlightDecisionState) {
  if (canBypassRepeatFilter(candidate)) return false;
  return state.recentCopyKeys.includes(candidate.normalizedCopyKey);
}

function isStoryRepeat(candidate: SpotlightCandidate, state: SpotlightDecisionState) {
  if (canBypassRepeatFilter(candidate)) return false;
  return state.recentStoryKeys.includes(storyRepeatKey(candidate)) || state.recentStoryKeys.includes(storyLaneKey(candidate));
}

function storyWouldRepeat(story: SpotlightStory, state: SpotlightDecisionState) {
  if (story.questionKind === "race_complete") return false;
  if (story.kind === "safety_car" || story.kind === "pit_rejoin") return false;
  return state.recentStoryKeys.includes(storyRepeatKey(story)) || state.recentStoryKeys.includes(storyLaneKey(story));
}

function isFrontBiasedFamily(family: SpotlightStoryFamily) {
  return family === "leader" || family === "front_pack";
}

function isFullFieldCoverageFamily(family: SpotlightStoryFamily) {
  return family === "midfield_pack" || family === "lower_pack" || family === "tyre_phase" || family === "pit_cycle";
}

function hasRecentFrontBias(state: SpotlightDecisionState) {
  const recentFrontReads = state.recentStoryKeys.filter((key) => key.startsWith("leader:") || key.startsWith("front_pack:"));
  return Boolean(state.activeStory && isFrontBiasedFamily(state.activeStory.storyFamily)) || recentFrontReads.length >= 2;
}

function primaryPressurePair(input: {
  ordered: LiveDriverState[];
  pressureDrivers: LiveDriverState[];
  currentByPosition: Map<number | null, LiveDriverState>;
}) {
  const pressureDriver =
    input.pressureDrivers
      .filter((driver) => driver.gapToAheadSeconds !== null)
      .slice()
      .sort((left, right) => {
        const gap = (left.gapToAheadSeconds ?? 99) - (right.gapToAheadSeconds ?? 99);
        if (gap !== 0) return gap;
        return (left.position ?? 99) - (right.position ?? 99);
      })[0] ?? null;
  const targetDriver =
    pressureDriver?.position !== null && pressureDriver?.position !== undefined
      ? input.currentByPosition.get(pressureDriver.position - 1) ?? null
      : null;

  return {
    leader: input.ordered[0] ?? null,
    pressureDriver,
    targetDriver,
  };
}

function supportNames(input: {
  drivers: LiveDriverState[];
  excluded: Array<number | null | undefined>;
  limit?: number;
}) {
  const excluded = new Set(input.excluded.filter((value): value is number => typeof value === "number"));
  return input.drivers
    .filter((driver) => !excluded.has(driver.driverNumber))
    .slice(0, input.limit ?? 2)
    .map((driver) => code(driver));
}

function leaderPressureHeadline(input: {
  session: LiveSessionState;
  leader: LiveDriverState;
  pressureDriver: LiveDriverState | null;
}) {
  const prefix = `Lap ${lap(input.session)}: `;
  if (!input.pressureDriver) return `${prefix}${driverName(input.leader)} leads the opening phase`;
  return `${prefix}${driverName(input.leader)} leads, ${driverName(input.pressureDriver)} applies pressure`;
}

function leaderPressureAnswer(input: {
  leader: LiveDriverState;
  pressureDriver: LiveDriverState | null;
  support: string[];
}) {
  if (!input.pressureDriver) {
    return `${driverName(input.leader)} leads. The question is whether the gap behind becomes real pressure or stays under control.`;
  }

  const gap =
    input.pressureDriver.gapToLeaderSeconds ??
    input.pressureDriver.gapToAheadSeconds ??
    0;
  const support = input.support.length > 0 ? `, with ${input.support.join(" and ")} close enough to stay involved` : "";
  return `${driverName(input.leader)} leads, ${driverName(input.pressureDriver)} is ${formatGap(gap)} behind${support}.`;
}

function leaderPressureStakes(input: {
  pressureDriver: LiveDriverState | null;
}) {
  if (!input.pressureDriver) {
    return "The leader wants a clean first few laps. The cars behind need to stay close enough to force a mistake.";
  }
  return "The chase only works if the car behind keeps the exits clean; a small slide can kill the run onto the straight.";
}

function packCopy(input: {
  names: string[];
  firstPosition: number;
  lastPosition: number;
  smallestGap: number;
  opening: boolean;
  leader: LiveDriverState | null;
  pressureDriver: LiveDriverState | null;
  targetDriver: LiveDriverState | null;
  support: string[];
}) {
  const leader = storyCode(input.leader);
  const pressure = storyCode(input.pressureDriver);
  const target = input.targetDriver ? storyCode(input.targetDriver) : "the car ahead";
  const tightest = formatGap(input.smallestGap);
  const seed = `${leader}:${pressure}:${target}:${input.firstPosition}:${input.lastPosition}:${input.opening}`;
  const targetIsLeader =
    input.leader !== null &&
    input.targetDriver !== null &&
    input.leader.driverNumber === input.targetDriver.driverNumber;
  const directFight =
    input.firstPosition <= 3 && targetIsLeader
      ? `${leader} leads. ${pressure} is ${tightest} behind ${target}.`
      : `${pressure} is ${tightest} behind ${target} for P${Math.max(1, input.firstPosition - 1)}.`;
  const openingAnswerVariants = [
    directFight,
    `${pressure} is close enough to make ${target} defend if the exit is clean.`,
    `${pressure} is ${tightest} behind ${target}. One clean exit puts the move on.`,
  ];
  const raceAnswerVariants = [
    directFight,
    `${pressure} is stuck behind ${target}, with only ${tightest} between them.`,
    `${target} has ${pressure} right behind at ${tightest}.`,
  ];
  const openingStakesVariants = [
    "If the move is there, take it now. If not, stop sliding around and save the tyres.",
    "The straight helps the car behind. The corners make it harder to stay close.",
    "Passing is easier now than after the gaps open up.",
    "Either make the move cleanly, or back out and look after the tyres.",
  ];
  const raceStakesVariants = [
    "If the pass does not come, the car behind just loses time.",
    "The car ahead needs clean exits. The car behind needs one good run.",
    "One small mistake can change this without a pit stop.",
    "Even failed pressure can slow both cars down.",
  ];
  const answerVariants = input.opening ? openingAnswerVariants : raceAnswerVariants;
  const stakesVariants = input.opening ? openingStakesVariants : raceStakesVariants;
  const answerIndex = variantIndex(`${seed}:answer`, answerVariants.length);
  const stakesIndex = variantIndex(`${seed}:stakes`, stakesVariants.length);

  return {
    answer: answerVariants[answerIndex],
    stakes: stakesVariants[stakesIndex],
    copyVariantKey: `pack-${answerIndex}-${stakesIndex}`,
  };
}

function leaderAnswer(leader: LiveDriverState, second: LiveDriverState) {
  const gap = second.gapToLeaderSeconds ?? 0;
  if (gap > 1) {
    return `${driverName(leader)} leads by ${formatGap(gap)} over ${driverName(second)}. That is enough to make the car behind work harder on the straight.`;
  }
  return `${driverName(leader)} leads by ${formatGap(gap)} over ${driverName(second)}. ${driverName(second)} is close enough to make the leader defend.`;
}

function leaderStakes(gap: number) {
  if (gap > 1) {
    return "If the gap stays there, the leader can drive calmer laps.";
  }
  return "Inside a second, the car behind can keep bothering the leader.";
}

function positionGainAnswer(
  driver: LiveDriverState,
  previousPosition: number,
  position: number,
  gained: number,
  previousProgress?: { lastPosition: number; lastLap: number; direction: "up" | "down" },
  raceArc?: DriverRaceArc | null,
) {
  const recentPit = recentPitContext(driver);
  const tyre = driver.compound ? `${driver.compound.toLowerCase()} tyres` : "new tyres";
  const continuingRecovery = previousProgress?.direction === "up" && previousProgress.lastPosition > position;

  if (position === 1) {
    if (raceArc?.hasSpinNote || raceArc?.hasContactNote) {
      return `${driverName(driver)} leads after recovering from trouble earlier in the race.`;
    }
    return `${driverName(driver)} leads after starting P${previousPosition}.`;
  }

  if (raceArc?.hasSpinNote) {
    const pitText = raceArc.latestPitLap ? ` after stopping on lap ${raceArc.latestPitLap}` : "";
    const spinText = raceArc.spinLap ? `lap-${raceArc.spinLap} spin` : "earlier spin";
    return `${driverName(driver)} ${continuingRecovery ? "continues the recovery" : "is recovering"} from the ${spinText}${pitText}. They are now P${position}${driver.compound ? ` on ${tyre}` : ""}.`;
  }

  if (raceArc?.hasDamageNote || raceArc?.hasContactNote) {
    const problem = raceArc.hasDamageNote ? "damage" : "contact";
    const lapText = raceArc.damageLap ?? raceArc.contactLap;
    return `${driverName(driver)} moves up to P${position} while managing ${lapText ? `lap-${lapText} ${problem}` : `earlier ${problem}`}.`;
  }

  if (recentPit) {
    const verb = continuingRecovery ? "continues the recovery" : "is moving forward";
    return `${driverName(driver)} ${verb} after stopping on lap ${recentPit}. They are now P${position} on ${tyre}.`;
  }

  if (gained === 1) {
    return `${driverName(driver)} moves up one place to P${position}.`;
  }

  return `${driverName(driver)} gains ${gained} places, from P${previousPosition} to P${position}.`;
}

function positionGainStakes(
  driver: LiveDriverState,
  ahead: LiveDriverState | null,
  gained: number,
  position: number,
  raceArc?: DriverRaceArc | null,
) {
  if (position === 1) {
    return "The job now is simple: hold the gap over a second so the car behind loses the easy tow.";
  }

  if (raceArc?.hasSpinNote || raceArc?.hasContactNote || raceArc?.hasDamageNote) {
    if (ahead) {
      return `${driverName(ahead)} is next ahead; every clean pass cuts down the time lost from the earlier problem.`;
    }
    return "The recovery is about clearing traffic without overheating the tyres behind slower cars.";
  }

  const recentPit = recentPitContext(driver);
  if (recentPit) {
    if (ahead) {
      return `${driverName(ahead)} is next ahead. If they clear that car quickly, the stop keeps paying back.`;
    }
    return "The stop only works if those newer tyres are used before the advantage fades.";
  }

  if (ahead) {
    return `${driverName(ahead)} is next ahead.`;
  }
  if (gained >= 2) {
    return "Fewer cars ahead means less time lost in traffic.";
  }
  return "Small move, but it can stop time leaking behind a slower car.";
}

function positionLossAnswer(driver: LiveDriverState, previousPosition: number, position: number, lost: number) {
  const variants = [
    `${driverName(driver)} drops from P${previousPosition} to P${position}. That puts them back into traffic and makes recovery harder.`,
    `${driverName(driver)} is down from P${previousPosition} to P${position}. Now the race becomes about clearing slower cars without using up the tyres.`,
    `${driverName(driver)} loses ${lost} places and falls to P${position}. The immediate problem is traffic, not outright pace.`,
  ];
  return variants[variantIndex(`${driver.driverNumber}:${previousPosition}:${position}:loss`, variants.length)];
}

function positionLossStakes(driver: LiveDriverState, ahead: LiveDriverState | null, lost: number) {
  if (ahead) {
    const variants = [
      `${driverName(ahead)} is the next car ahead, so recovery depends on passing cleanly instead of sitting in hot air.`,
      `The lost places cost clean road. ${driverName(driver)} needs the pass to come quickly, before the tyres heat up behind traffic.`,
      `A recovery drive is slower when every corner starts behind another rear wing.`,
    ];
    return variants[variantIndex(`${driver.driverNumber}:${ahead.driverNumber}:${lost}:loss-stakes`, variants.length)];
  }

  return "The longer the car stays in traffic, the more the tyres and battery get spent just getting back to where it started.";
}

function recentPitContext(driver: LiveDriverState) {
  const latestPitLap = driver.pitStopHistory
    ?.map((pit) => pit.lapNumber)
    .filter((lapNumber): lapNumber is number => typeof lapNumber === "number")
    .sort((left, right) => right - left)[0];

  if (latestPitLap === undefined || driver.pitStops <= 0) return null;
  if (driver.tyreAge !== null && driver.tyreAge <= 10) return latestPitLap;
  return null;
}

function attackAnswer(driver: LiveDriverState, ahead: LiveDriverState | null, gap: number, position: number) {
  if (!ahead) {
    return `${driverName(driver)} is close enough to make a move. They need one clean exit to make it possible.`;
  }

  const variants = [
    `${driverName(driver)} is ${formatGap(gap)} behind ${driverName(ahead)} for P${position - 1}. The pass needs one clean exit, not just pressure.`,
    `${driverName(driver)} is right behind ${driverName(ahead)}, gap ${formatGap(gap)}. The car ahead has to keep the exits tidy.`,
    `${driverName(driver)} has ${driverName(ahead)} within reach at ${formatGap(gap)}. One small slide from the car ahead opens the door.`,
  ];
  return variants[variantIndex(`${driver.driverNumber}:${ahead.driverNumber}:${position}:attack`, variants.length)];
}

function attackStakes(opening: boolean) {
  if (opening) {
    return "Early passes are easier before the cars spread out.";
  }
  return "Stay this close for too long and the tyres start to suffer.";
}

function cleanRaceCopy(value: string) {
  return value
    .replace(/The strategy effect is simple:\s*/gi, "")
    .replace(/The race effect is bigger than their positions:\s*/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function joinDriverNames(names: string[]) {
  if (names.length <= 1) return names[0] ?? "the cars involved";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

function driverNamesFromRaceControlText(value: string, drivers: LiveDriverState[]) {
  const names: string[] = [];
  for (const match of value.matchAll(/\b(\d+)\s*\(([A-Z]{2,4})\)/gi)) {
    const driverNumber = Number(match[1]);
    const code = match[2]?.toUpperCase();
    const driver = drivers.find((item) => item.driverNumber === driverNumber || item.nameAcronym.toUpperCase() === code);
    const name = driver ? driverName(driver) : code;
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

function humanRaceControlCopy(value: string, drivers: LiveDriverState[], mode: "headline" | "answer") {
  const cleaned = cleanRaceCopy(value);
  const names = driverNamesFromRaceControlText(cleaned, drivers);
  const involved = joinDriverNames(names);

  if (/no further action/i.test(cleaned)) {
    return mode === "headline"
      ? `No further action for ${involved}`
      : `Race control has reviewed ${involved} and closed it with no penalty.`;
  }

  if (/causing a collision|collision/i.test(cleaned)) {
    return mode === "headline"
      ? `${involved} collision noted`
      : `Race control is reviewing contact between ${involved}. No penalty has been given yet.`;
  }

  if (/noted/i.test(cleaned) && names.length > 0) {
    return mode === "headline"
      ? `Incident involving ${involved} noted`
      : `Race control is reviewing ${involved}. No penalty has been given yet.`;
  }

  return sentenceHeadline(cleaned.replace(/\s+-\s+/g, ": ").toLowerCase());
}

function momentText(moment: AssistantMoment) {
  return `${moment.title} ${moment.summary} ${moment.triggers.flatMap((trigger) => trigger.evidence).join(" ")}`.toLowerCase();
}

function weatherContext(track: LiveTrackState) {
  if ((track.rainfall ?? 0) > 0) {
    return " Rain is now a tyre call, not just background weather.";
  }

  if ((track.trackTemperature ?? 0) >= 40) {
    return ` Track temperature is ${Math.round(track.trackTemperature ?? 0)} C, so messy attacks can heat the tyres quickly.`;
  }

  return "";
}

function incidentStakes(input: {
  moment: AssistantMoment;
  driver: LiveDriverState | null;
  track: LiveTrackState;
}) {
  const text = momentText(input.moment);
  const subject = input.driver ? driverName(input.driver) : "the cars involved";
  const weather = weatherContext(input.track);

  if (text.includes("no further action")) {
    return `The review is closed. No penalty is added, so the positions on track stand.${weather}`;
  }

  if (input.moment.kind === "penalty") {
    return `Now the time gap matters. A penalty can drop a driver behind another car even if they finish ahead on the road.${weather}`;
  }

  if (input.moment.kind === "investigation") {
    return `No penalty has been given yet. If one comes, the driver may need extra seconds in hand by the flag.${weather}`;
  }

  if (text.includes("contact") || text.includes("damage")) {
    return `For ${subject}, the first check is pace. Damage can make braking less stable and overtaking harder.${weather}`;
  }

  if (text.includes("spin") || text.includes("dropped") || text.includes("position")) {
    return `For ${subject}, this becomes a recovery drive: clear cars quickly without using up the tyres in traffic.${weather}`;
  }

  if (text.includes("yellow") || text.includes("safety car")) {
    return `The field slows together, gaps shrink, and a pit stop can cost less time.${weather}`;
  }

  return `The useful clues are track position, damage, tyre temperature, and traffic.${weather}`;
}

function defaultStoryFamily(input: {
  id: string;
  kind: SpotlightKind;
  questionKind: SpotlightQuestionKind;
  driverNumber: number | null;
}): SpotlightStoryFamily {
  if (input.questionKind === "race_complete") return "race_complete";
  if (input.kind === "safety_car") return "neutralized_race";
  if (input.kind === "incident") return input.driverNumber === null ? "midfield_pack" : "lower_pack";
  if (input.kind === "pit_rejoin" || input.questionKind === "rejoin_risk") return "pit_cycle";
  if (input.kind === "tyre_fade" || input.questionKind === "tyre_fade") return "tyre_phase";
  if (input.id.startsWith("podium-") || input.questionKind === "leader_breakaway") return "front_pack";
  if (input.id.startsWith("midfield-")) return "midfield_pack";
  if (input.id.startsWith("lower-pack-")) return "lower_pack";
  if (input.kind === "quiet") return "quiet";
  return input.driverNumber === null ? "midfield_pack" : "front_pack";
}

function defaultEventStrength(input: {
  kind: SpotlightKind;
  publishability?: SpotlightPublishability;
  immediate: boolean;
}): SpotlightEventStrength {
  if (input.immediate || input.kind === "safety_car" || input.kind === "pit_rejoin") return "major";
  if (input.publishability === "none" || !input.publishability) return "quiet";
  if (input.publishability === "change" || input.publishability === "risk") return "publishable";
  return "publishable";
}

function makeCandidate(input: Omit<
  SpotlightCandidate,
  | "confidence"
  | "headline"
  | "summary"
  | "why"
  | "publishability"
  | "publishReason"
  | "evidence"
  | "storyFamily"
  | "eventStrength"
  | "interruptReason"
  | "leaderDriverNumber"
  | "primaryPressureDriverNumber"
  | "primaryTargetDriverNumber"
  | "strategyAngle"
  | "copyVariantKey"
  | "normalizedCopyKey"
  | "movementProgress"
> & {
  headline?: string;
  summary?: string;
  why?: string;
  publishability?: SpotlightPublishability;
  publishReason?: string;
  evidence?: string[];
  storyFamily?: SpotlightStoryFamily;
  eventStrength?: SpotlightEventStrength;
  interruptReason?: string | null;
  leaderDriverNumber?: number | null;
  primaryPressureDriverNumber?: number | null;
  primaryTargetDriverNumber?: number | null;
  strategyAngle?: SpotlightStrategyAngle;
  copyVariantKey?: string;
  movementProgress?: { driverNumber: number; position: number; direction: "up" | "down" };
}): SpotlightCandidate {
  const publishability = input.publishability ?? "none";
  const publishReason = input.publishReason ?? "No publishable change, risk, decision, or consequence.";
  const eventStrength = input.eventStrength ?? defaultEventStrength({ kind: input.kind, publishability, immediate: input.immediate });
  const strategyAngle =
    input.strategyAngle ??
    (input.kind === "safety_car"
      ? "neutralized"
      : input.kind === "incident"
        ? "track_position"
      : input.kind === "pit_rejoin"
        ? "pit_cycle"
        : input.kind === "tyre_fade"
          ? "tyre_management"
          : input.questionKind === "leader_breakaway"
            ? "pace_control"
            : input.kind === "close_battle"
              ? "attack_pressure"
              : "track_position");
  const copyVariantKey = input.copyVariantKey ?? `${strategyAngle}-default`;
  const normalizedCopyKey = normalizeCopyKey(`${input.answer} ${input.stakes}`);
  return {
    ...input,
    headline: input.headline ?? input.question,
    summary: input.summary ?? input.answer,
    why: input.why ?? input.stakes,
    publishability,
    publishReason,
    evidence: input.evidence ?? [],
    storyFamily: input.storyFamily ?? defaultStoryFamily(input),
    eventStrength,
    interruptReason: input.interruptReason ?? (eventStrength === "major" ? publishReason : null),
    leaderDriverNumber: input.leaderDriverNumber ?? null,
    primaryPressureDriverNumber: input.primaryPressureDriverNumber ?? input.driverNumber ?? null,
    primaryTargetDriverNumber: input.primaryTargetDriverNumber ?? null,
    strategyAngle,
    copyVariantKey,
    normalizedCopyKey,
    movementProgress: input.movementProgress,
    confidence: Math.min(0.96, Math.max(0.35, input.score / 125)),
  };
}

function storyBand(position: number | null) {
  const value = position ?? 99;
  if (value <= 3) return "podium";
  if (value <= 10) return "midfield";
  return "lower-pack";
}

function tightBattleClusters(drivers: LiveDriverState[]) {
  const sorted = drivers.slice().sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
  const clusters: LiveDriverState[][] = [];
  let cluster: LiveDriverState[] = [];

  for (const driver of sorted) {
    const position = driver.position ?? 99;
    const lastPosition = cluster.at(-1)?.position ?? 99;
    if (cluster.length === 0 || position - lastPosition <= 3) {
      cluster.push(driver);
      continue;
    }

    if (cluster.length >= 3) clusters.push(cluster);
    cluster = [driver];
  }

  if (cluster.length >= 3) clusters.push(cluster);
  return clusters;
}

function tightBattleClusterScore(cluster: LiveDriverState[], opening: boolean) {
  const positions = cluster.map((driver) => driver.position ?? 99);
  const firstPosition = Math.min(...positions);
  const tightestGap = Math.min(...cluster.map((driver) => driver.gapToAheadSeconds ?? 99));
  const band = storyBand(firstPosition);
  const bandBoost = band === "podium" ? 6 : band === "midfield" ? 12 : 10;
  const awayFromLeaderBoost = firstPosition > 6 ? 8 : 0;
  const dramaBoost = Math.max(0, Math.round((0.8 - Math.min(0.8, tightestGap)) * 48));

  return 92 + Math.min(24, cluster.length * 5) + dramaBoost + bandBoost + awayFromLeaderBoost + (opening ? 16 : 4);
}

function bestTightBattleCluster(drivers: LiveDriverState[], opening: boolean) {
  return tightBattleClusters(drivers)
    .map((cluster) => ({ cluster, score: tightBattleClusterScore(cluster, opening) }))
    .sort((left, right) => right.score - left.score)[0] ?? null;
}

export function buildSpotlightCandidates(input: {
  session: LiveSessionState;
  track: LiveTrackState;
  drivers: LiveDriverState[];
  previousDrivers?: LiveDriverState[] | null;
  focus: FocusContext;
  moments?: AssistantMoment[];
  memory?: SpotlightDecisionState | null;
  driverRaceArcs?: DriverRaceArc[];
}): SpotlightCandidate[] {
  const { session, track, drivers, previousDrivers, focus, moments = [] } = input;
  const candidates: SpotlightCandidate[] = [];
  const ordered = orderedDrivers(drivers);
  const previousByNumber = new Map((previousDrivers ?? []).map((driver) => [driver.driverNumber, driver]));
  const raceArcByDriver = new Map((input.driverRaceArcs ?? []).map((arc) => [arc.driverNumber, arc]));
  const currentByPosition = new Map(ordered.map((driver) => [driver.position, driver]));
  const opening = isOpeningPhase(session);

  if (isRaceComplete(session)) {
    const leader = ordered[0] ?? null;
    return [
      makeCandidate({
        id: "race-complete",
        kind: "quiet",
        questionKind: "race_complete",
        driverNumber: leader?.driverNumber ?? null,
        teamName: leader?.teamName ?? null,
        question: "Race finished",
        answer: leader
          ? `${code(leader)} reaches the flag first. Pitwall is now reading the completed race, not a live stop call.`
          : "The race is complete. Pitwall is now reading the completed race, not a live stop call.",
        stakes: "The final picture is order, pit timing, traffic, and tyre life.",
        score: 20,
        priority: 0,
        immediate: false,
        involvedDriverNumbers: leader ? [leader.driverNumber] : [],
        publishability: "consequence",
        publishReason: "Race has reached the final lap/result state.",
        evidence: [`Lap: ${session.currentLap}/${session.totalLaps}`],
        storyFamily: "race_complete",
        eventStrength: "major",
        interruptReason: "Race has reached the final lap/result state.",
        leaderDriverNumber: leader?.driverNumber ?? null,
        primaryPressureDriverNumber: null,
        primaryTargetDriverNumber: null,
        strategyAngle: "track_position",
      }),
    ];
  }

  if (track.safetyCar || track.virtualSafetyCar || track.redFlag) {
    const label = track.redFlag ? "Red flag" : track.safetyCar ? "Safety car" : "VSC";
    candidates.push(
      makeCandidate({
        id: "cheap-stop-window",
        kind: "safety_car",
        questionKind: "cheap_stop",
        driverNumber: null,
        teamName: null,
        question: `${label === "VSC" ? "Does the VSC" : `Does the ${label.toLowerCase()}`} make stopping cheap?`,
        answer:
          track.redFlag
            ? "The race is stopped. Tyres, repairs, and restart order become the important calls."
            : `${label} means everyone slows down. A pit stop costs less time now.`,
        stakes:
          "Older tyres are a reason to stop, but the car still has to rejoin in a usable place.",
        score: 124,
        priority: 10,
        immediate: true,
        involvedDriverNumbers: [],
        publishability: "risk",
        publishReason: `${label} changes pit-loss and restart tradeoffs.`,
        evidence: [`Track status: ${label}`],
        storyFamily: "neutralized_race",
        eventStrength: "major",
        interruptReason: `${label} changes pit-loss and restart tradeoffs.`,
        leaderDriverNumber: ordered[0]?.driverNumber ?? null,
        primaryPressureDriverNumber: null,
        primaryTargetDriverNumber: null,
        strategyAngle: "neutralized",
      }),
    );
  }

  const weatherPressureDrivers = ordered.filter(
    (driver) =>
      driver.position !== null &&
      driver.position > 1 &&
      driver.gapToAheadSeconds !== null &&
      driver.gapToAheadSeconds > 0 &&
      driver.gapToAheadSeconds <= (opening ? 0.9 : 1.2),
  );
  if ((track.rainfall ?? 0) > 0) {
    candidates.push(
      makeCandidate({
        id: "weather-rain-shift",
        kind: "strategy_pressure",
        questionKind: "tyre_fade",
        driverNumber: null,
        teamName: null,
        question: "Does the weather change the tyre call?",
        answer: "Rain is showing in the feed. Slick tyres can lose grip quickly if the track gets damp.",
        stakes: "Stop too early and the tyre is wrong. Wait too long and the car has no grip.",
        score: 93,
        priority: 7,
        immediate: false,
        involvedDriverNumbers: weatherPressureDrivers.slice(0, 4).map((driver) => driver.driverNumber),
        publishability: "risk",
        publishReason: "Rainfall changes tyre choice and grip risk.",
        evidence: [
          `Rainfall: ${track.rainfall}`,
          track.trackTemperature !== null ? `Track temperature: ${track.trackTemperature} C` : null,
        ].filter((item): item is string => Boolean(item)),
        storyFamily: "tyre_phase",
        eventStrength: "publishable",
        leaderDriverNumber: ordered[0]?.driverNumber ?? null,
        primaryPressureDriverNumber: weatherPressureDrivers[0]?.driverNumber ?? null,
        strategyAngle: "tyre_management",
      }),
    );
  } else if ((track.trackTemperature ?? 0) >= 40 && weatherPressureDrivers.length >= 2) {
    const first = weatherPressureDrivers[0];
    candidates.push(
      makeCandidate({
        id: "weather-track-temp-pressure",
        kind: "strategy_pressure",
        questionKind: "tyre_fade",
        driverNumber: first?.driverNumber ?? null,
        teamName: first?.teamName ?? null,
        question: "Is track temperature making the attack expensive?",
        answer: `Track temperature is ${track.trackTemperature} C. Cars fighting this close can slide and heat the tyres fast.`,
        stakes: "Only attack if the move is really there.",
        score: opening ? 84 : 82,
        priority: 4,
        immediate: false,
        involvedDriverNumbers: weatherPressureDrivers.slice(0, 4).map((driver) => driver.driverNumber),
        publishability: "risk",
        publishReason: "High track temperature makes close following more expensive.",
        evidence: [
          `Track temperature: ${track.trackTemperature} C`,
          `Cars in pressure range: ${weatherPressureDrivers.slice(0, 4).map((driver) => code(driver)).join(", ")}`,
        ],
        storyFamily: "tyre_phase",
        eventStrength: "publishable",
        leaderDriverNumber: ordered[0]?.driverNumber ?? null,
        primaryPressureDriverNumber: first?.driverNumber ?? null,
        strategyAngle: "tyre_management",
      }),
    );
  }

  const tightBattles = ordered.filter(
    (driver) =>
      (driver.position ?? 99) > 1 &&
      driver.gapToAheadSeconds !== null &&
      driver.gapToAheadSeconds > 0 &&
      driver.gapToAheadSeconds <= (opening ? 0.75 : 0.6),
  );
  const packBattleDrivers = tightBattles.filter((driver) => {
    const position = driver.position ?? 99;
    return tightBattles.some((other) => other.driverNumber !== driver.driverNumber && Math.abs((other.position ?? 99) - position) <= 3);
  });
  const bestPack = bestTightBattleCluster(packBattleDrivers, opening);

  if (bestPack && bestPack.cluster.length >= 3) {
    const primary = primaryPressurePair({ ordered, pressureDrivers: bestPack.cluster, currentByPosition });
    const sortedPack = bestPack.cluster
      .slice()
      .sort((left, right) => (left.position ?? 99) - (right.position ?? 99))
      .slice(0, 5);
    const names = sortedPack.map((driver) => code(driver));
    const positions = sortedPack.map((driver) => driver.position ?? 99);
    const firstPosition = Math.min(...positions);
    const lastPosition = Math.max(...positions);
    const band = storyBand(firstPosition);
    const smallestGap = Math.min(...sortedPack.map((driver) => driver.gapToAheadSeconds ?? 99));
    const supporting = supportNames({
      drivers: sortedPack,
      excluded: [
        primary.leader?.driverNumber,
        primary.pressureDriver?.driverNumber,
        primary.targetDriver?.driverNumber,
      ],
      limit: 2,
    });
    const copy = packCopy({
      names,
      firstPosition,
      lastPosition,
      smallestGap,
      opening,
      leader: primary.leader,
      pressureDriver: primary.pressureDriver,
      targetDriver: primary.targetDriver,
      support: supporting,
    });

    candidates.push(
      makeCandidate({
        id: `${band}-pack-shuffle`,
        kind: "close_battle",
        questionKind: "pack_shuffle",
        driverNumber: primary.pressureDriver?.driverNumber ?? sortedPack[0]?.driverNumber ?? null,
        teamName: primary.pressureDriver?.teamName ?? sortedPack[0]?.teamName ?? null,
        question:
          band === "podium"
            ? "Is the front group about to reshuffle?"
            : band === "midfield"
              ? "Is the midfield train about to reshuffle?"
              : "Is the lower pack about to reshuffle?",
        answer: copy.answer,
        stakes: copy.stakes,
        score: bestPack.score,
        priority: 8,
        immediate: false,
        involvedDriverNumbers: [
          primary.leader?.driverNumber,
          primary.pressureDriver?.driverNumber,
          primary.targetDriver?.driverNumber,
          ...sortedPack.map((driver) => driver.driverNumber),
        ].filter((driverNumber, index, array): driverNumber is number =>
          typeof driverNumber === "number" && array.indexOf(driverNumber) === index,
        ),
        publishability: "risk",
        publishReason: "Several cars are compressed inside attack range.",
        evidence: [
          primary.leader ? `Leader: ${code(primary.leader)}` : null,
          primary.pressureDriver && primary.targetDriver
            ? `Pressure: ${code(primary.pressureDriver)} on ${code(primary.targetDriver)}`
            : null,
          `Cars in pack: ${names.join(", ")}`,
          `Tightest gap: ${formatGap(smallestGap)}`,
        ].filter((item): item is string => Boolean(item)),
        storyFamily: band === "podium" ? "front_pack" : band === "midfield" ? "midfield_pack" : "lower_pack",
        eventStrength: "publishable",
        leaderDriverNumber: primary.leader?.driverNumber ?? null,
        primaryPressureDriverNumber: primary.pressureDriver?.driverNumber ?? null,
        primaryTargetDriverNumber: primary.targetDriver?.driverNumber ?? null,
        strategyAngle: opening ? "attack_pressure" : "track_position",
        copyVariantKey: copy.copyVariantKey,
      }),
    );
  }

  const leader = ordered[0] ?? null;
  const second = ordered[1] ?? null;
  if (
    leader &&
    second &&
    second.gapToLeaderSeconds !== null &&
    second.gapToLeaderSeconds > 0.75 &&
    second.gapToLeaderSeconds <= 1.35
  ) {
    const previousSecond = previousByNumber.get(second.driverNumber);
    const crossedOneSecond =
      previousSecond?.gapToLeaderSeconds !== null &&
      previousSecond?.gapToLeaderSeconds !== undefined &&
      previousSecond.gapToLeaderSeconds <= 1 &&
      second.gapToLeaderSeconds > 1;

    candidates.push(
      makeCandidate({
        id: "leader-breakaway",
        kind: "gap_swing",
        questionKind: "leader_breakaway",
        driverNumber: leader.driverNumber,
        teamName: leader.teamName,
        question: `Can ${code(leader)} break the one-second gap?`,
        answer: leaderAnswer(leader, second),
        stakes: leaderStakes(second.gapToLeaderSeconds),
        score: 96 + (crossedOneSecond ? 24 : 0) + podiumBoost(leader),
        priority: 6,
        immediate: false,
        involvedDriverNumbers: [leader.driverNumber, second.driverNumber],
        publishability: crossedOneSecond ? "change" : "risk",
        publishReason: crossedOneSecond
          ? "Leader crossed the one-second pressure threshold."
          : "Leader is close to the one-second pressure threshold.",
        evidence: [`Leader: ${code(leader)}`, `Gap to P2: ${formatGap(second.gapToLeaderSeconds)}`],
        storyFamily: "leader",
        eventStrength: "publishable",
        leaderDriverNumber: leader.driverNumber,
        primaryPressureDriverNumber: second.driverNumber,
        primaryTargetDriverNumber: leader.driverNumber,
        strategyAngle: "pace_control",
      }),
    );
  }

  for (const driver of ordered) {
    const position = driver.position ?? 99;
    const previous = previousByNumber.get(driver.driverNumber);
    const raceArc = raceArcByDriver.get(driver.driverNumber) ?? null;
    const ahead = currentByPosition.get(position - 1) ?? null;
    const focusBoost = focusMatches([driver.driverNumber, ahead?.driverNumber ?? -1], driver.teamName, focus) ? 30 : 0;
    const openingBoost = opening ? 16 : 0;

    if (previous?.position !== null && previous?.position !== undefined && position !== 99) {
      const gained = previous.position - position;
      if (gained > 0) {
        candidates.push(
          makeCandidate({
            id: `big-mover-${driver.driverNumber}`,
            kind: "overtake",
            questionKind: "big_mover",
            driverNumber: driver.driverNumber,
            teamName: driver.teamName,
            question: gained === 1 ? `Has ${code(driver)} escaped the traffic?` : `Has ${code(driver)} changed the race order?`,
            answer: positionGainAnswer(driver, previous.position, position, gained, input.memory?.driverProgress[driver.driverNumber], raceArc),
            stakes: positionGainStakes(driver, ahead, gained, position, raceArc),
            score: 102 + gained * 14 + openingBoost + focusBoost + podiumBoost(driver),
            priority: 9,
            immediate: gained >= 2 || position === 1,
            involvedDriverNumbers: [driver.driverNumber],
            publishability: "consequence",
            publishReason: `${code(driver)} gained ${gained} position${gained === 1 ? "" : "s"}.`,
            evidence: [`Driver: ${driverName(driver)}`, `Position: P${previous.position} to P${position}`],
            storyFamily: position <= 3 ? "front_pack" : position <= 10 ? "midfield_pack" : "lower_pack",
            eventStrength: gained >= 2 || position === 1 ? "major" : "publishable",
            interruptReason: gained >= 2 || position === 1 ? `${code(driver)} gained ${gained} position${gained === 1 ? "" : "s"}.` : null,
            leaderDriverNumber: ordered[0]?.driverNumber ?? null,
            primaryPressureDriverNumber: driver.driverNumber,
            primaryTargetDriverNumber: ahead?.driverNumber ?? null,
            strategyAngle: position === 1 ? "pace_control" : "track_position",
            movementProgress: { driverNumber: driver.driverNumber, position, direction: "up" },
          }),
        );
      } else if (gained < 0 && Math.abs(gained) >= 2) {
        candidates.push(
          makeCandidate({
            id: `position-loss-${driver.driverNumber}`,
            kind: "position_loss",
            questionKind: "big_mover",
            driverNumber: driver.driverNumber,
            teamName: driver.teamName,
            question: `Why is ${code(driver)} sliding back?`,
            answer: positionLossAnswer(driver, previous.position, position, Math.abs(gained)),
            stakes: positionLossStakes(driver, ahead, Math.abs(gained)),
            score: 82 + Math.abs(gained) * 8 + openingBoost + focusBoost,
            priority: 7,
            immediate: Math.abs(gained) >= 3,
            involvedDriverNumbers: [driver.driverNumber],
            publishability: "consequence",
            publishReason: `${code(driver)} lost ${Math.abs(gained)} positions.`,
            evidence: [`Driver: ${driverName(driver)}`, `Position: P${previous.position} to P${position}`],
            storyFamily: position <= 3 ? "front_pack" : position <= 10 ? "midfield_pack" : "lower_pack",
            eventStrength: Math.abs(gained) >= 3 ? "major" : "publishable",
            interruptReason: Math.abs(gained) >= 3 ? `${code(driver)} lost ${Math.abs(gained)} positions.` : null,
            leaderDriverNumber: ordered[0]?.driverNumber ?? null,
            primaryPressureDriverNumber: driver.driverNumber,
            primaryTargetDriverNumber: ahead?.driverNumber ?? null,
            strategyAngle: "track_position",
            movementProgress: { driverNumber: driver.driverNumber, position, direction: "down" },
          }),
        );
      }
    }

    if (position > 1 && driver.gapToAheadSeconds !== null && driver.gapToAheadSeconds > 0 && driver.gapToAheadSeconds <= 1.1) {
      const gap = driver.gapToAheadSeconds;
      const drama = gap <= 0.3 ? 30 : gap <= 0.5 ? 22 : gap <= 0.8 ? 13 : 6;
      candidates.push(
        makeCandidate({
          id: `${storyBand(position)}-attack-window`,
          kind: "close_battle",
          questionKind: "attack_window",
          driverNumber: driver.driverNumber,
          teamName: driver.teamName,
          question: ahead
            ? `Can ${code(driver)} clear ${code(ahead)} before the tyres overheat?`
            : `Can ${code(driver)} make the move?`,
          answer: attackAnswer(driver, ahead, gap, position),
          stakes: attackStakes(opening),
          score: 70 + drama + openingBoost + focusBoost + podiumBoost(driver),
          priority: gap <= 0.5 ? 8 : 6,
          immediate: false,
          involvedDriverNumbers: ahead ? [driver.driverNumber, ahead.driverNumber] : [driver.driverNumber],
          publishability: gap <= 0.5 ? "risk" : "none",
          publishReason: gap <= 0.5
            ? `${code(driver)} is close enough to create attack and tyre-temperature risk.`
            : "Close, but not enough for a hero story without a threshold change.",
          evidence: [
            ordered[0] ? `Leader: ${code(ordered[0])}` : null,
            ahead ? `Pressure: ${code(driver)} on ${code(ahead)}` : null,
            `Gap ahead: ${formatGap(gap)}`,
            `Position: P${position}`,
          ].filter((item): item is string => Boolean(item)),
          storyFamily: storyBand(position) === "podium" ? "front_pack" : storyBand(position) === "midfield" ? "midfield_pack" : "lower_pack",
          eventStrength: gap <= 0.5 ? "publishable" : "developing",
          leaderDriverNumber: ordered[0]?.driverNumber ?? null,
          primaryPressureDriverNumber: driver.driverNumber,
          primaryTargetDriverNumber: ahead?.driverNumber ?? null,
          strategyAngle: "attack_pressure",
        }),
      );
    }

    if (
      previous?.gapToAheadSeconds !== null &&
      previous?.gapToAheadSeconds !== undefined &&
      driver.gapToAheadSeconds !== null &&
      driver.gapToAheadSeconds > 0
    ) {
      const closedBy = previous.gapToAheadSeconds - driver.gapToAheadSeconds;
      if (closedBy >= 0.6 && driver.gapToAheadSeconds <= 1.6) {
        candidates.push(
          makeCandidate({
            id: `${storyBand(position)}-closing-gap`,
            kind: "gap_swing",
            questionKind: "attack_window",
            driverNumber: driver.driverNumber,
            teamName: driver.teamName,
            question: ahead ? `Is ${code(driver)} close enough to force ${code(ahead)} defensive?` : "Is the gap closing into attack range?",
            answer: `${code(driver)} took ${formatGap(closedBy)} out of the gap and is now ${formatGap(driver.gapToAheadSeconds)} behind ${ahead ? code(ahead) : "the car ahead"}.`,
            stakes: "A closing gap can force the car ahead to defend, which costs battery and tyre temperature even before the pass happens.",
            score: 68 + Math.min(24, closedBy * 12) + openingBoost + focusBoost,
            priority: 6,
            immediate: closedBy >= 1.4,
            involvedDriverNumbers: ahead ? [driver.driverNumber, ahead.driverNumber] : [driver.driverNumber],
            publishability: "change",
            publishReason: `${code(driver)} closed the gap materially.`,
            evidence: [
              ordered[0] ? `Leader: ${code(ordered[0])}` : null,
              ahead ? `Pressure: ${code(driver)} on ${code(ahead)}` : null,
              `Closed by: ${formatGap(closedBy)}`,
              `Current gap: ${formatGap(driver.gapToAheadSeconds)}`,
            ].filter((item): item is string => Boolean(item)),
            storyFamily: storyBand(position) === "podium" ? "front_pack" : storyBand(position) === "midfield" ? "midfield_pack" : "lower_pack",
            eventStrength: closedBy >= 1.4 ? "major" : "publishable",
            interruptReason: closedBy >= 1.4 ? `${code(driver)} closed the gap by ${formatGap(closedBy)}.` : null,
            leaderDriverNumber: ordered[0]?.driverNumber ?? null,
            primaryPressureDriverNumber: driver.driverNumber,
            primaryTargetDriverNumber: ahead?.driverNumber ?? null,
            strategyAngle: "attack_pressure",
          }),
        );
      }
    }

    if (
      previous &&
      (driver.pitStops > previous.pitStops ||
        (previous.compound && driver.compound && previous.compound !== driver.compound && (driver.tyreAge ?? 99) <= 2))
    ) {
      const tyreText = driver.compound ? ` on ${driver.compound.toLowerCase()} tyres` : "";
      const gripText = driver.compound ? "the new grip" : "the stop";
      const rejoinAnswer =
        raceArc?.hasSpinNote
          ? `${driverName(driver)} rejoins P${position}${tyreText} after the earlier spin. The job now is to clear traffic before the tyre advantage fades.`
          : raceArc?.hasDamageNote || raceArc?.hasContactNote
            ? `${driverName(driver)} rejoins P${position}${tyreText} after the earlier contact. Now the timing tells us whether the car still has enough pace to recover.`
            : `${driverName(driver)} rejoins P${position}${tyreText}. Now the question is whether ${gripText} clears traffic quickly enough.`;
      candidates.push(
        makeCandidate({
          id: `rejoin-risk-${driver.driverNumber}`,
          kind: "pit_rejoin",
          questionKind: "rejoin_risk",
          driverNumber: driver.driverNumber,
          teamName: driver.teamName,
          question: `Did the stop put ${driverName(driver)} into traffic?`,
          answer: rejoinAnswer,
          stakes:
            driver.strategyProjection?.projectedRejoinPosition
              ? `The projected rejoin was around P${driver.strategyProjection.projectedRejoinPosition}; the live order now tells us whether the stop bought position or pace.`
              : "A stop only works if the car rejoins with enough road to use the fresh tyre.",
          score: 105 + focusBoost + podiumBoost(driver),
          priority: 9,
          immediate: true,
          involvedDriverNumbers: [driver.driverNumber],
          publishability: "consequence",
          publishReason: `${driverName(driver)} completed a stop and rejoined the race order.`,
          evidence: [`Rejoined: P${position}`, driver.compound ? `Tyre: ${driver.compound}` : "Tyre changed"],
          storyFamily: "pit_cycle",
          eventStrength: "major",
          interruptReason: `${driverName(driver)} completed a stop and rejoined the race order.`,
          leaderDriverNumber: ordered[0]?.driverNumber ?? null,
          primaryPressureDriverNumber: driver.driverNumber,
          primaryTargetDriverNumber: ahead?.driverNumber ?? null,
          strategyAngle: "pit_cycle",
        }),
      );
    }

    if (!opening && driver.tyreAge !== null && driver.tyreAge >= 16 && (driver.recentDelta ?? 0) >= 0.45) {
      candidates.push(
        makeCandidate({
          id: `tyre-fade-${storyBand(driver.position)}`,
          kind: "tyre_fade",
          questionKind: "tyre_fade",
          driverNumber: driver.driverNumber,
          teamName: driver.teamName,
          question: `Are the older tyres starting to fade?`,
          answer: `${code(driver)} is on ${driver.tyreAge}-lap ${driver.compound?.toLowerCase() ?? "used"} tyres and has lost about ${(driver.recentDelta ?? 0).toFixed(1)}s recently.`,
          stakes: "That is when staying out protects track position, but each slow lap makes the stop harder to delay.",
          score: 64 + Math.min(20, (driver.recentDelta ?? 0) * 10) + focusBoost,
          priority: 5,
          immediate: false,
          involvedDriverNumbers: [driver.driverNumber],
          publishability: "risk",
          publishReason: `${code(driver)} is showing tyre fade risk.`,
          evidence: [`Tyre age: ${driver.tyreAge} laps`, `Recent delta: +${(driver.recentDelta ?? 0).toFixed(1)}s`],
          storyFamily: "tyre_phase",
          eventStrength: "publishable",
          leaderDriverNumber: ordered[0]?.driverNumber ?? null,
          primaryPressureDriverNumber: driver.driverNumber,
          primaryTargetDriverNumber: ahead?.driverNumber ?? null,
          strategyAngle: "tyre_management",
        }),
      );
    }
  }

  for (const moment of moments) {
    if (opening && (moment.kind === "undercut_window" || moment.kind === "traffic_risk")) {
      continue;
    }

    const isRadioMoment = moment.kind === "radio_message";
    const involvedMomentDrivers = moment.driverNumbers ?? (moment.driverNumber ? [moment.driverNumber] : []);
    const driver = moment.driverNumber
      ? drivers.find((item) => item.driverNumber === moment.driverNumber) ?? null
      : null;
    const focusBoost = focusMatches(involvedMomentDrivers, moment.teamName, focus) ? 28 : 0;
    const kind: SpotlightKind =
      isRadioMoment
        ? "strategy_pressure"
        : moment.kind === "neutralized_stop"
        ? "safety_car"
        : moment.kind === "incident" || moment.kind === "investigation" || moment.kind === "penalty"
          ? "incident"
        : moment.kind === "pit_stop" || moment.kind === "compound_change"
          ? "pit_rejoin"
          : moment.kind === "pace_cliff"
              ? "tyre_fade"
              : moment.kind === "attack_phase"
                ? "close_battle"
                : "strategy_pressure";
    const base = isRadioMoment ? 92 : kind === "incident" ? 126 : kind === "safety_car" ? 110 : kind === "pit_rejoin" ? 96 : kind === "strategy_pressure" ? 74 : 68;
    const readableSummary =
      kind === "incident"
        ? humanRaceControlCopy(moment.summary, drivers, "answer")
        : cleanRaceCopy(moment.summary);
    const readableStakes =
      isRadioMoment
        ? moment.watchNext[0] || "Treat the radio as a clue, then check whether the timing picture backs it up."
        : kind === "incident"
          ? incidentStakes({ moment, driver, track })
          : moment.triggers[0]?.evidence?.join("; ") || moment.watchNext[0] || "This is the clearest race point in the current timing picture.";

    candidates.push(
      makeCandidate({
        id:
          kind === "safety_car"
            ? "cheap-stop-window"
            : kind === "pit_rejoin"
              ? `rejoin-risk-${moment.driverNumber ?? "field"}`
              : kind === "incident"
                ? moment.momentId
              : kind === "tyre_fade"
                ? "tyre-fade-field"
                : kind === "close_battle"
                  ? `${storyBand(driver?.position ?? null)}-attack-window`
                  : `strategy-question-${moment.driverNumber ?? "field"}`,
        kind,
        questionKind:
          isRadioMoment
            ? "radio_call"
            : kind === "safety_car"
            ? "cheap_stop"
            : kind === "pit_rejoin"
              ? "rejoin_risk"
              : kind === "incident"
                ? "big_mover"
              : kind === "tyre_fade"
                ? "tyre_fade"
                : kind === "close_battle"
                  ? "attack_window"
                  : "quiet",
        driverNumber: moment.driverNumber,
        teamName: moment.teamName,
        question:
          isRadioMoment
            ? moment.title
            : kind === "safety_car"
            ? cleanRaceCopy(moment.title)
            : kind === "incident"
              ? humanRaceControlCopy(moment.title, drivers, "headline")
            : kind === "pit_rejoin" && driver
              ? `Did the stop put ${driverName(driver)} into traffic?`
              : kind === "tyre_fade"
                ? "Are the older tyres starting to fade?"
                : kind === "close_battle" && driver
                  ? `Can ${driverName(driver)} clear the car ahead before the tyres overheat?`
                  : "What is the strategy question now?",
        answer: readableSummary,
        stakes: readableStakes,
        score: base + moment.confidence * 18 + focusBoost,
        priority: isRadioMoment ? 7 : kind === "incident" ? 10 : kind === "safety_car" ? 9 : kind === "pit_rejoin" ? 8 : 5,
        immediate: !isRadioMoment && (kind === "incident" || kind === "safety_car" || kind === "pit_rejoin"),
        involvedDriverNumbers: involvedMomentDrivers,
        publishability:
          isRadioMoment
            ? "risk"
            : kind === "incident" ? "consequence" : kind === "safety_car" ? "risk" : kind === "pit_rejoin" ? "consequence" : kind === "tyre_fade" ? "risk" : "none",
        publishReason:
          isRadioMoment
            ? "Team radio supplied a strategy clue."
            : kind === "safety_car"
            ? "Neutralized race changes pit-loss risk."
            : kind === "incident"
              ? "Incident layer supplied a race-changing event."
            : kind === "pit_rejoin"
              ? "Pit or tyre event created a rejoin consequence."
              : kind === "tyre_fade"
                ? "Tyre fade risk is active."
                : "Assistant moment is contextual, not independently publishable.",
        evidence: moment.triggers.flatMap((trigger) => trigger.evidence).slice(0, 4),
        storyFamily:
          kind === "safety_car"
            ? "neutralized_race"
            : kind === "incident" || isRadioMoment
              ? driver?.position && driver.position <= 3
                ? "front_pack"
                : driver?.position && driver.position <= 10
                  ? "midfield_pack"
                  : "lower_pack"
            : kind === "pit_rejoin"
              ? "pit_cycle"
              : kind === "tyre_fade"
                ? "tyre_phase"
                : driver?.position && driver.position <= 3
                  ? "front_pack"
                  : driver?.position && driver.position <= 10
                    ? "midfield_pack"
                    : kind === "close_battle"
                      ? "lower_pack"
                      : "quiet",
        eventStrength:
          isRadioMoment
            ? "publishable"
            : kind === "incident" || kind === "safety_car" || kind === "pit_rejoin" ? "major" : kind === "tyre_fade" ? "publishable" : "developing",
        interruptReason: !isRadioMoment && (kind === "incident" || kind === "safety_car" || kind === "pit_rejoin") ? readableSummary : null,
        leaderDriverNumber: ordered[0]?.driverNumber ?? null,
        primaryPressureDriverNumber: driver?.driverNumber ?? moment.driverNumber ?? null,
        primaryTargetDriverNumber:
          driver?.position !== null && driver?.position !== undefined
            ? currentByPosition.get(driver.position - 1)?.driverNumber ?? null
            : null,
        strategyAngle:
          kind === "safety_car"
            ? "neutralized"
            : isRadioMoment
              ? "tyre_management"
            : kind === "incident"
              ? "track_position"
            : kind === "pit_rejoin"
              ? "pit_cycle"
              : kind === "tyre_fade"
                ? "tyre_management"
                : kind === "close_battle"
                  ? "attack_pressure"
                  : "track_position",
      }),
    );
  }

  candidates.push(buildQuietCandidate(session, ordered, focus));
  return focusGateCandidates(candidates, ordered, focus, session)
    .map((candidate) => ({
      ...candidate,
      evidence: candidate.evidence.some((item) => /^Lap:/i.test(item))
        ? candidate.evidence
        : [`Lap: ${session.currentLap ?? "?"}/${session.totalLaps ?? "?"}`, ...candidate.evidence],
    }))
    .sort((left, right) => right.score - left.score);
}

function buildQuietCandidate(
  session: LiveSessionState,
  ordered: LiveDriverState[],
  focus: FocusContext,
): SpotlightCandidate {
  const leader = ordered[0] ?? null;
  const second = ordered[1] ?? null;
  const support = supportNames({
    drivers: ordered.slice(2, 6),
    excluded: [leader?.driverNumber, second?.driverNumber],
    limit: 2,
  });
  const focused =
    focus.type === "driver"
      ? ordered.find((driver) => String(driver.driverNumber) === focus.value) ?? null
      : null;

  if (focused) {
    const ahead = ordered.find((driver) => driver.position === (focused.position ?? 99) - 1) ?? null;
    const behind = ordered.find((driver) => driver.position === (focused.position ?? -99) + 1) ?? null;
    const gapAhead =
      focused.position === 1
        ? "leading"
        : focused.gapToAheadSeconds !== null && focused.gapToAheadSeconds > 0
          ? `${formatGap(focused.gapToAheadSeconds)} behind ${ahead ? code(ahead) : "the car ahead"}`
          : "with the gap ahead unclear";
    const gapBehind =
      behind?.gapToAheadSeconds !== null && behind?.gapToAheadSeconds !== undefined
        ? `${code(behind)} ${formatGap(behind.gapToAheadSeconds)} behind`
        : null;
    return makeCandidate({
      id: `quiet-driver-${focused.driverNumber}`,
      kind: "quiet",
      questionKind: "quiet",
      driverNumber: focused.driverNumber,
      teamName: focused.teamName,
      question: `${code(focused)} status`,
      answer: `${code(focused)} is P${focused.position ?? "?"}, ${gapAhead}${gapBehind ? `, with ${gapBehind}` : ""}.`,
      stakes:
        focused.position === 1
          ? "The job is pace control: build enough margin without asking too much from the tyres."
          : "The useful clue is whether the gap ahead moves into attack range or the car behind starts forcing defence.",
      score: 18,
      priority: 1,
      immediate: false,
      involvedDriverNumbers: [focused.driverNumber],
      publishability: "none",
      publishReason: "Selected driver is important context, but no publishable event is active.",
      evidence: [`Position: P${focused.position ?? "?"}`],
      storyFamily: "quiet",
      eventStrength: "quiet",
      leaderDriverNumber: leader?.driverNumber ?? null,
      primaryPressureDriverNumber: focused.driverNumber,
      strategyAngle: "tyre_management",
    });
  }

  if (focus.type === "team") {
    const teamDrivers = ordered.filter((driver) => driver.teamName === focus.value);
    const primary = teamDrivers[0] ?? null;
    const teammate = teamDrivers[1] ?? null;
    if (primary) {
      const ahead = ordered.find((driver) => driver.position === (primary.position ?? 99) - 1) ?? null;
      const gapAhead =
        primary.position === 1
          ? "leading"
          : primary.gapToAheadSeconds !== null && primary.gapToAheadSeconds > 0
            ? `${formatGap(primary.gapToAheadSeconds)} behind ${ahead ? code(ahead) : "the car ahead"}`
            : "with the gap ahead unclear";
      return makeCandidate({
        id: `quiet-team-${focus.value}`,
        kind: "quiet",
        questionKind: "quiet",
        driverNumber: primary.driverNumber,
        teamName: primary.teamName,
        question: `${focus.label} status`,
        answer: teammate
          ? `${code(primary)} is P${primary.position ?? "?"}, ${gapAhead}; ${code(teammate)} is P${teammate.position ?? "?"}.`
          : `${code(primary)} is P${primary.position ?? "?"}, ${gapAhead}.`,
        stakes: "The team read is whether either car gets pulled into a fight, splits tyre life, or creates a pit-window choice.",
        score: 18,
        priority: 1,
        immediate: false,
        involvedDriverNumbers: teamDrivers.map((driver) => driver.driverNumber),
        publishability: "none",
        publishReason: "Selected team is important context, but no publishable event is active.",
        evidence: teamDrivers.map((driver) => `${code(driver)}: P${driver.position ?? "?"}`),
        storyFamily: "quiet",
        eventStrength: "quiet",
        leaderDriverNumber: leader?.driverNumber ?? null,
        primaryPressureDriverNumber: primary.driverNumber,
        primaryTargetDriverNumber: ahead?.driverNumber ?? null,
        strategyAngle: "track_position",
      });
    }
  }

  return makeCandidate({
    id: isOpeningPhase(session) ? "opening-control" : "quiet-field",
    kind: "quiet",
    questionKind: "quiet",
    driverNumber: leader?.driverNumber ?? null,
    teamName: leader?.teamName ?? null,
    question:
      isOpeningPhase(session) && leader
        ? leaderPressureHeadline({ session, leader, pressureDriver: second })
        : leader
          ? `${code(leader)} leads the race picture`
          : "What is the race waiting for?",
    answer:
      leader
        ? leaderPressureAnswer({ leader, pressureDriver: second, support })
        : "No strong strategy trigger is active right now. Pitwall is waiting for a gap, tyre drop, stop, or safety-car shift to make the race speak.",
    stakes: leader
      ? leaderPressureStakes({ pressureDriver: second })
      : "A calm read is better than fake drama when the timing picture is stable.",
    score: 12,
    priority: 0,
    immediate: false,
    involvedDriverNumbers: leader ? [leader.driverNumber] : [],
    publishability: "none",
    publishReason: "Race state is stable; no change, risk, decision, or consequence is active.",
    evidence: leader ? [`Leader: ${code(leader)}`] : [],
    storyFamily: "quiet",
    eventStrength: "quiet",
    leaderDriverNumber: leader?.driverNumber ?? null,
    primaryPressureDriverNumber: second?.driverNumber ?? null,
    primaryTargetDriverNumber: leader?.driverNumber ?? null,
    strategyAngle: "pace_control",
  });
}

function focusGateCandidates(
  candidates: SpotlightCandidate[],
  ordered: LiveDriverState[],
  focus: FocusContext,
  session: LiveSessionState,
) {
  if (focus.type === "field") return candidates;

  const teamDriverNumbers =
    focus.type === "team"
      ? new Set(ordered.filter((driver) => driver.teamName === focus.value).map((driver) => driver.driverNumber))
      : new Set<number>();

  const isGlobalMajor = (candidate: SpotlightCandidate) =>
    candidate.questionKind === "race_complete" || candidate.kind === "safety_car";

  const matchesFocus = (candidate: SpotlightCandidate) => {
    if (isGlobalMajor(candidate)) return true;
    if (focus.type === "driver") {
      const selected = Number(focus.value);
      return (
        candidate.driverNumber === selected ||
        candidate.involvedDriverNumbers.includes(selected) ||
        candidate.leaderDriverNumber === selected ||
        candidate.primaryPressureDriverNumber === selected ||
        candidate.primaryTargetDriverNumber === selected
      );
    }

    return (
      candidate.teamName === focus.value ||
      candidate.involvedDriverNumbers.some((driverNumber) => teamDriverNumbers.has(driverNumber)) ||
      (candidate.driverNumber !== null && teamDriverNumbers.has(candidate.driverNumber))
    );
  };

  const gated = candidates.filter(matchesFocus);
  if (gated.length > 0) return gated;
  return [buildQuietCandidate(session, ordered, focus)];
}

function meaningfulCandidates(candidates: SpotlightCandidate[]) {
  const nonQuiet = candidates.filter((candidate) => candidate.kind !== "quiet" && candidate.score >= 55);
  return nonQuiet.length > 0 ? nonQuiet : candidates.filter((candidate) => candidate.kind === "quiet");
}

function publishabilityRank(value: SpotlightPublishability) {
  if (value === "consequence") return 4;
  if (value === "decision") return 3;
  if (value === "risk") return 2;
  if (value === "change") return 1;
  return 0;
}

function sentenceHeadline(value: string) {
  return value.length > 0 ? `${value[0].toUpperCase()}${value.slice(1)}` : value;
}

function pressureParts(value: string | null | undefined) {
  const match = value?.match(/^([A-Z0-9]{2,3})\s+on\s+([A-Z0-9]{2,3})$/i);
  return match ? { attacker: match[1].toUpperCase(), target: match[2].toUpperCase() } : null;
}

function headlineForCandidate(candidate: SpotlightCandidate, lapNumber: number | null) {
  if (candidate.questionKind === "race_complete") return "Race finished";
  if (candidate.kind === "quiet") return sentenceHeadline(candidate.question);

  const prefix = lapNumber ? `Lap ${lapNumber}: ` : "";

  if (candidate.kind === "safety_car") {
    const cleanedQuestion = cleanRaceCopy(candidate.question).replace(/\?$/, "");
    const stopSubject =
      candidate.answer.match(/^([A-Z0-9]{2,4})\s+is\s+in\s+a\s+high-pressure stop window/i)?.[1] ??
      candidate.answer.match(/^([A-Z0-9]{2,4})\s+can\s+stop/i)?.[1] ??
      null;
    if (candidate.driverNumber !== null || /stop window|projected pit loss|rejoin/i.test(candidate.answer)) {
      return `${prefix}${sentenceHeadline(stopSubject ? `${stopSubject} has a cheaper stop window` : cleanedQuestion)}`;
    }
    return `${prefix}safety car makes pit stops cheaper`;
  }

  if (candidate.kind === "incident") {
    return `${prefix}${sentenceHeadline(candidate.question.replace(/\?$/, ""))}`;
  }

  if (candidate.kind === "pit_rejoin") {
    const rejoined = candidate.evidence.find((item) => /^Rejoined:/i.test(item))?.replace(/^Rejoined:\s*/i, "");
    const subject = candidate.question.match(/put\s+([A-Z0-9]+)\s+into traffic/i)?.[1];
    if (subject && rejoined) return `${prefix}${subject} rejoins ${rejoined}`;
    if (subject) return `${prefix}${subject} comes out in traffic`;
    return `${prefix}pit cycle changes the order`;
  }

  if (candidate.questionKind === "pack_shuffle") {
    const leader = candidate.evidence.find((item) => /^Leader:/i.test(item))?.replace(/^Leader:\s*/i, "");
    const pressure = candidate.evidence.find((item) => /^Pressure:/i.test(item))?.replace(/^Pressure:\s*/i, "");
    const parts = pressureParts(pressure);
    if (parts?.target && leader && parts.target === leader) return `${prefix}${leader} under pressure`;
    if (parts && candidate.storyFamily !== "front_pack") return `${prefix}${parts.attacker} closes on ${parts.target}`;
    if (parts) return `${prefix}${parts.attacker} closes on ${parts.target}`;
    return `${prefix}${candidate.storyFamily === "front_pack" ? "front group compresses" : "pack starts to bunch up"}`;
  }

  if (candidate.questionKind === "leader_breakaway") {
    const leader = candidate.evidence.find((item) => /^Leader:/i.test(item))?.replace(/^Leader:\s*/i, "");
    return leader ? `${prefix}${leader} tries to control the gap` : `${prefix}leader gap becomes the question`;
  }

  if (candidate.questionKind === "radio_call") {
    return `${prefix}${sentenceHeadline(candidate.question.replace(/\?$/, ""))}`;
  }

  if (candidate.questionKind === "big_mover") {
    const position = candidate.evidence.find((item) => /^Position:/i.test(item));
    const positionMatch = position?.match(/P(\d+)\s+to\s+P(\d+)/i);
    if (positionMatch && candidate.driverNumber !== null) {
      const driver = candidate.evidence.find((item) => /^Driver:/i.test(item))?.replace(/^Driver:\s*/i, "");
      const from = Number(positionMatch[1]);
      const to = Number(positionMatch[2]);
      if (to === 1) return `${prefix}${driver ?? "leader"} leads`;
      if (to < from) {
        const gained = from - to;
        return gained > 1
          ? `${prefix}${driver ?? "race order"} gains ${gained} places to P${to}`
          : `${prefix}${driver ?? "race order"} up to P${to}`;
      }
      return `${prefix}${driver ?? "race order"} drops to P${to}`;
    }
    return `${prefix}race order changes`;
  }

  if (candidate.questionKind === "attack_window") {
    const pressure = candidate.evidence.find((item) => /^Pressure:/i.test(item))?.replace(/^Pressure:\s*/i, "");
    const leader = candidate.evidence.find((item) => /^Leader:/i.test(item))?.replace(/^Leader:\s*/i, "");
    const parts = pressureParts(pressure);
    if (parts?.target && leader && parts.target === leader) return `${prefix}${leader} under pressure`;
    if (parts) return `${prefix}${parts.attacker} closes on ${parts.target}`;
    return `${prefix}one fight moves into range`;
  }

  if (candidate.questionKind === "tyre_fade") {
    if (candidate.id.startsWith("weather-")) {
      return `${prefix}track conditions start to matter`;
    }
    return `${prefix}older tyres start to matter`;
  }

  return `${prefix}${sentenceHeadline(candidate.question)}`;
}

function toStory(
  candidate: SpotlightCandidate,
  startedAtMs: number,
  updatedAtMs: number,
  lapNumber: number | null,
  options: {
    publishMode?: SpotlightPublishMode;
    publishWindow?: { minMs: number; maxMs: number; startedAtMs: number };
    focusMode?: FocusContext["type"];
  } = {},
): SpotlightStory {
  return {
    storyId: candidate.id,
    questionKind: candidate.questionKind,
    kind: candidate.kind,
    lapNumber,
    question: headlineForCandidate(candidate, lapNumber),
    answer: candidate.answer,
    stakes: candidate.stakes,
    publishability: candidate.publishability,
    publishReason: candidate.publishReason,
    evidence: candidate.evidence,
    score: candidate.score,
    priority: candidate.priority,
    immediate: candidate.immediate,
    driverNumber: candidate.driverNumber,
    teamName: candidate.teamName,
    involvedDriverNumbers: candidate.involvedDriverNumbers,
    storyFamily: candidate.storyFamily,
    eventStrength: candidate.eventStrength,
    interruptReason: candidate.interruptReason,
    leaderDriverNumber: candidate.leaderDriverNumber,
    primaryPressureDriverNumber: candidate.primaryPressureDriverNumber,
    primaryTargetDriverNumber: candidate.primaryTargetDriverNumber,
    strategyAngle: candidate.strategyAngle,
    copyVariantKey: candidate.copyVariantKey,
    normalizedCopyKey: candidate.normalizedCopyKey,
    publishMode: options.publishMode,
    publishWindow: options.publishWindow,
    focusMode: options.focusMode,
    copyFamilyKey: storyRepeatKey(candidate),
    movementProgress: candidate.movementProgress,
    startedAtMs,
    updatedAtMs,
  };
}

function storyFromCurrentCandidate(activeStory: SpotlightStory, candidates: SpotlightCandidate[], nowMs: number) {
  const current = candidates.find((candidate) => candidate.id === activeStory.storyId);
  if (!current) return activeStory;
  return {
    ...activeStory,
    score: current.score,
    priority: current.priority,
    updatedAtMs: nowMs,
  };
}

function sortPublishableCandidates(candidates: SpotlightCandidate[]) {
  return candidates
    .slice()
    .sort((left, right) => {
      const rank = publishabilityRank(right.publishability) - publishabilityRank(left.publishability);
      if (rank !== 0) return rank;
      if (right.priority !== left.priority) return right.priority - left.priority;
      return right.score - left.score;
    });
}

function topPublishableCandidate(candidates: SpotlightCandidate[], state?: SpotlightDecisionState) {
  const publishable = sortPublishableCandidates(candidates.filter((candidate) => candidate.publishability !== "none"));
  if (!state) return publishable[0] ?? null;
  const freshCopy = publishable.filter((candidate) => !isCopyRepeat(candidate, state));
  return freshCopy.find((candidate) => !isStoryRepeat(candidate, state)) ?? freshCopy[0] ?? null;
}

function evidenceValue(candidate: Pick<SpotlightCandidate | SpotlightStory, "evidence">, label: string) {
  const pattern = new RegExp(`^${label}:\\s*(.+)$`, "i");
  return candidate.evidence.find((item) => pattern.test(item))?.replace(pattern, "$1") ?? null;
}

function freshCopyVariant(
  variants: Array<{ answer: string; stakes: string; key: string }>,
  state: SpotlightDecisionState,
) {
  return variants.find((variant) => !state.recentCopyKeys.includes(normalizeCopyKey(`${variant.answer} ${variant.stakes}`))) ?? variants[0];
}

function rewordCopyForRepeat(
  item: Pick<SpotlightCandidate | SpotlightStory, "questionKind" | "answer" | "stakes" | "evidence" | "copyVariantKey" | "normalizedCopyKey">,
  state: SpotlightDecisionState,
) {
  if (!state.recentCopyKeys.includes(item.normalizedCopyKey)) {
    return null;
  }

  const leader = evidenceValue(item, "Leader");
  const pressure = evidenceValue(item, "Pressure");
  const gapAhead = evidenceValue(item, "Gap ahead") ?? evidenceValue(item, "Current gap");
  const tightestGap = evidenceValue(item, "Tightest gap");
  const gapToP2 = evidenceValue(item, "Gap to P2");
  const carsInPack = evidenceValue(item, "Cars in pack");
  let answer = item.answer;
  let stakes = item.stakes;
  let suffix = "scheduled";

  if (item.questionKind === "pack_shuffle") {
    const variant = freshCopyVariant(
      [
        {
          answer: pressure
            ? `${leader ? `${leader} leads. ` : ""}${pressure} is the tightest fight${tightestGap ? ` at ${tightestGap}` : ""}. ${carsInPack ? `${carsInPack} are close enough to get dragged into it.` : ""}`.trim()
            : `${leader ? `${leader} leads. ` : ""}The main pack is bunched${tightestGap ? `, tightest gap ${tightestGap}` : ""}.`,
          stakes: "A messy attack can lose more time than it gains.",
          key: "pack-a",
        },
        {
          answer: pressure
            ? `${pressure} is the first fight to watch${tightestGap ? `, only ${tightestGap} from a move` : ""}. ${leader ? `${leader} is clear of this part of the pack.` : ""}`.trim()
            : `The pack is close enough to turn one defensive corner into a queue.`,
          stakes: "The car behind needs one good exit. The car ahead needs no mistakes.",
          key: "pack-b",
        },
        {
          answer: carsInPack
            ? `${carsInPack} are running close together. ${pressure ? `${pressure} is where the pressure starts.` : ""}`.trim()
            : `Several cars are close enough for one mistake to change the order.`,
          stakes: "Being close is not enough. The pass still needs the right corner.",
          key: "pack-c",
        },
      ],
      state,
    );
    answer = variant.answer;
    stakes = variant.stakes;
    suffix = variant.key;
  } else if (item.questionKind === "leader_breakaway") {
    answer = leader
      ? `${leader} leads${gapToP2 ? ` with ${gapToP2} to P2` : ""}. If the gap stays over a second, the car behind loses the easy tow.`
      : item.answer;
    stakes = "A small lead lets the front car manage exits and battery; a shrinking one forces defensive placement.";
  } else if (item.questionKind === "attack_window") {
    const variant = freshCopyVariant(
      [
        {
          answer: pressure
            ? `${pressure} is the fight on screen${gapAhead ? `, gap ${gapAhead}` : ""}. The car behind needs a clean exit to make it real.`
            : item.answer,
          stakes: "A failed move uses tyre and battery without gaining the place.",
          key: "attack-a",
        },
        {
          answer: pressure
            ? `${pressure} is close enough to hurry the car ahead${gapAhead ? ` at ${gapAhead}` : ""}.`
            : item.answer,
          stakes: "The defender wants clean exits. The attacker needs one strong run onto the straight.",
          key: "attack-b",
        },
        {
          answer: pressure
            ? `${pressure} is still within striking range${gapAhead ? `, only ${gapAhead} back` : ""}.`
            : item.answer,
          stakes: "Close is not enough. The move has to be clean.",
          key: "attack-c",
        },
      ],
      state,
    );
    answer = variant.answer;
    stakes = variant.stakes;
    suffix = variant.key;
  } else if (item.questionKind === "big_mover") {
    answer = item.answer.replace("That is a real order change, not just timing noise.", "That changes the road they get for the next few laps.");
    stakes = item.stakes.replace("dirtier air", "hotter, less settled air").replace("stint", "run");
  }

  const normalizedCopyKey = normalizeCopyKey(`${answer} ${stakes}`);
  if (state.recentCopyKeys.includes(normalizedCopyKey)) return null;
  return {
    answer,
    stakes,
    copyVariantKey: `${item.copyVariantKey}-${suffix}`,
    normalizedCopyKey,
  };
}

function rewordCandidateForScheduledRead(candidate: SpotlightCandidate, state: SpotlightDecisionState) {
  const copy = rewordCopyForRepeat(candidate, state);
  if (!copy) return candidate;

  return {
    ...candidate,
    answer: copy.answer,
    stakes: copy.stakes,
    summary: copy.answer,
    why: copy.stakes,
    copyVariantKey: copy.copyVariantKey,
    normalizedCopyKey: copy.normalizedCopyKey,
  };
}

function rewordStoryForPublish(story: SpotlightStory, state: SpotlightDecisionState) {
  const copy = rewordCopyForRepeat(story, state);
  if (!copy) return story;
  return {
    ...story,
    answer: copy.answer,
    stakes: copy.stakes,
    copyVariantKey: copy.copyVariantKey,
    normalizedCopyKey: copy.normalizedCopyKey,
  };
}

function topScheduledCandidate(candidates: SpotlightCandidate[], state: SpotlightDecisionState) {
  const publishable = sortPublishableCandidates(candidates.filter((candidate) => candidate.publishability !== "none"));
  if (publishable.length === 0) return topFallbackCandidate(candidates);

  const active = state.activeStory;
  if (!active) return publishable[0];

  const best = publishable[0];
  const nonActive = publishable.filter((candidate) => candidate.id !== active.storyId && !isCopyRepeat(candidate, state));
  const nonRepeatedMajor = nonActive.filter(
    (candidate) => candidate.eventStrength !== "major" || !state.seenStoryIds[candidate.id],
  );
  const nonRepeatedStory = nonRepeatedMajor.filter((candidate) => !isStoryRepeat(candidate, state));
  if (active.eventStrength === "major" && nonRepeatedMajor.length > 0) {
    return nonRepeatedMajor[0];
  }

  const coverageAlternative =
    hasRecentFrontBias(state)
      ? nonRepeatedMajor
          .filter(
            (candidate) =>
              isFullFieldCoverageFamily(candidate.storyFamily) &&
              candidate.storyFamily !== active.storyFamily &&
              candidate.eventStrength !== "quiet" &&
              candidate.publishability !== "none" &&
              candidate.score >= best.score - (candidate.questionKind === "radio_call" ? 50 : 34) &&
              !isStoryRepeat(candidate, state) &&
              !isCopyRepeat(candidate, state),
          )
          .sort((left, right) => {
            const sourced = Number(right.questionKind === "radio_call") - Number(left.questionKind === "radio_call");
            if (sourced !== 0) return sourced;
            if (right.priority !== left.priority) return right.priority - left.priority;
            return right.score - left.score;
          })[0] ?? null
      : null;
  if (coverageAlternative) return coverageAlternative;

  if (active.eventStrength !== "major" && best.id === active.storyId) {
    return best;
  }

  const familyAlternative = nonRepeatedMajor.find(
    (candidate) =>
      candidate.storyFamily !== active.storyFamily &&
      candidate.score >= best.score - 18 &&
      !isCopyRepeat(candidate, state),
  );
  if (familyAlternative) return familyAlternative;

  return (
    nonRepeatedStory[0] ??
    nonRepeatedMajor.find((candidate) => candidate.questionKind !== active.questionKind) ??
    nonActive.find((candidate) => candidate.eventStrength !== "major" && !isStoryRepeat(candidate, state)) ??
    topFallbackCandidate(candidates.filter((candidate) => candidate.id !== active.storyId && !isStoryRepeat(candidate, state))) ??
    null
  );
}

function strengthRank(value: SpotlightEventStrength) {
  if (value === "major") return 3;
  if (value === "publishable") return 2;
  if (value === "developing") return 1;
  return 0;
}

function bestCandidate(candidates: SpotlightCandidate[]) {
  return candidates
    .slice()
    .sort((left, right) => {
      const strength = strengthRank(right.eventStrength) - strengthRank(left.eventStrength);
      if (strength !== 0) return strength;
      const publishability = publishabilityRank(right.publishability) - publishabilityRank(left.publishability);
      if (publishability !== 0) return publishability;
      if (right.priority !== left.priority) return right.priority - left.priority;
      return right.score - left.score;
    })[0] ?? null;
}

function majorInterruptCandidate(candidates: SpotlightCandidate[], state: SpotlightDecisionState) {
  return bestCandidate(
    candidates.filter((candidate) => {
      if (candidate.eventStrength !== "major" || !candidate.interruptReason) return false;
      if (candidate.id === state.activeStory?.storyId) return true;
      return !state.seenStoryIds[candidate.id];
    }),
  );
}

function positionInterrupt(candidate: SpotlightCandidate) {
  const positionEvidence = candidate.evidence.find((item) => /^Position:/i.test(item)) ?? "";
  const positionMatch = positionEvidence.match(/^Position:\s*P(\d+)\s+to\s+P(\d+)\b/i);
  if (!positionMatch) return false;

  const previousPosition = Number(positionMatch[1]);
  const nextPosition = Number(positionMatch[2]);
  const leadChange = previousPosition === 1 || nextPosition === 1;

  return leadChange;
}

function raceBreakingIncident(candidate: SpotlightCandidate) {
  const text = [
    candidate.question,
    candidate.answer,
    candidate.stakes,
    candidate.interruptReason,
    ...candidate.evidence,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return /\b(retired|retirement|dnf|out of the race|major crash|heavy crash|red flag|safety car|vsc)\b/.test(text);
}

function canBypassRepeatFilter(candidate: SpotlightCandidate) {
  if (candidate.questionKind === "race_complete") return true;
  if (candidate.kind === "safety_car" || candidate.kind === "pit_rejoin") return true;
  if (candidate.kind === "incident") return raceBreakingIncident(candidate);
  return positionInterrupt(candidate);
}

function canInterruptImmediately(candidate: SpotlightCandidate, activeStory: SpotlightStory, heldForMs: number) {
  if (candidate.id === activeStory.storyId) return false;
  if (candidate.questionKind === "race_complete") return true;
  if (candidate.kind === "safety_car" || candidate.kind === "pit_rejoin") return true;
  if (positionInterrupt(candidate)) return heldForMs >= 1_000;
  if (candidate.kind === "incident") return heldForMs >= 1_000 && raceBreakingIncident(candidate);
  return false;
}

function pendingScore(candidate: Pick<SpotlightCandidate | SpotlightStory, "eventStrength" | "priority" | "score">) {
  return strengthRank(candidate.eventStrength) * 1_000 + candidate.priority * 100 + candidate.score;
}

function shouldQueueCandidate(candidate: SpotlightCandidate | null, state: SpotlightDecisionState) {
  if (!candidate || candidate.publishability === "none") return false;
  if (candidate.id === state.activeStory?.storyId) return false;
  if (isStoryRepeat(candidate, state)) return false;
  if (candidate.eventStrength === "major" && state.seenStoryIds[candidate.id]) return false;
  return true;
}

function queuePendingStory(input: {
  candidate: SpotlightCandidate | null;
  state: SpotlightDecisionState;
  nowMs: number;
  lapNumber: number | null;
  publishWindow: { minMs: number; maxMs: number; startedAtMs: number };
  focusMode: FocusContext["type"];
  publishMode: SpotlightPublishMode;
}) {
  const { candidate, state, nowMs, lapNumber, publishWindow, focusMode, publishMode } = input;
  if (!shouldQueueCandidate(candidate, state)) {
    return state;
  }

  const score = pendingScore(candidate!);
  if (state.pendingStory && score < state.pendingCandidateScore) {
    return state;
  }

  return {
    ...state,
    pendingStory: toStory(candidate!, nowMs, nowMs, lapNumber, {
      publishMode,
      publishWindow,
      focusMode,
    }),
    pendingCandidateScore: score,
    pendingQueuedAtMs: nowMs,
  };
}

function activatePendingStory(
  pendingStory: SpotlightStory,
  nowMs: number,
  publishWindow: { minMs: number; maxMs: number; startedAtMs: number },
) {
  return {
    ...pendingStory,
    startedAtMs: nowMs,
    updatedAtMs: nowMs,
    publishWindow,
  };
}

function queuedStoryIsFreshForLap(story: SpotlightStory, lapNumber: number | null) {
  if (story.lapNumber === null || lapNumber === null) return true;
  if (story.questionKind === "race_complete") return true;
  const lag = lapNumber - story.lapNumber;
  if (lag < 0) return true;
  return lapNumber <= 5 ? lag <= 1 : lag <= 2;
}

function updateWindow(state: SpotlightDecisionState, nowMs: number, published: boolean) {
  const windowStart = state.publishedWindowStartMs || nowMs;
  const withinWindow = nowMs - windowStart < 60_000;
  if (!published) {
    return withinWindow
      ? { publishedWindowStartMs: windowStart, publishedCountInWindow: state.publishedCountInWindow }
      : { publishedWindowStartMs: nowMs, publishedCountInWindow: 0 };
  }

  return withinWindow
    ? { publishedWindowStartMs: windowStart, publishedCountInWindow: state.publishedCountInWindow + 1 }
    : { publishedWindowStartMs: nowMs, publishedCountInWindow: 1 };
}

function topFallbackCandidate(candidates: SpotlightCandidate[]) {
  return meaningfulCandidates(candidates)[0] ?? candidates[0] ?? null;
}

export function decideSpotlightStory(input: {
  candidates: SpotlightCandidate[];
  state: SpotlightDecisionState;
  nowMs: number;
  minHoldMs?: number;
  maxHoldMs?: number;
  publishIntervalMs?: number;
  maxPublishesPerMinute?: number;
  isPaused?: boolean;
  focusMode?: FocusContext["type"];
}): { story: SpotlightStory; state: SpotlightDecisionState; decision: SpotlightDecisionKind; published: boolean } {
  const {
    candidates,
    state,
    nowMs,
    minHoldMs = 18_000,
    maxHoldMs = 30_000,
    publishIntervalMs = 30_000,
    maxPublishesPerMinute = 4,
    isPaused = false,
    focusMode = "field",
  } = input;
  const fallback = topFallbackCandidate(candidates);
  const publishable = topPublishableCandidate(candidates, state);
  const raceComplete = candidates.find((candidate) => candidate.questionKind === "race_complete") ?? null;
  const majorCandidate = majorInterruptCandidate(candidates, state);
  const currentLap = candidates.find((candidate) => candidate.evidence.some((item) => /^Lap:/i.test(item)))?.evidence[0]
    ? Number(candidates.find((candidate) => candidate.evidence.some((item) => /^Lap:/i.test(item)))?.evidence.find((item) => /^Lap:/i.test(item))?.match(/Lap:\s*(\d+)/i)?.[1] ?? NaN)
    : null;
  const lapNumber = Number.isFinite(currentLap) ? currentLap : null;
  const publishWindow = { minMs: minHoldMs, maxMs: maxHoldMs, startedAtMs: nowMs };
  const modeFor = (candidate: SpotlightCandidate, fallbackMode: SpotlightPublishMode): SpotlightPublishMode =>
    candidate.questionKind === "race_complete"
      ? "race_complete"
      : fallbackMode === "major_interrupt"
        ? "major_interrupt"
        : focusMode === "field"
          ? fallbackMode
          : "focus_event";

  if (!state.activeStory) {
    const candidate = publishable ?? fallback;
    if (!candidate) {
      throw new Error("Cannot decide spotlight story without candidates.");
    }
    const story = toStory(candidate, nowMs, nowMs, lapNumber, {
      publishMode: modeFor(candidate, "scheduled_read"),
      publishWindow,
      focusMode,
    });
    return {
      story,
      decision: candidate.publishability === "none" ? "keep" : "publish",
      published: candidate.publishability !== "none",
      state: {
        activeStory: story,
        pendingStory: null,
        pendingCandidateScore: 0,
        pendingQueuedAtMs: 0,
        windowStartedAtMs: nowMs,
        lastPublishedAtMs: candidate.publishability === "none" ? 0 : nowMs,
        lastMajorEventAtMs: candidate.eventStrength === "major" ? nowMs : 0,
        ...updateWindow(state, nowMs, candidate.publishability !== "none"),
        seenStoryIds: candidate.publishability === "none" ? {} : { [story.storyId]: nowMs },
        recentCopyKeys: candidate.publishability === "none" ? state.recentCopyKeys : recentCopyKeysWith(state, story),
        recentStoryKeys: candidate.publishability === "none" ? state.recentStoryKeys : recentStoryKeysWith(state, story),
        driverProgress: candidate.publishability === "none" ? state.driverProgress : driverProgressWith(state, story),
      },
    };
  }

  const updatedActive = storyFromCurrentCandidate(state.activeStory, candidates, nowMs);

  if (raceComplete && state.activeStory.questionKind !== "race_complete") {
    const story = toStory(raceComplete, nowMs, nowMs, lapNumber, {
      publishMode: "race_complete",
      publishWindow,
      focusMode,
    });
    return {
      story,
      decision: "interrupt",
      published: true,
      state: {
        activeStory: story,
        pendingStory: null,
        pendingCandidateScore: 0,
        pendingQueuedAtMs: 0,
        windowStartedAtMs: nowMs,
        lastPublishedAtMs: nowMs,
        lastMajorEventAtMs: nowMs,
        ...updateWindow(state, nowMs, true),
        seenStoryIds: { ...state.seenStoryIds, [story.storyId]: nowMs },
        recentCopyKeys: recentCopyKeysWith(state, story),
        recentStoryKeys: recentStoryKeysWith(state, story),
        driverProgress: driverProgressWith(state, story),
      },
    };
  }

  const heldFor = nowMs - state.activeStory.startedAtMs;

  if (majorCandidate && canInterruptImmediately(majorCandidate, state.activeStory, heldFor)) {
    const story = toStory(majorCandidate, nowMs, nowMs, lapNumber, {
      publishMode: modeFor(majorCandidate, "major_interrupt"),
      publishWindow,
      focusMode,
    });
    return {
      story,
      decision: "interrupt",
      published: true,
      state: {
        activeStory: story,
        pendingStory: null,
        pendingCandidateScore: 0,
        pendingQueuedAtMs: 0,
        windowStartedAtMs: nowMs,
        lastPublishedAtMs: nowMs,
        lastMajorEventAtMs: nowMs,
        ...updateWindow(state, nowMs, true),
        seenStoryIds: { ...state.seenStoryIds, [story.storyId]: nowMs },
        recentCopyKeys: recentCopyKeysWith(state, story),
        recentStoryKeys: recentStoryKeysWith(state, story),
        driverProgress: driverProgressWith(state, story),
      },
    };
  }

  if (state.activeStory.publishability === "none" && publishable && publishable.id !== state.activeStory.storyId) {
    const story = toStory(publishable, nowMs, nowMs, lapNumber, {
      publishMode: modeFor(publishable, "scheduled_read"),
      publishWindow,
      focusMode,
    });
    return {
      story,
      decision: "publish",
      published: true,
      state: {
        activeStory: story,
        pendingStory: null,
        pendingCandidateScore: 0,
        pendingQueuedAtMs: 0,
        windowStartedAtMs: nowMs,
        lastPublishedAtMs: nowMs,
        lastMajorEventAtMs: state.lastMajorEventAtMs,
        ...updateWindow(state, nowMs, true),
        seenStoryIds: { ...state.seenStoryIds, [story.storyId]: nowMs },
        recentCopyKeys: recentCopyKeysWith(state, story),
        recentStoryKeys: recentStoryKeysWith(state, story),
        driverProgress: driverProgressWith(state, story),
      },
    };
  }

  const window = updateWindow(state, nowMs, false);
  const stateWithWindow = { ...state, ...window };
  const queueCandidateRaw = topScheduledCandidate(candidates, stateWithWindow) ?? publishable ?? fallback ?? null;
  const queueCandidate = queueCandidateRaw
    ? rewordCandidateForScheduledRead(queueCandidateRaw, stateWithWindow)
    : null;
  const pendingPublishMode = queueCandidate
    ? modeFor(queueCandidate, "scheduled_read")
    : "scheduled_read";
  const stateWithPending = queuePendingStory({
    candidate: queueCandidate,
    state: stateWithWindow,
    nowMs,
    lapNumber,
    publishWindow,
    focusMode,
    publishMode: pendingPublishMode,
  });
  const cadenceAllowsPublish = window.publishedCountInWindow < maxPublishesPerMinute;
  const publishWindowElapsed =
    !isPaused &&
    nowMs - (state.lastPublishedAtMs || state.windowStartedAtMs || state.activeStory.startedAtMs) >= publishIntervalMs;
  const hardMaxElapsed = !isPaused && heldFor >= maxHoldMs;
  const pendingCandidate =
    stateWithPending.pendingStory && stateWithPending.pendingStory.storyId !== state.activeStory.storyId
      ? stateWithPending.pendingStory
      : null;
  const pendingToPublish =
    pendingCandidate && queuedStoryIsFreshForLap(pendingCandidate, lapNumber) && !storyWouldRepeat(pendingCandidate, state)
      ? pendingCandidate
      : null;
  const scheduledCandidate =
    !pendingToPublish && (publishWindowElapsed || hardMaxElapsed)
      ? topScheduledCandidate(candidates, state)
      : null;
  const candidateForTimedRead =
    scheduledCandidate
      ? rewordCandidateForScheduledRead(scheduledCandidate, state)
      : null;
  const canPublish =
    Boolean(pendingToPublish || candidateForTimedRead) &&
    cadenceAllowsPublish &&
    heldFor >= minHoldMs &&
    (publishWindowElapsed || hardMaxElapsed);

  if (!canPublish) {
    const exactActiveCandidate = candidates.find((candidate) => candidate.id === state.activeStory?.storyId);
    return {
      story: updatedActive,
      decision: exactActiveCandidate ? "update" : "keep",
      published: false,
      state: {
        ...stateWithPending,
        activeStory: updatedActive,
        pendingStory: pendingCandidate && !pendingToPublish ? null : stateWithPending.pendingStory,
        pendingCandidateScore: pendingCandidate && !pendingToPublish ? 0 : stateWithPending.pendingCandidateScore,
        pendingQueuedAtMs: pendingCandidate && !pendingToPublish ? 0 : stateWithPending.pendingQueuedAtMs,
      },
    };
  }

  const rawStory = pendingToPublish
    ? activatePendingStory(pendingToPublish, nowMs, publishWindow)
    : toStory(candidateForTimedRead!, nowMs, nowMs, lapNumber, {
        publishMode: modeFor(candidateForTimedRead!, "scheduled_read"),
        publishWindow,
        focusMode,
      });
  const story = rewordStoryForPublish(rawStory, state);
  return {
    story,
    decision: "publish",
    published: true,
    state: {
      activeStory: story,
      pendingStory: null,
      pendingCandidateScore: 0,
      pendingQueuedAtMs: 0,
      windowStartedAtMs: nowMs,
      lastPublishedAtMs: nowMs,
      lastMajorEventAtMs: state.lastMajorEventAtMs,
      ...updateWindow(state, nowMs, true),
      seenStoryIds: { ...state.seenStoryIds, [story.storyId]: nowMs },
      recentCopyKeys: recentCopyKeysWith(state, story),
      recentStoryKeys: recentStoryKeysWith(state, story),
      driverProgress: driverProgressWith(state, story),
    },
  };
}

export function appendSpotlightHistory(history: SpotlightStory[], story: SpotlightStory, limit = 8) {
  const withoutDuplicate = history.filter((item) => item.storyId !== story.storyId || item.startedAtMs !== story.startedAtMs);
  return [...withoutDuplicate, story].slice(-limit);
}

export function selectSpotlightCandidate(input: {
  candidates: SpotlightCandidate[];
  memory: SpotlightDecisionState;
  nowMs: number;
  minHoldMs?: number;
  maxHoldMs?: number;
}): { candidate: SpotlightCandidate; memory: SpotlightDecisionState } {
  const decision = decideSpotlightStory({
    candidates: input.candidates,
    state: input.memory,
    nowMs: input.nowMs,
    minHoldMs: input.minHoldMs,
    maxHoldMs: input.maxHoldMs,
  });
  const candidate = input.candidates.find((item) => item.id === decision.story.storyId) ?? input.candidates[0];
  return { candidate, memory: decision.state };
}
