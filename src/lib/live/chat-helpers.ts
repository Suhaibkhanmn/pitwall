import type { IncidentEvent, LiveTrackState, RaceSourceNote } from "@/lib/types";

export interface ChatDriver {
  driverNumber: number;
  fullName: string;
  nameAcronym: string;
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function driverTokens(driver: ChatDriver) {
  return new Set(
    [
      driver.nameAcronym,
      driver.fullName,
      ...driver.fullName.split(/\s+/),
    ]
      .map(normalize)
      .filter(Boolean),
  );
}

function displayName(driver: ChatDriver | null | undefined) {
  if (!driver) return null;
  return humanDriverName(driver.fullName || driver.nameAcronym.toUpperCase());
}

function humanDriverName(value: string) {
  return value
    .split(/\s+/)
    .map((part) => (/^[A-Z]{2,}$/.test(part) ? `${part[0]}${part.slice(1).toLowerCase()}` : part))
    .join(" ");
}

function friendlySummary(value: string) {
  return value
    .replace(/\bTiming confirms the position loss, but this feed does not confirm the cause\.?/gi, "The position loss is clear, but the reason is not confirmed yet.")
    .replace(/\bthis feed does not confirm the cause\b/gi, "the cause is not confirmed")
    .replace(/\bthe current feed\b/gi, "the current data")
    .replace(/\bthis feed\b/gi, "the current data")
    .replace(/\s+/g, " ")
    .trim();
}

function latestWeatherNote(notes: RaceSourceNote[] | undefined) {
  return (notes ?? [])
    .filter((note) => note.kind === "weather" || note.category === "weather")
    .slice()
    .sort((left, right) => new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime())[0] ?? null;
}

function formatTrackTemperature(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  return `${Math.round(value)} C`;
}

export function answerWeatherQuestion(input: {
  question: string;
  track?: LiveTrackState | null;
  sourceNotes?: RaceSourceNote[];
}) {
  const question = normalize(input.question);
  if (!/(rain|weather|wet|dry|track temp|track temperature|temperature|hot|cold|wind|forecast)/.test(question)) {
    return null;
  }

  const weatherNote = latestWeatherNote(input.sourceNotes);
  const rainfall = input.track?.rainfall;
  const trackTemperature = formatTrackTemperature(input.track?.trackTemperature);
  const asksFuture = /(gonna|going to|will|forecast|later|soon|next)/.test(question);
  const hasRainfall = rainfall !== null && rainfall !== undefined && Number.isFinite(rainfall);
  const isRaining = hasRainfall && rainfall > 0;

  if (/rain|wet|dry|forecast/.test(question)) {
    const currentRain =
      hasRainfall
        ? isRaining
          ? "Rain is showing right now."
          : "No rain is showing right now."
        : weatherNote && /rain|wet|dry/i.test(`${weatherNote.headline} ${weatherNote.summary}`)
          ? weatherNote.summary
          : "Pitwall does not have a live rain reading for this replay moment.";
    const forecastLine = asksFuture
      ? "I do not have a forward forecast here, so I will not predict rain before the weather data changes."
      : null;
    const tempLine = trackTemperature
      ? `Track temperature is ${trackTemperature}; right now the tyre issue is heat, not rain.`
      : weatherNote?.summary ?? null;

    return [currentRain, forecastLine, tempLine].filter(Boolean).join(" ");
  }

  if (/track temp|track temperature|temperature|hot|cold/.test(question)) {
    if (trackTemperature) {
      return `Track temperature is ${trackTemperature}. A hotter track makes sliding behind another car more costly because the tyre surface overheats faster.`;
    }

    if (weatherNote) {
      return weatherNote.summary;
    }

    return "Pitwall does not have a confirmed track-temperature reading for this moment.";
  }

  if (weatherNote) {
    return weatherNote.summary;
  }

  return "Pitwall does not have a useful weather change right now.";
}

export function findDriverInQuestion<TDriver extends ChatDriver>(question: string, drivers: TDriver[]) {
  const normalizedQuestion = normalize(question);
  const tokens = normalizedQuestion.split(/\s+/).filter((token) => token.length >= 2);
  const scored = drivers
    .map((driver) => {
      const acronym = driver.nameAcronym.toLowerCase();
      const fullName = normalize(driver.fullName);
      const nameParts = fullName.split(/\s+/).filter((part) => part.length >= 3);
      let score = 0;

      if (tokens.includes(acronym)) score += 100;
      if (normalizedQuestion.includes(fullName)) score += 95;
      for (const part of nameParts) {
        if (tokens.includes(part)) score += 35;
      }

      return { driver, score };
    })
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score);

