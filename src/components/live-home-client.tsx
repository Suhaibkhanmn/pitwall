"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Circle, Pause, Play, SendHorizonal, SkipBack, SkipForward } from "lucide-react";

import { RaceNotesCard, RaceStatusCard, TimingTower } from "@/components/live-dashboard-panels";
import { buildLiveExplanation, buildNoReadExplanation } from "@/lib/live/engine";
import {
  appendSpotlightHistory,
  buildSpotlightCandidates,
  createSpotlightDecisionState,
  decideSpotlightStory,
  type SpotlightStory,
} from "@/lib/live/spotlight";
import { cn } from "@/lib/utils";
import type {
  ExplanationResponse,
  FocusContext,
  LiveContextPayload,
  LiveDashboardPayload,
  LiveMomentsPayload,
  LiveSimulationPayload,
  LiveSetupPayload,
  LiveStatusPayload,
  ReplayableSession,
} from "@/lib/types";

interface LiveHomeClientProps {
  replaySessions: ReplayableSession[];
}

const refreshIntervalMs = 1_000;
const playbackTickMs = 350;
const showReplayControls = false;

function focusKey(focus: FocusContext) {
  return `${focus.type}:${focus.value ?? ""}`;
}

function searchParamsForFocus(focus: FocusContext) {
  const params = new URLSearchParams();
  params.set("type", focus.type);
  if (focus.value) params.set("value", focus.value);
  params.set("label", focus.label);
  return params.toString();
}

function isRaceComplete(status: LiveStatusPayload | null) {
  const currentLap = status?.session.currentLap;
  const totalLaps = status?.session.totalLaps;
  return Boolean(currentLap !== null && currentLap !== undefined && totalLaps && currentLap >= totalLaps);
}

function isReplayMode(setup: LiveSetupPayload | null, simulation: LiveSimulationPayload | null) {
  return Boolean(simulation?.sessionKey || setup?.mode === "local_bridge");
}

function healthLabel(status: LiveStatusPayload["session"]["health"], replayMode = false) {
  if (replayMode) return "Replay";
  if (status === "live") return "Live";
  if (status === "degraded") return "Live";
  if (status === "demo") return "Demo";
  return "Offline";
}

function healthDot(status: LiveStatusPayload["session"]["health"]) {
  if (status === "live") return "bg-[var(--success)]";
  if (status === "demo") return "bg-[var(--accent)]";
  if (status === "degraded") return "bg-[var(--accent-2)]";
  return "bg-red-500";
}

function formatRaceClock(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return "--:--";

  const totalSeconds = Math.max(0, Math.round(value / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function racePulseLabel(signal: "low" | "developing" | "strong", complete = false) {
  if (complete) return "final read";
  if (signal === "strong") return "race read";
  if (signal === "developing") return "race building";
  return "race picture";
}

function companionSectionLabel(signal: "low" | "developing" | "strong", complete = false) {
  if (complete) return "Race finished";
  if (signal === "strong") return "What's happening";
  if (signal === "developing") return "Starting to matter";
  return "Race picture";
}

function askContextLabel(signal: "low" | "developing" | "strong", complete = false) {
  if (complete) return "final strategy";
  if (signal === "strong") return "this moment";
  if (signal === "developing") return "the race shape";
  return "the opening phase";
}

function trackedSubject(
  moment: LiveMomentsPayload["moments"][number] | null,
  focusDriver: LiveContextPayload["drivers"][number] | null,
  focus: FocusContext,
) {
  if (focus.type === "driver" && focusDriver?.nameAcronym) return focusDriver.nameAcronym;
  if (focus.type === "team" && focus.value) return focus.value;
  if (focus.type !== "field" && focusDriver?.nameAcronym) return focusDriver.nameAcronym;
  return moment?.teamName ?? focusDriver?.teamName ?? "Teams";
}

function raceClockLabel(input: {
  raceComplete: boolean;
  replayMode: boolean;
  playing: boolean | undefined;
}) {
  if (input.raceComplete) return "Replay complete";
  if (input.replayMode) return input.playing ? "Replay playing" : "Replay paused";
  return "Just now";
}

function heroHeadline(
  moment: LiveMomentsPayload["moments"][number] | null,
  focusDriver: LiveContextPayload["drivers"][number] | null,
  rivalDriver: LiveContextPayload["drivers"][number] | null,
  focus: FocusContext,
) {
  if (!moment) {
    if (focus.type === "field") return "Nothing big yet";
    return `${trackedSubject(moment, focusDriver, focus)} is still settling in`;
  }

  const subject = trackedSubject(moment, focusDriver, focus);
  const rival = rivalDriver?.nameAcronym;
  const tyre = compoundLabel(focusDriver?.compound ?? null).toLowerCase();

  switch (moment.kind) {
    case "undercut_window":
      return rival ? `${subject} pits now to cover ${rival}` : `${subject} pits now to cover the undercut`;
    case "neutralized_stop":
      return `${subject} can pit now with lower time loss`;
    case "compound_change":
      return `${subject} has switched to fresh tyres`;
    case "traffic_risk":
      return `${subject} is timing the stop to avoid traffic`;
    case "attack_phase":
      return `${subject} is in the fight now`;
    case "pace_cliff":
      return `${subject} is hitting tyre fade`;
    case "pit_stop":
      return `${subject} boxes now for ${tyre}`;
    default:
      return `${subject} is the car to watch`;
  }
}

function heroReasonLine(input: {
  moment: LiveMomentsPayload["moments"][number] | null;
  focusDriver: LiveContextPayload["drivers"][number] | null;
  rivalDriver: LiveContextPayload["drivers"][number] | null;
}) {
  const { moment, focusDriver, rivalDriver } = input;
  if (!moment) {
    return "The race is still taking shape. Pitwall is watching who gets undisturbed airflow, who gets stuck behind another car, and whose tyres settle in first.";
  }

  if (moment.kind === "undercut_window") {
    const rival = rivalDriver?.nameAcronym ? `${rivalDriver.nameAcronym} on fresher tyres` : "fresher tyres behind";
    return `One more lap risked losing track position to ${rival}.`;
  }

  if (moment.kind === "compound_change") {
    const tyre = compoundLabel(focusDriver?.compound ?? null);
    return `${tyre} gives a clearer run profile for the next phase of the stint.`;
  }

  if (moment.kind === "neutralized_stop") {
    return "The neutralized pace cuts pit-loss, so stopping now is cheaper than under green.";
  }

  if (moment.kind === "traffic_risk") {
    return "They are trying to rejoin with less traffic instead of burning tyre life in dirty air.";
  }

  if (moment.kind === "attack_phase") {
    return "The pass is possible, but sitting in dirty air for too long will punish the tyres.";
  }

  if (moment.kind === "pace_cliff") {
    return "Stint pace is dropping, so delaying the stop would likely cost more than pitting now.";
  }

  return moment.summary;
}

function compoundClasses(compound: string | null) {
  const tone = (compound ?? "").toUpperCase();
  if (tone === "SOFT") return "bg-[#6d2e34] text-[#f1d7d9]";
  if (tone === "MEDIUM") return "bg-[#7b7628] text-[#f4efc6]";
  if (tone === "HARD") return "bg-[#4a4c50] text-[#ece7df]";
  return "bg-[rgba(255,255,255,0.06)] text-[var(--muted-strong)]";
}

function compoundLabel(compound: string | null) {
  const tone = (compound ?? "").toUpperCase();
  if (tone === "SOFT") return "Soft";
  if (tone === "MEDIUM") return "Medium";
  if (tone === "HARD") return "Hard";
  return "Unknown";
}

function displayAcronym(value: string | null | undefined) {
  return (value ?? "").toUpperCase();
}

function cleanExplanationLine(value: string | undefined, fallback: string) {
  const cleaned = (value ?? fallback)
    .replace(/^Observed:\s*/i, "")
    .replace(/^Pitwall read:\s*/i, "")
    .replace(/^Why it matters:\s*/i, "")
    .replace(/\bSource:\s*[^.;\n]+[.;]?\s*/gi, "")
    .replace(/\bStatus:\s*[^.;\n]+[.;]?\s*/gi, "")
    .trim();
  return cleaned || fallback;
}

type CompareMode = "nearest_rival" | "teammate" | "custom";
type ScopeMode = "focused_battle" | "top_relevant" | "full_field";
type SortMode = "track_position" | "tyre_age" | "pit_status";
type PresentationMode = "big_moment" | "developing_trend" | "whole_field_overview";
type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  lap: number | null;
  momentTitle: string;
};
type TimelineSegment = {
  compound: string | null;
  lapStart: number;
  lapEnd: number;
  active?: boolean;
  unresolved?: boolean;
};

function latestAssistantIndex(messages: ChatMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === "assistant") return index;
  }

  return -1;
}

