import {
  answerDriverMovementQuestion,
  answerWeatherQuestion,
  findBestIncidentForQuestion,
  findDriverInQuestion,
  formatIncidentChatAnswer,
  textMentionsDriver,
  type ChatDriver,
} from "@/lib/live/chat-helpers";
import { rewriteChatAnswerWithGemini } from "@/lib/gemini";
import { answerGlossaryQuestion } from "@/lib/live/glossary";
import type {
  AssistantMoment,
  DriverRaceArc,
  FocusContext,
  IncidentEvent,
  LiveDriverState,
  LiveSessionState,
  LiveTrackState,
  RaceSourceNote,
} from "@/lib/types";

export type LiveChatIntent =
  | "starting_position"
  | "starting_grid_overview"
  | "tyre_overview"
  | "pit_overview"
  | "pit_status"
  | "race_result"
  | "driver_position"
  | "driver_movement"
  | "incident_damage"
  | "weather"
  | "term_explain"
  | "strategy_why"
  | "unknown_general";

export interface LiveChatAnswer {
  answer: string;
  intent: LiveChatIntent;
  confidence: "confirmed" | "partial" | "unknown";
  source: "deterministic" | "gemini-polished";
}

interface GroundedChatInput {
  question: string;
  session: LiveSessionState;
  track: LiveTrackState | null;
  drivers: LiveDriverState[];
  incidents: IncidentEvent[];
  sourceNotes: RaceSourceNote[];
  driverRaceArcs?: DriverRaceArc[];
  moments: AssistantMoment[];
  focus: FocusContext;
  contextDriverNumber?: number | null;
  contextDriverLabel?: string | null;
  conversationHistory?: Array<{ role: "user" | "assistant"; text: string }>;
}

interface ChatFactPack {
  intent: LiveChatIntent;
  question: string;
  draftAnswer: string;
  confidence: LiveChatAnswer["confidence"];
  factText: string;
  driverNames: string[];
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function isPitQuestion(question: string) {
  return /\b(pit|pits|pitted|pitting|box|boxed|boxing|stop|stopped|stops|stopping|tyre change|tire change)\b/.test(question);
}

function isWeatherQuestion(question: string) {
  return /\b(rain|weather|wet|dry|track temp|track temperature|temperature|hot|cold|wind|forecast)\b/.test(question);
}

function isStartingPositionQuestion(question: string) {
  return /\b(start|started|starting|grid|qualified|qualify)\b/.test(question) &&
    /\b(where|what|which|from|position|place|p\d+)\b/.test(question);
}

function isStartingGridOverviewQuestion(question: string) {
  return (
    /\b(who|which|what)\b.*\b(front|top|first)\b.*\b(grid|start|starting|beginning|began)\b/.test(question) ||
    /\bwho\s+started\s+(?:in\s+)?(?:the\s+)?front(?:\s+(?:two|three|four|five|row|rows|\d+))?\b/.test(question) ||
    /\bfront\s+(?:two|three|four|five|\d+)\b.*\b(start|started|grid|beginning)\b/.test(question) ||
    /\b(front|top|first)\s+(grid|starters?|rows?)\b/.test(question) ||
    /\b(beginning|start|started)\b.*\b(front|top|first)\b.*\b(grid|order|race)\b/.test(question)
  );
}

function isPitOverviewQuestion(question: string) {
  return (
    /\b(who|which|what|any|everyone|all|cars|drivers)\b.*\b(pit|pits|pitted|pitting|box|boxed|stopped|stop|stops)\b/.test(question) ||
    /\b(pit|pits|pitted|pitting|box|boxed|stopped|stop|stops)\b.*\b(so far|yet|already|everyone|all|who|which|drivers|cars)\b/.test(question)
  );
}

function isWhyPitQuestion(question: string) {
  return /\b(why|how come|isnt|isn t|aren t|arent|not|when|should|would)\b/.test(question) &&
    /\b(pit|pitting|box|boxing|stop|stopping|stay out|staying out)\b/.test(question);
}

function hasPronounReference(question: string) {
  return /\b(he|him|his|they|them|their|that driver|this driver|the driver)\b/i.test(question);
}

function isIncidentQuestion(question: string) {
  return /\b(what happened|what had happened|happened|damage|damaged|contact|incidents?|spin|spun|penalty|warning|investigation|radio|transcript|crash|hit|touched)\b/.test(question);
}

function isIncidentOverviewQuestion(question: string) {
  if (/\bbetween\b/.test(question)) return false;
  return /\b(all|list|show|which|what|any|every)\b.*\b(incidents?|crashes|contacts?|spins?|penalties|warnings|investigations?)\b/.test(question) ||
    /\b(incidents?|crashes|contacts?|spins?|penalties|warnings|investigations?)\b.*\b(so far|till now|until now|happened|occurred)\b/.test(question);
}

function asksIncidentLap(question: string) {
  return /\b(which|what|when|where)\b.*\b(lap|time)\b/.test(question) ||
    /\b(lap|time)\b.*\b(contact|collision|incident|spin|spun|happened|occurred)\b/.test(question);
}

function isRaceControlStatusQuestion(question: string) {
  return /\b(did|has|have|was|were|got|get|given|receive|received|penalised|penalized)\b.*\b(penalty|penalties|warning|warnings|investigation|investigated|noted|no further action)\b/.test(question) ||
    /\b(penalty|penalties|warning|warnings|investigation|investigated|no further action|further action)\b.*\b(for|to|on|against|that|him|her|them)\b/.test(question);
}

function isRaceResultQuestion(question: string) {
  return /\b(who won|winner|won the race|race over|is it over|race finished|final result|classification|what decided|who finished|finish order)\b/.test(question);
}

function asksDamageDetail(question: string) {
  return /\b(damage|damaged|part|front wing|rear wing|floor|sidepod|bodywork|repair|puncture|suspension|what broke)\b/.test(question);
}

function asksBroadDriverStory(question: string) {
  return /\b(what happened|what had happened|what's happened|whats happened|what is happening|what's going on|whats going on)\b/.test(question) &&
    !/\b(between|with|damage|damaged|part|radio|penalty|warning|investigation|incident involving)\b/.test(question);
}

function isMovementQuestion(question: string) {
  return /\b(how|why|what happened|explain)\b/.test(question) &&
    /\b(place|places|position|positions|gain|gained|up|lose|lost|drop|dropped|down|recover|recovered|recovering|recovery|started|from p\d+|to p\d+)\b/.test(question);
}

function isTelemetryQuestion(question: string) {
  return /\b(telemetry|speed trap|brake trace|braking trace|throttle|rpm|gear|deployment map|battery trace)\b/.test(question);
}

function isTyreOverviewQuestion(question: string) {
  return /\b(tyre|tyres|tire|tires|compound|compounds|soft|medium|hard|intermediate|wet)\b/.test(question) &&
    /\b(who|what|which|using|on|field|front|top|everyone|they|cars|order)\b/.test(question);
}

function isPositionQuestion(question: string) {
  return /\b(where|position|running|gap|ahead|behind|tyre|tire|stint|compound)\b/.test(question);
}

function isStrategyQuestion(question: string) {
  return /\b(why|strategy|undercut|overcut|cover|pit now|stay out|push|save|attack|defend|drs|dirty air|clean air|braking zone|apex|active aero|boost|energy|telemetry)\b/.test(question);
}

function isDriverTyrePaceQuestion(question: string) {
  return /\b(why|how|isnt|isn t|not|slow|slower|fast|faster|instantly|pace|push)\b/.test(question) &&
    /\b(tyre|tyres|tire|tires|hard|medium|soft|fresh|old|new|compound)\b/.test(question);
}

export function classifyQuestion(question: string, drivers: ChatDriver[]): LiveChatIntent {
  const normalizedQuestion = normalize(question);
  const driver = findDriverInQuestion(question, drivers);
  const hasDriverReference = Boolean(driver) || hasPronounReference(question);

  if (isRaceResultQuestion(normalizedQuestion)) return "race_result";
  if (isWeatherQuestion(normalizedQuestion)) return "weather";
  if (!driver && isStartingGridOverviewQuestion(normalizedQuestion)) return "starting_grid_overview";
  if (!driver && isTyreOverviewQuestion(normalizedQuestion)) return "tyre_overview";
  if (!driver && isPitOverviewQuestion(normalizedQuestion)) return "pit_overview";
  if (isIncidentOverviewQuestion(normalizedQuestion)) return "incident_damage";
  if (isRaceControlStatusQuestion(normalizedQuestion)) return "incident_damage";
  if (hasDriverReference && isMovementQuestion(normalizedQuestion)) return "driver_movement";
  if (driver && isDriverTyrePaceQuestion(normalizedQuestion)) return "strategy_why";
  if (answerGlossaryQuestion(question)) return "term_explain";
  if (hasDriverReference && isStartingPositionQuestion(normalizedQuestion)) return "starting_position";
  if (hasDriverReference && isWhyPitQuestion(normalizedQuestion)) return "strategy_why";
  if (driver && isPitQuestion(normalizedQuestion)) return "pit_status";
  if (isIncidentQuestion(normalizedQuestion)) return "incident_damage";
  if (isTelemetryQuestion(normalizedQuestion)) return "unknown_general";
  if (hasDriverReference && isPositionQuestion(normalizedQuestion)) return "driver_position";
  if (isStrategyQuestion(normalizedQuestion)) return "strategy_why";

  return "unknown_general";
}

function findRecentHistoryDriver(input: GroundedChatInput) {
  const history = input.conversationHistory ?? [];
  for (const item of history.slice().reverse()) {
    const driver = findDriverInQuestion(item.text, input.drivers);
    if (driver) return driver;
  }
  return null;
}

function resolveQuestionDriver(input: GroundedChatInput) {
  const mentionedDrivers = driversInQuestion(input);
  if (mentionedDrivers.length > 1) return null;

  const explicit = findDriverInQuestion(input.question, input.drivers);
  if (explicit) return explicit;

  const contextDriver =
    input.contextDriverNumber !== null && input.contextDriverNumber !== undefined
      ? input.drivers.find((driver) => driver.driverNumber === input.contextDriverNumber) ?? null
      : null;
  if (contextDriver && hasPronounReference(input.question)) return contextDriver;

  const contextLabelDriver =
    input.contextDriverLabel && hasPronounReference(input.question)
      ? findDriverInQuestion(input.contextDriverLabel, input.drivers)
      : null;
  if (contextLabelDriver) return contextLabelDriver;

  if (input.focus.type === "driver" && input.focus.value) {
    const focusDriver = input.drivers.find((driver) => String(driver.driverNumber) === input.focus.value) ?? null;
    if (focusDriver) return focusDriver;
  }

  if (hasPronounReference(input.question)) {
    return findRecentHistoryDriver(input) ?? contextDriver;
  }

  return null;
}

function driversInQuestion(input: GroundedChatInput) {
  const normalizedQuestion = normalize(input.question);
  const tokens = normalizedQuestion.split(/\s+/).filter((token) => token.length >= 2);
  const unsafeAcronyms = new Set(["had"]);

  return input.drivers
    .map((driver) => {
    const acronym = normalize(driver.nameAcronym);
    const fullName = normalize(driver.fullName);
    const parts = fullName.split(/\s+/).filter((part) => part.length >= 3);
      let score = 0;
      if (!unsafeAcronyms.has(acronym) && tokens.includes(acronym)) score += 100;
      if (normalizedQuestion.includes(fullName)) score += 95;
      for (const part of parts) {
        if (tokens.includes(part)) score += 35;
      }
      return { driver, score };
    })
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 3)
    .map((item) => item.driver);
}

function fullDriverName(driver: ChatDriver | null | undefined) {
  if (!driver) return "That driver";
  return humanDriverName(driver.fullName || driver.nameAcronym.toUpperCase());
}

