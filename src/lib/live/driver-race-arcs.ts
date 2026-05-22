import type {
  DriverRaceArc,
  DriverRaceArcPhase,
  IncidentEvent,
  IncidentKind,
  LiveDriverState,
  LiveSessionState,
  RaceSourceNote,
} from "@/lib/types";

function titleName(value: string) {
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

function noteText(note: RaceSourceNote | IncidentEvent) {
  return [
    note.headline,
    note.summary,
    "cause" in note ? note.cause : null,
    "transcriptText" in note ? note.transcriptText : null,
  ]
    .filter((value): value is string => Boolean(value))
    .join(" ")
    .toLowerCase();
}

function normalize(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function textMentionsDriver(text: string, driver: LiveDriverState) {
  const normalizedText = normalize(text);
  const acronym = normalize(driver.nameAcronym);
  const fullName = normalize(driver.fullName);
  const parts = fullName.split(/\s+/).filter((part) => part.length >= 3);

  if (acronym && new RegExp(`\\b${acronym}\\b`).test(normalizedText)) return true;
  if (fullName && normalizedText.includes(fullName)) return true;
  if (parts.some((part) => new RegExp(`\\b${part}\\b`).test(normalizedText))) return true;

  const escapedAcronym = driver.nameAcronym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${driver.driverNumber}\\s*\\(\\s*${escapedAcronym}\\s*\\)`, "i").test(text);
}

function itemMentionsDriver(item: RaceSourceNote | IncidentEvent, driver: LiveDriverState) {
  return item.driverNumbers.includes(driver.driverNumber) || textMentionsDriver(noteText(item), driver);
}

function hasLapHappened(lapNumber: number | null, currentLap: number | null) {
  if (lapNumber === null || currentLap === null) return true;
  return lapNumber <= currentLap;
}

function latestLap(values: Array<number | null | undefined>) {
  return values
    .filter((value): value is number => typeof value === "number")
    .sort((left, right) => right - left)[0] ?? null;
}

function uniqueKinds(items: IncidentKind[]) {
  return Array.from(new Set(items));
}

function inferredKindsFromNote(note: RaceSourceNote): IncidentKind[] {
  const text = noteText(note);
  const kinds: IncidentKind[] = [];
  if (text.includes("spin") || text.includes("spun")) kinds.push("spin");
  if (text.includes("contact") || text.includes("collision") || text.includes("collide")) kinds.push("contact");
  if (text.includes("damage") || text.includes("aero") || text.includes("bodywork") || text.includes("front wing") || text.includes("floor")) {
    kinds.push("damage");
  }
  if (text.includes("penalty")) kinds.push("penalty");
  if (text.includes("investigation") || text.includes("noted")) kinds.push("investigation");
  if (text.includes("no further action")) kinds.push("no_further_action");
  if (note.kind === "weather" || note.category === "weather") kinds.push("weather");
  if (note.kind === "team_radio" || note.category === "radio") kinds.push("radio");
  if (note.kind === "timing" && text.includes("gain")) kinds.push("position_gain");
  if (note.kind === "timing" && text.includes("lost")) kinds.push("position_loss");
  return kinds;
}

function latestMeaningfulSummary(notes: RaceSourceNote[], incidents: IncidentEvent[]) {
  const combined = [
    ...notes.map((note) => ({ lapNumber: note.lapNumber, text: note.summary || note.headline })),
    ...incidents.map((incident) => ({ lapNumber: incident.lapNumber, text: incident.summary || incident.headline })),
  ]
    .filter((item) => item.text.trim().length > 0)
    .sort((left, right) => (right.lapNumber ?? -1) - (left.lapNumber ?? -1));

  return combined[0]?.text ?? null;
}

function lapOfKind(kind: IncidentKind, notes: RaceSourceNote[], incidents: IncidentEvent[]) {
  const noteLaps = notes
    .filter((note) => inferredKindsFromNote(note).includes(kind))
    .map((note) => note.lapNumber);
  const incidentLaps = incidents
    .filter((incident) => incident.kind === kind || inferredKindsFromNote({
      id: incident.id,
      kind: "replay_annotation",
      category: "incident",
      status: incident.status,
      lapNumber: incident.lapNumber,
      timestamp: incident.timestamp,
      driverNumbers: incident.driverNumbers,
      headline: incident.headline,
      summary: incident.summary,
      confidence: incident.confidence,
      sourceLabel: incident.source,
      transcriptStatus: incident.transcriptStatus,
      transcriptText: incident.transcriptText,
      recordingUrl: incident.recordingUrl,
    }).includes(kind))
    .map((incident) => incident.lapNumber);

  return latestLap([...noteLaps, ...incidentLaps]);
}

function phaseForArc(input: {
  currentPosition: number | null;
  netPositionChange: number | null;
  latestPitLap: number | null;
  currentLap: number | null;
  hasSpinNote: boolean;
  hasContactNote: boolean;
  hasDamageNote: boolean;
}): DriverRaceArcPhase {
  if (input.hasDamageNote) return "damaged";
  if ((input.hasSpinNote || input.hasContactNote) && input.latestPitLap !== null) return "post_stop_recovery";
  if (input.hasSpinNote || input.hasContactNote) return "recovery";
  if (input.netPositionChange !== null && input.netPositionChange <= -2) return "falling_back";
  if (
    input.latestPitLap !== null &&
    input.currentLap !== null &&
    input.currentLap - input.latestPitLap <= 8
  ) {
    return "post_stop_recovery";
  }
  if (input.currentPosition === 1) return "leading";
  if (input.currentPosition !== null && input.currentPosition <= 6) return "front_fight";
  return "quiet";
}

function arcContext(input: {
  name: string;
  code: string;
  phase: DriverRaceArcPhase;
  spinLap: number | null;
  contactLap: number | null;
  damageLap: number | null;
  latestPitLap: number | null;
  compound: string | null;
  netPositionChange: number | null;
  currentPosition: number | null;
}) {
  const name = `${input.name} (${input.code})`;
  const tyre = input.compound ? ` on ${input.compound.toLowerCase()} tyres` : "";

  if (input.hasOwnProperty("phase") && input.phase === "damaged") {
    return {
      headlineContext: `${name} is managing earlier contact`,
      shortContext: input.damageLap
        ? `${name} has a damage note from lap ${input.damageLap}.`
        : `${name} has contact or damage to manage.`,
      unresolvedQuestion: "whether the pace loss is real",
    };
  }

  if (input.phase === "post_stop_recovery" && input.spinLap !== null) {
    return {
      headlineContext: `${name} is recovering after the lap-${input.spinLap} spin`,
      shortContext: `${name} spun on lap ${input.spinLap}${input.latestPitLap ? `, stopped on lap ${input.latestPitLap}` : ""}, and is now trying to clear traffic${tyre}.`,
      unresolvedQuestion: "how quickly they clear traffic",
    };
  }

  if (input.phase === "recovery" && input.spinLap !== null) {
    return {
      headlineContext: `${name} is recovering from the lap-${input.spinLap} spin`,
      shortContext: `${name} spun on lap ${input.spinLap} and is trying to get back through traffic.`,
      unresolvedQuestion: "how much time they lose behind slower cars",
    };
  }

  if ((input.phase === "post_stop_recovery" || input.phase === "recovery") && input.contactLap !== null) {
    return {
      headlineContext: `${name} is recovering after lap-${input.contactLap} contact`,
      shortContext: `${name} had contact on lap ${input.contactLap}${input.latestPitLap ? `, then stopped on lap ${input.latestPitLap}` : ""}.`,
      unresolvedQuestion: "whether the car has the pace to recover",
    };
  }

  if (input.phase === "post_stop_recovery" && input.latestPitLap !== null) {
    return {
      headlineContext: `${name} is working through traffic after the stop`,
      shortContext: `${name} stopped on lap ${input.latestPitLap} and is now P${input.currentPosition ?? "?"}${tyre}.`,
      unresolvedQuestion: "whether the newer tyres clear traffic quickly",
    };
  }

  if (input.netPositionChange !== null && input.netPositionChange > 0) {
    return {
      headlineContext: `${name} is up ${input.netPositionChange} place${input.netPositionChange === 1 ? "" : "s"} from the start`,
      shortContext: `${name} has gained ${input.netPositionChange} place${input.netPositionChange === 1 ? "" : "s"} from the grid.`,
      unresolvedQuestion: "whether they can hold the gain",
    };
  }

  if (input.netPositionChange !== null && input.netPositionChange < 0) {
    const lost = Math.abs(input.netPositionChange);
    return {
      headlineContext: `${name} is down ${lost} place${lost === 1 ? "" : "s"} from the start`,
      shortContext: `${name} has lost ${lost} place${lost === 1 ? "" : "s"} from the grid.`,
      unresolvedQuestion: "whether they can recover without losing more tyre life",
    };
  }

  if (input.phase === "leading") {
    return {
      headlineContext: `${name} leads`,
      shortContext: `${name} leads the race.`,
      unresolvedQuestion: "whether they can open a safer gap",
    };
  }

  return {
    headlineContext: `${name} is running P${input.currentPosition ?? "?"}`,
    shortContext: `${name} is running P${input.currentPosition ?? "?"}.`,
    unresolvedQuestion: null,
  };
}

export function buildDriverRaceArcs(input: {
  session: LiveSessionState;
  drivers: LiveDriverState[];
  incidents?: IncidentEvent[];
  sourceNotes?: RaceSourceNote[];
}): DriverRaceArc[] {
  const currentLap = input.session.currentLap;

  return input.drivers.map((driver) => {
    const relatedIncidents = (input.incidents ?? []).filter(
      (incident) => itemMentionsDriver(incident, driver) && hasLapHappened(incident.lapNumber, currentLap),
    );
    const relatedNotes = (input.sourceNotes ?? []).filter(
      (note) => itemMentionsDriver(note, driver) && hasLapHappened(note.lapNumber, currentLap),
    );
    const incidentKinds = uniqueKinds([
      ...relatedIncidents.map((incident) => incident.kind),
      ...relatedNotes.flatMap(inferredKindsFromNote),
    ]);
    const hasSpinNote = incidentKinds.includes("spin");
    const hasContactNote = incidentKinds.includes("contact");
    const hasDamageNote = incidentKinds.includes("damage");
    const latestPitLap = latestLap(driver.pitStopHistory?.map((pit) => pit.lapNumber) ?? []);
    const startingPosition = driver.startingPosition ?? null;
    const currentPosition = driver.position ?? null;
    const netPositionChange =
      startingPosition !== null && currentPosition !== null ? startingPosition - currentPosition : null;
    const phase = phaseForArc({
      currentPosition,
      netPositionChange,
      latestPitLap,
      currentLap,
      hasSpinNote,
      hasContactNote,
      hasDamageNote,
    });
    const spinLap = lapOfKind("spin", relatedNotes, relatedIncidents);
    const contactLap = lapOfKind("contact", relatedNotes, relatedIncidents);
    const damageLap = lapOfKind("damage", relatedNotes, relatedIncidents);
    const context = arcContext({
      name: titleName(driver.fullName || driver.nameAcronym),
      code: driver.nameAcronym.toUpperCase(),
      phase,
      spinLap,
      contactLap,
      damageLap,
      latestPitLap,
      compound: driver.compound,
      netPositionChange,
      currentPosition,
    });

    return {
      driverNumber: driver.driverNumber,
      driverCode: driver.nameAcronym.toUpperCase(),
      driverName: titleName(driver.fullName || driver.nameAcronym),
      teamName: driver.teamName,
      startingPosition,
      currentPosition,
      netPositionChange,
      highestPosition:
        startingPosition !== null && currentPosition !== null
          ? Math.min(startingPosition, currentPosition)
          : currentPosition ?? startingPosition,
      lowestPosition:
        startingPosition !== null && currentPosition !== null
          ? Math.max(startingPosition, currentPosition)
          : currentPosition ?? startingPosition,
      pitStops: driver.pitStops,
      latestPitLap,
      currentCompound: driver.compound,
      tyreAge: driver.tyreAge,
      incidentKinds,
      incidentLapNumbers: Array.from(
        new Set([
          ...relatedIncidents.map((incident) => incident.lapNumber),
          ...relatedNotes.map((note) => note.lapNumber),
        ].filter((lapNumber): lapNumber is number => typeof lapNumber === "number")),
      ).sort((left, right) => left - right),
      incidentSummary: latestMeaningfulSummary(relatedNotes, relatedIncidents),
      spinLap,
      contactLap,
      damageLap,
      hasDamageNote,
      hasSpinNote,
      hasContactNote,
      phase,
      headlineContext: context.headlineContext,
      shortContext: context.shortContext,
      unresolvedQuestion: context.unresolvedQuestion,
    };
  });
}
