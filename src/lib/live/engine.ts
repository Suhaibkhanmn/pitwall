import type {
  AssistantMoment,
  DriverSummary,
  ExplanationFactor,
  ExplanationResponse,
  FocusContext,
  IncidentEvent,
  LiveDriverState,
  LiveSessionState,
  LiveTrackState,
  StrategyTrigger,
  StrategyTriggerKind,
} from "@/lib/types";
import { oneSecondAttackLabel } from "@/lib/live/regulations-2026";
import { round } from "@/lib/utils";

function lapNumber(session: LiveSessionState) {
  return session.currentLap ?? 0;
}

function isEarlyPhase(session: LiveSessionState) {
  return lapNumber(session) <= 7;
}

function isRaceComplete(session: LiveSessionState) {
  return Boolean(
    session.currentLap !== null &&
      session.totalLaps !== null &&
      session.currentLap >= session.totalLaps,
  );
}

function driverCompoundLabel(driver: LiveDriverState) {
  return (driver.compound ?? "current").toLowerCase();
}

function createTrigger(
  kind: StrategyTriggerKind,
  label: string,
  score: number,
  summary: string,
  evidence: string[],
): StrategyTrigger {
  return {
    id: `${kind}-${label.toLowerCase().replaceAll(/\s+/g, "-")}`,
    kind,
    label,
    score,
    summary,
    evidence,
  };
}

function driverLabel(driver: LiveDriverState) {
  return driver.nameAcronym?.toUpperCase() || `#${driver.driverNumber}`;
}

function driverFullLabel(driver: LiveDriverState | null | undefined) {
  return driver?.fullName?.trim() || driver?.nameAcronym?.toUpperCase() || "the driver";
}

function fightPhrase(gap: number) {
  if (gap <= 0.35) return "right on the gearbox";
  if (gap <= 0.75) return "tucked in close";
  if (gap <= 1) return "inside striking range";
  if (gap <= 1.3) return "close enough to keep the pressure on";
  return "not far enough away to relax";
}

function evidenceSentence(trigger: StrategyTrigger | undefined) {
  const evidence = trigger?.evidence?.filter(Boolean).slice(0, 3);
  if (!evidence || evidence.length === 0) return null;
  return `The clues are ${evidence.join("; ")}.`;
}

function lapLead(moment: AssistantMoment, text: string) {
  return moment.lapNumber ? `Lap ${moment.lapNumber}: ${text}` : text;
}

function hasCompoundChanged(driver: LiveDriverState) {
  return Boolean(driver.recentDelta !== null && driver.recentDelta < -0.9 && driver.tyreAge !== null && driver.tyreAge <= 3);
}

function triggerThreshold(session: LiveSessionState, kind: StrategyTriggerKind) {
  if (kind === "neutralized_stop") return 0.8;
  if (isEarlyPhase(session)) {
    if (kind === "attack_phase") return 0.72;
    if (kind === "compound_change") return 0.9;
    return 0.8;
  }

  if (kind === "traffic_risk" || kind === "attack_phase") return 0.7;
  return 0.68;
}

function defaultWatchNextForTrigger(trigger: StrategyTrigger, driver: LiveDriverState, session: LiveSessionState) {
  switch (trigger.kind) {
    case "undercut_window":
      return [
        `Watch whether ${driverLabel(driver)} stops within the next lap or two.`,
        "If the rival behind pits first, the out-lap will tell you whether the undercut is real.",
      ];
    case "neutralized_stop":
      return [
        "Watch who takes the cheap stop and who stays out for track position.",
        "If the leaders split strategy here, the restart order becomes the next big clue.",
      ];
    case "pace_cliff":
      return [
        `Watch whether ${driverLabel(driver)} loses more time next lap or heads for the pits.`,
        "If the lap time stabilizes, the tyre fade read was weaker than it looked.",
      ];
    case "traffic_risk":
      return [
        "Watch the cars just ahead to see whether the stop would drop them into a train.",
        "If the gap opens slightly, staying out one more lap becomes easier to justify.",
      ];
    case "attack_phase":
      return [
        `Watch whether ${driverLabel(driver)} can stay in ${oneSecondAttackLabel(session.year)} or force a defensive response.`,
        "If the gap drifts back out, the team may switch from attacking to protecting tyre life.",
      ];
    case "compound_change":
      return [
        `Watch the next two laps to see whether ${driverLabel(driver)} gets immediate grip from the new tyres.`,
        "If warm-up is poor, the tyre switch may take longer to pay off than expected.",
      ];
    default:
      return [
        "Watch the next lap for the immediate pace response.",
        "See whether the nearest rival answers this move straight away.",
      ];
  }
}