function humanDriverName(value: string) {
  return value
    .split(/\s+/)
    .map((part) => (/^[A-Z]{2,}$/.test(part) ? `${part[0]}${part.slice(1).toLowerCase()}` : part))
    .join(" ");
}

function formatPosition(position: number | null | undefined) {
  return position ? `P${position}` : "unknown position";
}

function formatCompound(compound: string | null | undefined) {
  if (!compound) return "unknown tyres";
  const normalizedCompound = compound.toLowerCase();
  return `${normalizedCompound[0]?.toUpperCase() ?? ""}${normalizedCompound.slice(1)} tyres`;
}

function ordinal(value: number) {
  const abs = Math.abs(value);
  const suffix =
    abs % 100 >= 11 && abs % 100 <= 13
      ? "th"
      : abs % 10 === 1
        ? "st"
        : abs % 10 === 2
          ? "nd"
          : abs % 10 === 3
            ? "rd"
            : "th";
  return `${value}${suffix}`;
}

function formatGap(value: number | null | undefined, label: string) {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return null;
  return `${value.toFixed(1)}s ${label}`;
}

function leaderLine(input: GroundedChatInput) {
  const leader = input.drivers
    .filter((driver) => driver.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99))[0];
  if (!leader) return null;

  const second = input.drivers.find((driver) => driver.position === 2) ?? null;
  const secondGap = second?.gapToAheadSeconds ?? second?.gapToLeaderSeconds ?? null;
  const pressure =
    second && secondGap !== null && Number.isFinite(secondGap)
      ? ` ${fullDriverName(second)} is ${secondGap.toFixed(1)}s behind.`
      : "";

  return `${fullDriverName(leader)} leads on lap ${input.session.currentLap ?? "?"}.${pressure}`;
}

function orderedDrivers(input: GroundedChatInput) {
  return input.drivers
    .filter((driver) => driver.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
}

function driverLabel(driver: ChatDriver | null | undefined) {
  if (!driver) return "that driver";
  return `${fullDriverName(driver)} (${driver.nameAcronym})`;
}

function tyreStatus(driver: LiveDriverState, stint?: ReturnType<typeof currentStint> | null) {
  const compound = driver.compound ?? stint?.compound ?? null;
  const age = driver.tyreAge ?? null;

  if (!compound) return "tyre compound not confirmed";
  return `${formatCompound(compound)}${age !== null && Number.isFinite(age) ? `, ${age} lap${age === 1 ? "" : "s"} old` : ""}`;
}

function positionAndTyreLine(driver: LiveDriverState, stint?: ReturnType<typeof currentStint> | null) {
  const tyre = tyreStatus(driver, stint);
  return tyre === "tyre compound not confirmed"
    ? `${fullDriverName(driver)} is ${formatPosition(driver.position)}; the current tyre compound is not confirmed.`
    : `${fullDriverName(driver)} is ${formatPosition(driver.position)} on ${tyre}.`;
}

function closestBattleLine(input: GroundedChatInput) {
  const ordered = orderedDrivers(input);
  const battles = ordered
    .filter((driver) =>
      driver.position !== null &&
      driver.position > 1 &&
      driver.gapToAheadSeconds !== null &&
      Number.isFinite(driver.gapToAheadSeconds) &&
      driver.gapToAheadSeconds > 0,
    )
    .map((driver) => ({
      driver,
      ahead: ordered.find((item) => item.position === (driver.position ?? 0) - 1) ?? null,
      gap: driver.gapToAheadSeconds ?? 99,
    }))
    .filter((item) => item.ahead)
    .sort((left, right) => left.gap - right.gap);

  const battle = battles[0] ?? null;
  if (!battle || !battle.ahead) return null;

  return `Closest fight: ${driverLabel(battle.driver)} is ${battle.gap.toFixed(2)}s behind ${driverLabel(battle.ahead)} for ${formatPosition(battle.driver.position)}.`;
}

function biggestMoverLine(input: GroundedChatInput) {
  const arcs = input.driverRaceArcs ?? [];
  const biggest = arcs
    .filter((arc) => arc.netPositionChange !== null && Math.abs(arc.netPositionChange) >= 2)
    .sort((left, right) => Math.abs(right.netPositionChange ?? 0) - Math.abs(left.netPositionChange ?? 0))[0] ?? null;

  if (!biggest || biggest.netPositionChange === null) return null;
  const direction = biggest.netPositionChange > 0 ? "up" : "down";
  return `Biggest move: ${biggest.driverName} (${biggest.driverCode}) is ${direction} ${Math.abs(biggest.netPositionChange)} places, from ${formatPosition(biggest.startingPosition)} to ${formatPosition(biggest.currentPosition)}.`;
}

function weatherLine(input: GroundedChatInput) {
  const rainfall = input.track?.rainfall;
  const trackTemperature = input.track?.trackTemperature;
  const rainText =
    rainfall !== null && rainfall !== undefined && Number.isFinite(rainfall)
      ? rainfall > 0
        ? "rain is showing"
        : "no rain is showing"
      : null;
  const tempText =
    trackTemperature !== null && trackTemperature !== undefined && Number.isFinite(trackTemperature)
      ? `track temperature is ${Math.round(trackTemperature)} C`
      : null;

  return [rainText, tempText].filter(Boolean).join("; ") || null;
}

function friendlyRaceText(value: string | null | undefined) {
  return (value ?? "")
    .replace(/\bFIA STEWARDS:\s*/gi, "")
    .replace(/\bthis feed does not confirm the cause\b/gi, "the cause is not confirmed")
    .replace(/\bTiming confirms the position loss, but the cause is not confirmed\.?/gi, "The position loss is clear, but the reason is not confirmed yet.")
    .replace(/\bThis is a clue, not a damage diagnosis by itself\.?/gi, "That points to a possible problem, but it does not name the cause.")
    .replace(/\bRace control has opened the review flow; this is not a penalty unless a later decision confirms it\.?/gi, "No penalty decision is confirmed yet.")
    .replace(/\s+from race control\b/gi, "")
    .replace(/\bthis feed\b/gi, "the current data")
    .replace(/\bcurrent feed\b/gi, "current data")
    .replace(/\bthe feed\b/gi, "the current data")
    .replace(/\s+/g, " ")
    .trim();
}

function turnText(value: string) {
  const match = value.match(/\bTURN\s+(\d+)\b/i);
  return match ? ` at Turn ${match[1]}` : "";
}

function isClosedReview(value: string) {
  return /\b(NO FURTHER ACTION|NO FURTHER INVESTIGATION|REVIEWED NO FURTHER)\b/i.test(value);
}

function raceControlDriverText(value: string, driver: LiveDriverState) {
  const name = fullDriverName(driver);
  const turn = turnText(value);
  const text = value.toUpperCase();

  if (/COLLISION|CONTACT/.test(text)) {
    return isClosedReview(value)
      ? `${name} was part of a contact review${turn}. It was closed with no penalty.`
      : `${name} was part of a contact review${turn}. No penalty decision is confirmed yet.`;
  }

  if (/CROSSING THE LINE AT PIT EXIT|RACE DIRECTORS INSTRUCTIONS/.test(text)) {
    return isClosedReview(value)
      ? `${name}'s pit-exit review was closed with no penalty.`
      : `${name} is under review for the pit-exit line. No penalty decision is confirmed yet.`;
  }

  if (/YELLOW FLAG INFRINGEMENT/.test(text)) {
    return isClosedReview(value)
      ? `${name}'s yellow-flag review was closed with no penalty.`
      : `${name} is under review for a yellow-flag infringement. No penalty decision is confirmed yet.`;
  }

  if (/SPEEDING IN THE PIT LANE/.test(text)) {
    return isClosedReview(value)
      ? `${name}'s pit-lane-speed review was closed with no penalty.`
      : `${name} is under review for pit-lane speed. No penalty decision is confirmed yet.`;
  }

  return friendlyRaceText(value);
}

function multiDriverRaceControlText(value: string, drivers: LiveDriverState[]) {
  const names = drivers.map(fullDriverName).join(" and ");
  const turn = turnText(value);
  const text = value.toUpperCase();

  if (/COLLISION|CONTACT/.test(text)) {
    return isClosedReview(value)
      ? `${names} had contact${turn}. Race control reviewed it and closed it with no penalty.`
      : `${names} had contact${turn}. Race control is reviewing it; no penalty decision is confirmed yet.`;
  }

  if (/FORCING ANOTHER DRIVER OFF/.test(text)) {
    return isClosedReview(value)
      ? `${names} were reviewed for forcing a car off track${turn}. It was closed with no penalty.`
      : `${names} are under review for forcing a car off track${turn}. No penalty decision is confirmed yet.`;
  }

  return `${names} are tied to this race-control note: ${friendlyRaceText(value)}`;
}

function simpleRaceControlText(value: string) {
  const doubleYellow = value.match(/\bDOUBLE YELLOW IN TRACK SECTOR\s+(\d+)/i);
  if (doubleYellow) return `Double yellow in sector ${doubleYellow[1]}.`;

  const yellow = value.match(/\bYELLOW IN TRACK SECTOR\s+(\d+)/i);
  if (yellow) return `Yellow flag in sector ${yellow[1]}.`;

  return friendlyRaceText(value);
}

function overviewSourceText(value: RaceSourceNote | IncidentEvent, drivers: LiveDriverState[]) {
  const text = sourceText(value);
  const involved = value.driverNumbers
    .map((number) => drivers.find((driver) => driver.driverNumber === number))
    .filter((driver): driver is LiveDriverState => Boolean(driver));

  if (sourceKindOf(value) === "race_control") {
    if (involved.length >= 2) return multiDriverRaceControlText(text, involved);
    if (involved.length === 1) return raceControlDriverText(text, involved[0]);
    return simpleRaceControlText(text);
  }

  return friendlyRaceText("summary" in value ? value.summary || value.headline : text);
}

function driverFriendlyRaceText(value: string | null | undefined, driver: LiveDriverState) {
  const name = fullDriverName(driver);
  const code = normalize(driver.nameAcronym).toUpperCase();
  return friendlyRaceText(value).replace(new RegExp(`\\b${code}\\b`, "g"), name);
}

function latestUsefulSourceLine(input: GroundedChatInput, driver?: LiveDriverState | null) {
  const note = input.sourceNotes
    .filter((item) => !driver || item.driverNumbers.length === 0 || item.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(item, driver))
    .filter((item) => item.kind !== "weather" || /rain|track temperature|wind|weather/i.test(`${item.headline} ${item.summary}`))
    .sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime())[0];

  if (!note) return null;
  return friendlyRaceText(note.summary || note.headline);
}

function currentRaceUse(input: GroundedChatInput) {
  const driver = resolveQuestionDriver(input);
  if (driver) {
    const gaps = [formatGap(driver.gapToAheadSeconds, "behind the car ahead")].filter(Boolean);
    return `${fullDriverName(driver)} is ${formatPosition(driver.position)}${gaps.length ? `, ${gaps.join(" and ")}` : ""}.`;
  }

  return leaderLine(input);
}

function compactDriverContext(driver: LiveDriverState) {
  return {
    driverNumber: driver.driverNumber,
    fullName: driver.fullName,
    code: driver.nameAcronym,
    teamName: driver.teamName,
    position: driver.position,
    startingPosition: driver.startingPosition ?? null,
    compound: driver.compound,
    tyreAge: driver.tyreAge,
    gapToLeaderSeconds: driver.gapToLeaderSeconds,
    gapToAheadSeconds: driver.gapToAheadSeconds,
    pitStops: driver.pitStops,
    pitStopHistory: driver.pitStopHistory?.slice(-3) ?? [],
  };
}