function getNearestRival(
  primaryDriver: LiveContextPayload["drivers"][number] | null,
  drivers: LiveContextPayload["drivers"],
) {
  if (!primaryDriver || primaryDriver.position === null) return null;

  const candidates = drivers
    .filter((driver) => driver.driverNumber !== primaryDriver.driverNumber && driver.position !== null)
    .sort((left, right) => {
      const leftGap = Math.abs((left.position ?? 99) - primaryDriver.position!);
      const rightGap = Math.abs((right.position ?? 99) - primaryDriver.position!);
      if (leftGap !== rightGap) return leftGap - rightGap;
      return (left.position ?? 99) - (right.position ?? 99);
    });

  return candidates.find((driver) => driver.teamName !== primaryDriver.teamName) ?? candidates[0] ?? null;
}

function getTeammate(
  primaryDriver: LiveContextPayload["drivers"][number] | null,
  drivers: LiveContextPayload["drivers"],
) {
  if (!primaryDriver) return null;

  return (
    drivers
      .filter(
        (driver) =>
          driver.driverNumber !== primaryDriver.driverNumber && driver.teamName === primaryDriver.teamName,
      )
      .sort((left, right) => (left.position ?? 99) - (right.position ?? 99))[0] ?? null
  );
}

function sortTimelineDrivers(
  drivers: LiveContextPayload["drivers"],
  sortMode: SortMode,
) {
  return drivers.slice().sort((left, right) => {
    if (sortMode === "tyre_age") {
      return (right.tyreAge ?? -1) - (left.tyreAge ?? -1) || (left.position ?? 99) - (right.position ?? 99);
    }

    if (sortMode === "pit_status") {
      return (right.pitStops ?? 0) - (left.pitStops ?? 0) || (left.position ?? 99) - (right.position ?? 99);
    }

    return (left.position ?? 99) - (right.position ?? 99);
  });
}

function normalizeTimelineSegments(
  driver: LiveContextPayload["drivers"][number],
  currentLap: number | null,
  totalLaps: number | null,
): TimelineSegment[] {
  const segments = (driver.stintTimeline ?? []).slice().sort((left, right) => left.lapStart - right.lapStart);
  const visible: TimelineSegment[] = [];

  if (!currentLap) {
    return segments.map((segment) => ({ ...segment }));
  }

  for (const segment of segments) {
    if (segment.lapStart > currentLap) break;

    const end = Math.min(segment.lapEnd, currentLap);
    visible.push({
      compound: segment.compound,
      lapStart: segment.lapStart,
      lapEnd: end,
      active: segment.lapStart <= currentLap && segment.lapEnd >= currentLap,
    });

    if (segment.lapEnd >= currentLap) break;
  }

  if (totalLaps && currentLap < totalLaps) {
    visible.push({
      compound: null,
      lapStart: currentLap + 1,
      lapEnd: totalLaps,
      unresolved: true,
    });
  }

  return visible;
}

function segmentLabel(
  segment: TimelineSegment,
  laps: number,
) {
  if (segment.unresolved) return "";

  const label = compoundLabel(segment.compound);
  if (laps <= 4) return "";
  if (laps <= 7) return `${label.slice(0, 1)} · ${laps}L`;
  return `${label} · ${laps}L`;
}

function sameDisplayedStory(left: SpotlightStory | null | undefined, right: SpotlightStory | null | undefined) {
  if (!left || !right) return left === right;
  return left.storyId === right.storyId && left.startedAtMs === right.startedAtMs;
}

function storyBelongsToFocus(
  story: SpotlightStory | null | undefined,
  focus: FocusContext,
  drivers: LiveContextPayload["drivers"],
) {
  if (!story) return false;
  if (focus.type === "field") return true;
  if (story.questionKind === "race_complete" || story.kind === "safety_car") return true;

  if (focus.type === "driver") {
    const selected = Number(focus.value);
    return (
      story.driverNumber === selected ||
      story.leaderDriverNumber === selected ||
      story.primaryPressureDriverNumber === selected ||
      story.primaryTargetDriverNumber === selected
    );
  }

  const teamDriverNumbers = new Set(
    drivers.filter((driver) => driver.teamName === focus.value).map((driver) => driver.driverNumber),
  );
  return (
    story.teamName === focus.value ||
    story.involvedDriverNumbers.some((driverNumber) => teamDriverNumbers.has(driverNumber)) ||
    (story.driverNumber !== null && teamDriverNumbers.has(story.driverNumber))
  );
}

function shouldResetSpotlightForReplayPosition(input: {
  previous: { sessionKey: number | null; elapsedMs: number | null; lap: number | null } | null;
  next: LiveSimulationPayload | null;
}) {
  if (!input.next?.sessionKey) return false;
  if (!input.previous) return false;
  if (input.previous.sessionKey !== input.next.sessionKey) return true;

  const nextLap = input.next.currentLap ?? null;
  if (input.previous.lap !== null && nextLap !== null && nextLap < input.previous.lap) {
    return true;
  }

  const previousElapsed = input.previous.elapsedMs;
  const nextElapsed = input.next.raceElapsedMs;
  if (previousElapsed === null || nextElapsed === null) return false;

  if (nextElapsed + 1_500 < previousElapsed) {
    return true;
  }

  const forwardJumpMs = nextElapsed - previousElapsed;
  return !input.next.isPlaying && forwardJumpMs > 20_000;
}

function presentationMode(input: {
  focus: FocusContext;
  confidence: number;
}) {
  if (input.focus.type === "field") return "whole_field_overview" as const;
  if (input.confidence >= 0.8) return "big_moment" as const;
  return "developing_trend" as const;
}

function signalState(input: {
  moment: LiveMomentsPayload["moments"][number] | null;
  confidence: number;
  currentLap: number | null | undefined;
}) {
  if (!input.moment) return "low" as const;
  if ((input.currentLap ?? 0) <= 5 && input.confidence < 0.82) return "low" as const;
  if (input.confidence >= 0.78) return "strong" as const;
  return "developing" as const;
}

function wholeFieldHeadline(
  moments: LiveMomentsPayload["moments"],
  status: LiveStatusPayload["session"] | null,
) {
  const currentLap = status?.currentLap ?? 0;
  const kinds = new Set(moments.slice(0, 4).map((moment) => moment.kind));

  if (status?.trackStatus === "SC" || status?.trackStatus === "VSC") {
    return "The safety car has changed the pit call";
  }

  if (currentLap <= 5 && moments.length === 0) {
      return "Nothing big yet";
  }

  if (kinds.has("undercut_window") || kinds.has("cover_stop")) {
    return "The front group is close to pit range";
  }

  if (kinds.has("compound_change") || kinds.has("pace_cliff")) {
    return "Older tyres are starting to cost lap time";
  }

  if (kinds.has("attack_phase") || kinds.has("traffic_risk")) {
    return "Traffic is shaping the next stop";
  }

  return "The race is between calls";
}