  if (scored[0]) return scored[0].driver;

  return (
    drivers.find((driver) => driverTokens(driver).has(normalizedQuestion)) ??
    drivers.find((driver) => {
      const tokensForDriver = driverTokens(driver);
      return tokens.some((token) => token.length >= 3 && tokensForDriver.has(token));
    }) ??
    null
  );
}

function statusLabel(status: IncidentEvent["status"]) {
  if (status === "confirmed" || status === "resolved") return "confirmed";
  if (status === "probable") return "probable";
  return "not confirmed yet";
}

function sourcePriority(source: IncidentEvent["source"]) {
  if (source === "team_radio") return 6;
  if (source === "fia_document") return 5;
  if (source === "race_control") return 4;
  if (source === "replay_annotation") return 3;
  if (source === "telemetry") return 2;
  return 1;
}

function asksDamageDetails(question: string) {
  return (
    /(what|which|kind|type)\s+(damage|part)/.test(question) ||
    /(damage|damaged)\s+(did|was|is|got|get|part|kind|type)/.test(question) ||
    /(front wing|rear wing|floor|sidepod|bodywork|diffuser|suspension|puncture|aero)/.test(question)
  );
}

function confirmedDamagePart(summary: string) {
  const normalized = normalize(summary);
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

function noteText(note: RaceSourceNote) {
  return `${note.headline} ${note.summary}`.trim();
}

export function textMentionsDriver(text: string, driver: ChatDriver) {
  const normalizedText = normalize(text);
  const acronym = normalize(driver.nameAcronym);
  const fullName = normalize(driver.fullName);
  const nameParts = fullName.split(/\s+/).filter((part) => part.length >= 3);

  if (acronym && new RegExp(`\\b${acronym}\\b`).test(normalizedText)) return true;
  if (fullName && normalizedText.includes(fullName)) return true;
  if (nameParts.some((part) => new RegExp(`\\b${part}\\b`).test(normalizedText))) return true;

  const escapedAcronym = driver.nameAcronym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const carNumber = String(driver.driverNumber);
  return (
    new RegExp(`\\b${carNumber}\\s*\\(\\s*${escapedAcronym}\\s*\\)`, "i").test(text) ||
    new RegExp(`\\bCARS?\\s+[^\\n.;:]*\\b${carNumber}\\b`, "i").test(text)
  );
}

function asksDriverMovement(question: string) {
  const asksWhyOrHow = /\b(how|why|what happened|explain)\b/.test(question);
  const movementWords = /\b(place|places|position|positions|gain|gained|up|lose|lost|loss|drop|dropped|down|recover|recovered|started|from p\d+|to p\d+)\b/.test(question);
  return asksWhyOrHow && movementWords;
}

function movementNotePriority(question: string, note: RaceSourceNote) {
  const text = normalize(noteText(note));
  let score = 0;
  if (note.kind === "timing") score += 18;
  if (note.kind === "replay_annotation") score += 14;
  if (note.kind === "team_radio") score += note.transcriptStatus === "ready" ? 16 : 9;
  if (note.kind === "race_control") score += 8;
  if (/\b(gained|lost|up from|dropped from|places|position)\b/.test(text)) score += 18;
  if (/\b(spin|spun|contact|damage|traffic|recovery|recover)\b/.test(text)) score += 10;

  const requestedNumber = question.match(/\b(\d+)\s*(?:place|places|position|positions)?\b/)?.[1];
  if (requestedNumber && text.includes(requestedNumber)) score += 12;

  return score;
}

function requestedPlaceCount(question: string) {
  const match = question.match(/\b(\d+)\s*(?:place|places|position|positions)?\b/);
  return match ? Number(match[1]) : null;
}

function driverMovementFromTiming(driver: ChatDriver, question: string) {
  const timedDriver = driver as ChatDriver & {
    position?: number | null;
    startingPosition?: number | null;
    gapToLeaderSeconds?: number | null;
    gapToAheadSeconds?: number | null;
  };
  const position = timedDriver.position ?? null;
  const startingPosition = timedDriver.startingPosition ?? null;
  if (!position) return null;

  const currentPosition = `P${position}`;
  const leaderGap =
    timedDriver.gapToLeaderSeconds !== null &&
    timedDriver.gapToLeaderSeconds !== undefined &&
    timedDriver.gapToLeaderSeconds > 0
      ? `, +${timedDriver.gapToLeaderSeconds.toFixed(1)}s from the lead`
      : "";
  const aheadGap =
    timedDriver.gapToAheadSeconds !== null &&
    timedDriver.gapToAheadSeconds !== undefined &&
    timedDriver.gapToAheadSeconds > 0
      ? ` and ${timedDriver.gapToAheadSeconds.toFixed(1)}s behind the car ahead`
      : "";

  if (!startingPosition) {
    return `${displayName(driver)} is currently ${currentPosition}${leaderGap}${aheadGap}.`;
  }

  const delta = startingPosition - position;
  if (delta === 0) {
    const requested = requestedPlaceCount(question);
    if (requested) {
      return `I cannot confirm a ${requested}-place move for ${displayName(driver)} right now. Current timing has ${displayName(driver)} ${currentPosition}${leaderGap}${aheadGap}.`;
    }
    return `Current timing has ${displayName(driver)} ${currentPosition}${leaderGap}${aheadGap}, with no confirmed position change from the first available timing sample.`;
  }

  const direction = delta > 0 ? "up" : "down";
  const places = Math.abs(delta);
  return `${displayName(driver)} is ${direction} ${places} place${places === 1 ? "" : "s"}, from P${startingPosition} to ${currentPosition}${leaderGap}${aheadGap}.`;
}

export function answerDriverMovementQuestion<TDriver extends ChatDriver>(input: {
  question: string;
  drivers: TDriver[];
  sourceNotes?: RaceSourceNote[];
  incidents?: IncidentEvent[];
}) {
  const question = normalize(input.question);
  if (!asksDriverMovement(question)) return null;

  const driver = findDriverInQuestion(input.question, input.drivers);
  if (!driver) return null;

  const relatedNotes = (input.sourceNotes ?? [])
    .filter((note) => note.driverNumbers.includes(driver.driverNumber) || textMentionsDriver(noteText(note), driver))
    .filter((note) => {
      const text = normalize(noteText(note));
      return /\b(gained|lost|up from|dropped from|places|position|spin|spun|contact|damage|traffic|recovery|recover)\b/.test(text);
    })
    .sort((left, right) => movementNotePriority(question, right) - movementNotePriority(question, left));
  const movementNote = relatedNotes.find((note) => /\b(gained|lost|up from|dropped from|places|position)\b/.test(normalize(noteText(note)))) ?? relatedNotes[0] ?? null;
  const causeNote = relatedNotes.find((note) => /\b(spin|spun|contact|damage|traffic|recovery|recover)\b/.test(normalize(noteText(note)))) ?? null;
  const incident = findBestIncidentForQuestion({
    question: input.question,
    incidents: input.incidents ?? [],
    driver,
  });

  if (movementNote) {
    const timingLine = friendlySummary(movementNote.summary);
    const causeLine =
      causeNote && causeNote.id !== movementNote.id
        ? `The best clue so far is: ${friendlySummary(causeNote.summary)}`
        : incident
          ? `The best clue so far is: ${friendlySummary(incident.summary)}`
          : "I do not have enough to say why yet.";
    return `${timingLine} ${causeLine}`;
  }

  if (incident) {
    return `${displayName(driver)}'s movement is tied to this incident: ${friendlySummary(incident.summary)}`;
  }

  const timingSummary = driverMovementFromTiming(driver, question);
  if (timingSummary && /no confirmed position change|cannot confirm/i.test(timingSummary)) {
    return `${timingSummary} I do not have enough to explain a loss yet.`;
  }

  return `${timingSummary ?? `${displayName(driver)} has a position change in the timing picture.`} The position change is clear, but the reason is not confirmed yet.`;
}

export function findBestIncidentForQuestion<TIncident extends IncidentEvent>(input: {
  question: string;
  incidents: TIncident[];
  driver?: ChatDriver | null;
}) {
  const question = normalize(input.question);
  const damageQuestion = asksDamageDetails(question);
  const candidates = input.incidents.filter((incident) =>
    input.driver
      ? incident.driverNumbers.includes(input.driver.driverNumber) ||
        textMentionsDriver(`${incident.headline} ${incident.summary} ${incident.cause ?? ""}`, input.driver)
      : true,
  );

  return (
    candidates
      .slice()
      .sort((left, right) => {
        const damageMatch =
          Number(damageQuestion && /damage|contact|front wing|rear wing|floor|sidepod|bodywork|aero/i.test(right.summary)) -
          Number(damageQuestion && /damage|contact|front wing|rear wing|floor|sidepod|bodywork|aero/i.test(left.summary));
        if (damageMatch !== 0) return damageMatch;

        const source = sourcePriority(right.source) - sourcePriority(left.source);
        if (source !== 0) return source;

        const confidence = right.confidence - left.confidence;
        if (confidence !== 0) return confidence;

        return new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime();
      })[0] ?? null
  );
}

export function formatIncidentChatAnswer(input: {
  question: string;
  incident: IncidentEvent;
  drivers: ChatDriver[];
}) {
  const question = normalize(input.question);
  const status = statusLabel(input.incident.status);
  const names = input.incident.driverNumbers
    .map((driverNumber) => displayName(input.drivers.find((driver) => driver.driverNumber === driverNumber)))
    .filter(Boolean)
    .join(" and ");
  const involved = names ? ` Involved: ${names}.` : "";
  const asksDamagePart = asksDamageDetails(question);
  const part = confirmedDamagePart(`${input.incident.summary} ${input.incident.cause ?? ""} ${input.incident.transcriptText ?? ""}`);
  const summary = friendlySummary(input.incident.summary)
    .replace(/\bRace control has opened the review flow; this is not a penalty unless a later decision confirms it\.?/gi, "No penalty has been confirmed yet.")
    .replace(/\bThe source only says:\s*/gi, "")
    .trim();

  if (input.incident.kind === "radio" && input.incident.transcriptStatus === "ready" && input.incident.transcriptText) {
    return `The radio message is: "${input.incident.transcriptText}"${involved}`;
  }

  if (input.incident.kind === "radio" && /clip is available|recording/i.test(input.incident.summary)) {
    return `There is a team radio clip for this moment, but it is not transcribed yet. I will not guess what was said until the transcript is ready.${involved}`;
  }

  if (asksDamagePart && part) {
    return `The confirmed damaged part is ${part}.${involved}`;
  }

  if (asksDamagePart && /damage|contact|aero|bodywork/i.test(input.incident.summary)) {
    return `The exact damaged part is not confirmed yet. ${summary}${involved}`;
  }

  if (status === "not confirmed yet") {
    return `${summary} No penalty has been confirmed yet.${involved}`;
  }

  return `${summary}${involved}`;
}