function compactRaceArcContext(arc: DriverRaceArc) {
  return {
    driverNumber: arc.driverNumber,
    driverName: arc.driverName,
    code: arc.driverCode,
    startingPosition: arc.startingPosition,
    currentPosition: arc.currentPosition,
    netPositionChange: arc.netPositionChange,
    highestPosition: arc.highestPosition,
    lowestPosition: arc.lowestPosition,
    pitStops: arc.pitStops,
    latestPitLap: arc.latestPitLap,
    currentCompound: arc.currentCompound,
    tyreAge: arc.tyreAge,
    incidentSummary: arc.incidentSummary,
    phase: arc.phase,
    shortContext: arc.shortContext,
    unresolvedQuestion: arc.unresolvedQuestion,
  };
}

function raceContextFactPack(input: GroundedChatInput, driver: LiveDriverState | null) {
  const orderedDrivers = input.drivers
    .filter((item) => item.position !== null)
    .slice()
    .sort((left, right) => (left.position ?? 99) - (right.position ?? 99));
  const leader = orderedDrivers[0] ?? null;
  const nearby =
    driver?.position !== null && driver?.position !== undefined
      ? orderedDrivers.filter((item) => Math.abs((item.position ?? 99) - driver.position!) <= 2)
      : orderedDrivers.slice(0, 6);
  const driverArc = raceArcForDriver(input, driver);

  return {
    session: {
      name: input.session.sessionName,
      lap: input.session.currentLap,
      totalLaps: input.session.totalLaps,
      trackStatus: input.session.trackStatus,
      year: input.session.year,
    },
    weather: input.track
      ? {
          rainfall: input.track.rainfall,
          trackTemperature: input.track.trackTemperature,
          safetyCar: input.track.safetyCar,
          virtualSafetyCar: input.track.virtualSafetyCar,
          redFlag: input.track.redFlag,
          yellowFlag: input.track.yellowFlag,
        }
      : null,
    leader: leader ? compactDriverContext(leader) : null,
    askedDriver: driver ? compactDriverContext(driver) : null,
    askedDriverArc: driverArc ? compactRaceArcContext(driverArc) : null,
    nearbyDrivers: nearby.slice(0, 6).map(compactDriverContext),
    relevantSourceNotes: input.sourceNotes
      .filter((note) => !driver || note.driverNumbers.length === 0 || note.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(note, driver))
      .slice(-8)
      .map((note) => ({
        kind: note.kind,
        category: note.category,
        status: note.status,
        lapNumber: note.lapNumber,
        driverNumbers: note.driverNumbers,
        headline: note.headline,
        summary: note.summary,
        transcriptStatus: note.transcriptStatus,
        transcriptText: note.transcriptText,
      })),
    relevantIncidents: input.incidents
      .filter((incident) => !driver || incident.driverNumbers.includes(driver.driverNumber) || incidentMentionsDriver(incident, driver))
      .slice(-6)
      .map((incident) => ({
        kind: incident.kind,
        status: incident.status,
        lapNumber: incident.lapNumber,
        driverNumbers: incident.driverNumbers,
        headline: incident.headline,
        summary: incident.summary,
        transcriptStatus: incident.transcriptStatus,
        transcriptText: incident.transcriptText,
      })),
  };
}

function questionAsksForRaceContext(question: string) {
  return /\b(this|here|now|current|race|moment|today|lap)\b/i.test(question);
}

function sourceNoteMentionsDriver(note: RaceSourceNote, driver: ChatDriver) {
  return textMentionsDriver(`${note.headline} ${note.summary} ${note.transcriptText ?? ""}`, driver);
}

function incidentMentionsDriver(incident: IncidentEvent, driver: ChatDriver) {
  return textMentionsDriver(`${incident.headline} ${incident.summary} ${incident.cause ?? ""} ${incident.transcriptText ?? ""}`, driver);
}

