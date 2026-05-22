import type {
  IncidentEvent,
  IncidentSource,
  LiveDriverState,
  RaceSourceNote,
  RaceSourceNoteCategory,
  RaceSourceNoteKind,
} from "@/lib/types";

type TimingDriver = Pick<
  LiveDriverState,
  "driverNumber" | "fullName" | "nameAcronym" | "position" | "gapToAheadSeconds" | "recentDelta"
> & {
  startingPosition?: number | null;
};

type TelemetryLap = {
  driverNumber: number;
  lapNumber: number;
  dateStart: Date | null;
  lapDuration: number | null;
  i1Speed: number | null;
  i2Speed: number | null;
  stSpeed: number | null;
};

function sourceKind(source: IncidentSource): RaceSourceNoteKind {
  if (source === "race_control" || source === "team_radio" || source === "fia_document" || source === "replay_annotation") return source;
  if (source === "telemetry") return "telemetry";
  if (source === "timing") return "timing";
  return "race_control";
}

function sourceLabel(source: IncidentSource) {
  if (source === "race_control") return "Race control";
  if (source === "team_radio") return "Team radio";
  if (source === "fia_document") return "FIA";
  if (source === "telemetry") return "Telemetry";
  if (source === "timing") return "Timing";
  if (source === "replay_annotation") return "Replay note";
  return "Source";
}

function categoryForIncident(incident: IncidentEvent): RaceSourceNoteCategory {
  if (incident.kind === "radio") return "radio";
  if (
    incident.kind === "warning" ||
    incident.kind === "investigation" ||
    incident.kind === "penalty" ||
    incident.kind === "no_further_action" ||
    incident.kind === "yellow_flag" ||
    incident.kind === "safety_car"
  ) {
    return "race_control";
  }
  if (incident.kind === "weather") return "weather";
  if (incident.source === "timing" || incident.source === "telemetry") return "timing";
  return "incident";
}

function cleanSummary(value: string) {
  return value
    .replace(/The strategy effect is simple:\s*/gi, "")
    .replace(/If the aero is hurt,\s*/gi, "If damage is affecting the car, ")
    .replace(/\s+/g, " ")
    .trim();
}

function notePriority(note: RaceSourceNote) {
  if (note.kind === "race_control") return 100;
  if (note.kind === "replay_annotation") return 90;
  if (note.kind === "team_radio") return note.transcriptStatus === "ready" ? 88 : 76;
  if (note.kind === "fia_document") return 86;
  if (note.kind === "telemetry") return 70;
  if (note.kind === "weather") return 62;
  return 52;
}

export function incidentToSourceNote(incident: IncidentEvent): RaceSourceNote {
  return {
    id: `note-${incident.id}`,
    kind: sourceKind(incident.source),
    category: categoryForIncident(incident),
    status: incident.status,
    lapNumber: incident.lapNumber,
    timestamp: incident.timestamp,
    driverNumbers: incident.driverNumbers,
    headline: incident.headline,
    summary: cleanSummary(incident.summary),
    confidence: incident.confidence,
    sourceLabel: sourceLabel(incident.source),
    transcriptStatus: incident.kind === "radio" ? incident.transcriptStatus ?? "pending" : undefined,
    transcriptText: incident.transcriptText ?? null,
    recordingUrl: incident.recordingUrl ?? null,
  };
}

export function weatherSourceNote(input: {
  lapNumber: number | null;
  timestamp: string;
  rainfall: number | null;
  trackTemperature: number | null;
}): RaceSourceNote | null {
  const rainfall = input.rainfall ?? 0;
  const trackTemperature = input.trackTemperature ?? null;

  if (rainfall > 0) {
    return {
      id: `note-weather-rain-lap-${input.lapNumber ?? "live"}`,
      kind: "weather",
      category: "weather",
      status: "confirmed",
      lapNumber: input.lapNumber,
      timestamp: input.timestamp,
      driverNumbers: [],
      headline: "Rain is affecting grip",
      summary: "Rainfall is showing in the feed, so tyre temperature, braking confidence, and pit timing become more sensitive.",
      confidence: 0.88,
      sourceLabel: "Weather",
    };
  }

  if (trackTemperature !== null && trackTemperature >= 40) {
    return {
      id: `note-weather-track-temp-lap-${input.lapNumber ?? "live"}`,
      kind: "weather",
      category: "weather",
      status: "confirmed",
      lapNumber: input.lapNumber,
      timestamp: input.timestamp,
      driverNumbers: [],
      headline: `Track temperature is ${Math.round(trackTemperature)} C`,
      summary: "A hot track makes sliding in traffic more expensive, because tyre surface temperature can rise before the driver gets clean air.",
      confidence: 0.82,
      sourceLabel: "Weather",
    };
  }

  return null;
}

