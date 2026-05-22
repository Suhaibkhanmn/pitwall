import { prisma } from "@/lib/db";
import type { OpenF1TeamRadio } from "@/lib/openf1/types";

export type TeamRadioTranscriptStatus = "none" | "pending" | "ready" | "failed";

export interface TeamRadioClipInput {
  sessionKey: number;
  driverNumber: number;
  meetingKey?: number | null;
  date: string | Date;
  recordingUrl: string;
  transcriptStatus?: string | null;
  transcriptText?: string | null;
  transcriptSummary?: string | null;
}

function cleanStatus(value: string | null | undefined): TeamRadioTranscriptStatus | null {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "none" || normalized === "pending" || normalized === "ready" || normalized === "failed") {
    return normalized;
  }
  return null;
}

function stableDate(value: string | Date) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function teamRadioClipId(clip: Pick<TeamRadioClipInput, "sessionKey" | "driverNumber" | "date">) {
  const date = clip.date instanceof Date ? clip.date.toISOString() : clip.date;
  return `radio-${clip.sessionKey}-${clip.driverNumber}-${date}`;
}

export function openF1TeamRadioClip(row: OpenF1TeamRadio): TeamRadioClipInput {
  return {
    sessionKey: row.session_key,
    driverNumber: row.driver_number,
    meetingKey: row.meeting_key,
    date: row.date,
    recordingUrl: row.recording_url,
    transcriptStatus: "pending",
  };
}

function nextTranscriptStatus(input: {
  existing?: TeamRadioTranscriptStatus | string | null;
  incoming?: string | null;
}) {
  const incoming = cleanStatus(input.incoming);
  const existing = cleanStatus(input.existing);

  if (incoming && incoming !== "pending") return incoming;
  if (existing === "ready" || existing === "failed") return existing;
  return incoming ?? existing ?? "pending";
}

export async function upsertTeamRadioClips(clips: TeamRadioClipInput[]) {
  const normalized = new Map<string, Required<Pick<TeamRadioClipInput, "sessionKey" | "driverNumber" | "recordingUrl">> & {
    id: string;
    meetingKey: number;
    date: Date;
    transcriptStatus: TeamRadioTranscriptStatus;
    transcriptText: string | null;
    transcriptSummary: string | null;
  }>();

  for (const clip of clips) {
    const date = stableDate(clip.date);
    if (!date || !clip.recordingUrl.trim() || !Number.isFinite(clip.sessionKey) || !Number.isFinite(clip.driverNumber)) {
      continue;
    }

    const prepared = {
      id: teamRadioClipId({ ...clip, date }),
      sessionKey: clip.sessionKey,
      driverNumber: clip.driverNumber,
      meetingKey: Number.isFinite(clip.meetingKey ?? Number.NaN) ? Number(clip.meetingKey) : 0,
      date,
      recordingUrl: clip.recordingUrl.trim(),
      transcriptStatus: cleanStatus(clip.transcriptStatus) ?? "pending",
      transcriptText: clip.transcriptText?.trim() || null,
      transcriptSummary: clip.transcriptSummary?.trim() || null,
    };

    normalized.set(prepared.id, prepared);
  }

  const rows = Array.from(normalized.values());
  if (rows.length === 0) {
    return { stored: 0, created: 0, updated: 0, pending: 0 };
  }

  return prisma.$transaction(async (tx) => {
    const existingRows = await tx.teamRadio.findMany({
      where: { id: { in: rows.map((row) => row.id) } },
      select: {
        id: true,
        transcriptStatus: true,
        transcriptText: true,
        transcriptSummary: true,
      },
    });
    const existingById = new Map(existingRows.map((row) => [row.id, row]));
    let created = 0;
    let updated = 0;
    let pending = 0;

    for (const row of rows) {
      const existing = existingById.get(row.id);
      const transcriptStatus = nextTranscriptStatus({
        existing: existing?.transcriptStatus,
        incoming: row.transcriptStatus,
      });
      const transcriptText = row.transcriptText ?? existing?.transcriptText ?? null;
      const transcriptSummary = row.transcriptSummary ?? existing?.transcriptSummary ?? null;

      if (existing) {
        await tx.teamRadio.update({
          where: { id: row.id },
          data: {
            sessionKey: row.sessionKey,
            driverNumber: row.driverNumber,
            meetingKey: row.meetingKey,
            date: row.date,
            recordingUrl: row.recordingUrl,
            transcriptStatus,
            transcriptText,
            transcriptSummary,
          },
        });
        updated += 1;
      } else {
        await tx.teamRadio.create({
          data: {
            id: row.id,
            sessionKey: row.sessionKey,
            driverNumber: row.driverNumber,
            meetingKey: row.meetingKey,
            date: row.date,
            recordingUrl: row.recordingUrl,
            transcriptStatus,
            transcriptText,
            transcriptSummary,
            transcriptUpdatedAt: transcriptText ? new Date() : null,
          },
        });
        created += 1;
      }

      if (transcriptStatus === "pending") {
        pending += 1;
      }
    }

    return { stored: rows.length, created, updated, pending };
  });
}