function sourceText(value: RaceSourceNote | IncidentEvent) {
  return [
    value.headline,
    value.summary,
    "cause" in value ? value.cause : null,
    "transcriptText" in value ? value.transcriptText : null,
  ]
    .filter((item): item is string => Boolean(item))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function sourceKindOf(value: RaceSourceNote | IncidentEvent) {
  return "source" in value ? value.source : value.kind;
}

function sourceLabelOf(value: RaceSourceNote | IncidentEvent) {
  if ("sourceLabel" in value) return value.sourceLabel;
  if (value.source === "race_control") return "Race control";
  if (value.source === "team_radio") return "Team radio";
  if (value.source === "fia_document") return "FIA";
  if (value.source === "replay_annotation") return "Replay note";
  if (value.source === "telemetry") return "Telemetry";
  return "Timing";
}

function sourceRank(value: RaceSourceNote | IncidentEvent) {
  const kind = sourceKindOf(value);
  const transcriptReady = "transcriptStatus" in value && value.transcriptStatus === "ready" && Boolean(value.transcriptText);
  if (kind === "team_radio") return transcriptReady ? 100 : 72;
  if (kind === "fia_document") return 92;
  if (kind === "race_control") return 86;
  if (kind === "replay_annotation") return 82;
  if (kind === "telemetry") return 62;
  return 42;
}

function confirmedPartFromText(text: string) {
  const normalized = normalize(text);
  const parts = [
    "front wing",
    "rear wing",
    "floor",
    "sidepod",
    "bodywork",
    "diffuser",
    "suspension",
    "puncture",
  ];

  return parts.find((part) => normalized.includes(`${part} damage`) || normalized.includes(`damaged ${part}`)) ?? null;
}

function sourceLooksRelevantToIncident(text: string) {
  return /\b(damage|damaged|contact|collision|incident|spin|spun|hit|touch|touched|radio|transcript|repair|puncture|front wing|floor|sidepod|bodywork|pace drop|speed drop|dropped|lost places|position loss|yellow|safety car|vsc|red flag)\b/i.test(text);
}

function hasConfirmedDamageWords(text: string) {
  const normalized = normalize(text);
  if (/\b(not|no|without)\b.{0,24}\b(damage|damaged|damage diagnosis|damage claim)\b/.test(normalized)) return false;
  if (/\bnot a damage diagnosis\b/.test(normalized)) return false;
  return /\b(damage|damaged|repair|puncture|front wing|rear wing|floor|sidepod|bodywork|diffuser|suspension)\b/.test(normalized);
}

function bestDriverSourceClue(input: GroundedChatInput, driver: LiveDriverState | null) {
  if (!driver) return null;
  const question = normalize(input.question);
  const asksDamage = /\b(damage|damaged|part|front wing|floor|sidepod|bodywork|repair)\b/.test(question);
  const asksCause = /\b(why|how|what happened|cause|happen)\b/.test(question);

  const incidentItems = input.incidents
    .filter((incident) => incident.driverNumbers.includes(driver.driverNumber) || incidentMentionsDriver(incident, driver))
    .map((incident) => ({ item: incident, text: sourceText(incident) }));
  const noteItems = input.sourceNotes
    .filter((note) => note.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(note, driver))
    .map((note) => ({ item: note, text: sourceText(note) }));

  const candidates = [...incidentItems, ...noteItems]
    .filter((candidate) => sourceLooksRelevantToIncident(candidate.text))
    .sort((left, right) => {
      const score = (candidate: typeof left) => {
        const text = normalize(candidate.text);
        let value = sourceRank(candidate.item);
        if (asksDamage && /\b(damage|damaged|repair|front wing|rear wing|floor|sidepod|bodywork|puncture|suspension)\b/.test(text)) value += 24;
        if (asksCause && /\b(spin|spun|contact|collision|hit|touched|traffic|pace drop|speed drop)\b/.test(text)) value += 12;
        if (confirmedPartFromText(candidate.text)) value += 18;
        if ("transcriptStatus" in candidate.item && candidate.item.transcriptStatus === "ready") value += 10;
        return value;
      };
      const rank = score(right) - score(left);
      if (rank !== 0) return rank;
      const confidence =
        ("confidence" in right.item ? right.item.confidence : 0) -
        ("confidence" in left.item ? left.item.confidence : 0);
      if (confidence !== 0) return confidence;
      return new Date(right.item.timestamp).getTime() - new Date(left.item.timestamp).getTime();
    });

  const best = candidates[0] ?? null;
  if (!best) return null;

  const text = best.text;
  const lower = text.toLowerCase();
  const transcriptStatus = "transcriptStatus" in best.item ? best.item.transcriptStatus : undefined;
  return {
    item: best.item,
    text,
    sourceLabel: sourceLabelOf(best.item),
    status: best.item.status,
    damagePart: confirmedPartFromText(text),
    saysDamage: hasConfirmedDamageWords(text),
    saysContact: /\b(contact|collision|hit|touch|touched)\b/i.test(text),
    saysSpin: /\b(spin|spun)\b/i.test(text),
    hasReadyTranscript: transcriptStatus === "ready" && Boolean("transcriptText" in best.item ? best.item.transcriptText : null),
    hasPendingRadio: sourceKindOf(best.item) === "team_radio" && transcriptStatus !== "ready",
    summary: "summary" in best.item ? best.item.summary : text,
    isRaceControlResolved: lower.includes("no further") || best.item.status === "resolved",
  };
}

function bestMultiDriverIncidentClue(input: GroundedChatInput) {
  const mentionedDrivers = driversInQuestion(input);
  if (mentionedDrivers.length < 2) return null;

  return multiDriverIncidentClues(input)[0] ?? null;
}

function multiDriverIncidentClues(input: GroundedChatInput) {
  const mentionedDrivers = driversInQuestion(input);
  if (mentionedDrivers.length < 2) return [];

  const sharedDrivers = (item: RaceSourceNote | IncidentEvent) => mentionedDrivers.filter((driver) =>
    item.driverNumbers.includes(driver.driverNumber) || textMentionsDriver(sourceText(item), driver)
  );
  const incidentItems = input.incidents
    .map((incident) => ({ item: incident, text: sourceText(incident), drivers: sharedDrivers(incident) }))
    .filter((candidate) => candidate.drivers.length >= 2);
  const noteItems = input.sourceNotes
    .map((note) => ({ item: note, text: sourceText(note), drivers: sharedDrivers(note) }))
    .filter((candidate) => candidate.drivers.length >= 2);

  return [...incidentItems, ...noteItems]
    .filter((candidate) => sourceLooksRelevantToIncident(candidate.text))
    .sort((left, right) => {
      const rank = sourceRank(right.item) - sourceRank(left.item);
      if (rank !== 0) return rank;
      return new Date(right.item.timestamp).getTime() - new Date(left.item.timestamp).getTime();
    })
    .map((candidate) => ({
      drivers: candidate.drivers,
      item: candidate.item,
      text: candidate.text,
      sourceLabel: sourceLabelOf(candidate.item),
      status: candidate.item.status,
      summary: "summary" in candidate.item ? candidate.item.summary : candidate.text,
    }));
}

function incidentLapAnswerForMultiDriverClues(input: {
  names: string;
  clues: ReturnType<typeof multiDriverIncidentClues>;
}) {
  const sorted = input.clues
    .filter((clue) => clue.item.lapNumber !== null && clue.item.lapNumber !== undefined)
    .sort((left, right) => {
      const lapDelta = (left.item.lapNumber ?? 0) - (right.item.lapNumber ?? 0);
      if (lapDelta !== 0) return lapDelta;
      return new Date(left.item.timestamp).getTime() - new Date(right.item.timestamp).getTime();
    });
  const firstContact = sorted.find((clue) => {
    const text = `${clue.text} ${clue.summary}`;
    return /\b(contact|collision|hit|touch|touched)\b/i.test(text) &&
      !/\b(no further action|no further investigation|reviewed|closed)\b/i.test(text);
  }) ?? sorted.find((clue) => /\b(contact|collision|hit|touch|touched)\b/i.test(`${clue.text} ${clue.summary}`));
  const resolution = sorted.find((clue) => /\b(no further action|no further investigation|reviewed|closed)\b/i.test(`${clue.text} ${clue.summary}`));

  if (!firstContact?.item.lapNumber) return null;

  const reviewText =
    resolution?.item.lapNumber && resolution.item.lapNumber !== firstContact.item.lapNumber
      ? ` It was reviewed on lap ${resolution.item.lapNumber}.`
      : "";

  return `${input.names} had contact noted on lap ${firstContact.item.lapNumber}.${reviewText}`;
}

function incidentOverviewAnswer(input: GroundedChatInput) {
  const incidentRows = input.incidents
    .filter((incident) => sourceLooksRelevantToIncident(sourceText(incident)) || incident.kind === "penalty" || incident.kind === "warning" || incident.kind === "investigation" || incident.kind === "no_further_action")
    .map((incident) => ({
      id: `incident:${incident.id}`,
      lap: incident.lapNumber,
      time: new Date(incident.timestamp).getTime(),
      text: overviewSourceText(incident, input.drivers),
    }));

  const noteRows = input.sourceNotes
    .filter((note) => ["incident", "race_control", "radio"].includes(note.category) || ["race_control", "team_radio", "replay_annotation"].includes(note.kind))
    .filter((note) => sourceLooksRelevantToIncident(sourceText(note)) || /\b(no further action|penalty|warning|investigation)\b/i.test(sourceText(note)))
    .map((note) => ({
      id: `note:${note.id}`,
      lap: note.lapNumber,
      time: new Date(note.timestamp).getTime(),
      text: overviewSourceText(note, input.drivers),
    }));

  const seen = new Set<string>();
  const rows = [...incidentRows, ...noteRows]
    .filter((row) => {
      const key = normalize(row.text).slice(0, 140);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((left, right) => {
      const lapDelta = (left.lap ?? 999) - (right.lap ?? 999);
      if (lapDelta !== 0) return lapDelta;
      return left.time - right.time;
    })
    .slice(0, 6);

  if (rows.length === 0) {
    return "I do not have any confirmed incident notes yet.";
  }

  return `So far: ${rows.map((row) => `${row.lap ? `lap ${row.lap}: ` : ""}${row.text}`).join(" ")}`
    .replace(/\bRace control has opened the review flow; this is not a penalty unless a later decision confirms it\.?/gi, "No penalty has been confirmed yet.")
    .replace(/\s+/g, " ")
    .trim();
}

function latestPitStop(driver: LiveDriverState) {
  const history = driver.pitStopHistory ?? [];
  return history.slice().sort((left, right) => (right.lapNumber ?? -1) - (left.lapNumber ?? -1))[0] ?? null;
}

function currentStint(driver: LiveDriverState, currentLap: number | null) {
  if (!currentLap || !driver.stintTimeline?.length) return null;
  return driver.stintTimeline.find((stint) => stint.lapStart <= currentLap && stint.lapEnd >= currentLap) ??
    driver.stintTimeline.filter((stint) => stint.lapStart <= currentLap).at(-1) ??
    null;
}

function resolvePitStatus(input: GroundedChatInput, driver: LiveDriverState | null): ChatFactPack {
  if (!driver) {
    return buildPack("pit_status", input.question, "Which driver do you mean?", "unknown", "");
  }

  const stopCount = driver.pitStopHistory?.length ?? driver.pitStops ?? 0;
  const latestStop = latestPitStop(driver);
  const stint = currentStint(driver, input.session.currentLap);
  const name = fullDriverName(driver);
  const position = formatPosition(driver.position);
  const facts = JSON.stringify({
    driverNumber: driver.driverNumber,
    fullName: driver.fullName,
    acronym: driver.nameAcronym,
    position: driver.position,
    compound: driver.compound ?? stint?.compound ?? null,
    currentLap: input.session.currentLap,
    pitStops: stopCount,
    pitStopHistory: driver.pitStopHistory ?? [],
    currentStint: stint,
  });

  if (stopCount > 0) {
    if (latestStop?.lapNumber) {
      return buildPack(
        "pit_status",
        input.question,
        `Yes. ${name} pitted on lap ${latestStop.lapNumber}. That was his ${ordinal(stopCount)} stop; he is now ${position} on ${tyreStatus(driver, stint)}.`,
        "confirmed",
        facts,
        [name, driver.nameAcronym],
      );
    }

    return buildPack(
      "pit_status",
      input.question,
      `Yes. ${name} has made ${stopCount} stop${stopCount === 1 ? "" : "s"}, but the exact pit lap is not confirmed. ${positionAndTyreLine(driver, stint)}`,
      "partial",
      facts,
      [name, driver.nameAcronym],
    );
  }

  return buildPack(
    "pit_status",
    input.question,
    `No. There is no confirmed stop yet for ${name}. ${positionAndTyreLine(driver, stint)}`,
    "confirmed",
    facts,
    [name, driver.nameAcronym],
  );
}

function resolveDriverPosition(input: GroundedChatInput, driver: LiveDriverState | null): ChatFactPack {
  if (!driver) {
    return buildPack("driver_position", input.question, "Which driver do you mean?", "unknown", "");
  }

  const gaps = [
    formatGap(driver.gapToLeaderSeconds, "from the lead"),
    formatGap(driver.gapToAheadSeconds, "behind the car ahead"),
  ].filter(Boolean);
  const gapText = gaps.length ? `, ${gaps.join(" and ")}` : "";
  const tyre = driver.compound ? `, on ${formatCompound(driver.compound)}` : "; tyre compound not confirmed right now";
  const answer = `${fullDriverName(driver)} is ${formatPosition(driver.position)}${gapText}${tyre}.`;

  return buildPack(
    "driver_position",
    input.question,
    answer,
    driver.position ? "confirmed" : "partial",
    JSON.stringify(driver),
    [driver.fullName, driver.nameAcronym],
  );
}

function resolveStartingPosition(input: GroundedChatInput, driver: LiveDriverState | null): ChatFactPack {
  if (!driver) {
    return buildPack("starting_position", input.question, "Which driver do you mean?", "unknown", "");
  }

  const arc = input.driverRaceArcs?.find((item) => item.driverNumber === driver.driverNumber) ?? null;
  const startingPosition = arc?.startingPosition ?? driver.startingPosition ?? null;
  const currentPosition = arc?.currentPosition ?? driver.position ?? null;
  const netPositionChange =
    arc?.netPositionChange ??
    (startingPosition !== null && currentPosition !== null ? startingPosition - currentPosition : null);
  const name = fullDriverName(driver);

  if (startingPosition === null) {
    return buildPack(
      "starting_position",
      input.question,
      `I do not have ${name}'s starting position yet. I can only confirm he is now ${formatPosition(currentPosition)}.`,
      "unknown",
      JSON.stringify({ driver, raceArc: arc }),
      [driver.fullName, driver.nameAcronym],
    );
  }

  const movement =
    netPositionChange === null || netPositionChange === 0
      ? ""
      : netPositionChange > 0
        ? `, up ${netPositionChange} place${netPositionChange === 1 ? "" : "s"} from the grid`
        : `, down ${Math.abs(netPositionChange)} place${Math.abs(netPositionChange) === 1 ? "" : "s"} from the grid`;

  return buildPack(
    "starting_position",
    input.question,
    `${name} started ${formatPosition(startingPosition)}. He is now ${formatPosition(currentPosition)}${movement}.`,
    "confirmed",
    JSON.stringify({ driver, raceArc: arc, startingPosition, currentPosition, netPositionChange }),
    [driver.fullName, driver.nameAcronym],
  );
}

function resolveStartingGridOverview(input: GroundedChatInput): ChatFactPack {
  const arcsByDriver = new Map((input.driverRaceArcs ?? []).map((arc) => [arc.driverNumber, arc]));
  const starters = input.drivers
    .map((driver) => {
      const arc = arcsByDriver.get(driver.driverNumber);
      return {
        driver,
        startingPosition: arc?.startingPosition ?? driver.startingPosition ?? null,
      };
    })
    .filter((item): item is { driver: LiveDriverState; startingPosition: number } => item.startingPosition !== null)
    .sort((left, right) => left.startingPosition - right.startingPosition);

  if (starters.length === 0) {
    return buildPack(
      "starting_grid_overview",
      input.question,
      "I do not have the starting grid order yet.",
      "unknown",
      JSON.stringify({ drivers: input.drivers, driverRaceArcs: input.driverRaceArcs ?? [] }),
    );
  }

  const front = starters
    .slice(0, 6)
    .map(({ driver, startingPosition }) => `${formatPosition(startingPosition)} ${fullDriverName(driver)} (${driver.nameAcronym})`)
    .join(", ");

  return buildPack(
    "starting_grid_overview",
    input.question,
    `The front of the grid was: ${front}.`,
    starters.length >= 3 ? "confirmed" : "partial",
    JSON.stringify({ starters: starters.slice(0, 10).map(({ driver, startingPosition }) => ({ driverNumber: driver.driverNumber, fullName: driver.fullName, code: driver.nameAcronym, startingPosition })) }),
    starters.slice(0, 6).flatMap(({ driver }) => [driver.fullName, driver.nameAcronym]),
  );
}

function resolveTyreOverview(input: GroundedChatInput): ChatFactPack {
  const ordered = orderedDrivers(input);
  const question = normalize(input.question);
  const topMatch = question.match(/\btop\s+(\d{1,2})\b/);
  const requestedTop =
    topMatch ? Math.max(1, Math.min(22, Number(topMatch[1]))) :
    /\b(front|leaders?|top group)\b/.test(question) ? 5 :
    null;
  const scope = requestedTop ? ordered.slice(0, requestedTop) : ordered;
  const confirmed = scope.filter((driver) => Boolean(driver.compound));

  if (scope.length === 0 || confirmed.length === 0) {
    const scopeText = requestedTop ? `the current top ${requestedTop}` : "the running order";
    return buildPack(
      "tyre_overview",
      input.question,
      `Tyre compounds are not confirmed for ${scopeText} yet. I can still use positions and gaps, but I should not guess the tyres.`,
      "unknown",
      JSON.stringify({ drivers: scope.map(compactDriverContext), requestedTop }),
    );
  }

  const rows = scope.slice(0, requestedTop ?? 8).map((driver) => {
    const age =
      driver.tyreAge !== null && driver.tyreAge !== undefined && Number.isFinite(driver.tyreAge)
        ? `, ${driver.tyreAge} lap${driver.tyreAge === 1 ? "" : "s"} old`
        : "";
    return driver.compound
      ? `${formatPosition(driver.position)} ${fullDriverName(driver)} on ${formatCompound(driver.compound)}${age}`
      : `${formatPosition(driver.position)} ${fullDriverName(driver)} tyre not confirmed`;
  });
  const missing = scope.length - confirmed.length;
  const missingLine =
    missing > 0
      ? ` Tyre compound is not confirmed for ${missing} car${missing === 1 ? "" : "s"} in that group right now.`
      : "";

  return buildPack(
    "tyre_overview",
    input.question,
    `${requestedTop ? `Current top ${requestedTop}: ` : "Confirmed tyres: "}${rows.join("; ")}.${missingLine}`,
    missing > 0 ? "partial" : "confirmed",
    JSON.stringify({ scope: scope.map(compactDriverContext), confirmed: confirmed.map(compactDriverContext), missing, requestedTop }),
    scope.flatMap((driver) => [driver.fullName, driver.nameAcronym]),
  );
}

function resolvePitOverview(input: GroundedChatInput): ChatFactPack {
  const stopped = orderedDrivers(input)
    .map((driver) => {
      const stopCount = driver.pitStopHistory?.length ?? driver.pitStops ?? 0;
      const latestStop = latestPitStop(driver);
      const stint = currentStint(driver, input.session.currentLap);
      return { driver, stopCount, latestStop, stint };
    })
    .filter((item) => item.stopCount > 0)
    .sort((left, right) => (left.latestStop?.lapNumber ?? 99) - (right.latestStop?.lapNumber ?? 99));

  if (stopped.length === 0) {
    return buildPack(
      "pit_overview",
      input.question,
      "No confirmed pit stops yet.",
      "confirmed",
      JSON.stringify({ drivers: input.drivers.map(compactDriverContext), currentLap: input.session.currentLap }),
    );
  }

  const rows = stopped.slice(0, 8).map(({ driver, stopCount, latestStop, stint }) => {
    const lapText = latestStop?.lapNumber ? `lap ${latestStop.lapNumber}` : "lap not confirmed";
    return `${fullDriverName(driver)} stopped on ${lapText}; now ${formatPosition(driver.position)} on ${tyreStatus(driver, stint)} (${ordinal(stopCount)} stop)`;
  });
  const extra = stopped.length > 8 ? ` Plus ${stopped.length - 8} more.` : "";

  return buildPack(
    "pit_overview",
    input.question,
    `Confirmed stops so far: ${rows.join("; ")}.${extra}`,
    "confirmed",
    JSON.stringify({
      stopped: stopped.map(({ driver, stopCount, latestStop, stint }) => ({
        driverNumber: driver.driverNumber,
        fullName: driver.fullName,
        code: driver.nameAcronym,
        position: driver.position,
        stopCount,
        latestPitLap: latestStop?.lapNumber ?? null,
        compound: driver.compound ?? stint?.compound ?? null,
        tyreAge: driver.tyreAge ?? null,
      })),
      currentLap: input.session.currentLap,
    }),
    stopped.flatMap(({ driver }) => [driver.fullName, driver.nameAcronym]),
  );
}

function resolveRaceResult(input: GroundedChatInput): ChatFactPack {
  const ordered = orderedDrivers(input);
  const winner = ordered[0] ?? null;
  const second = ordered[1] ?? null;
  const isComplete =
    input.session.currentLap !== null &&
    input.session.totalLaps !== null &&
    input.session.currentLap >= input.session.totalLaps;

  if (!winner) {
    return buildPack(
      "race_result",
      input.question,
      "I do not have the race order yet.",
      "unknown",
      JSON.stringify({ session: input.session, drivers: input.drivers }),
    );
  }

  const topFive = ordered
    .slice(0, 5)
    .map((driver) => `${formatPosition(driver.position)} ${fullDriverName(driver)} (${driver.nameAcronym})`)
    .join(", ");
  const gapText =
    second?.gapToLeaderSeconds !== null && second?.gapToLeaderSeconds !== undefined && Number.isFinite(second.gapToLeaderSeconds)
      ? ` ${fullDriverName(second)} was ${second.gapToLeaderSeconds.toFixed(1)}s behind.`
      : "";

  const answer = isComplete
    ? `Yes, the race is complete. ${fullDriverName(winner)} wins.${gapText} Top five: ${topFive}.`
    : `The race is not finished yet. ${fullDriverName(winner)} leads on lap ${input.session.currentLap ?? "?"}.${gapText} Top five right now: ${topFive}.`;

  return buildPack(
    "race_result",
    input.question,
    answer,
    isComplete ? "confirmed" : "partial",
    JSON.stringify({ session: input.session, topFive: ordered.slice(0, 5).map(compactDriverContext), isComplete }),
    ordered.slice(0, 5).flatMap((driver) => [driver.fullName, driver.nameAcronym]),
  );
}

function resolveMovement(input: GroundedChatInput): ChatFactPack {
  const driver = resolveQuestionDriver(input);
  const arc = driver ? input.driverRaceArcs?.find((item) => item.driverNumber === driver.driverNumber) ?? null : null;
  const normalizedQuestion = normalize(input.question);

  if (
    driver &&
    arc &&
    /\b(started|from p\d+|grid|lose|lost|drop|dropped|down|places?|positions?)\b/.test(normalizedQuestion) &&
    !/\b(penalty|warning|investigation|pit exit|race director|race control)\b/.test(normalizedQuestion)
  ) {
    const name = fullDriverName(driver);
    const change = arc.netPositionChange ?? 0;
    const movementText =
      change === 0
        ? "no net position change"
        : change > 0
          ? `up ${change} place${change === 1 ? "" : "s"}`
          : `down ${Math.abs(change)} place${Math.abs(change) === 1 ? "" : "s"}`;
    const causeText = arc.hasSpinNote
      ? `There is a spin note from lap ${arc.spinLap ?? "?"}, so that is the best explanation in the data.`
      : arc.hasContactNote || arc.hasDamageNote
        ? `There is a ${arc.hasDamageNote ? "damage" : "contact"} note in his race context, but I do not have enough to map every lost place to one cause.`
        : "The timing proves the loss, but I do not have a clean source for the exact cause, so I should not call it a spin or mistake.";
    const pitText = arc.latestPitLap
      ? `He has also stopped on lap ${arc.latestPitLap}${arc.currentCompound ? ` and is now on ${formatCompound(arc.currentCompound)}` : ""}.`
      : "";

    return buildPack(
      "driver_movement",
      input.question,
      `${name} started ${formatPosition(arc.startingPosition)} and is now ${formatPosition(arc.currentPosition)}, ${movementText}. ${causeText} ${pitText}`.trim(),
      arc.hasSpinNote || arc.hasContactNote || arc.hasDamageNote ? "partial" : "unknown",
      JSON.stringify({ driver, raceArc: arc }),
      [driver.fullName, driver.nameAcronym],
    );
  }

  const movement = answerDriverMovementQuestion({
    question: input.question,
    drivers: input.drivers,
    sourceNotes: input.sourceNotes,
    incidents: input.incidents,
  });

  if (!movement && driver && arc) {
    const positionText = `${fullDriverName(driver)} started ${formatPosition(arc.startingPosition)} and is now ${formatPosition(arc.currentPosition)}.`;
    const contactOrDamageLap = arc.contactLap ?? arc.damageLap;
    const incidentText = arc.hasSpinNote
      ? `There is also a lap-${arc.spinLap ?? "?"} spin note.`
      : arc.hasContactNote || arc.hasDamageNote
        ? `There is also ${contactOrDamageLap ? `a lap-${contactOrDamageLap} ` : ""}${arc.hasDamageNote ? "damage" : "contact"} note.`
        : "";
    const pitText = arc.latestPitLap
      ? `They stopped on lap ${arc.latestPitLap}${arc.currentCompound ? ` and are now on ${formatCompound(arc.currentCompound)}` : ""}.`
      : "";
  const sourceLimit = "The position change is clear, but the cause is not confirmed, so I will not call it a spin, contact, or driver error.";

    return buildPack(
      "driver_movement",
      input.question,
      [positionText, incidentText, pitText, sourceLimit].filter(Boolean).join(" "),
      arc.hasSpinNote || arc.hasContactNote || arc.hasDamageNote || arc.latestPitLap ? "partial" : "unknown",
      JSON.stringify({ driver, raceArc: arc }),
      [driver.fullName, driver.nameAcronym],
    );
  }

  return buildPack(
    "driver_movement",
    input.question,
    movement ??
      (driver
        ? `Timing shows where ${fullDriverName(driver)} is now, but not why the move happened.`
        : "I need a driver name to explain the movement."),
    movement ? "partial" : "unknown",
    JSON.stringify({
      driver,
      sourceNotes: input.sourceNotes.filter((note) => !driver || note.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(note, driver)),
      incidents: input.incidents.filter((incident) => !driver || incident.driverNumbers.includes(driver.driverNumber) || incidentMentionsDriver(incident, driver)),
    }),
    driver ? [driver.fullName, driver.nameAcronym] : [],
  );
}

function resolveIncidentDamage(input: GroundedChatInput): ChatFactPack {
  const question = normalize(input.question);
  const wantsDamageDetail = asksDamageDetail(question);
  const contextText = input.contextDriverLabel ?? "";
  const contextLooksIncident = Boolean(contextText) && sourceLooksRelevantToIncident(contextText);

  const multiDriverClue = bestMultiDriverIncidentClue(input);
  if (multiDriverClue) {
    const names = multiDriverClue.drivers.map(fullDriverName).join(" and ");
    const relatedClues = multiDriverIncidentClues(input);
    const lapNumbers = Array.from(new Set(relatedClues.map((clue) => clue.item.lapNumber).filter((lap): lap is number => Boolean(lap))))
      .sort((left, right) => left - right);

    if (asksIncidentLap(question) && lapNumbers.length > 0) {
      const lapAnswer = incidentLapAnswerForMultiDriverClues({ names, clues: relatedClues });
      return buildPack(
        "incident_damage",
        input.question,
        lapAnswer ?? `${names} are tied to an incident note on lap ${lapNumbers[0]}.`,
        multiDriverClue.status === "confirmed" || multiDriverClue.status === "resolved" ? "confirmed" : "partial",
        JSON.stringify({ relatedClues }),
        multiDriverClue.drivers.flatMap((item) => [item.fullName, item.nameAcronym]),
      );
    }

    const text = `${multiDriverClue.text} ${multiDriverClue.summary}`.toLowerCase();
    const answer = sourceKindOf(multiDriverClue.item) === "race_control"
      ? multiDriverRaceControlText(`${multiDriverClue.text} ${multiDriverClue.summary}`, multiDriverClue.drivers)
      : text.includes("no further action") || text.includes("no further investigation")
        ? `${names} were reviewed and it was closed with no penalty.`
        : text.includes("contact") || text.includes("collision")
        ? `${names} were involved in contact.${wantsDamageDetail ? " The exact damaged part is not confirmed yet." : ""}`
        : `${names} are tied to this incident. ${friendlyRaceText(multiDriverClue.summary)}`;

    return buildPack(
      "incident_damage",
      input.question,
      answer,
      multiDriverClue.status === "confirmed" || multiDriverClue.status === "resolved" ? "confirmed" : "partial",
      JSON.stringify({ multiDriverClue }),
      multiDriverClue.drivers.flatMap((item) => [item.fullName, item.nameAcronym]),
    );
  }

  const contextOverlap = normalize(contextText)
    .split(/\s+/)
    .filter((token) => token.length >= 3 && question.split(/\s+/).includes(token));
  if (!asksIncidentLap(question) && contextLooksIncident && contextOverlap.length >= 2 && /\b(contact|collision|incident|happened)\b/.test(question)) {
    const namedDrivers = driversInQuestion(input);
    const subject = namedDrivers.length >= 2 ? namedDrivers.map(fullDriverName).join(" and ") : "them";
    const answer = /\b(no further action|closed|no penalty)\b/i.test(contextText)
        ? `${subject} were reviewed and closed with no penalty.`
        : `${subject} were involved in contact. No penalty decision is confirmed yet.`;

    return buildPack(
      "incident_damage",
      input.question,
      answer,
      "partial",
      JSON.stringify({ contextDriverLabel: input.contextDriverLabel }),
      namedDrivers.flatMap((item) => [item.fullName, item.nameAcronym]),
    );
  }

  const mentionedDrivers = driversInQuestion(input);
  if (mentionedDrivers.length > 1) {
    const names = mentionedDrivers.map(fullDriverName).join(" and ");
    const contextText = input.contextDriverLabel ?? "";
    const contextMentionsAll =
      Boolean(contextText) &&
      mentionedDrivers.every((driver) => textMentionsDriver(contextText, driver)) &&
      sourceLooksRelevantToIncident(contextText);

    if (contextMentionsAll) {
      const normalizedContext = normalize(contextText);
      const answer =
        /\b(no further action|closed|no penalty)\b/.test(normalizedContext)
          ? `${names} were reviewed and it was closed with no penalty.`
          : /\b(contact|collision|hit|touched|damage)\b/.test(normalizedContext)
            ? `${names} were involved in contact.${wantsDamageDetail ? " The exact damaged part is not confirmed yet." : ""}`
            : `${names} are tied to the current race note. ${friendlyRaceText(contextText)}`;

      return buildPack(
        "incident_damage",
        input.question,
        answer,
        "partial",
        JSON.stringify({ mentionedDrivers, contextDriverLabel: input.contextDriverLabel }),
        mentionedDrivers.flatMap((item) => [item.fullName, item.nameAcronym]),
      );
    }

    return buildPack(
      "incident_damage",
      input.question,
      `I do not have a confirmed incident tying ${names} together yet.`,
      "unknown",
      JSON.stringify({
        mentionedDrivers,
        incidents: input.incidents,
        sourceNotes: input.sourceNotes,
      }),
      mentionedDrivers.flatMap((item) => [item.fullName, item.nameAcronym]),
    );
  }

  if (isIncidentOverviewQuestion(question)) {
    return buildPack(
      "incident_damage",
      input.question,
      incidentOverviewAnswer(input),
      input.incidents.length || input.sourceNotes.some((note) => ["incident", "race_control", "radio"].includes(note.category)) ? "partial" : "unknown",
      JSON.stringify({ incidents: input.incidents, sourceNotes: input.sourceNotes }),
    );
  }

  const driver = resolveQuestionDriver(input);
  if (driver && isRaceControlStatusQuestion(question)) {
    const raceControlNote = input.sourceNotes
      .filter((note) => note.kind === "race_control" || note.category === "race_control")
      .filter((note) => note.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(note, driver))
      .sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime())[0];

    if (raceControlNote) {
      const text = `${raceControlNote.headline} ${raceControlNote.summary}`;
      const normalizedText = normalize(text);
      const turn = turnText(text);
      const answer =
        /\b(no further action|no further investigation)\b/.test(normalizedText)
          ? `${fullDriverName(driver)} was reviewed and no penalty was given.`
          : /\b(no penalty decision|incident|noted|investigation|investigated|review)\b/.test(normalizedText)
            ? `${fullDriverName(driver)} is under review${turn} for the contact. No penalty has been given yet.`
          : /\b(time penalty|penalty applied|penalty given|penalised|penalized)\b/.test(normalizedText)
            ? friendlyRaceText(text)
            : `${fullDriverName(driver)} has no penalty confirmed yet.`;

      return buildPack(
        "incident_damage",
        input.question,
        answer,
        /\b(no further action|no further investigation|penalt)\b/.test(normalizedText) ? "confirmed" : "partial",
        JSON.stringify({ driver, raceControlNote }),
        [driver.fullName, driver.nameAcronym],
      );
    }
  }

  if (driver && /\b(spin|spun|recover|recovery|coming back|come back|back through)\b/.test(question)) {
    const arc = raceArcForDriver(input, driver);
    const spinNote = input.sourceNotes
      .filter((note) => note.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(note, driver))
      .filter((note) => /\b(spin|spun)\b/i.test(`${note.headline} ${note.summary}`))
      .sort((left, right) => new Date(left.timestamp).getTime() - new Date(right.timestamp).getTime())[0];

    if (arc?.hasSpinNote || spinNote) {
      const start = formatPosition(arc?.startingPosition ?? driver.startingPosition);
      const now = formatPosition(arc?.currentPosition ?? driver.position);
      const stopText = arc?.latestPitLap
        ? ` He stopped on lap ${arc.latestPitLap}${arc.currentCompound ? ` and is now on ${formatCompound(arc.currentCompound)}` : ""}.`
        : "";
      const answer = `${fullDriverName(driver)} started ${start}, spun on lap ${arc?.spinLap ?? spinNote?.lapNumber ?? "?"}, and is now ${now}.${stopText} So yes, this is a recovery drive now: he is trying to clear cars rather than manage the race from the front.`;

      return buildPack(
        "incident_damage",
        input.question,
        answer,
        "partial",
        JSON.stringify({ driver, raceArc: arc, spinNote }),
        [driver.fullName, driver.nameAcronym],
      );
    }

    const start = formatPosition(arc?.startingPosition ?? driver.startingPosition);
    const now = formatPosition(arc?.currentPosition ?? driver.position);
    const movement =
      arc?.netPositionChange !== null && arc?.netPositionChange !== undefined
        ? arc.netPositionChange < 0
          ? `down ${Math.abs(arc.netPositionChange)} places`
          : `up ${arc.netPositionChange} places`
        : null;

    return buildPack(
      "incident_damage",
      input.question,
      `I cannot confirm the spin from the race notes I have right now. Timing does show ${fullDriverName(driver)} started ${start} and is now ${now}${movement ? `, ${movement}` : ""}, so the recovery picture is real; the exact cause is still open.`,
      "partial",
      JSON.stringify({ driver, raceArc: arc }),
      [driver.fullName, driver.nameAcronym],
    );
  }

  if (driver && asksBroadDriverStory(question)) {
    const arc = raceArcForDriver(input, driver);
    const sourceClue = bestDriverSourceClue(input, driver);
    const story = driverRaceContextAnswer(input, driver);
    const sourceLine = !arc?.incidentSummary && sourceClue
      ? sourceKindOf(sourceClue.item) === "race_control"
        ? raceControlDriverText(sourceClue.summary || sourceClue.text, driver)
        : driverFriendlyRaceText(sourceClue.summary, driver)
      : null;
    return buildPack(
      "incident_damage",
      input.question,
      [story, sourceLine].filter(Boolean).join(" "),
      arc || sourceClue ? "partial" : "unknown",
      JSON.stringify({ driver, raceArc: arc, sourceClue }),
      [driver.fullName, driver.nameAcronym],
    );
  }

  const sourceClue = bestDriverSourceClue(input, driver);

  if (driver && sourceClue) {
    const name = fullDriverName(driver);
    let answer: string;

    if (sourceClue.damagePart) {
      answer = `The confirmed damaged part for ${name} is ${sourceClue.damagePart} damage.`;
    } else if (sourceClue.hasPendingRadio) {
      answer = `There is a team radio clip for ${name}, but it is not transcribed yet. I will not guess the message until the transcript is ready.`;
    } else if (sourceClue.saysDamage) {
      answer = `${name} has damage to manage, but the exact damaged part is not confirmed yet.`;
    } else if (sourceClue.saysContact) {
      answer = `${name} was involved in contact.${wantsDamageDetail ? " No damaged part is confirmed yet." : ""}`;
    } else if (sourceClue.saysSpin) {
      answer = `${name} spun, which explains the lost track position.${wantsDamageDetail ? " I do not have a damage detail from that." : ""}`;
    } else if (sourceKindOf(sourceClue.item) === "race_control") {
      answer = raceControlDriverText(sourceClue.summary || sourceClue.text, driver);
    } else {
      answer = driverFriendlyRaceText(sourceClue.summary, driver);
    }

    return buildPack(
      "incident_damage",
      input.question,
      answer,
      sourceClue.damagePart || sourceClue.saysDamage || sourceClue.saysContact || sourceClue.saysSpin || sourceKindOf(sourceClue.item) === "race_control" ? "partial" : "unknown",
      JSON.stringify({ driver, sourceClue }),
      [driver.fullName, driver.nameAcronym],
    );
  }

  const incident = findBestIncidentForQuestion({
    question: input.question,
    incidents: input.incidents,
    driver,
  });

  if (incident) {
    return buildPack(
      "incident_damage",
      input.question,
      formatIncidentChatAnswer({
        question: input.question,
        incident,
        drivers: input.drivers,
      }),
      incident.status === "confirmed" || incident.status === "resolved" ? "confirmed" : "partial",
      JSON.stringify({ incident }),
      [
        ...(driver ? [driver.fullName, driver.nameAcronym] : []),
        ...incident.driverNumbers
          .map((number) => input.drivers.find((item) => item.driverNumber === number))
          .filter((item): item is LiveDriverState => Boolean(item))
          .flatMap((item) => [item.fullName, item.nameAcronym]),
      ],
    );
  }

  if (driver) {
    const relatedNote = input.sourceNotes
      .filter((note) => note.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(note, driver))
      .filter((note) => /\b(damage|contact|radio|transcript|speed|pace|telemetry|drop|lost)\b/i.test(`${note.headline} ${note.summary}`))
      .sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime())[0];

    if (relatedNote) {
      const relatedText = driverFriendlyRaceText(relatedNote.summary, driver);
      return buildPack(
        "incident_damage",
        input.question,
        wantsDamageDetail ? `${relatedText} The exact damaged part is not confirmed yet.` : relatedText,
        relatedNote.status === "unconfirmed" ? "partial" : "confirmed",
        JSON.stringify({ driver, relatedNote }),
        [driver.fullName, driver.nameAcronym],
      );
    }

    return buildPack(
      "incident_damage",
      input.question,
      `${fullDriverName(driver)} has no confirmed incident or damage detail right now. I do not have enough to name a damaged part.`,
      "unknown",
      JSON.stringify({ driver, incidents: [], sourceNotes: input.sourceNotes.filter((note) => note.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(note, driver)) }),
      [driver.fullName, driver.nameAcronym],
    );
  }

  return buildPack(
    "incident_damage",
    input.question,
    "I do not have a confirmed incident tied to that question yet.",
    "unknown",
    JSON.stringify({ incidents: input.incidents }),
  );
}

function resolveWeather(input: GroundedChatInput): ChatFactPack {
  const answer = answerWeatherQuestion({
    question: input.question,
    track: input.track,
    sourceNotes: input.sourceNotes,
  });

  return buildPack(
    "weather",
    input.question,
    answer ?? "Pitwall does not have a useful weather reading for this moment.",
    answer ? "confirmed" : "unknown",
    JSON.stringify({
      track: input.track,
      weatherNotes: input.sourceNotes.filter((note) => note.kind === "weather" || note.category === "weather"),
    }),
  );
}

function driverIncidentContext(input: GroundedChatInput, driver: LiveDriverState) {
  const clue = bestDriverSourceClue(input, driver);
  if (clue) {
    return {
      confirmed:
        clue.status === "confirmed" ||
        clue.status === "resolved" ||
        clue.sourceLabel === "Replay note" ||
        clue.hasReadyTranscript,
      summary: clue.summary,
      sourceLabel: clue.sourceLabel,
      damagePart: clue.damagePart,
      saysDamage: clue.saysDamage,
      saysContact: clue.saysContact,
      saysSpin: clue.saysSpin,
      hasPendingRadio: clue.hasPendingRadio,
      hasReadyTranscript: clue.hasReadyTranscript,
      isRaceControlResolved: clue.isRaceControlResolved,
      fact: { clue: clue.item },
    };
  }

  const incident = findBestIncidentForQuestion({
    question: input.question,
    incidents: input.incidents,
    driver,
  });
  if (incident) {
    return {
      confirmed: incident.status === "confirmed" || incident.status === "resolved",
      summary: incident.summary,
      sourceLabel: incident.source === "race_control" ? "Race control" : incident.source === "team_radio" ? "Team radio" : "Replay note",
      damagePart: null,
      saysDamage: /damage|damaged/i.test(incident.summary),
      saysContact: /contact|collision|incident/i.test(incident.summary),
      saysSpin: /spin|spun/i.test(incident.summary),
      hasPendingRadio: incident.source === "team_radio" && incident.transcriptStatus !== "ready",
      hasReadyTranscript: incident.source === "team_radio" && incident.transcriptStatus === "ready",
      isRaceControlResolved: incident.status === "resolved",
      fact: { incident },
    };
  }

  const note = input.sourceNotes
    .filter((item) => item.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(item, driver))
    .filter((item) => /\b(damage|contact|incident|spin|spun|radio|transcript|repair)\b/i.test(`${item.headline} ${item.summary}`))
    .sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime())[0];
  if (note) {
    return {
      confirmed: note.status === "confirmed" || note.status === "resolved",
      summary: note.summary || note.headline,
      sourceLabel: note.sourceLabel,
      damagePart: confirmedPartFromText(`${note.summary} ${note.transcriptText ?? ""}`),
      saysDamage: /damage|damaged|repair|puncture/i.test(`${note.summary} ${note.transcriptText ?? ""}`),
      saysContact: /contact|collision|hit|touch|touched/i.test(`${note.summary} ${note.transcriptText ?? ""}`),
      saysSpin: /spin|spun/i.test(`${note.summary} ${note.transcriptText ?? ""}`),
      hasPendingRadio: note.kind === "team_radio" && note.transcriptStatus !== "ready",
      hasReadyTranscript: note.kind === "team_radio" && note.transcriptStatus === "ready",
      isRaceControlResolved: note.status === "resolved",
      fact: { note },
    };
  }

  const arc = raceArcForDriver(input, driver);
  if (arc?.incidentSummary || arc?.hasDamageNote || arc?.hasContactNote || arc?.hasSpinNote) {
    return {
      confirmed: true,
      summary: arc.incidentSummary ?? `${fullDriverName(driver)} has an incident note in the race context.`,
      sourceLabel: "Race context",
      damagePart: null,
      saysDamage: arc.hasDamageNote,
      saysContact: arc.hasContactNote,
      saysSpin: arc.hasSpinNote,
      hasPendingRadio: false,
      hasReadyTranscript: false,
      isRaceControlResolved: false,
      fact: { raceArc: arc },
    };
  }

  return null;
}