export function timingSourceNotes(input: {
  lapNumber: number | null;
  timestamp: string;
  drivers: TimingDriver[];
}): RaceSourceNote[] {
  const positionNotes = input.drivers
    .map((driver): { driver: TimingDriver; delta: number; note: RaceSourceNote } | null => {
      if (!driver.position || !driver.startingPosition) return null;
      const delta = driver.startingPosition - driver.position;
      if (Math.abs(delta) < 2) return null;
      const gained = delta > 0;
      const note: RaceSourceNote = {
        id: `note-timing-pos-${driver.driverNumber}-lap-${input.lapNumber ?? "live"}`,
        kind: "timing",
        category: "timing",
        status: "confirmed",
        lapNumber: input.lapNumber,
        timestamp: input.timestamp,
        driverNumbers: [driver.driverNumber],
        headline: `${driver.fullName} ${gained ? "has gained" : "has lost"} ${Math.abs(delta)} places`,
        summary: gained
          ? `${driver.nameAcronym} is up from P${driver.startingPosition} to P${driver.position}. That gives them fewer cars to clear.`
          : `${driver.nameAcronym} has dropped from P${driver.startingPosition} to P${driver.position}. Timing confirms the position loss, but this feed does not confirm the cause.`,
        confidence: 0.76,
        sourceLabel: "Timing",
      };
      return {
        driver,
        delta,
        note,
      };
    })
    .filter((item): item is { driver: TimingDriver; delta: number; note: RaceSourceNote } => Boolean(item))
    .sort((left, right) => Math.abs(right.delta) - Math.abs(left.delta))
    .slice(0, 3)
    .map((item) => item.note);

  const closeFight = input.drivers
    .filter((driver) => driver.position !== null && driver.position > 10 && driver.gapToAheadSeconds !== null && driver.gapToAheadSeconds <= 0.45)
    .sort((left, right) => (left.gapToAheadSeconds ?? 99) - (right.gapToAheadSeconds ?? 99))[0];

  if (closeFight) {
    positionNotes.push({
      id: `note-timing-lower-pack-${closeFight.driverNumber}-lap-${input.lapNumber ?? "live"}`,
      kind: "timing",
      category: "timing",
      status: "confirmed",
      lapNumber: input.lapNumber,
      timestamp: input.timestamp,
      driverNumbers: [closeFight.driverNumber],
      headline: `${closeFight.fullName} is in attack range`,
      summary: `${closeFight.nameAcronym} is within ${(closeFight.gapToAheadSeconds ?? 0).toFixed(2)}s of the car ahead in the lower pack, so this fight can still shape traffic and pit timing later.`,
      confidence: 0.68,
      sourceLabel: "Timing",
    });
  }

  return positionNotes;
}

function medianValue(values: number[]) {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function maxSpeed(lap: TelemetryLap) {
  const speeds = [lap.i1Speed, lap.i2Speed, lap.stSpeed]
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0);
  return speeds.length > 0 ? Math.max(...speeds) : null;
}

export function telemetrySourceNotes(input: {
  lapNumber: number | null;
  timestamp: string;
  drivers: TimingDriver[];
  laps: TelemetryLap[];
}): RaceSourceNote[] {
  const lapNumber = input.lapNumber;
  if (!lapNumber || lapNumber < 2) return [];

  const notes = input.drivers
    .map((driver): { score: number; note: RaceSourceNote } | null => {
      const driverLaps = input.laps
        .filter((lap) => lap.driverNumber === driver.driverNumber && lap.lapNumber <= lapNumber)
        .sort((left, right) => left.lapNumber - right.lapNumber);
      const currentLap = driverLaps.findLast((lap) => lap.lapNumber <= lapNumber && lap.lapDuration !== null) ?? null;
      if (!currentLap) return null;

      const previous = driverLaps
        .filter((lap) => lap.lapNumber < currentLap.lapNumber)
        .slice(-4);
      const previousPace = medianValue(
        previous.map((lap) => lap.lapDuration).filter((value): value is number => value !== null),
      );
      const currentSpeed = maxSpeed(currentLap);
      const previousSpeed = medianValue(
        previous.map(maxSpeed).filter((value): value is number => value !== null),
      );
      const paceLoss = previousPace !== null && currentLap.lapDuration !== null
        ? currentLap.lapDuration - previousPace
        : null;
      const speedLoss = previousSpeed !== null && currentSpeed !== null
        ? previousSpeed - currentSpeed
        : null;

      if ((paceLoss ?? 0) < 0.9 && (speedLoss ?? 0) < 9) {
        return null;
      }

      const speedText = speedLoss !== null && speedLoss >= 9
        ? `; speed-trap peak is about ${Math.round(speedLoss)} km/h lower than the recent median`
        : "";
      const paceText = paceLoss !== null && paceLoss >= 0.9
        ? `${driver.fullName} lost about ${paceLoss.toFixed(1)}s versus their recent lap rhythm`
        : `${driver.fullName} shows a straight-line speed drop`;
      const headline = paceLoss !== null && paceLoss >= 0.9
        ? `${driver.fullName} has a pace drop`
        : `${driver.fullName} has a speed-trap drop`;

      return {
        score: Math.max(paceLoss ?? 0, (speedLoss ?? 0) / 10),
        note: {
          id: `note-telemetry-${driver.driverNumber}-lap-${currentLap.lapNumber}`,
          kind: "telemetry",
          category: "telemetry",
          status: "confirmed",
          lapNumber: currentLap.lapNumber,
          timestamp: currentLap.dateStart?.toISOString() ?? input.timestamp,
          driverNumbers: [driver.driverNumber],
          headline,
          summary: `${paceText} on lap ${currentLap.lapNumber}${speedText}. This is a clue, not a damage diagnosis by itself.`,
          confidence: 0.72,
          sourceLabel: "Telemetry",
        },
      };
    })
    .filter((item): item is { score: number; note: RaceSourceNote } => Boolean(item))
    .sort((left, right) => right.score - left.score)
    .slice(0, 2)
    .map((item) => item.note);

  return notes;
}

export function sortRaceSourceNotes(notes: RaceSourceNote[]) {
  return notes
    .filter((note, index, array) => array.findIndex((item) => item.id === note.id) === index)
    .sort((left, right) => {
      const priority = notePriority(right) - notePriority(left);
      if (priority !== 0) return priority;
      return new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime();
    });
}