function buildMoment(
  driver: LiveDriverState,
  session: LiveSessionState,
  kind: StrategyTriggerKind,
  title: string,
  summary: string,
  confidence: number,
  triggers: StrategyTrigger[],
  watchNext: string[],
): AssistantMoment {
  return {
    momentId: `${kind}-${driver.driverNumber}-${session.currentLap ?? "live"}`,
    kind,
    title,
    summary,
    occurredAt: session.lastUpdated,
    lapNumber: session.currentLap,
    driverNumber: driver.driverNumber,
    teamName: driver.teamName,
    confidence,
    triggers,
    watchNext,
  };
}

function momentQueuePriority(moment: AssistantMoment) {
  if (moment.kind === "incident") return 7;
  if (moment.kind === "penalty" || moment.kind === "investigation") return 6;
  if (moment.kind === "neutralized_stop") return 5;
  if (moment.kind === "radio_message") return 4;
  if (moment.kind === "compound_change" || moment.kind === "pit_stop") return 3;
  if (moment.kind === "pace_cliff" || moment.kind === "traffic_risk") return 2;
  if (moment.kind === "undercut_window" || moment.kind === "attack_phase") return 1;
  return 0;
}

function incidentTriggerKind(incident: IncidentEvent): StrategyTriggerKind {
  if (incident.kind === "radio") return "radio_message";
  if (incident.kind === "penalty" || incident.kind === "no_further_action") return "penalty";
  if (incident.kind === "warning" || incident.kind === "investigation") return "investigation";
  if (incident.kind === "weather") return "weather_shift";
  if (incident.kind === "safety_car" || incident.kind === "yellow_flag") return "neutralized_stop";
  return "incident";
}

function incidentWatchNext(incident: IncidentEvent) {
  if (incident.kind === "radio") {
    return [
      "Treat the radio as a clue, then check whether lap time, gaps, or race control confirm it.",
      "Watch the next timing samples to see if the reported problem turns into lost pace or a stop call.",
    ];
  }

  if (incident.status === "unconfirmed") {
    return [
      "Wait for race control, radio, or telemetry before calling the cause.",
      "Watch whether the lost positions turn into traffic or an early stop.",
    ];
  }

  if (incident.kind === "investigation" || incident.kind === "warning") {
    return [
      "Watch whether race control resolves this as no further action or a penalty.",
      "Watch whether the driver changes behaviour while the decision is pending.",
    ];
  }

  if (incident.kind === "damage" || incident.kind === "contact") {
    return [
      "Watch whether lap time drops off or the team calls the car in.",
      "If the car stays out, compare the next two sector times with the cars around it.",
    ];
  }

  return [
    "Watch whether the car can recover track position or gets trapped in traffic.",
    "The next useful clue is whether the gaps stabilize after the incident.",
  ];
}