function involvedDriversFromText(input: GroundedChatInput, text: string, driver: LiveDriverState) {
  return input.drivers
    .filter((item) => item.driverNumber !== driver.driverNumber)
    .filter((item) => textMentionsDriver(text, item))
    .slice(0, 2);
}

function pitIncidentLine(input: GroundedChatInput, driver: LiveDriverState, summary: string) {
  const name = fullDriverName(driver);
  const others = involvedDriversFromText(input, summary, driver).map(fullDriverName);
  const otherText = others.length ? ` and ${others.join(" and ")}` : "";
  const context = driverIncidentContext(input, driver);

  if (context?.damagePart) {
    return `The confirmed damaged part for ${name} is ${context.damagePart} damage.`;
  }

  if (context?.hasPendingRadio) {
    return `There is a team radio clip for ${name}, but it is not transcribed yet. I will not guess what the driver said.`;
  }

  if (context?.saysDamage || /damage/i.test(summary)) {
    return `${name} has damage to manage, but the exact damaged part is not confirmed yet.`;
  }

  if (context?.saysContact || /collision|contact|hit|touched/i.test(summary)) {
    return `${name}${otherText} were involved in contact. No damaged part is confirmed yet.`;
  }

  if (context?.saysSpin) {
    return `${name} spun, which explains the lost track position. That is not the same as confirmed car damage.`;
  }

  return `${name} has this incident context: ${summary}`;
}

