import { F1DashLiveAdapter } from "@/lib/f1dash/adapter";
import { getBridgeRaceMemory, getLiveSimulationState } from "@/lib/f1dash/bridge";
import { getLiveSetupState } from "@/lib/f1dash/setup";
import { answerGroundedLiveQuestion, type LiveChatAnswer } from "@/lib/live/chat-engine";
import { answerDriverMovementQuestion, answerWeatherQuestion, findBestIncidentForQuestion, findDriverInQuestion, formatIncidentChatAnswer } from "@/lib/live/chat-helpers";
import { directRace } from "@/lib/live/director";
import { buildDriverRaceArcs } from "@/lib/live/driver-race-arcs";
import { buildLiveExplanation, buildNoReadExplanation, filterAssistantMoments, filterLiveDrivers } from "@/lib/live/engine";
import { answerGlossaryQuestion } from "@/lib/live/glossary";
import { transcribePendingTeamRadio } from "@/lib/radio-transcription";
import type {
  AssistantMoment,
  ExplanationResponse,
  FocusContext,
  IncidentEvent,
  LiveDriverState,
  LiveContextPayload,
  LiveDashboardPayload,
  LiveMomentsPayload,
  LiveStatusPayload,
  LiveTrackState,
  RaceSourceNote,
} from "@/lib/types";

const adapter = new F1DashLiveAdapter();
const radioTranscriptionKickMs = new Map<number, number>();