function buildIncidentMoment(incident: IncidentEvent, session: LiveSessionState, drivers: LiveDriverState[]): AssistantMoment {
  const firstDriver = drivers.find((driver) => driver.driverNumber === incident.driverNumbers[0]) ?? null;
  const names = incident.driverNumbers
    .map((driverNumber) => driverFullLabel(drivers.find((driver) => driver.driverNumber === driverNumber)))
    .filter(Boolean);
  const triggerKind = incidentTriggerKind(incident);
  const statusLabel =
    incident.kind === "radio"
      ? "Team radio"
      : incident.status === "confirmed"
      ? "Confirmed"
      : incident.status === "probable"
        ? "Probable"
        : incident.status === "resolved"
          ? "Resolved"
          : "Cause not confirmed";
  const evidence = [
    `Source: ${incident.source.replaceAll("_", " ")}`,
    `Status: ${statusLabel}`,
    names.length > 0 ? `Drivers: ${names.join(", ")}` : null,
    incident.cause ? `Cause: ${incident.cause}` : null,
  ].filter((item): item is string => Boolean(item));

  return {
    momentId: `incident-${incident.id}`,
    kind: triggerKind,
    title: incident.headline,
    summary: incident.summary,
    occurredAt: incident.timestamp,
    lapNumber: incident.lapNumber ?? session.currentLap,
    driverNumber: firstDriver?.driverNumber ?? null,
    driverNumbers: incident.driverNumbers,
    teamName: firstDriver?.teamName ?? null,
    confidence: incident.confidence,
    triggers: [
      createTrigger(
        triggerKind,
        statusLabel,
        incident.confidence,
        incident.summary,
        evidence,
      ),
    ],
    watchNext: incidentWatchNext(incident),
  };
}

export function buildLiveFocusOptions(drivers: LiveDriverState[]): FocusContext[] {
  const teams = Array.from(new Set(drivers.map((driver) => driver.teamName))).sort();

  return [
    { type: "field", value: null, label: "Whole field" },
    ...teams.map((team) => ({ type: "team" as const, value: team, label: team })),
    ...drivers
      .slice()
      .sort((left, right) => (left.position ?? 99) - (right.position ?? 99))
      .map((driver) => ({
        type: "driver" as const,
        value: String(driver.driverNumber),
        label: `${driver.nameAcronym.toUpperCase()} / ${driver.teamName}`,
      })),
  ];
}

export function filterLiveDrivers(drivers: LiveDriverState[], focus: FocusContext) {
  if (focus.type === "field") {
    return drivers;
  }

  if (focus.type === "team") {
    return drivers.filter((driver) => driver.teamName === focus.value);
  }

  return drivers.filter((driver) => String(driver.driverNumber) === focus.value);
}