function resolveDriverPitStrategy(input: GroundedChatInput, driver: LiveDriverState): ChatFactPack {
  const name = fullDriverName(driver);
  const stopCount = driver.pitStopHistory?.length ?? driver.pitStops ?? 0;
  const latestStop = latestPitStop(driver);
  const stint = currentStint(driver, input.session.currentLap);
  const incident = driverIncidentContext(input, driver);
  const projection = driver.strategyProjection;
  const position = formatPosition(driver.position);

  if (stopCount > 0) {
    const pitLine = latestStop?.lapNumber
      ? `${name} has already pitted on lap ${latestStop.lapNumber}.`
      : `${name} has already made ${stopCount} stop${stopCount === 1 ? "" : "s"}.`;
    return buildPack(
      "strategy_why",
      input.question,
      `${pitLine} ${positionAndTyreLine(driver, stint)}`,
      latestStop?.lapNumber ? "confirmed" : "partial",
      JSON.stringify({ driver, stopCount, latestStop, stint, incident, projection }),
      [driver.fullName, driver.nameAcronym],
    );
  }

  const incidentLine = incident
    ? pitIncidentLine(input, driver, incident.summary)
    : `I do not have a confirmed damage detail for ${name} right now.`;
  const stopModelLine =
    projection?.pitLossSeconds !== null && projection?.pitLossSeconds !== undefined
      ? `A stop would cost about ${projection.pitLossSeconds.toFixed(0)}s${projection.projectedRejoinPosition ? ` and likely put him around ${formatPosition(projection.projectedRejoinPosition)}` : ""}.`
      : "There is no repair-stop call or pit-loss reason strong enough to say he must pit now.";

  return buildPack(
    "strategy_why",
    input.question,
    `${incidentLine} No stop is confirmed yet; current position is ${position}. ${stopModelLine}`,
    incident ? "partial" : "unknown",
    JSON.stringify({ driver, stopCount, stint, incident, projection }),
    [driver.fullName, driver.nameAcronym],
  );
}