function mergeById<T extends { id: string }>(primary: T[], secondary: T[]) {
  const seen = new Set<string>();
  const merged: T[] = [];
  for (const item of [...primary, ...secondary]) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

function questionCanUseRadio(question: string) {
  return /\b(radio|transcript|damage|damaged|contact|incident|hit|touched)\b/i.test(question) &&
    !/\b(place|places|position|positions|gain|gained|lose|lost|drop|dropped|down|recover|recovery|started|from p\d+|to p\d+)\b/i.test(question);
}

function maybeQueueRadioTranscription(sessionKey: number | null | undefined, question: string) {
  if (!sessionKey || !questionCanUseRadio(question)) return;
  const now = Date.now();
  const last = radioTranscriptionKickMs.get(sessionKey) ?? 0;
  if (now - last < 45_000) return;
  radioTranscriptionKickMs.set(sessionKey, now);

  void transcribePendingTeamRadio({ sessionKey, limit: 1 }).catch((error) => {
    console.warn("[pitwall][radio] background transcription kick failed.", error);
  });
}

export async function getLiveStatus(): Promise<LiveStatusPayload> {
  const snapshot = await adapter.getSnapshot();
  return {
    session: snapshot.session,
  };
}

export async function getLiveContext(focus: FocusContext): Promise<LiveContextPayload> {
  const snapshot = await adapter.getSnapshot();
  const selectedFocus =
    snapshot.focusOptions.find(
      (option) => option.type === focus.type && option.value === focus.value,
    ) ?? snapshot.focusOptions[0];
  const drivers = filterLiveDrivers(snapshot.drivers, selectedFocus);
  const moments = filterAssistantMoments(snapshot.moments, selectedFocus);
  const driverRaceArcs = buildDriverRaceArcs({
    session: snapshot.session,
    drivers: snapshot.drivers,
    incidents: snapshot.incidents ?? [],
    sourceNotes: snapshot.sourceNotes ?? [],
  });

  return {
    session: snapshot.session,
    track: snapshot.track,
    focusOptions: snapshot.focusOptions,
    selectedFocus,
    drivers,
    incidents: snapshot.incidents ?? [],
    sourceNotes: snapshot.sourceNotes ?? [],
    driverRaceArcs,
    currentExplanation: moments[0] ?? null,
  };
}

export async function getLiveMoments(focus: FocusContext): Promise<LiveMomentsPayload> {
  const snapshot = await adapter.getSnapshot();
  const selectedFocus =
    snapshot.focusOptions.find(
      (option) => option.type === focus.type && option.value === focus.value,
    ) ?? snapshot.focusOptions[0];

  return {
    session: snapshot.session,
    selectedFocus,
    moments: filterAssistantMoments(snapshot.moments, selectedFocus),
  };
}

export async function getLiveDashboard(focus: FocusContext): Promise<LiveDashboardPayload> {
  const setup = getLiveSetupState();
  const snapshot = await adapter.getSnapshot();
  const simulation = await getLiveSimulationState();
  const selectedFocus =
    snapshot.focusOptions.find(
      (option) => option.type === focus.type && option.value === focus.value,
    ) ?? snapshot.focusOptions[0];
  const drivers = filterLiveDrivers(snapshot.drivers, selectedFocus);
  const moments = filterAssistantMoments(snapshot.moments, selectedFocus);
  const driverRaceArcs = buildDriverRaceArcs({
    session: snapshot.session,
    drivers: snapshot.drivers,
    incidents: snapshot.incidents ?? [],
    sourceNotes: snapshot.sourceNotes ?? [],
  });
  const director = directRace({
    focus: selectedFocus,
    session: snapshot.session,
    drivers,
    moments,
  });
  const directedMoments = director.featuredMomentId
    ? [
        moments.find((moment) => moment.momentId === director.featuredMomentId) ?? null,
        ...moments.filter((moment) => moment.momentId !== director.featuredMomentId),
      ].filter((moment): moment is AssistantMoment => Boolean(moment))
    : moments;

  return {
    status: {
      session: snapshot.session,
    },
    setup,
    simulation,
    director,
    context: {
      session: snapshot.session,
      track: snapshot.track,
      focusOptions: snapshot.focusOptions,
      selectedFocus,
      drivers,
      incidents: snapshot.incidents ?? [],
      sourceNotes: snapshot.sourceNotes ?? [],
      driverRaceArcs,
      currentExplanation: directedMoments[0] ?? null,
    },
    moments: {
      session: snapshot.session,
      selectedFocus,
      moments: directedMoments,
    },
  };
}

export async function answerLiveChatQuestion(input: {
  question: string;
  focusContext: FocusContext;
  contextDriverNumber?: number | null;
  contextDriverLabel?: string | null;
  conversationHistory?: Array<{ role: "user" | "assistant"; text: string }>;
}): Promise<LiveChatAnswer> {
  const snapshot = await adapter.getSnapshot();
  const simulation = await getLiveSimulationState();
  maybeQueueRadioTranscription(snapshot.session.sessionKey ?? simulation.sessionKey, input.question);
  const selectedFocus =
    snapshot.focusOptions.find(
      (option) => option.type === input.focusContext.type && option.value === input.focusContext.value,
    ) ?? snapshot.focusOptions[0];
  const moments = filterAssistantMoments(snapshot.moments, selectedFocus);
  const raceMemory =
    simulation.sessionKey !== null && simulation.sessionKey === snapshot.session.sessionKey
      ? await getBridgeRaceMemory().catch(() => ({ incidents: [], sourceNotes: [] }))
      : { incidents: [], sourceNotes: [] };
  const incidents = mergeById(raceMemory.incidents, snapshot.incidents ?? []);
  const sourceNotes = mergeById(raceMemory.sourceNotes, snapshot.sourceNotes ?? []);
  const driverRaceArcs = buildDriverRaceArcs({
    session: snapshot.session,
    drivers: snapshot.drivers,
    incidents,
    sourceNotes,
  });

  return answerGroundedLiveQuestion({
    question: input.question,
    session: snapshot.session,
    track: snapshot.track,
    drivers: snapshot.drivers,
    incidents,
    sourceNotes,
    driverRaceArcs,
    moments,
    focus: selectedFocus,
    contextDriverNumber: input.contextDriverNumber ?? null,
    contextDriverLabel: input.contextDriverLabel ?? null,
    conversationHistory: input.conversationHistory ?? [],
  });
}

function findMoment(moments: AssistantMoment[], momentId?: string) {
  if (momentId) {
    return moments.find((moment) => moment.momentId === momentId) ?? moments[0] ?? null;
  }

  return moments[0] ?? null;
}

function driverName(drivers: LiveDriverState[], driverNumber: number | null | undefined) {
  if (driverNumber === null || driverNumber === undefined) return null;
  const driver = drivers.find((item) => item.driverNumber === driverNumber);
  return driver?.fullName ?? driver?.nameAcronym.toUpperCase() ?? null;
}

function questionDriver(question: string, drivers: LiveDriverState[]) {
  return findDriverInQuestion(question, drivers);
}

function incidentAnswer(input: {
  manualQuestion: string;
  drivers: LiveDriverState[];
  incidents: IncidentEvent[];
}) {
  const question = input.manualQuestion.toLowerCase();
  if (!/(what happened|why|spin|spun|damage|contact|incident|penalty|warning|investigation|dropped|lost|radio|transcript)/.test(question)) {
    return null;
  }

  const driver = questionDriver(input.manualQuestion, input.drivers);
  const matching = findBestIncidentForQuestion({
    question: input.manualQuestion,
    incidents: input.incidents,
    driver,
  });
  if (!matching) {
    if (driver && /(what happened|why|spin|spun|damage|contact|dropped|lost|radio|transcript)/.test(question)) {
      return `${driver.fullName} has no confirmed incident in the current Pitwall feed. If timing shows a position change, Pitwall can state the drop, but it should not call the cause without race control, radio, telemetry, or an annotation.`;
    }
    return null;
  }

  return formatIncidentChatAnswer({ question: input.manualQuestion, incident: matching, drivers: input.drivers });
}

function directManualAnswer(input: {
  base: ExplanationResponse;
  manualQuestion: string;
  moment: AssistantMoment | null;
  focus: FocusContext;
  drivers: LiveDriverState[];
  incidents?: IncidentEvent[];
  track?: LiveTrackState | null;
  sourceNotes?: RaceSourceNote[];
  seasonYear?: number | null;
}): ExplanationResponse {
  const question = input.manualQuestion.toLowerCase();
  const subject = driverName(input.drivers, input.moment?.driverNumber) ?? input.focus.label;
  const lead = input.base.factors[0];
  const evidence = lead?.evidence?.slice(0, 2).join("; ");
  const glossary = answerGlossaryQuestion(input.manualQuestion, { seasonYear: input.seasonYear });
  const incident = incidentAnswer({
    manualQuestion: input.manualQuestion,
    drivers: input.drivers,
    incidents: input.incidents ?? [],
  });
  const weather = answerWeatherQuestion({
    question: input.manualQuestion,
    track: input.track,
    sourceNotes: input.sourceNotes,
  });
  const movement = answerDriverMovementQuestion({
    question: input.manualQuestion,
    drivers: input.drivers,
    sourceNotes: input.sourceNotes,
    incidents: input.incidents,
  });

  if (weather) {
    return {
      ...input.base,
      whatHappened: weather,
      whyLikely: "Pitwall is answering from the weather feed before using the current race-read card.",
      tradeoff: "Weather only changes the call when it changes grip, tyre temperature, compound choice, or pit timing.",
      watchNext: ["Watch whether rainfall, track temperature, or race-control flags change the tyre decision."],
      source: "template",
    };
  }

  if (movement) {
    return {
      ...input.base,
      whatHappened: movement,
      whyLikely: "Pitwall is using timing/source notes for the driver movement before falling back to a simple position answer.",
      tradeoff: "A position gain or loss only becomes an explanation when a source says why; otherwise Pitwall should state the movement and keep the cause open.",
      watchNext: ["Watch for a race-control note, radio message, or timing trend that confirms the cause."],
      source: "template",
    };
  }

  if (glossary) {
    return {
      ...input.base,
      whatHappened: glossary,
      whyLikely: "That term is useful because F1 strategy often turns tiny gaps into usable grip, speed, or track position.",
      tradeoff: "Pitwall explains the term first, then only connects it to the race when the current data supports that link.",
      watchNext: ["Ask about any term on the card and Pitwall will define it before reading the race moment."],
      source: "template",
    };
  }

  if (incident) {
    return {
      ...input.base,
      whatHappened: incident,
      whyLikely: "Pitwall is reading the incident feed first, then checking whether the timing picture backs it up.",
      tradeoff: "The useful follow-up is lost track position, possible damage, tyre temperature loss, or penalty risk.",
      watchNext: ["Watch whether race control, radio, or the next timing samples confirm the cause and consequence."],
      source: "template",
    };
  }

  if (/engine|power\s*unit|\bpu\b|horsepower|aston martin|mercedes engine|honda engine/.test(question)) {
    const astonContext = /aston martin/.test(question)
      ? "Historically Aston Martin ran customer Mercedes power units, but Pitwall should not infer current engine strength from this replay alone."
      : "Pitwall should not infer a power-unit advantage from this replay alone.";
    return {
      ...input.base,
      whatHappened: "This view does not ingest engine modes, throttle traces, speed traps, or deployment maps.",
      whyLikely: `${astonContext} The grounded race evidence here is gaps, tyre age, traffic, pace deltas, and position changes.`,
      tradeoff: "If the timing tower shows a car gaining, Pitwall can explain the race situation; it cannot prove that the gain is engine-led without a telemetry feed.",
      watchNext: ["Watch whether the gap changes on straights and whether the trend repeats over several laps."],
      source: "template",
    };
  }

  if (/\b(ice|iec)\b/.test(question)) {
    return {
      ...input.base,
      whatHappened:
        "If you mean ICE, that is the internal combustion engine: the fuel-burning part of the F1 power unit.",
      whyLikely:
        "Pitwall is not using ICE telemetry in this read. This screen is reading race context: gaps, tyre age, stint state, traffic, and pit-loss projection.",
      tradeoff:
        "For strategy calls, the useful question is usually tyre life versus track position. Engine-mode details would need a separate telemetry feed.",
      watchNext: [
        "Watch whether the gap ahead changes enough to force a stop.",
        "Watch whether tyre age or traffic becomes the limiting factor.",
      ],
      source: "template",
    };
  }

  if (/undercut|cover/.test(question)) {
    return {
      ...input.base,
      whatHappened: input.moment
        ? `${subject} is in an undercut/cover window because the gap and tyre state make an earlier stop meaningful.`
        : "There is no clear undercut call yet; Pitwall is watching whether a gap opens for one.",
      whyLikely: evidence
        ? `The concrete evidence is: ${evidence}.`
        : input.base.whyLikely,
      tradeoff:
        "Stopping early can protect against a rival on fresh tyres, but it risks traffic and gives up track position now. Staying out preserves position, but it can make the next lap expensive.",
      watchNext: input.base.watchNext,
      source: "template",
    };
  }

  if (/tyre|tire|staying|stay out|compound/.test(question)) {
    return {
      ...input.base,
      whatHappened:
        input.moment?.summary ?? input.base.whatHappened,
      whyLikely: evidence
        ? `The tyre read comes from: ${evidence}.`
        : "The tyre decision depends on age, current pace, warm-up risk, and whether the car would rejoin in traffic.",
      tradeoff:
        "A new tyre is only worth it if the out-lap and rejoin are clean enough. Staying out keeps position, but old tyres can lose more time each lap.",
      watchNext: input.base.watchNext,
      source: "template",
    };
  }

  if (/next|confirm|watch/.test(question)) {
    return {
      ...input.base,
      whatHappened: input.base.whatHappened,
      whyLikely: "The next check is whether the lap-time and gap movement confirm the strategy read.",
      tradeoff: input.base.tradeoff,
      watchNext: input.base.watchNext,
      source: "template",
    };
  }

  return {
    ...input.base,
    whatHappened: input.base.whatHappened,
    whyLikely: evidence ? `The evidence is: ${evidence}.` : input.base.whyLikely,
    tradeoff: input.base.tradeoff,
    source: "template",
  };
}

export async function explainLiveMoment(input: {
  focusContext: FocusContext;
  momentId?: string;
  momentSnapshot?: AssistantMoment;
  manualQuestion?: string;
  conversationHistory?: Array<{ role: "user" | "assistant"; text: string }>;
}): Promise<ExplanationResponse> {
  if (input.momentSnapshot) {
    const base = buildLiveExplanation(input.momentSnapshot, input.focusContext);

    if (!input.manualQuestion?.trim()) {
      return base;
    }

    return directManualAnswer({
      base,
      manualQuestion: input.manualQuestion,
      moment: input.momentSnapshot,
      focus: input.focusContext,
      drivers: [],
      incidents: [],
    });
  }

  const snapshot = await adapter.getSnapshot();
  const selectedFocus =
    snapshot.focusOptions.find(
      (option) => option.type === input.focusContext.type && option.value === input.focusContext.value,
    ) ?? snapshot.focusOptions[0];
  const moments = filterAssistantMoments(snapshot.moments, selectedFocus);
  const moment = input.momentSnapshot ?? findMoment(moments, input.momentId);

  if (!moment) {
    const base = buildNoReadExplanation({
      focus: selectedFocus,
      session: snapshot.session,
      drivers: snapshot.drivers,
    });

    if (!input.manualQuestion?.trim()) {
      return base;
    }

    return directManualAnswer({
      base,
      manualQuestion: input.manualQuestion,
      moment: null,
      focus: selectedFocus,
      drivers: snapshot.drivers,
      incidents: snapshot.incidents ?? [],
      track: snapshot.track,
      sourceNotes: snapshot.sourceNotes ?? [],
      seasonYear: snapshot.session.year,
    });
  }

  const base = buildLiveExplanation(moment, selectedFocus);

  if (input.manualQuestion?.trim()) {
    return directManualAnswer({
      base,
      manualQuestion: input.manualQuestion,
      moment,
      focus: selectedFocus,
      drivers: snapshot.drivers,
      incidents: snapshot.incidents ?? [],
      track: snapshot.track,
      sourceNotes: snapshot.sourceNotes ?? [],
      seasonYear: snapshot.session.year,
    });
  }

  return base;
}