export function detectAssistantMoments(input: {
  session: LiveSessionState;
  track: LiveTrackState;
  drivers: LiveDriverState[];
  incidents?: IncidentEvent[];
}): AssistantMoment[] {
  const { session, track, drivers, incidents = [] } = input;
  const moments: AssistantMoment[] = [];

  if (isRaceComplete(session)) {
    return moments;
  }

  const ordered = drivers
    .filter((driver) => driver.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
  const driverAheadByNumber = new Map<number, LiveDriverState>();
  for (let index = 1; index < ordered.length; index += 1) {
    driverAheadByNumber.set(ordered[index].driverNumber, ordered[index - 1]);
  }

  for (const incident of incidents) {
    const incidentLap = incident.lapNumber ?? session.currentLap;
    if (
      incidentLap !== null &&
      session.currentLap !== null &&
      Math.abs(incidentLap - session.currentLap) > (session.currentLap <= 5 ? 1 : 0)
    ) {
      continue;
    }

    moments.push(buildIncidentMoment(incident, session, drivers));
  }

  if (track.safetyCar || track.virtualSafetyCar) {
    const affectedDrivers = drivers
      .filter((driver) => driver.tyreAge !== null && driver.tyreAge >= 12)
      .slice(0, 3);

    for (const driver of affectedDrivers) {
      const triggers = [
        createTrigger(
          "neutralized_stop",
          "Cheap stop window",
          0.91,
          `${driverLabel(driver)} can pit with a smaller time loss while the field is neutralized.`,
          [track.safetyCar ? "Safety car active" : "Virtual safety car active"],
        ),
      ];

      moments.push(
        buildMoment(
          driver,
          session,
          "neutralized_stop",
          `${driverLabel(driver)} has a cheap pit window`,
          `A neutralized race often makes a stop attractive, especially for cars already carrying ageing tyres.`,
          0.91,
          triggers,
          [
            "Watch whether direct rivals answer immediately.",
            "See if this driver rejoins into cleaner air.",
          ],
        ),
      );
    }
  }

  for (const driver of drivers) {
    const triggers: StrategyTrigger[] = [];
    const driverAhead = driverAheadByNumber.get(driver.driverNumber) ?? null;

    if (
      isEarlyPhase(session) &&
      driver.position !== null &&
      driver.position > 1 &&
      driver.position <= 12 &&
      driver.gapToAheadSeconds !== null &&
      driver.gapToAheadSeconds <= 1.6
    ) {
      const gap = round(driver.gapToAheadSeconds, 2);
      const score = round(Math.max(0.73, 0.9 - Math.min(gap, 1.6) * 0.06), 2);
      const aheadLabel = driverAhead ? driverLabel(driverAhead) : "the car ahead";
      const fightLabel =
        driverAhead && driverAhead.position !== null
          ? `P${driverAhead.position} ${aheadLabel} vs P${driver.position} ${driverLabel(driver)}`
          : `P${driver.position} ${driverLabel(driver)}`;

      triggers.push(
        createTrigger(
          "attack_phase",
          "Opening-lap fight",
          score,
          `${driverLabel(driver)} is ${fightPhrase(gap)} behind ${aheadLabel} (${gap}s). This is the fight shaping the opening order right now.`,
          [`Gap ahead: ${gap}s`, `Fight: ${fightLabel}`],
        ),
      );
    }

    if (driver.tyreAge !== null && driver.tyreAge >= 18 && (driver.recentDelta ?? 0) > 0.45 && lapNumber(session) >= 8) {
      triggers.push(
        createTrigger(
          "pace_cliff",
          "Tyre fade",
          0.86,
          `${driverLabel(driver)} has lost about ${round(driver.recentDelta ?? 0, 2)}s recently on ${driver.tyreAge}-lap ${driverCompoundLabel(driver)} tyres.`,
          [
            `Tyre age: ${driver.tyreAge} laps`,
            `Recent delta: +${round(driver.recentDelta ?? 0, 2)}s`,
          ],
        ),
      );
    }

    if (!isEarlyPhase(session) && driver.gapToAheadSeconds !== null && driver.gapToAheadSeconds <= 1.2 && (driver.position ?? 99) > 1 && lapNumber(session) >= 4) {
      triggers.push(
        createTrigger(
          "attack_phase",
          "Attack phase",
          0.72,
          `${driverLabel(driver)} is inside a second of the car ahead. That pressure brings dirty air, tyre temperature, and battery use into the fight.`,
          [`Gap ahead: ${round(driver.gapToAheadSeconds, 2)}s`],
        ),
      );
    }

    if (driver.gapToAheadSeconds !== null && driver.gapToAheadSeconds < 1.8 && driver.tyreAge !== null && driver.tyreAge >= 10 && lapNumber(session) >= 8) {
      triggers.push(
        createTrigger(
          "traffic_risk",
          "Traffic risk",
          0.71,
          `${driverLabel(driver)} is ${round(driver.gapToAheadSeconds, 2)}s behind the next car on ${driver.tyreAge}-lap tyres, so rejoin traffic is becoming part of the stop call.`,
          [`Gap ahead: ${round(driver.gapToAheadSeconds, 2)}s`, `Tyre age: ${driver.tyreAge} laps`],
        ),
      );
    }

    if (hasCompoundChanged(driver)) {
      triggers.push(
        createTrigger(
          "compound_change",
          "Fresh tyre switch",
          0.88,
          `${driverLabel(driver)} has just moved onto fresh ${driverCompoundLabel(driver)} tyres and now needs the out-lap pace to convert that stop.`,
          [
            driver.compound ? `Current compound: ${driver.compound}` : "Compound changed recently",
            `Recent delta: ${round(driver.recentDelta ?? 0, 2)}s`,
          ],
        ),
      );
    }

    if (driver.position !== null && driver.position > 1 && driver.gapToAheadSeconds !== null && driver.gapToAheadSeconds < 3.2 && driver.tyreAge !== null && driver.tyreAge >= 14 && lapNumber(session) >= 10) {
      triggers.push(
        createTrigger(
          "undercut_window",
          "Undercut pressure",
          0.77,
          `${driverLabel(driver)} is within ${round(driver.gapToAheadSeconds, 2)}s of the car ahead on ${driver.tyreAge}-lap tyres, which is enough for fresh rubber to threaten track position.`,
          [`Gap ahead: ${round(driver.gapToAheadSeconds, 2)}s`, `Tyre age: ${driver.tyreAge} laps`],
        ),
      );
    }

    if (
      driver.strategyProjection?.stopUrgency === "box-now" ||
      driver.strategyProjection?.stopUrgency === "box-soon"
    ) {
      const projection = driver.strategyProjection;
      const projectionKind: StrategyTriggerKind =
        track.safetyCar || track.virtualSafetyCar ? "neutralized_stop" : "undercut_window";
      triggers.push(
        createTrigger(
          projectionKind,
          projectionKind === "neutralized_stop"
            ? "Neutralized stop window"
            : projection.stopUrgency === "box-now"
              ? "Projected stop window"
              : "Stop window forming",
          projection.stopUrgency === "box-now" ? 0.88 : 0.8,
          projection.summary,
          [
            projection.pitLossSeconds !== null ? `Estimated pit loss: ${projection.pitLossSeconds}s` : null,
            projection.projectedRejoinPosition !== null ? `Projected rejoin: P${projection.projectedRejoinPosition}` : null,
            `Traffic risk: ${projection.rejoinTrafficRisk}`,
            projection.projectedFreshTyreGainSeconds !== null
              ? `Projected fresh-tyre gain: ${projection.projectedFreshTyreGainSeconds}s/lap`
              : null,
            projection.undercutThreatFrom ? `Undercut threat from ${projection.undercutThreatFrom}` : null,
          ].filter((item): item is string => Boolean(item)),
        ),
      );
    }

    if (
      driver.strategyProjection?.stopUrgency === "watch" &&
      lapNumber(session) >= 6 &&
      ((driver.strategyProjection.projectedFreshTyreGainSeconds ?? 0) >= 0.55 ||
        driver.strategyProjection.undercutThreatFrom ||
        driver.strategyProjection.rejoinTrafficRisk !== "low")
    ) {
      const projection = driver.strategyProjection;
      const kind: StrategyTriggerKind =
        projection.rejoinTrafficRisk === "high" ? "traffic_risk" : "undercut_window";

      triggers.push(
        createTrigger(
          kind,
          "Developing stop window",
          0.72,
          projection.summary,
          [
            projection.pitLossSeconds !== null ? `Estimated pit loss: ${projection.pitLossSeconds}s` : null,
            projection.projectedRejoinPosition !== null ? `Projected rejoin: P${projection.projectedRejoinPosition}` : null,
            `Traffic risk: ${projection.rejoinTrafficRisk}`,
            projection.projectedFreshTyreGainSeconds !== null
              ? `Projected fresh-tyre gain: ${projection.projectedFreshTyreGainSeconds}s/lap`
              : null,
            projection.undercutThreatFrom ? `Undercut threat from ${projection.undercutThreatFrom}` : null,
          ].filter((item): item is string => Boolean(item)),
        ),
      );
    }

    if (triggers.length === 0) {
      continue;
    }

    const topTrigger = triggers
      .sort((left, right) => right.score - left.score)
      .find((trigger) => trigger.score >= triggerThreshold(session, trigger.kind));
    if (!topTrigger || topTrigger.score < triggerThreshold(session, topTrigger.kind)) {
      continue;
    }

    const confidence = round(Math.min(topTrigger.score + (topTrigger.kind === "neutralized_stop" ? 0.04 : 0.02), 0.93), 2);
    moments.push(
      buildMoment(
        driver,
        session,
        topTrigger.kind,
        topTrigger.kind === "undercut_window"
          ? `${driverLabel(driver)} is exposed to the undercut`
          : topTrigger.kind === "pace_cliff"
            ? `${driverLabel(driver)} is hitting tyre fade`
            : topTrigger.kind === "traffic_risk"
              ? `${driverLabel(driver)} is weighing traffic before the stop`
              : topTrigger.kind === "neutralized_stop"
                ? `${driverLabel(driver)} has a cheap stop window`
                : topTrigger.kind === "compound_change"
                  ? `${driverLabel(driver)} has switched to fresh tyres`
                  : topTrigger.label === "Opening-lap fight"
                    ? `${driverLabel(driver)} is in the opening fight`
                    : `${driverLabel(driver)} is close enough to pressure ahead`,
        topTrigger.summary,
        confidence,
        triggers.slice(0, 3),
        defaultWatchNextForTrigger(topTrigger, driver, session),
      ),
    );
  }

  return moments
    .sort((left, right) => {
      const priority = momentQueuePriority(right) - momentQueuePriority(left);
      if (priority !== 0) return priority;
      return right.confidence - left.confidence;
    })
    .slice(0, 12);
}

export function filterAssistantMoments(moments: AssistantMoment[], focus: FocusContext) {
  if (focus.type === "field") {
    return moments;
  }

  if (focus.type === "team") {
    return moments.filter((moment) => moment.teamName === focus.value);
  }

  return moments.filter(
    (moment) =>
      String(moment.driverNumber) === focus.value ||
      moment.driverNumbers?.some((driverNumber) => String(driverNumber) === focus.value),
  );
}

export function buildLiveExplanation(moment: AssistantMoment, focus: FocusContext): ExplanationResponse {
  void focus;
  const lead = moment.triggers[0];
  const secondary = moment.triggers[1];
  const factors: ExplanationFactor[] = moment.triggers.map((trigger) => ({
    id: trigger.id,
    label: trigger.label,
    score: trigger.score,
    summary: trigger.summary,
    evidence: trigger.evidence,
  }));

  let whatHappened = lapLead(moment, moment.summary);
  let whyLikely = "There is not enough race evidence for a clear call yet.";
  let tradeoff = "The useful clue is what changes over the next lap or two.";

  if (lead?.kind === "undercut_window") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "The stop window is live because the gap ahead and tyre age are both inside the undercut range.";
    tradeoff = secondary?.summary
      ? secondary.summary
      : "Pit now: gain fresh-tyre pace but risk the rejoin. Stay out: keep track position but leave the rival one more lap to undercut.";
  } else if (lead?.kind === "neutralized_stop") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "The stop is attractive because the field is neutralized, so the pit loss is smaller than in green-flag running.";
    tradeoff = "Pit now: buy tyre life at a lower loss. Stay out: keep track position but restart on older tyres.";
  } else if (lead?.kind === "pace_cliff") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "The lap-time delta has moved against the current stint, so staying out is becoming expensive.";
    tradeoff = "Pit now: stop the lap-time loss but give up position. Wait: keep position but risk another slow lap.";
  } else if (lead?.kind === "traffic_risk") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "The rejoin is not clean enough yet, so a stop could trade old tyres for traffic.";
    tradeoff = "Pit now: get new tyres but risk being trapped. Wait: look for free road but carry the old-tyre loss.";
  } else if (lead?.kind === "attack_phase") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "The gap is small enough for the driver behind to think about a move, but close following also heats the tyres.";
    tradeoff = "Attack and you might get undisturbed air over the front wing, which helps the car turn and protects the tyres. Sit there too long and the tyres get hot, the battery drains, and the chance can disappear.";
  } else if (lead?.kind === "compound_change") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "The compound has changed, so the next two laps are about warm-up and out-lap pace.";
    tradeoff = "The stop works only if the new tyre warms up quickly and the rejoin is not blocked.";
  } else if (lead?.kind === "incident") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "This is based on the incident feed, so Pitwall is treating it as a race event rather than a normal gap pattern.";
    tradeoff = "The race consequence is track position, possible damage, lost tyre temperature, and whether the car now has to recover through traffic.";
  } else if (lead?.kind === "radio_message") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "This read comes from a radio/transcript cue. Pitwall treats it as context until timing, race control, or telemetry backs it up.";
    tradeoff = "Radio is useful because it explains what the timing cannot show directly: balance, damage, tyre temperature, battery, or driver management.";
  } else if (lead?.kind === "investigation") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "Race control has put the event into the official review flow.";
    tradeoff = "A noted or investigated incident is not a penalty yet. The race is waiting on whether this becomes nothing, a warning, or time added later.";
  } else if (lead?.kind === "penalty") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "The official decision changes the race picture because time or position may now be added after the fact.";
    tradeoff = "A penalty can change whether a team attacks on track or protects enough gap to cover the added time.";
  } else if (lead?.kind === "weather_shift") {
    whatHappened = lapLead(moment, moment.summary);
    whyLikely =
      evidenceSentence(lead) ??
      "Weather becomes part of the read only when it changes tyre temperature, grip, or the dry/wet crossover.";
    tradeoff = "Changing conditions make early tyre calls risky: stop too soon and the compound may be wrong, wait too long and the pace loss can become bigger than pit loss.";
  }

  return {
    whatHappened,
    whyLikely,
    tradeoff,
    watchNext: moment.watchNext,
    confidence: moment.confidence,
    factors,
    source: "template",
  };
}