function resolveTerm(input: GroundedChatInput): ChatFactPack {
  const answer = answerGlossaryQuestion(input.question, {
    seasonYear: input.session.year,
    currentRaceUse: questionAsksForRaceContext(input.question) ? currentRaceUse(input) : null,
  });
  return buildPack(
    "term_explain",
    input.question,
    answer ?? "I do not have a glossary entry for that term yet.",
    answer ? "confirmed" : "unknown",
    JSON.stringify({ glossaryAnswer: answer }),
  );
}

function resolveStrategy(input: GroundedChatInput): ChatFactPack {
  const driver = resolveQuestionDriver(input);
  if (driver && isPitQuestion(normalize(input.question))) {
    return resolveDriverPitStrategy(input, driver);
  }

  if (driver && isDriverTyrePaceQuestion(normalize(input.question))) {
    const stint = currentStint(driver, input.session.currentLap);
    const tyre = tyreStatus(driver, stint);
    const gapAhead = formatGap(driver.gapToAheadSeconds, "behind the car ahead");
    const answer = [
      `${fullDriverName(driver)} is ${formatPosition(driver.position)}${tyre !== "tyre compound not confirmed" ? ` on ${tyre}` : ""}.`,
      gapAhead ? `He is ${gapAhead}.` : null,
      "A fresher or harder tyre still needs clean air, temperature, and battery to turn into lap time. If the car is stuck in traffic, the driver may have grip in hand but no easy place to use it.",
    ].filter(Boolean).join(" ");

    return buildPack(
      "strategy_why",
      input.question,
      answer,
      driver.position ? "partial" : "unknown",
      JSON.stringify({ driver, stint, strategyProjection: driver.strategyProjection }),
      [driver.fullName, driver.nameAcronym],
    );
  }

  const moment = input.moments[0] ?? null;
  const triggerSummary = moment?.triggers[0]?.summary;
  const answer = moment
    ? [moment.summary, triggerSummary].filter(Boolean).join(" ")
    : [
        "There is no obvious strategy call right now.",
        leaderLine(input) ?? null,
        "The useful check is gaps, tyre age, cooling, battery use, and whether a stop would put the car into traffic.",
      ].filter(Boolean).join(" ");

  return buildPack(
    "strategy_why",
    input.question,
    answer,
    moment ? "partial" : "unknown",
    JSON.stringify({ moment, focus: input.focus }),
    moment?.driverNumber
      ? input.drivers
          .filter((driver) => driver.driverNumber === moment.driverNumber)
          .flatMap((driver) => [driver.fullName, driver.nameAcronym])
      : [],
  );
}

function raceArcForDriver(input: GroundedChatInput, driver: LiveDriverState | null) {
  return driver ? input.driverRaceArcs?.find((item) => item.driverNumber === driver.driverNumber) ?? null : null;
}

function driverRaceContextAnswer(input: GroundedChatInput, driver: LiveDriverState) {
  const arc = raceArcForDriver(input, driver);
  const startingPosition = arc?.startingPosition ?? driver.startingPosition ?? null;
  const currentPosition = arc?.currentPosition ?? driver.position ?? null;
  const netChange =
    arc?.netPositionChange ??
    (startingPosition !== null && currentPosition !== null ? startingPosition - currentPosition : null);
  const name = fullDriverName(driver);
  const movement =
    netChange === null || netChange === 0
      ? null
      : netChange > 0
        ? `up ${netChange} place${netChange === 1 ? "" : "s"}`
        : `down ${Math.abs(netChange)} place${Math.abs(netChange) === 1 ? "" : "s"}`;
  const stopText =
    arc?.pitStops || driver.pitStops
      ? `He has made ${arc?.pitStops ?? driver.pitStops} stop${(arc?.pitStops ?? driver.pitStops ?? 0) === 1 ? "" : "s"}${arc?.latestPitLap ? `, most recently on lap ${arc.latestPitLap}` : ""}.`
      : "No pit stop is confirmed for him yet.";
  const tyreText = arc?.currentCompound ?? driver.compound ? `He is on ${formatCompound(arc?.currentCompound ?? driver.compound)}.` : "The current tyre compound is not confirmed right now.";
  const incidentText =
    arc?.incidentSummary
      ? raceControlDriverText(arc.incidentSummary, driver)
      : null;

  return [
    `${name} started ${formatPosition(startingPosition)} and is now ${formatPosition(currentPosition)}${movement ? `, ${movement}` : ""}.`,
    tyreText,
    stopText,
    incidentText,
  ].join(" ");
}

function raceSnapshotAnswer(input: GroundedChatInput) {
  const leader = leaderLine(input);
  const closest = closestBattleLine(input);
  const mover = biggestMoverLine(input);
  const source = latestUsefulSourceLine(input);
  const weather = weatherLine(input);

  return [
    leader ? `At this moment, ${leader}` : null,
    closest,
    mover,
    source ? `Latest race note: ${source}` : null,
    weather ? `Weather: ${weather}.` : null,
  ].filter(Boolean).join(" ");
}

function sourceInventoryAnswer(input: GroundedChatInput) {
  const notes = input.sourceNotes ?? [];
  const count = (predicate: (note: RaceSourceNote) => boolean) => notes.filter(predicate).length;
  const tyreCount = input.drivers.filter((driver) => Boolean(driver.compound)).length;
  const stoppedCount = input.drivers.filter((driver) => (driver.pitStopHistory?.length ?? driver.pitStops ?? 0) > 0).length;
  const weatherBits = [
    input.track?.rainfall !== null && input.track?.rainfall !== undefined ? "rainfall" : null,
    input.track?.trackTemperature !== null && input.track?.trackTemperature !== undefined ? "track temperature" : null,
  ].filter(Boolean);
  const sourceLines = [
    "I have live timing: order, gaps, position changes, lap pace, and pit-loss estimates.",
    tyreCount > 0
      ? `Tyres are confirmed for ${tyreCount} car${tyreCount === 1 ? "" : "s"} from stint data.`
      : "Tyre compound is not confirmed in this snapshot.",
    stoppedCount > 0
      ? `Pit stops are confirmed for ${stoppedCount} car${stoppedCount === 1 ? "" : "s"}.`
      : "No pit stop is confirmed in this snapshot yet.",
    weatherBits.length > 0
      ? `Weather feed includes ${weatherBits.join(" and ")}.`
      : "No useful weather sample is attached to this snapshot.",
    count((note) => note.kind === "race_control") > 0
      ? `Race control notes are active here (${count((note) => note.kind === "race_control")}).`
      : "No current race-control note is active here.",
    count((note) => note.kind === "team_radio") > 0
      ? `Radio clips/transcripts are available here (${count((note) => note.kind === "team_radio")}).`
      : "No current radio clip is active here.",
    count((note) => note.kind === "replay_annotation") > 0
      ? `Replay tags are active here (${count((note) => note.kind === "replay_annotation")}).`
      : "No demo replay tag is active here.",
    count((note) => note.kind === "telemetry") > 0
      ? `Telemetry clues are active here (${count((note) => note.kind === "telemetry")}).`
      : "No telemetry clue is active here.",
    "For exact damage parts or why a driver made a mistake, I need radio, race control, telemetry, or a replay tag. Timing alone only proves the position change.",
  ];

  return sourceLines.join(" ");
}

