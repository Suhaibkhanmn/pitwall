import { cn } from "@/lib/utils";
import type { FocusContext, IncidentEvent, LiveSimulationPayload, LiveStatusPayload, RaceSourceNote } from "@/lib/types";

interface RaceStatusCardProps {
  status: LiveStatusPayload | null;
  simulation: LiveSimulationPayload | null;
  lapProgressPct: number;
}

interface TimingTowerRow {
  driverNumber: number;
  position: number | null;
  nameAcronym: string;
  gapLabel: string;
  compound: string | null;
  tyreAge?: number | null;
  cue: string | null;
}

interface TimingTowerProps {
  title: string;
  focus: FocusContext;
  rows: TimingTowerRow[];
  compoundChipClasses: (compound: string | null) => string;
  compoundShortLabel: (compound: string | null) => string;
}

interface RaceNotesCardProps {
  incidents?: IncidentEvent[];
  sourceNotes?: RaceSourceNote[];
}

function incidentSourceLabel(source: IncidentEvent["source"]) {
  if (source === "race_control") return "Race control";
  if (source === "team_radio") return "Team radio";
  if (source === "fia_document") return "FIA";
  if (source === "telemetry") return "Telemetry";
  if (source === "timing") return "Timing";
  return "Replay note";
}

function noteStatusLabel(note: RaceSourceNote) {
  if (note.category === "radio") {
    if (note.transcriptStatus === "ready") return "Transcript ready";
    if (note.transcriptStatus === "failed") return "Transcript failed";
    return "Transcript pending";
  }
  if (note.status === "resolved") return "Resolved";
  if (note.status === "unconfirmed") return "Pending";
  if (note.status === "probable") return "Probable";
  return "Confirmed";
}

function incidentToNote(incident: IncidentEvent): RaceSourceNote {
  return {
    id: `fallback-${incident.id}`,
    kind: incident.source === "race_control" || incident.source === "team_radio" || incident.source === "fia_document" || incident.source === "replay_annotation"
      ? incident.source
      : incident.source === "telemetry"
        ? "telemetry"
        : incident.source === "timing"
        ? "timing"
        : "race_control",
    category:
      incident.kind === "radio"
        ? "radio"
        : incident.source === "race_control"
          ? "race_control"
          : incident.source === "fia_document"
            ? "fia_document"
          : incident.source === "telemetry"
            ? "telemetry"
            : "incident",
    status: incident.status,
    lapNumber: incident.lapNumber,
    timestamp: incident.timestamp,
    driverNumbers: incident.driverNumbers,
    headline: incident.headline,
    summary: incident.summary,
    confidence: incident.confidence,
    sourceLabel: incidentSourceLabel(incident.source),
    transcriptStatus: incident.kind === "radio" ? "pending" : undefined,
  };
}

export function RaceStatusCard({ status, simulation, lapProgressPct }: RaceStatusCardProps) {
  const raceComplete = Boolean(
    status?.session.currentLap !== null &&
      status?.session.currentLap !== undefined &&
      status.session.totalLaps &&
      status.session.currentLap >= status.session.totalLaps,
  );

  return (
    <div className="soft-card rounded-lg p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3 sm:gap-4">
        <div>
          <p className="section-label">Race</p>
          <p className="mt-2 text-sm leading-6 text-[var(--muted-strong)] sm:text-base">
            {raceComplete ? "Race complete" : status?.session.phase ?? "Connecting to the live source."}
          </p>
          <p className="mt-1 text-sm text-[var(--muted)]">
            {simulation?.sessionName ?? status?.session.provider ?? "Source pending"}
          </p>
        </div>
        <div className="shrink-0 rounded-full border border-[var(--line)] px-2.5 py-1.5 text-[0.65rem] uppercase tracking-[0.1em] text-[var(--muted-strong)] sm:px-3 sm:text-xs">
          {status?.session.trackStatus === "GREEN" ? "Green flag" : status?.session.trackStatus ?? "Track"}
        </div>
      </div>
      <div className="mt-5">
        <div className="flex items-center justify-between text-xs uppercase tracking-[0.12em] text-[var(--muted)]">
          <span>Race distance</span>
          <span className="font-mono text-[var(--muted-strong)]">{Math.round(lapProgressPct)}%</span>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-[rgba(25,19,15,0.08)]">
          <div className="h-full rounded-full bg-[var(--accent-2)]" style={{ width: `${lapProgressPct}%` }} />
        </div>
      </div>
    </div>
  );
}