export function buildNoReadExplanation(input: {
  focus: FocusContext;
  session: LiveSessionState;
  drivers: LiveDriverState[];
}): ExplanationResponse {
  const { focus, session, drivers } = input;
  const lap = session.currentLap ?? 0;
  const ordered = drivers
    .filter((driver) => driver.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
  const leader = ordered[0];

  if (focus.type === "field") {
    return {
      whatHappened:
        isRaceComplete(session)
          ? "The race is complete. Pitwall is now showing the final order and the strategy choices that shaped it."
          : lap <= 1
          ? `${leader?.nameAcronym.toUpperCase() ?? "The leader"} gets the launch. Behind, the pack is still messy while tyres and brakes come alive.`
          : lap <= 2
          ? `${leader?.nameAcronym.toUpperCase() ?? "The leader"} has undisturbed air at the front, but the fun is in the pack behind. The closest gaps are where the race is moving.`
          : lap <= 5
          ? "The race is alive in the one-second gaps. Those fights decide who gets air over the front wing and who gets stuck overheating the tyres."
          : "The race is in a waiting phase, with no team being forced into a big choice yet.",
      whyLikely:
        isRaceComplete(session)
          ? "At the flag, live stop-window calls are no longer useful. The useful read is retrospective: who gained from tyre life, free air, traffic avoidance, and pit timing."
          : lap <= 5
          ? "Early laps are a small window: pass before the field stretches, but do not overheat the tyres in dirty air."
          : "Teams can keep their options open until the race gives them a reason to react: tyre fade, traffic, or a rival stopping first.",
      tradeoff:
        isRaceComplete(session)
          ? "The engineering story is in the completed stints: which cars paid for track position, which bought pace with a stop, and who rejoined away from traffic."
          : lap <= 5
          ? "Push too hard and the tyre overheats. Sit back too long and the pass disappears."
          : "Staying patient keeps tyre life and track position in play. Moving too early only helps if it buys free air or covers a rival.",
      watchNext: [
        isRaceComplete(session)
          ? "Review the decisive stop windows and stint lengths."
          : "Watch whether one cluster starts losing pace faster than the cars around it.",
        isRaceComplete(session)
          ? "Compare the final order against projected rejoin positions."
          : "Watch for the first car that looks vulnerable if it waits one lap too long.",
      ],
      confidence: 0.42,
      factors: [],
      source: "template",
    };
  }

  const subject =
    focus.type === "team"
      ? focus.label
      : ordered.find((driver) => String(driver.driverNumber) === focus.value)?.nameAcronym.toUpperCase() ?? focus.label;
  const focusDriver = focus.type === "driver"
    ? ordered.find((driver) => String(driver.driverNumber) === focus.value) ?? null
    : null;

  if (isRaceComplete(session)) {
    return {
      whatHappened: `${subject} has reached the flag. Pitwall is showing the completed stint and race-order picture, not a live stop call.`,
      whyLikely:
        "Once the race is complete, the useful explanation is retrospective: tyre life, pit timing, rejoin traffic, free air, and final track position.",
      tradeoff:
        "The engineering tradeoff has already played out: track position versus tyre performance over the completed stints.",
      watchNext: [
        "Review the stint lengths and final position.",
        "Compare the result with the nearest rivals and pit timing.",
      ],
      confidence: 0.42,
      factors: [],
      source: "template",
    };
  }

  if (focusDriver) {
    const ahead = ordered.find((driver) => driver.position === (focusDriver.position ?? 0) - 1);
    const behind = ordered.find((driver) => driver.position === (focusDriver.position ?? 0) + 1);
    const gapAhead =
      focusDriver.gapToAheadSeconds !== null && focusDriver.gapToAheadSeconds > 0
        ? `${focusDriver.gapToAheadSeconds.toFixed(1)}s behind ${ahead?.nameAcronym.toUpperCase() ?? "the car ahead"}`
        : focusDriver.position === 1
          ? "leading"
          : "with no reliable gap to the car ahead";
    const tyre =
      focusDriver.compound && focusDriver.tyreAge !== null
        ? `${focusDriver.tyreAge}-lap ${focusDriver.compound.toLowerCase()} tyres`
        : "the current tyres";

    return {
      whatHappened: `${subject} is P${focusDriver.position ?? "?"}, ${gapAhead}, on ${tyre}.`,
      whyLikely:
        ahead && focusDriver.gapToAheadSeconds !== null && focusDriver.gapToAheadSeconds <= 2
          ? `${subject} is close enough for dirty air to matter: following another car reduces front downforce, makes the car slide on corner exit, and raises tyre temperature.`
          : `${subject} is not close enough to force a strategy call yet, so the useful read is gap movement, tyre temperature, and whether ${behind?.nameAcronym.toUpperCase() ?? "the car behind"} starts closing.`,
      tradeoff:
        "Push now and you might gain track position, but the tyre can overheat while following. Wait and you protect the tyre, but the passing chance can fade as the field spreads out.",
      watchNext: [
        "Watch whether the gap ahead moves inside one second.",
        "Watch whether the car behind starts closing faster.",
      ],
      confidence: 0.5,
      factors: [],
      source: "template",
    };
  }

  return {
    whatHappened: `${subject} is still in the opening rhythm of the stint.`,
    whyLikely: "The team can keep this simple until the gaps or tyres give them a reason to change the plan.",
    tradeoff: "Waiting keeps options open. The risk is letting a rival create the first move.",
    watchNext: [
      "Watch whether the nearest rival closes the gap or stops first.",
      "Watch whether the current stint stays stable for another lap or two.",
    ],
    confidence: 0.42,
    factors: [],
    source: "template",
  };
}

export function toDriverSummaries(drivers: LiveDriverState[]): DriverSummary[] {
  return drivers.map((driver) => ({
    driverNumber: driver.driverNumber,
    fullName: driver.fullName,
    nameAcronym: driver.nameAcronym.toUpperCase(),
    teamName: driver.teamName,
    teamColour: driver.teamColour,
    headshotUrl: null,
  }));
}