function resolveUnknown(input: GroundedChatInput): ChatFactPack {
  const question = normalize(input.question);
  const driver = resolveQuestionDriver(input);
  const termAnswer = answerGlossaryQuestion(input.question, {
    seasonYear: input.session.year,
    currentRaceUse: currentRaceUse(input),
  });

  if (termAnswer) {
    return buildPack(
      "term_explain",
      input.question,
      termAnswer,
      "confirmed",
      JSON.stringify({ glossaryAnswer: termAnswer, raceUse: currentRaceUse(input) }),
    );
  }

  if (/\b(source|sources|data|feed|openf1|api|know|available|ingest|radio|race control|telemetry|weather)\b/.test(question) && /\b(what|which|have|has|using|used|available|source|data|feed)\b/.test(question)) {
    return buildPack(
      "unknown_general",
      input.question,
      sourceInventoryAnswer(input),
      "confirmed",
      JSON.stringify({
        sourceNotes: input.sourceNotes,
        tyreCount: input.drivers.filter((item) => Boolean(item.compound)).length,
        stoppedCount: input.drivers.filter((item) => (item.pitStopHistory?.length ?? item.pitStops ?? 0) > 0).length,
        weather: input.track,
      }),
    );
  }

  if (/\b(fia|steward|document|decision|summons|verdict|race control|no further action)\b/.test(question)) {
    const note = input.sourceNotes
      .filter((item) => item.kind === "fia_document" || item.kind === "race_control" || item.category === "fia_document" || item.category === "race_control")
      .filter((item) => !driver || item.driverNumbers.length === 0 || item.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(item, driver))
      .sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime())[0];

    if (note) {
      return buildPack(
        "unknown_general",
        input.question,
        `${friendlyRaceText(note.headline)}. ${note.summary === note.headline ? "" : friendlyRaceText(note.summary)}`.trim(),
        note.status === "unconfirmed" ? "partial" : "confirmed",
        JSON.stringify({ note }),
        driver ? [driver.fullName, driver.nameAcronym] : [],
      );
    }

    return buildPack(
      "unknown_general",
      input.question,
      "I do not have an official decision for that question yet.",
      "unknown",
      JSON.stringify({ sourceNotes: input.sourceNotes }),
    );
  }

  if (/\b(telemetry|speed|speed trap|brake|braking|throttle|rpm|gear|deployment|battery)\b/.test(question)) {
    const telemetryNote = input.sourceNotes
      .filter((item) => item.kind === "telemetry" || item.category === "telemetry")
      .filter((item) => !driver || item.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(item, driver))
      .sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime())[0];

    if (telemetryNote) {
      return buildPack(
        "unknown_general",
        input.question,
        `${friendlyRaceText(telemetryNote.summary)} I would not turn that into a damage claim unless radio, race control, or a repeated pace pattern backs it up.`,
        "partial",
        JSON.stringify({ telemetryNote }),
        driver ? [driver.fullName, driver.nameAcronym] : [],
      );
    }

    return buildPack(
      "unknown_general",
      input.question,
      "I do not have full brake, throttle, steering, or gear traces for that exact question. I can still explain the engineering idea, but I should not claim a driver input or damaged part from timing alone.",
      "partial",
      JSON.stringify({ availableSources: ["lap speeds", "sector/lap pace", "positions", "intervals", "weather", "race control"] }),
    );
  }

  if (/\b(engine|power unit|pu|horsepower|aston martin|mercedes engine|honda engine)\b/.test(question)) {
    return buildPack(
      "unknown_general",
      input.question,
      "I do not have live engine-mode or horsepower data. The safe way to judge it here is indirect: straight-line pace, gaps, tyre age, traffic, weather, race-control notes, and radio/transcript clues when they exist.",
      "partial",
      JSON.stringify({ availableSources: ["positions", "intervals", "tyres", "pit stops", "weather", "race control", "radio", "telemetry notes", "replay annotations"] }),
    );
  }

  if (driver) {
    const relevantDriverNotes = input.sourceNotes.filter((note) =>
      note.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(note, driver)
    );
    const noteLine = relevantDriverNotes.length > 0 ? latestUsefulSourceLine(input, driver) : null;
    return buildPack(
      "unknown_general",
      input.question,
      [driverRaceContextAnswer(input, driver), noteLine ? `Latest clue: ${noteLine}` : null].filter(Boolean).join(" "),
      input.driverRaceArcs?.some((arc) => arc.driverNumber === driver.driverNumber) ? "partial" : "unknown",
      JSON.stringify({
        driver,
        raceArc: raceArcForDriver(input, driver),
        sourceNotes: input.sourceNotes.filter((note) => note.driverNumbers.includes(driver.driverNumber) || sourceNoteMentionsDriver(note, driver)),
        incidents: input.incidents.filter((incident) => incident.driverNumbers.includes(driver.driverNumber) || incidentMentionsDriver(incident, driver)),
      }),
      [driver.fullName, driver.nameAcronym],
    );
  }

  return buildPack(
    "unknown_general",
      input.question,
      raceSnapshotAnswer(input) || "I have the live timing feed, but there is no useful race note attached to that question yet.",
    "partial",
    JSON.stringify({
      session: input.session,
      leader: leaderLine(input),
      closestBattle: closestBattleLine(input),
      biggestMover: biggestMoverLine(input),
      latestSource: latestUsefulSourceLine(input),
      weather: weatherLine(input),
      availableSources: ["positions", "intervals", "tyres", "pit stops", "weather", "race control", "radio", "replay annotations", "driver race arcs"],
    }),
  );
}

function buildPack(
  intent: LiveChatIntent,
  question: string,
  draftAnswer: string,
  confidence: LiveChatAnswer["confidence"],
  factText: string,
  driverNames: string[] = [],
): ChatFactPack {
  return {
    intent,
    question,
    draftAnswer,
    confidence,
    factText: `${factText} ${draftAnswer}`,
    driverNames,
  };
}

function resolveFactPack(input: GroundedChatInput, intent: LiveChatIntent): ChatFactPack {
  const driver = resolveQuestionDriver(input);

  if (intent === "starting_position") return resolveStartingPosition(input, driver);
  if (intent === "starting_grid_overview") return resolveStartingGridOverview(input);
  if (intent === "tyre_overview") return resolveTyreOverview(input);
  if (intent === "pit_overview") return resolvePitOverview(input);
  if (intent === "pit_status") return resolvePitStatus(input, driver);
  if (intent === "race_result") return resolveRaceResult(input);
  if (intent === "driver_position") return resolveDriverPosition(input, driver);
  if (intent === "driver_movement") return resolveMovement(input);
  if (intent === "incident_damage") return resolveIncidentDamage(input);
  if (intent === "weather") return resolveWeather(input);
  if (intent === "term_explain") return resolveTerm(input);
  if (intent === "strategy_why") return resolveStrategy(input);
  return resolveUnknown(input);
}

function withRaceContext(input: GroundedChatInput, factPack: ChatFactPack): ChatFactPack {
  const driver = resolveQuestionDriver(input);
  const context = raceContextFactPack(input, driver);
  return {
    ...factPack,
    factText: `${factPack.factText} raceContext=${JSON.stringify(context)}`,
  };
}

const bannedChatPhrases = [
  /under the 2026 rules/i,
  /for (?:this|a) 2026 race read/i,
  /engineering layer/i,
  /temperature and energy machine/i,
  /that matters/i,
  /key read/i,
  /strategy effect is simple/i,
  /source confidence/i,
  /the useful bit is/i,
  /the simple read is/i,
  /the race question is/i,
  /race control says/i,
  /replay note says/i,
  /team radio says/i,
  /\bsource says/i,
  /\bthe feed says/i,
  /best source note/i,
  /confirmed by/i,
];

export function validatePolishDoesNotAddFacts(input: {
  polished: string;
  factPack: ChatFactPack;
  knownDrivers?: ChatDriver[];
}) {
  if (bannedChatPhrases.some((phrase) => phrase.test(input.polished))) {
    return false;
  }

  const factText = normalize(input.factPack.factText);
  const polished = normalize(input.polished);
  const allowedDriverTokens = new Set(input.factPack.driverNames.map(normalize).filter(Boolean));

  for (const driver of input.knownDrivers ?? []) {
    const fullName = normalize(driver.fullName);
    const acronym = normalize(driver.nameAcronym);
    const mentioned = polished.includes(fullName) || polished.split(/\s+/).includes(acronym);
    const allowed = allowedDriverTokens.has(fullName) || allowedDriverTokens.has(acronym) || factText.includes(fullName) || factText.includes(acronym);
    if (mentioned && !allowed) {
      return false;
    }
  }

  const unsupportedLap = input.polished.match(/\blap\s+(\d+)\b/i)?.[0];
  if (unsupportedLap && !input.factPack.factText.toLowerCase().includes(unsupportedLap.toLowerCase())) {
    return false;
  }

  for (const position of input.polished.match(/\bP\d+\b/gi) ?? []) {
    if (!input.factPack.factText.toLowerCase().includes(position.toLowerCase())) {
      return false;
    }
  }

  const unsupportedStop = /\b(pitted|pit stop|stopped)\b/i.test(input.polished) && !/\b(pitted|pit stop|stopped|pitStops|pitStopHistory|stop)\b/i.test(input.factPack.factText);
  if (unsupportedStop) {
    return false;
  }

  const guardedTerms = [
    "2026",
    "active aero",
    "boost",
    "ers",
    "energy",
    "energy deployment",
    "radio",
    "transcript",
    "penalty",
    "race control",
    "weather",
    "rain",
    "track temperature",
    "telemetry",
    "engine",
    "power unit",
  ];
  for (const term of guardedTerms) {
    if (polished.includes(term) && !factText.includes(term)) {
      return false;
    }
  }

  return true;
}

function shouldTryGeminiPolish(factPack: ChatFactPack) {
  if (factPack.intent === "pit_status" || factPack.intent === "driver_position" || factPack.intent === "starting_position") return false;
  if (factPack.intent === "term_explain") return false;
  if (factPack.confidence === "unknown") return true;
  return factPack.intent === "unknown_general" ||
    factPack.intent === "driver_movement" ||
    factPack.intent === "incident_damage" ||
    factPack.intent === "strategy_why";
}

export async function answerGroundedLiveQuestion(input: GroundedChatInput): Promise<LiveChatAnswer> {
  const intent = classifyQuestion(input.question, input.drivers);
  const factPack = withRaceContext(input, resolveFactPack(input, intent));

  if (!shouldTryGeminiPolish(factPack)) {
    return {
      answer: factPack.draftAnswer,
      intent: factPack.intent,
      confidence: factPack.confidence,
      source: "deterministic",
    };
  }

  const polished = await rewriteChatAnswerWithGemini({
    question: input.question,
    draftAnswer: factPack.draftAnswer,
    factText: factPack.factText,
    intent: factPack.intent,
    confidence: factPack.confidence,
  });

  if (
    polished &&
    validatePolishDoesNotAddFacts({
      polished,
      factPack,
      knownDrivers: input.drivers,
    })
  ) {
    return {
      answer: polished,
      intent: factPack.intent,
      confidence: factPack.confidence,
      source: "gemini-polished",
    };
  }

  return {
    answer: factPack.draftAnswer,
    intent: factPack.intent,
    confidence: factPack.confidence,
    source: "deterministic",
  };
}