function wholeFieldSummary(
  moments: LiveMomentsPayload["moments"],
  status: LiveStatusPayload["session"] | null,
  drivers: LiveContextPayload["drivers"] = [],
) {
  const ordered = drivers
    .filter((driver) => driver.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
  const leader = displayAcronym(ordered[0]?.nameAcronym) || "the leader";
  const second = displayAcronym(ordered[1]?.nameAcronym) || "P2";

  if (moments.length === 0) {
    if ((status?.currentLap ?? 0) <= 5) {
      return `${leader} has undisturbed airflow. ${second} is the first car behind, but it is still too early to know whose tyres will last best.`;
    }

    return "Nobody needs to gamble yet. The next useful clue is a gap opening, a car getting trapped in dirty air, or one tyre group starting to fade.";
  }

  const lead = moments[0];
  const follow = moments[1];

  if (!follow) {
    return lead.summary;
  }

  return `${lead.summary} Elsewhere, ${follow.summary}`;
}

function quietObservation(input: {
  focus: FocusContext;
  drivers: LiveContextPayload["drivers"];
  status: LiveStatusPayload["session"] | null;
}) {
  const ordered = input.drivers
    .filter((driver) => driver.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
  const leader = displayAcronym(ordered[0]?.nameAcronym) || "the leader";
  const second = displayAcronym(ordered[1]?.nameAcronym) || "P2";
  const lap = input.status?.currentLap ?? 0;

  if (input.focus.type === "driver") {
    const driver = ordered.find((item) => String(item.driverNumber) === input.focus.value);
    const ahead = ordered.find((item) => item.position === (driver?.position ?? 0) - 1);
    const behind = ordered.find((item) => item.position === (driver?.position ?? 0) + 1);
    const subject = displayAcronym(driver?.nameAcronym) || input.focus.label;

    return `${subject} is not being forced into a big choice yet. The useful read is whether ${displayAcronym(ahead?.nameAcronym) || "the car ahead"} pulls away, or whether ${displayAcronym(behind?.nameAcronym) || "the car behind"} gets close enough to change the tyre plan.`;
  }

  if (input.focus.type === "team") {
    return `${input.focus.label} can keep the race simple for now. The thing to watch is whether either car gets stuck in dirty air, because that is usually when teams start thinking about an earlier stop.`;
  }

  if (lap <= 5) {
    return `The front of the field is still settling. ${leader} has undisturbed air and ${second} is the first reference behind, but the useful read is still field-level: gaps, traffic, and who starts hurting the tyres first.`;
  }

  return `The race is in a waiting phase. Pitwall is watching the gaps, traffic, and tyre drop-off so it can call out the first real move when it appears.`;
}

type BattleContextRow = {
  driverNumber: number;
  position: number | null;
  nameAcronym: string;
  teamName: string;
  gapLabel: string;
  compound: string | null;
  tyreAge: number | null;
  cue: string | null;
};

function battleClusterLabel(input: {
  focus: FocusContext;
  rows: BattleContextRow[];
  selectedMoment: LiveMomentsPayload["moments"][number] | null;
}) {
  const { focus, rows, selectedMoment } = input;
  const positions = rows.map((row) => row.position).filter((value): value is number => value !== null);
  const start = positions[0];
  const end = positions.at(-1);

  if (focus.type === "driver" && start !== undefined && end !== undefined) {
    return `Battle around P${start}${end !== start ? `-P${end}` : ""}`;
  }

  if (focus.type === "team") {
    return selectedMoment?.kind === "undercut_window"
      ? "Team undercut window"
      : selectedMoment?.kind === "traffic_risk"
        ? "Team rejoin risk"
        : "Team strategy picture";
  }

  if (selectedMoment?.kind === "undercut_window") return "Battle for the stop window";
  if (selectedMoment?.kind === "attack_phase") return "Cars under attack pressure";
  if (selectedMoment?.kind === "neutralized_stop") return "Biggest safety-car beneficiaries";
  if (selectedMoment?.kind === "pace_cliff") return "Cars near tyre fade";
  if (start !== undefined && end !== undefined) return `Race order focus P${start}-P${end}`;
  return "Relevant race order";
}

function compoundChipClasses(compound: string | null) {
  const tone = (compound ?? "").toUpperCase();
  if (tone === "SOFT") return "bg-[#5a1f26] text-[#f2d9dc]";
  if (tone === "MEDIUM") return "bg-[#8f8c34] text-[#f4efc6]";
  if (tone === "HARD") return "bg-[#5c5e64] text-[#f0ece5]";
  return "bg-[rgba(255,255,255,0.08)] text-[var(--muted-strong)]";
}

function compoundShortLabel(compound: string | null) {
  const tone = (compound ?? "").toUpperCase();
  if (tone === "SOFT") return "S";
  if (tone === "MEDIUM") return "M";
  if (tone === "HARD") return "H";
  return "?";
}

function raceGapLabel(input: {
  driver: LiveContextPayload["drivers"][number];
  leader: LiveContextPayload["drivers"][number] | null;
}) {
  if (input.driver.position === 1) {
    return "Leader";
  }

  if (input.driver.gapToAheadSeconds !== null && input.driver.gapToAheadSeconds !== undefined) {
    return `+${input.driver.gapToAheadSeconds.toFixed(1)}`;
  }

  if (input.driver.gapToLeaderSeconds !== null && input.driver.gapToLeaderSeconds !== undefined) {
    return `+${input.driver.gapToLeaderSeconds.toFixed(1)}`;
  }

  if (input.leader && input.driver.position !== null && input.leader.position !== null) {
    return `P${input.driver.position}`;
  }

  return "Gap n/a";
}

function battleCue(input: {
  driver: LiveContextPayload["drivers"][number];
  focusDriver: LiveContextPayload["drivers"][number] | null;
  selectedMoment: LiveMomentsPayload["moments"][number] | null;
  focus: FocusContext;
}) {
  const { driver, focusDriver, selectedMoment, focus } = input;

  if (selectedMoment?.driverNumber === driver.driverNumber) {
    return focus.type === "field" ? "Watch" : "Focus";
  }

  if (focusDriver && driver.driverNumber === focusDriver.driverNumber) {
    return "Tracked";
  }

  if (driver.tyreAge !== null && driver.tyreAge <= 2) {
    return "Fresh";
  }

  if (driver.tyreAge !== null && driver.tyreAge >= 18) {
    return "Aging";
  }

  if (driver.gapToAheadSeconds !== null && driver.gapToAheadSeconds <= 1.2) {
    return "Pressure";
  }

  return null;
}

function battleContextRows(input: {
  focus: FocusContext;
  drivers: LiveContextPayload["drivers"];
  directorDriverNumbers?: number[];
  focusDriver: LiveContextPayload["drivers"][number] | null;
  selectedMoment: LiveMomentsPayload["moments"][number] | null;
  comparisonDriver: LiveContextPayload["drivers"][number] | null;
  overviewMoments: LiveMomentsPayload["moments"];
}) {
  const { focus, drivers, directorDriverNumbers, focusDriver, selectedMoment, comparisonDriver, overviewMoments } = input;
  const ordered = drivers
    .filter((driver) => driver.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
  const leader = ordered[0] ?? null;

  const unique = (items: Array<LiveContextPayload["drivers"][number] | null>) =>
    items.filter((driver, index, array): driver is LiveContextPayload["drivers"][number] =>
      Boolean(driver) &&
      array.findIndex((item) => item?.driverNumber === driver?.driverNumber) === index,
    );

  let selectedDrivers: LiveContextPayload["drivers"] = ordered;

  if (focus.type === "team") {
    const teamDrivers = ordered.filter((driver) => driver.teamName === focus.value);
    const nearbyRivals = teamDrivers.flatMap((teamDriver) =>
      ordered.filter((driver) => {
        if (driver.teamName === focus.value || teamDriver.position === null || driver.position === null) {
          return false;
        }

        return Math.abs(driver.position - teamDriver.position) <= 1;
      }),
    );

    selectedDrivers = unique([...teamDrivers, ...nearbyRivals, ...ordered]);
  } else if (focus.type === "driver") {
    const anchorDriver =
      focusDriver ??
      (selectedMoment?.driverNumber !== null && selectedMoment?.driverNumber !== undefined
          ? ordered.find((driver) => driver.driverNumber === selectedMoment.driverNumber) ?? null
          : null);
    const nearby =
      anchorDriver?.position !== null && anchorDriver?.position !== undefined
        ? ordered.filter(
            (driver) =>
              driver.position !== null &&
              Math.abs(driver.position - anchorDriver.position!) <= 2,
          )
        : [];

    selectedDrivers = unique([
      anchorDriver,
      comparisonDriver,
      ...nearby,
    ]);
  } else if (directorDriverNumbers && directorDriverNumbers.length > 0) {
    const direct = directorDriverNumbers
      .map((driverNumber) => ordered.find((driver) => driver.driverNumber === driverNumber) ?? null);
    selectedDrivers = unique([...direct, ...ordered]);
  } else if (overviewMoments.length > 0) {
    const momentDrivers = overviewMoments
      .slice(0, 3)
      .map((moment) => ordered.find((driver) => driver.driverNumber === moment.driverNumber) ?? null);
    selectedDrivers = unique([...momentDrivers, ...ordered]);
  }

  return selectedDrivers
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99))
    .slice(0, focus.type === "field" ? 22 : focus.type === "driver" ? 5 : 10)
    .map((driver) => ({
    driverNumber: driver.driverNumber,
    position: driver.position,
    nameAcronym: displayAcronym(driver.nameAcronym),
    teamName: driver.teamName,
    gapLabel: raceGapLabel({ driver, leader }),
    compound: driver.compound,
    tyreAge: driver.tyreAge,
    cue: battleCue({ driver, focusDriver, selectedMoment, focus }),
  })) satisfies BattleContextRow[];
}

export function LiveHomeClient({ replaySessions }: LiveHomeClientProps) {
  const [focus, setFocus] = useState<FocusContext>({ type: "field", value: null, label: "Whole field" });
  const [status, setStatus] = useState<LiveStatusPayload | null>(null);
  const [setup, setSetup] = useState<LiveSetupPayload | null>(null);
  const [simulation, setSimulation] = useState<LiveSimulationPayload | null>(null);
  const [director, setDirector] = useState<LiveDashboardPayload["director"] | null>(null);
  const [context, setContext] = useState<LiveContextPayload | null>(null);
  const [moments, setMoments] = useState<LiveMomentsPayload | null>(null);
  const [selectedMomentId, setSelectedMomentId] = useState<string | null>(null);
  const [explanation, setExplanation] = useState<ExplanationResponse | null>(null);
  const [question, setQuestion] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isAsking, setIsAsking] = useState(false);
  const [compareMode, setCompareMode] = useState<CompareMode>("nearest_rival");
  const [scopeMode, setScopeMode] = useState<ScopeMode>("focused_battle");
  const [sortMode, setSortMode] = useState<SortMode>("track_position");
  const [customCompareDriver, setCustomCompareDriver] = useState<string>("");
  const [showPlaybackTray, setShowPlaybackTray] = useState(false);
  const [showTimelineControls, setShowTimelineControls] = useState(false);
  const [showChatHistory, setShowChatHistory] = useState(false);
  const [showTimingPanel, setShowTimingPanel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastDriversRef = useRef<LiveContextPayload["drivers"] | null>(null);
  const simulationPlayingRef = useRef(false);
  const lastReplayPositionRef = useRef<{
    sessionKey: number | null;
    elapsedMs: number | null;
    lap: number | null;
  } | null>(null);
  const chatLatestRef = useRef<HTMLDivElement | null>(null);
  const spotlightDecisionRef = useRef(createSpotlightDecisionState());
  const [activeStory, setActiveStory] = useState<SpotlightStory | null>(null);
  const [storyHistory, setStoryHistory] = useState<SpotlightStory[]>([]);
  const [storyHistoryIndex, setStoryHistoryIndex] = useState<number | null>(null);
  const storyHistoryIndexRef = useRef<number | null>(null);

  const simulationSessions = useMemo(() => {
    const cached = replaySessions.filter((session) => session.cached);
    return cached.length > 0 ? cached : replaySessions;
  }, [replaySessions]);
  const activeConversationKey = `${focusKey(focus)}:${simulation?.sessionKey ?? status?.session.sessionName ?? "live"}`;
  const activeSpotlightKey = `${focusKey(focus)}:${simulation?.sessionKey ?? status?.session.sessionName ?? "live"}`;
  const activeConversationKeyRef = useRef(activeConversationKey);

  useEffect(() => {
    activeConversationKeyRef.current = activeConversationKey;
    setChatMessages([]);
    setQuestion("");
    setShowChatHistory(false);
  }, [activeConversationKey]);

  useEffect(() => {
    spotlightDecisionRef.current = createSpotlightDecisionState();
    setActiveStory(null);
    setStoryHistory([]);
    setStoryHistoryIndex(null);
    lastReplayPositionRef.current = null;
  }, [activeSpotlightKey]);

  useEffect(() => {
    storyHistoryIndexRef.current = storyHistoryIndex;
  }, [storyHistoryIndex]);

  useEffect(() => {
    simulationPlayingRef.current = Boolean(simulation?.isPlaying);
  }, [simulation?.isPlaying]);

  const loadLiveData = useCallback(
    async (activeFocus: FocusContext, cancelled: () => boolean = () => false) => {
      try {
        const params = searchParamsForFocus(activeFocus);
        const response = await fetch(`/api/live/dashboard?${params}`, { cache: "no-store" });
        const payload = await response.json();

        if (!response.ok) {
          throw new Error(payload.error ?? "Failed to load the live companion.");
        }

        if (cancelled()) return;

        const dashboard = payload as LiveDashboardPayload;
        const nextStatus = dashboard.status;
        const nextSetup = dashboard.setup;
        const nextSimulation = dashboard.simulation;
        const nextDirector = dashboard.director;
        const nextContext = dashboard.context;
        const nextMoments = dashboard.moments;
        let previousDriverSnapshot = lastDriversRef.current;
        const resetHeroForReplayPosition = shouldResetSpotlightForReplayPosition({
          previous: lastReplayPositionRef.current,
          next: nextSimulation,
        });

        if (resetHeroForReplayPosition) {
          spotlightDecisionRef.current = createSpotlightDecisionState();
          previousDriverSnapshot = null;
          lastDriversRef.current = null;
          setActiveStory(null);
          setStoryHistory([]);
          setStoryHistoryIndex(null);
        }
        lastReplayPositionRef.current = {
          sessionKey: nextSimulation.sessionKey,
          elapsedMs: nextSimulation.raceElapsedMs,
          lap: nextSimulation.currentLap ?? nextStatus.session.currentLap ?? null,
        };

        setStatus(nextStatus);
        setSetup(nextSetup);
        setSimulation(nextSimulation);
        setDirector(nextDirector);
        lastDriversRef.current = nextContext.drivers;
        setContext(nextContext);
        setMoments(nextMoments);
        setFocus((current) =>
          focusKey(current) === focusKey(nextContext.selectedFocus) ? current : nextContext.selectedFocus,
        );
        setSelectedMomentId((current) => {
          if (nextDirector.featuredMomentId) return nextDirector.featuredMomentId;
          if (!current) return nextMoments.moments[0]?.momentId ?? null;
          return nextMoments.moments.some((moment) => moment.momentId === current)
            ? current
            : nextMoments.moments[0]?.momentId ?? null;
        });

        const lapForTiming = nextStatus.session.currentLap ?? 99;
        const inlineSpotlightCandidates = buildSpotlightCandidates({
          session: nextStatus.session,
          track: nextContext.track,
          drivers: nextContext.drivers,
          previousDrivers: previousDriverSnapshot,
          focus: nextContext.selectedFocus,
          moments: nextMoments.moments,
          memory: spotlightDecisionRef.current,
          driverRaceArcs: nextContext.driverRaceArcs,
        });
        if (inlineSpotlightCandidates.length > 0) {
          const openingLaps = lapForTiming <= 5;
          const nextStoryDecision = decideSpotlightStory({
            candidates: inlineSpotlightCandidates,
            state: spotlightDecisionRef.current,
            nowMs: Date.now(),
            minHoldMs: openingLaps ? 10_000 : 20_000,
            maxHoldMs: openingLaps ? 15_000 : 30_000,
            publishIntervalMs: openingLaps ? 12_000 : 25_000,
            maxPublishesPerMinute: openingLaps ? 5 : 3,
            isPaused: isReplayMode(nextSetup, nextSimulation) && nextSimulation?.isPlaying === false,
            focusMode: nextContext.selectedFocus.type,
          });
          spotlightDecisionRef.current = nextStoryDecision.state;
          setActiveStory((current) => {
            if (resetHeroForReplayPosition) return nextStoryDecision.story;
            if (!current) return nextStoryDecision.story;
            if (!nextStoryDecision.published) {
              if (current.focusMode !== nextStoryDecision.story.focusMode) return nextStoryDecision.story;
              if (
                nextStoryDecision.story.publishability === "none" &&
                nextStoryDecision.story.focusMode !== "field" &&
                current.storyId !== nextStoryDecision.story.storyId
              ) {
                return nextStoryDecision.story;
              }
              return current;
            }
            return sameDisplayedStory(current, nextStoryDecision.story) ? current : nextStoryDecision.story;
          });
          if (nextStoryDecision.published) {
            setStoryHistory((current) =>
              sameDisplayedStory(current.at(-1), nextStoryDecision.story)
                ? current
                : appendSpotlightHistory(current, nextStoryDecision.story, 8),
            );
          }
        }
        setError(null);
      } catch (caught) {
        if (!cancelled()) {
          setError(caught instanceof Error ? caught.message : "Failed to load the live companion.");
        }
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;

    void loadLiveData(focus, isCancelled);

    const interval = window.setInterval(() => {
      if (!simulationPlayingRef.current) {
        void loadLiveData(focus, isCancelled);
      }
    }, refreshIntervalMs);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [focus, loadLiveData]);

  useEffect(() => {
    if (!simulation?.isPlaying) {
      return;
    }

    let cancelled = false;

    const interval = window.setInterval(async () => {
      try {
        const response = await fetch("/api/live/simulation", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "tick" }),
        });
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload.error ?? "Failed to advance the race simulation.");
        }

        if (cancelled) return;

        setSimulation(payload as LiveSimulationPayload);
        await loadLiveData(focus, () => cancelled);
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "Failed to advance the race simulation.");
        }
      }
    }, playbackTickMs);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [focus, loadLiveData, simulation?.isPlaying]);

  const selectedMoment = useMemo(
    () => moments?.moments.find((moment) => moment.momentId === selectedMomentId) ?? moments?.moments[0] ?? null,
    [moments, selectedMomentId],
  );

  useEffect(() => {
    if (!selectedMoment) {
      if (!context || !status) {
        setExplanation(null);
        return;
      }

      setExplanation(
        buildNoReadExplanation({
          focus,
          session: status.session,
          drivers: context.drivers,
        }),
      );
      return;
    }

    setExplanation(buildLiveExplanation(selectedMoment, focus));
    setError(null);
  }, [context, focus, selectedMoment, status]);

  const drivers = useMemo(() => context?.drivers ?? [], [context?.drivers]);
  const focusDriver =
    focus.type === "driver"
      ? drivers.find((driver) => String(driver.driverNumber) === focus.value) ?? null
      : focus.type === "team"
        ? ((selectedMoment?.driverNumber !== null && selectedMoment?.driverNumber !== undefined
            ? drivers.find((driver) => driver.driverNumber === selectedMoment.driverNumber && driver.teamName === focus.value)
            : null) ??
          drivers
            .filter((driver) => driver.teamName === focus.value)
            .slice()
            .sort((left, right) => (left.position ?? 99) - (right.position ?? 99))[0] ??
          null)
        : null;

  const currentConfidence = selectedMoment?.confidence ?? explanation?.confidence ?? 0;
  const raceComplete = isRaceComplete(status);
  const replayMode = isReplayMode(setup, simulation);

  const suggestedQuestions =
    raceComplete
      ? [
          "Why did this strategy work?",
          "Who gained from pit timing?",
          "What decided the race?",
        ]
      : currentConfidence < 0.6
      ? [
          "Why are they not pushing yet?",
          "What are we watching now?",
          "Who needs free air most?",
        ]
      : [
          "Was this mainly to cover the undercut?",
          "Why this tyre instead of staying out?",
          "What should I watch now?",
        ];
  const currentChatMessages = useMemo(() => {
    const assistantIndex = latestAssistantIndex(chatMessages);
    if (assistantIndex === -1) return chatMessages.slice(-1);

    const userIndex = chatMessages
      .slice(0, assistantIndex)
      .map((message, index) => ({ message, index }))
      .filter((item) => item.message.role === "user")
      .at(-1)?.index;

    return chatMessages.filter((_, index) => index === assistantIndex || index === userIndex);
  }, [chatMessages]);
  const currentChatIds = useMemo(
    () => new Set(currentChatMessages.map((message) => message.id)),
    [currentChatMessages],
  );
  const historyMessages = useMemo(
    () => chatMessages.filter((message) => !currentChatIds.has(message.id)),
    [chatMessages, currentChatIds],
  );
  const hasChatHistory = historyMessages.length > 0;
  const showQuestionSuggestions = chatMessages.length === 0 && !isAsking;
  const strategicRival = getNearestRival(focusDriver, drivers);
  const currentMode: PresentationMode = presentationMode({
    focus,
    confidence: selectedMoment?.confidence ?? explanation?.confidence ?? 0,
  });
  const currentSignalState = signalState({
    moment: selectedMoment,
    confidence: selectedMoment?.confidence ?? explanation?.confidence ?? 0,
    currentLap: status?.session.currentLap,
  });
  useEffect(() => {
    chatLatestRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [currentChatMessages.length, isAsking]);

  const activeStoryForFocus =
    !activeStory
      ? null
      : storyBelongsToFocus(activeStory, focus, drivers)
          ? activeStory
          : null;
  const displayedStory =
    storyHistoryIndex !== null
      ? storyHistory[storyHistoryIndex] ?? activeStoryForFocus
      : activeStoryForFocus;
  const viewingLatestStory = storyHistoryIndex === null;
  const canGoPreviousStory = storyHistory.length > 1 && (storyHistoryIndex === null || storyHistoryIndex > 0);
  const canGoNextStory = storyHistoryIndex !== null;

  const heroTitle =
    displayedStory?.question ??
    director?.headline ??
    (currentMode === "whole_field_overview"
      ? wholeFieldHeadline(moments?.moments ?? [], status?.session ?? null)
      : heroHeadline(selectedMoment, focusDriver, strategicRival, focus));
  const heroKicker =
    displayedStory?.answer ??
    director?.summary ??
    (currentMode === "whole_field_overview"
      ? wholeFieldSummary(moments?.moments ?? [], status?.session ?? null, drivers)
      : heroReasonLine({ moment: selectedMoment, focusDriver, rivalDriver: strategicRival }));
  const heroBody =
    displayedStory?.answer ??
    director?.summary ??
    (currentMode === "whole_field_overview"
      ? wholeFieldSummary(moments?.moments ?? [], status?.session ?? null, drivers)
      : explanation?.whatHappened ??
        context?.currentExplanation?.summary ??
        "Pitwall is waiting for the race to create a clearer choice: defend track position, stop early, stay out, or escape traffic.");
  const companionText =
    displayedStory?.answer ??
    director?.summary ??
    (currentMode === "whole_field_overview"
      ? wholeFieldSummary(moments?.moments ?? [], status?.session ?? null, drivers)
      : currentSignalState === "low"
      ? quietObservation({ focus, drivers, status: status?.session ?? null })
      : [
          cleanExplanationLine(
            explanation?.whatHappened,
            heroBody,
          ),
          cleanExplanationLine(
            explanation?.whyLikely,
            selectedMoment ? heroKicker : "The race has not forced a clear choice yet.",
          ),
          cleanExplanationLine(
            explanation?.tradeoff,
            selectedMoment
              ? "The next lap should show whether this bought time, position, or cleaner air."
              : "The first real read comes when a gap opens, tyres fade, or someone has to react.",
          ),
        ].join(" "));
  const whyItMatters = cleanExplanationLine(
    displayedStory?.stakes ?? explanation?.tradeoff,
    raceComplete
      ? "The useful read is no longer a live call; it is which completed stint and pit decisions shaped the result."
      : currentSignalState === "low"
      ? "No one needs to gamble yet. The important thing is whether gaps or tyres start forcing a decision."
      : "This is about track position now versus tyre life and free air later.",
  );
  const teammateDriver = getTeammate(focusDriver, drivers);
  const overviewMoments = (moments?.moments ?? []).slice(0, 3);
  useEffect(() => {
    if (focus.type === "team") {
      setCompareMode("teammate");
      setScopeMode("focused_battle");
      return;
    }

    setCompareMode("nearest_rival");
    setScopeMode("focused_battle");
  }, [focus.type]);

  useEffect(() => {
    if (!customCompareDriver && strategicRival) {
      setCustomCompareDriver(String(strategicRival.driverNumber));
    }
  }, [customCompareDriver, strategicRival]);

  const comparisonDriver =
    compareMode === "teammate"
      ? teammateDriver
      : compareMode === "custom"
        ? drivers.find((driver) => String(driver.driverNumber) === customCompareDriver) ?? strategicRival
        : strategicRival;
  const contextRows = battleContextRows({
    focus,
    drivers,
    directorDriverNumbers: director?.tableDriverNumbers,
    focusDriver,
    selectedMoment,
    comparisonDriver,
    overviewMoments,
  });
  const battleClusterTitle = battleClusterLabel({
    focus,
    rows: contextRows,
    selectedMoment,
  });

  const timelineDrivers = useMemo(() => {
    const withStints = drivers.filter((driver) => (driver.stintTimeline?.length ?? 0) > 0);
    const unique = (items: Array<(typeof withStints)[number] | null>) =>
      items.filter((driver, index, array): driver is (typeof withStints)[number] =>
        Boolean(driver) &&
        array.findIndex((item) => item?.driverNumber === driver?.driverNumber) === index,
      );

    if (focus.type === "team") {
      const teamDrivers = withStints.filter((driver) => driver.teamName === focus.value);
      const relevant = scopeMode === "top_relevant" ? unique([...teamDrivers, comparisonDriver]) : teamDrivers;
      return sortTimelineDrivers(relevant, sortMode);
    }

    if (focus.type === "field" && scopeMode === "focused_battle") {
      const rowDrivers = (director?.timelineDriverNumbers.length ? director.timelineDriverNumbers : contextRows.slice(0, 4).map((row) => row.driverNumber))
        .map((driverNumber) => withStints.find((driver) => driver.driverNumber === driverNumber) ?? null);
      return sortTimelineDrivers(unique(rowDrivers), sortMode);
    }

    if (scopeMode === "full_field") {
      return sortTimelineDrivers(withStints, sortMode);
    }

    if (scopeMode === "top_relevant") {
      const nearby = withStints.filter(
        (driver) =>
          focusDriver &&
          focusDriver?.position !== null &&
          driver.position !== null &&
          Math.abs(driver.position - focusDriver.position) <= 2,
      );

      return sortTimelineDrivers(unique([focusDriver, comparisonDriver, teammateDriver, ...nearby]), sortMode);
    }

    return sortTimelineDrivers(unique([focusDriver, comparisonDriver]), sortMode);
  }, [contextRows, director?.timelineDriverNumbers, drivers, focus.type, focus.value, focusDriver, comparisonDriver, teammateDriver, scopeMode, sortMode]);

  const chartTotalLaps =
    status?.session.totalLaps ??
    Math.max(1, ...timelineDrivers.flatMap((driver) => (driver.stintTimeline ?? []).map((segment) => segment.lapEnd)));
  const showStintTimeline = raceComplete && timelineDrivers.length > 0;
  const lapProgressPct =
    status?.session.currentLap && status.session.totalLaps
      ? Math.min(100, Math.max(0, (status.session.currentLap / status.session.totalLaps) * 100))
      : 0;

  async function submitQuestion(nextQuestion: string) {
    const trimmed = nextQuestion.trim();
    if (trimmed.length < 3) return;

    const messageContext = {
      lap: status?.session.currentLap ?? selectedMoment?.lapNumber ?? null,
      momentTitle: selectedMoment?.title ?? heroTitle,
    };
    const userMessage: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      text: trimmed,
      ...messageContext,
    };
    const conversationKeyAtSubmit = activeConversationKey;
    const conversationHistory = chatMessages.slice(-6).map((message) => ({
      role: message.role,
      text: message.text,
    }));
    const contextDriverNumber =
      focus.type === "driver" && focus.value
        ? Number(focus.value)
        : displayedStory?.driverNumber ??
          displayedStory?.primaryPressureDriverNumber ??
          selectedMoment?.driverNumber ??
          focusDriver?.driverNumber ??
          null;
    const contextDriverLabel = [displayedStory?.question, displayedStory?.answer, heroTitle]
      .filter(Boolean)
      .join(" ");

    setChatMessages((current) => [...current, userMessage]);
    setQuestion("");
    setIsAsking(true);

    try {
      const response = await fetch("/api/live/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          focusContext: focus,
          question: trimmed,
          contextDriverNumber: Number.isFinite(contextDriverNumber) ? contextDriverNumber : null,
          contextDriverLabel,
          conversationHistory,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Failed to answer the question.");
      }

      if (activeConversationKeyRef.current !== conversationKeyAtSubmit) return;

      setChatMessages((current) => [
        ...current,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          text: payload.answer ?? "I could not answer that from the current race feed.",
          ...messageContext,
        },
      ]);
      setShowChatHistory(false);
      setError(null);
    } catch (caught) {
      if (activeConversationKeyRef.current === conversationKeyAtSubmit) {
        setChatMessages((current) => [
          ...current,
          {
            id: `assistant-error-${Date.now()}`,
            role: "assistant",
            text: caught instanceof Error ? caught.message : "I could not answer that from the current race feed.",
            ...messageContext,
          },
        ]);
      }
    } finally {
      if (activeConversationKeyRef.current === conversationKeyAtSubmit) {
        setIsAsking(false);
      }
    }
  }

  async function updateSimulation(input: {
    sessionKey?: number;
    lapNumber?: number;
    isPlaying?: boolean;
    playbackSpeed?: number;
    action?: "configure" | "step";
    direction?: 1 | -1;
  }) {
    try {
      const response = await fetch("/api/live/simulation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Failed to update the race simulation.");
      }

      if (
        input.lapNumber === 1 ||
        (input.sessionKey !== undefined && input.sessionKey !== simulation?.sessionKey)
      ) {
        spotlightDecisionRef.current = createSpotlightDecisionState();
        setActiveStory(null);
        setStoryHistory([]);
        setStoryHistoryIndex(null);
      }

      setSimulation(payload as LiveSimulationPayload);
      await loadLiveData(focus);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to update the race simulation.");
    }
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-[1480px] overflow-x-hidden px-4 pb-12 sm:px-8 sm:pb-16 xl:px-10">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] py-4 text-sm text-[var(--muted)] sm:py-6">
        <div className="flex min-w-0 items-center gap-4 sm:gap-8">
          <Link href="/" className="text-[2rem] font-semibold tracking-[-0.04em] text-[var(--ink)] sm:text-[2.35rem]">
            Pitwall
          </Link>
          <div className="hidden h-6 w-px bg-[var(--line)] md:block" />
          <p className="hidden text-base text-[var(--muted-strong)] md:block">
            {status?.session.sessionName ?? replaySessions[0]?.countryName ?? "Grand Prix"}
          </p>
        </div>

        <div className="flex min-w-0 items-center gap-2 sm:gap-5">
          <div className="hidden items-center gap-2 md:flex">
            <span className="font-mono text-[var(--ink)]">
              Lap {status?.session.currentLap ?? "--"}/{status?.session.totalLaps ?? "--"}
            </span>
          </div>
          <div className="hidden items-center gap-2 md:flex">
            <span className={cn("h-2.5 w-2.5 rounded-full", healthDot(status?.session.health ?? "disconnected"))} />
            <span>{status?.session.trackStatus === "GREEN" ? "Green Flag" : status?.session.trackStatus ?? "Track state"}</span>
          </div>
          <div className="hidden items-center gap-2 lg:flex">
            <span>Following</span>
            <span className="text-[var(--ink)]">{focus.label}</span>
          </div>
          <div className="hidden items-center gap-2 lg:flex">
            <Circle className="h-1.5 w-1.5 fill-[var(--accent-2)] text-[var(--accent-2)]" />
            <span>{healthLabel(status?.session.health ?? "disconnected", replayMode)}</span>
          </div>
          <button
            type="button"
            onClick={() => setShowTimingPanel((current) => !current)}
            className="rounded-full border border-[var(--line)] bg-[var(--panel)] px-3 py-2 text-xs text-[var(--muted)] transition hover:bg-[var(--panel-strong)] hover:text-[var(--ink)] sm:px-4 sm:text-sm lg:hidden"
          >
            Timing
          </button>
        </div>
      </header>

      <section
        className={cn(
          "grid items-start lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-8 xl:grid-cols-[minmax(0,1fr)_390px]",
          currentMode === "big_moment" ? "gap-6 pt-6 lg:pt-9" : "gap-6 pt-6 lg:pt-9",
        )}
      >
        <div className="min-w-0">
          <div className="max-w-[980px]">
            <div className="flex flex-wrap items-center gap-2 text-[0.68rem] uppercase tracking-[0.12em] text-[var(--muted)] sm:gap-3 sm:text-[0.76rem] sm:tracking-[0.14em]">
              <span>Lap {status?.session.currentLap ?? "--"}</span>
              <span>/</span>
              <span>{raceClockLabel({ raceComplete, replayMode, playing: simulation?.isPlaying })}</span>
              <span>/</span>
              <span className="text-[var(--accent-2)]">{racePulseLabel(currentSignalState, raceComplete)}</span>
              {storyHistory.length > 1 ? (
                <>
                  <span>/</span>
                  <button
                    type="button"
                    aria-label="Previous spotlight story"
                    disabled={!canGoPreviousStory}
                    onClick={() =>
                      setStoryHistoryIndex((current) =>
                        current === null ? Math.max(0, storyHistory.length - 2) : Math.max(0, current - 1),
                      )
                    }
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--line)] bg-[rgba(255,255,255,0.045)] text-base leading-none text-[var(--muted-strong)] transition enabled:hover:border-[var(--accent-2)] enabled:hover:text-[var(--ink)] disabled:opacity-35"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    aria-label="Next spotlight story"
                    disabled={!canGoNextStory}
                    onClick={() =>
                      setStoryHistoryIndex((current) => {
                        if (current === null) return null;
                        const next = current + 1;
                        return next >= storyHistory.length - 1 ? null : next;
                      })
                    }
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--line)] bg-[rgba(255,255,255,0.045)] text-base leading-none text-[var(--muted-strong)] transition enabled:hover:border-[var(--accent-2)] enabled:hover:text-[var(--ink)] disabled:opacity-35"
                  >
                    ›
                  </button>
                  {!viewingLatestStory ? (
                    <button
                      type="button"
                      onClick={() => setStoryHistoryIndex(null)}
                      className="text-[var(--accent-2)] transition hover:text-[var(--ink)]"
                    >
                      Back to latest
                    </button>
                  ) : (
                    <span>Live story</span>
                  )}
                </>
              ) : null}
            </div>

            <h1
              className={cn(
                "max-w-[860px] font-semibold leading-[1.02] tracking-[-0.035em] text-[var(--ink)]",
                currentMode === "big_moment"
                  ? "mt-3 text-[2.45rem] sm:mt-4 sm:text-5xl lg:text-6xl"
                  : currentMode === "developing_trend"
                    ? "mt-3 text-[2.35rem] sm:mt-4 sm:text-5xl"
                    : "mt-3 max-w-[780px] text-[2.35rem] sm:mt-4 sm:text-5xl",
              )}
            >
              {heroTitle}
            </h1>

          </div>

          <section className={cn("mt-5 sm:mt-7", currentMode === "big_moment" ? "max-w-[900px]" : "max-w-[860px]")}>
            <article className="live-read-panel rounded-lg border border-l-4 border-[var(--line)] border-l-[var(--accent-2)] bg-[var(--panel)] px-4 py-4 shadow-[0_18px_42px_rgba(0,0,0,0.12)] sm:px-6 sm:py-5">
              <p className="section-label">{companionSectionLabel(currentSignalState, raceComplete)}</p>
              <p className="mt-3 max-w-[76ch] text-[0.98rem] leading-7 text-[var(--ink)] sm:text-lg sm:leading-8">
                {companionText}
              </p>
              <p className="mt-4 border-t border-[var(--line)] pt-4 text-sm leading-6 text-[var(--muted-strong)]">
                {whyItMatters}
              </p>
            </article>

            <div className="mt-5 max-w-[820px]">
              <div className="flex flex-wrap items-center gap-2 text-[0.68rem] uppercase tracking-[0.12em] text-[var(--muted)] sm:gap-3 sm:text-[0.76rem] sm:tracking-[0.14em]">
                <span>Ask Pitwall</span>
                <span>/</span>
                <span>{askContextLabel(currentSignalState, raceComplete)}</span>
              </div>

              <div className="mt-3 flex items-center gap-2 rounded-md border border-[var(--line)] bg-[var(--panel-soft)] px-3 py-3 shadow-[0_12px_24px_rgba(0,0,0,0.06)] sm:gap-3 sm:px-5 sm:py-4">
                <input
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void submitQuestion(question);
                    }
                  }}
                  placeholder="Ask about the race, strategy, or F1 basics..."
                  className="w-full min-w-0 bg-transparent text-base text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
                />
                <button
                  type="button"
                  aria-label="Send question"
                  onClick={() => void submitQuestion(question)}
                  disabled={isAsking || question.trim().length < 3}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--ink)] text-[var(--page)] transition hover:border-[var(--accent-2)] hover:bg-[var(--accent-3)] disabled:cursor-not-allowed disabled:bg-transparent disabled:text-[var(--muted)] disabled:opacity-45 sm:h-11 sm:w-11"
                >
                  <SendHorizonal className="h-4 w-4" />
                </button>
              </div>

              {currentChatMessages.length > 0 || isAsking ? (
                <div ref={chatLatestRef} className="mt-4 space-y-3">
                  <div className="rounded-lg border border-[var(--line)] bg-[rgba(255,255,255,0.025)] px-4 py-4 shadow-[0_10px_22px_rgba(0,0,0,0.08)] sm:px-5">
                    {currentChatMessages.map((message) => (
                      <div
                        key={message.id}
                        className={cn(
                          "grid gap-2",
                          message.role === "assistant"
                            ? "mt-4 border-t border-[var(--line)] pt-4 first:mt-0 first:border-t-0 first:pt-0"
                            : "rounded-md bg-[rgba(255,255,255,0.035)] px-3 py-2",
                        )}
                      >
                        <p className="text-[0.68rem] uppercase tracking-[0.14em] text-[var(--muted)]">
                          {message.role === "assistant" ? "Pitwall answers" : "You asked"}
                        </p>
                        <p
                          className={cn(
                            "max-w-[70ch] text-[0.95rem] leading-7 sm:text-base",
                            message.role === "assistant" ? "text-[var(--ink)]" : "text-[var(--muted-strong)]",
                          )}
                        >
                          {message.text}
                        </p>
                      </div>
                    ))}
                    {isAsking ? (
                      <p className="mt-3 text-[0.72rem] uppercase tracking-[0.16em] text-[var(--muted)]" aria-live="polite">
                        Answering...
                      </p>
                    ) : null}
                  </div>

                  {hasChatHistory ? (
                    <button
                      type="button"
                      onClick={() => setShowChatHistory((current) => !current)}
                      className="rounded-full border border-[var(--line)] bg-[rgba(255,255,255,0.035)] px-3 py-1.5 text-sm text-[var(--muted)] transition hover:border-[var(--accent-2)] hover:text-[var(--ink)]"
                      aria-expanded={showChatHistory}
                    >
                      {showChatHistory ? "Hide history" : `History (${Math.ceil(historyMessages.length / 2)})`}
                    </button>
                  ) : null}

                  {showChatHistory && hasChatHistory ? (
                    <div className="max-h-[220px] space-y-3 overflow-y-auto rounded-lg border border-[var(--line)] bg-[rgba(255,255,255,0.018)] px-4 py-4">
                      {historyMessages.map((message) => (
                        <div key={message.id} className="grid gap-1 opacity-70">
                          <p className="text-xs uppercase tracking-[0.14em] text-[var(--muted)]">
                            {message.role === "assistant" ? "Pitwall" : "You"}
                          </p>
                          <p className="max-w-[68ch] text-sm leading-6 text-[var(--muted-strong)]">{message.text}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {showQuestionSuggestions ? (
                <div className="mt-4 grid gap-2 sm:flex sm:flex-wrap sm:gap-2.5">
                  {suggestedQuestions.map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => {
                        setQuestion(item);
                        void submitQuestion(item);
                      }}
                      className="rounded-full border border-[var(--line)] bg-[rgba(255,255,255,0.04)] px-4 py-2 text-left text-sm text-[var(--muted)] transition hover:border-[var(--accent-2)] hover:text-[var(--ink)] sm:text-center"
                    >
                      {item}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </section>
        </div>

        <aside className={cn("space-y-4 pt-1 sm:space-y-5", showTimingPanel ? "block" : "hidden lg:block")}>
          <RaceStatusCard status={status} simulation={simulation} lapProgressPct={lapProgressPct} />
          <RaceNotesCard incidents={context?.incidents ?? []} sourceNotes={context?.sourceNotes ?? []} />
          <TimingTower
            title={raceComplete ? "Final race order" : battleClusterTitle}
            focus={focus}
            rows={contextRows}
            compoundChipClasses={compoundChipClasses}
            compoundShortLabel={compoundShortLabel}
          />

        </aside>
      </section>

      {showReplayControls ? (
      <section className="hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowPlaybackTray((current) => !current)}
            className="inline-flex min-w-0 items-center gap-2 text-sm text-[var(--muted-strong)] transition hover:text-[var(--ink)] sm:gap-3"
          >
            <span className="section-label !tracking-[0.14em]">{showPlaybackTray ? "Hide playback" : "Race playback"}</span>
            <span className="truncate font-mono text-[0.78rem] text-[var(--muted)] sm:text-[0.86rem]">
              {simulation?.sessionName ?? "Simulation"} · {formatRaceClock(simulation?.raceElapsedMs)} / {formatRaceClock(simulation?.raceDurationMs)} · Lap {simulation?.currentLap ?? status?.session.currentLap ?? "--"}/{simulation?.totalLaps ?? status?.session.totalLaps ?? "--"}
            </span>
          </button>
          {showStintTimeline ? (
            <button
              type="button"
              onClick={() => setShowTimelineControls((current) => !current)}
              className="rounded-full border border-[var(--line)] px-4 py-2 text-sm text-[var(--muted)] transition hover:border-[var(--accent-2)] hover:text-[var(--ink)]"
            >
              {showTimelineControls ? "Hide chart options" : "Refine stint view"}
            </button>
          ) : null}
        </div>

        {showPlaybackTray ? (
          <div className="mt-5 grid gap-5 rounded-lg border border-[var(--line)] bg-[var(--panel-soft)] px-4 py-4 sm:px-5 sm:py-5 lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)] lg:items-center">
            <div className="grid gap-3">
              <div className="relative">
                <ChevronDown className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
                <select
                  aria-label="Replay race"
                  className="w-full appearance-none rounded-md border border-[var(--line)] bg-transparent px-4 py-3.5 pr-11 text-sm text-[var(--ink)] outline-none transition focus:border-[var(--accent-2)]"
                  value={String(simulation?.sessionKey ?? simulationSessions[0]?.sessionKey ?? "")}
                  onChange={(event) => {
                    const nextSessionKey = Number(event.target.value);
                    if (!Number.isFinite(nextSessionKey)) return;
                    void updateSimulation({ sessionKey: nextSessionKey, lapNumber: 1, playbackSpeed: 1, isPlaying: false });
                  }}
                >
                  {simulationSessions.map((session) => (
                    <option key={session.sessionKey} value={session.sessionKey}>
                      {session.countryName} {session.year}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() =>
                  void updateSimulation({
                    sessionKey: simulation?.sessionKey ?? simulationSessions[0]?.sessionKey,
                    lapNumber: 1,
                    playbackSpeed: 1,
                    isPlaying: true,
                  })
                }
                className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-[var(--ink)] bg-[var(--ink)] px-4 text-sm font-medium text-[var(--page)] transition hover:border-[var(--accent-2)] hover:bg-[var(--accent-3)]"
              >
                <Play className="h-4 w-4" />
                <span>Start full race</span>
              </button>
            </div>

            <div className="grid gap-4">
              <input
                type="range"
                min={1}
                max={simulation?.totalLaps ?? status?.session.totalLaps ?? 1}
                value={simulation?.currentLap ?? status?.session.currentLap ?? 1}
                onChange={(event) => void updateSimulation({ lapNumber: Number(event.target.value), isPlaying: false })}
                className="w-full accent-[var(--accent-2)]"
              />
              <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-[0.66rem] uppercase tracking-[0.1em] text-[var(--muted)] sm:flex sm:justify-between sm:text-[0.74rem] sm:tracking-[0.14em]">
                <span>Race start</span>
                <span className="text-center font-mono text-[0.74rem] normal-case tracking-normal text-[var(--muted-strong)] sm:text-[0.8rem]">
                  {formatRaceClock(simulation?.raceElapsedMs)} / {formatRaceClock(simulation?.raceDurationMs)}
                </span>
                <span className="text-right">Finish</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-label="Previous lap"
                  onClick={() => void updateSimulation({ action: "step", direction: -1 })}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--line)] text-[var(--muted)] transition hover:border-[var(--accent-2)] hover:text-[var(--ink)]"
                >
                  <SkipBack className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label={simulation?.isPlaying ? "Pause replay" : "Play replay"}
                  onClick={() => void updateSimulation({ isPlaying: !simulation?.isPlaying })}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--ink)] text-[var(--page)] transition hover:border-[var(--accent-2)] hover:bg-[var(--accent-3)]"
                >
                  {simulation?.isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  aria-label="Next lap"
                  onClick={() => void updateSimulation({ action: "step", direction: 1 })}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[var(--line)] text-[var(--muted)] transition hover:border-[var(--accent-2)] hover:text-[var(--ink)]"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
                <div className="ml-0 flex min-w-0 flex-wrap items-center gap-2 text-[0.7rem] uppercase tracking-[0.16em] text-[var(--muted)] sm:ml-2">
                  {[1, 5, 15, 30].map((speed) => (
                  <button
                    key={speed}
                    type="button"
                    onClick={() => void updateSimulation({ playbackSpeed: speed })}
                    className={cn(
                      "rounded-full border border-[var(--line)] px-2.5 py-1.5 transition hover:border-[var(--accent-2)]",
                      (simulation?.playbackSpeed ?? 1) === speed && "border-[var(--accent-2)] text-[var(--accent-2)]",
                    )}
                  >
                    {speed}x
                  </button>
                ))}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </section>
      ) : null}

      {showStintTimeline ? (
        <section className="mt-10 border-t border-[var(--line)] py-8">
          <div className="max-w-[1040px]">
            <div className="flex items-center justify-between gap-4">
              <p className="section-label">Stint timeline</p>
              <p className="text-sm text-[var(--muted)]">
                {raceComplete
                  ? "Showing completed race stints"
                  : focus.type === "field"
                    ? "Showing the current battle first"
                    : "Focused subject and nearest rival"}
              </p>
            </div>
            <p className="mt-2 text-sm text-[var(--muted)]">
              {raceComplete
                ? "The completed tyre runs show how long each strategy phase lasted."
                : "Only confirmed stints and the active current run are shown. The rest of the race stays unresolved until it happens."}
            </p>
            {showTimelineControls ? (
              <div className="mt-4 flex flex-wrap items-center gap-3 text-xs uppercase tracking-[0.12em] text-[var(--muted)]">
                <div className="relative">
                  <select
                    value={compareMode}
                    onChange={(event) => setCompareMode(event.target.value as CompareMode)}
                    className="appearance-none rounded-md border border-[var(--line)] bg-transparent px-3 py-2.5 pr-8 text-xs text-[var(--muted-strong)] outline-none"
                  >
                    <option value="nearest_rival">Compare: nearest rival</option>
                    <option value="teammate">Compare: teammate</option>
                    <option value="custom">Compare: custom</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
                </div>
                <div className="relative">
                  <select
                    value={scopeMode}
                    onChange={(event) => setScopeMode(event.target.value as ScopeMode)}
                    className="appearance-none rounded-md border border-[var(--line)] bg-transparent px-3 py-2.5 pr-8 text-xs text-[var(--muted-strong)] outline-none"
                  >
                    <option value="focused_battle">Scope: focused battle</option>
                    <option value="top_relevant">Scope: top relevant</option>
                    <option value="full_field">Scope: full field</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
                </div>
                <div className="relative">
                  <select
                    value={sortMode}
                    onChange={(event) => setSortMode(event.target.value as SortMode)}
                    className="appearance-none rounded-md border border-[var(--line)] bg-transparent px-3 py-2.5 pr-8 text-xs text-[var(--muted-strong)] outline-none"
                  >
                    <option value="track_position">Sort: track position</option>
                    <option value="tyre_age">Sort: tyre age</option>
                    <option value="pit_status">Sort: pit status</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
                </div>
                {compareMode === "custom" ? (
                  <div className="relative">
                    <select
                      value={customCompareDriver}
                      onChange={(event) => setCustomCompareDriver(event.target.value)}
                      className="appearance-none rounded-md border border-[var(--line)] bg-transparent px-3 py-2.5 pr-8 text-xs text-[var(--muted-strong)] outline-none"
                    >
                      {drivers.map((driver) => (
                        <option key={driver.driverNumber} value={String(driver.driverNumber)}>
                          {driver.nameAcronym} / {driver.teamName}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className={cn("mt-6", scopeMode === "full_field" ? "max-h-[30rem] overflow-y-auto pr-2" : "")}>
              <div className="relative">
                <div className="space-y-4">
                {timelineDrivers.map((driver) => {
                  const totalLaps = chartTotalLaps;
                  const segments = normalizeTimelineSegments(
                    driver,
                    status?.session.currentLap ?? null,
                    totalLaps,
                  );

                  return (
                    <div key={driver.driverNumber} className="grid gap-4 lg:grid-cols-[190px_minmax(0,1fr)] lg:items-center">
                      <div className="flex min-w-0 items-baseline gap-2 pr-2">
                        <span className="font-mono text-[1.05rem] text-[var(--ink)]">{driver.nameAcronym}</span>
                        <span className="truncate text-sm text-[var(--muted)]">{driver.teamName}</span>
                      </div>
                      <div className="relative">
                        <div className="flex h-12 overflow-hidden rounded-md border border-[var(--line)] bg-[rgba(255,255,255,0.018)]">
                          {segments.map((segment, index) => {
                            const width = `${Math.max(4, ((segment.lapEnd - segment.lapStart + 1) / totalLaps) * 100)}%`;
                            const laps = segment.lapEnd - segment.lapStart + 1;
                            const compact = laps <= 7;
                            const label = segmentLabel(segment, laps);

                            return (
                              <div
                                key={`${driver.driverNumber}-${segment.lapStart}-${index}`}
                                className={cn(
                                  "relative flex h-full items-center text-xs",
                                  segment.unresolved
                                    ? "justify-center border-l border-[rgba(255,255,255,0.05)] bg-[rgba(255,255,255,0.026)] px-0"
                                    : compact
                                      ? "justify-center px-1.5"
                                      : "px-3.5",
                                  segment.unresolved
                                    ? ""
                                    : compoundClasses(segment.compound),
                                )}
                                style={{ width }}
                              >
                                {segment.unresolved ? null : (
                                  <span
                                    className={cn(
                                      "truncate whitespace-nowrap",
                                      compact && "text-[0.6rem] tracking-[0.04em]",
                                      !label && "hidden",
                                    )}
                                  >
                                    {label}
                                  </span>
                                )}
                                {!segment.unresolved && index < segments.length - 1 ? (
                                  <span className="absolute right-0 top-0 h-full w-px bg-[rgba(244,239,231,0.45)]" />
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })}
                </div>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {error ? (
        <div className="px-2 pb-12 sm:px-0">
          <p className="text-sm text-red-300">{error}</p>
        </div>
      ) : null}
    </main>
  );
}