export function RaceNotesCard({ incidents = [], sourceNotes = [] }: RaceNotesCardProps) {
  const visible = (sourceNotes.length > 0 ? sourceNotes : incidents.map(incidentToNote)).slice(0, 4);
  if (visible.length === 0) return null;

  return (
    <div className="soft-card rounded-lg p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="section-label">Race notes</p>
          <p className="mt-2 text-sm leading-5 text-[var(--muted)]">
            Official calls, radio clues, and replay annotations stay here so the main read stays clean.
          </p>
        </div>
      </div>

      <div className="mt-4 space-y-3">
        {visible.map((note) => (
          <div key={note.id} className="border-t border-[var(--line)] pt-3 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-center gap-2 text-[0.66rem] uppercase tracking-[0.12em] text-[var(--muted)]">
              <span>{note.sourceLabel}</span>
              <span>/</span>
              <span>{noteStatusLabel(note)}</span>
              {note.lapNumber ? (
                <>
                  <span>/</span>
                  <span>Lap {note.lapNumber}</span>
                </>
              ) : null}
            </div>
            <p className="mt-1 text-sm leading-5 text-[var(--muted-strong)]">{note.headline}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TimingTower({
  title,
  focus,
  rows,
  compoundChipClasses,
  compoundShortLabel,
}: TimingTowerProps) {
  const tyreLabel = (row: TimingTowerRow) => {
    if (!row.compound) return "N/A";
    const short = compoundShortLabel(row.compound);
    return row.tyreAge !== null && row.tyreAge !== undefined ? `${short}${row.tyreAge}` : short;
  };
  const tyreTitle = (row: TimingTowerRow) => {
    if (!row.compound) return "Tyre compound unavailable in this feed";
    const age = row.tyreAge !== null && row.tyreAge !== undefined ? `, ${row.tyreAge} lap${row.tyreAge === 1 ? "" : "s"} old` : "";
    return `${row.compound.toLowerCase()} tyre${age}`;
  };

  return (
    <div className="soft-card overflow-hidden rounded-lg">
      <div className="border-b border-[var(--line)] px-4 py-4 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="section-label">Order</p>
            <p className="mt-2 text-sm leading-5 text-[var(--muted)]">{title}</p>
          </div>
          <span className="mt-0.5 hidden rounded-full bg-[rgba(25,19,15,0.05)] px-3 py-1 text-[0.68rem] uppercase tracking-[0.12em] text-[var(--muted)] sm:inline-flex">
            {focus.type === "field" ? "Top group" : "Nearby"}
          </span>
        </div>
      </div>

      <div className="bg-[var(--panel-soft)]">
        <div className="max-h-[340px] overflow-y-auto sm:max-h-[430px]">
          {rows.map((row) => (
            <div
              key={row.driverNumber}
            className={cn(
                "grid grid-cols-[24px_minmax(0,1fr)_56px_42px] items-center gap-2 border-b border-[var(--line)] px-4 py-3 last:border-b-0 sm:grid-cols-[30px_minmax(0,1fr)_72px_48px] sm:gap-3 sm:px-5 sm:py-3.5",
                (row.cue === "Focus" || row.cue === "Key read") && "bg-[rgba(255,178,0,0.1)]",
              )}
            >
              <div className="font-mono text-sm text-[var(--ink)]">{row.position ?? "--"}</div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-base text-[var(--ink)] sm:text-lg">{row.nameAcronym}</span>
                  {row.cue ? (
                    <span className="hidden truncate text-xs uppercase tracking-[0.1em] text-[var(--muted)] min-[390px]:inline">
                      {row.cue}
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="truncate text-right font-mono text-xs text-[var(--muted-strong)] sm:text-sm">{row.gapLabel}</div>
              <div className="text-center">
                <span
                  title={tyreTitle(row)}
                  className={cn(
                    "inline-flex h-6 min-w-9 items-center justify-center rounded-full px-2 text-[0.62rem] font-semibold uppercase sm:h-7 sm:min-w-10 sm:text-[0.68rem]",
                    compoundChipClasses(row.compound),
                  )}
                >
                  {tyreLabel(row)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
