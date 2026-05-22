import { prisma } from "@/lib/db";
import { transcribeRadioWithGemini } from "@/lib/gemini";

const inFlight = new Set<string>();

export async function transcribePendingTeamRadio(input: {
  sessionKey?: number | null;
  limit?: number;
}) {
  const where = {
    transcriptStatus: "pending",
    ...(input.sessionKey ? { sessionKey: input.sessionKey } : {}),
  };
  const clips = await prisma.teamRadio.findMany({
    where,
    orderBy: { date: "asc" },
    take: Math.max(1, Math.min(3, input.limit ?? 1)),
  });

  let attempted = 0;
  let completed = 0;

  for (const clip of clips) {
    if (!clip.recordingUrl || inFlight.has(clip.id)) continue;
    inFlight.add(clip.id);
    attempted += 1;

    try {
      await prisma.teamRadio.update({
        where: { id: clip.id },
        data: { transcriptStatus: "pending" },
      });
      const driver = await prisma.driver.findUnique({
        where: {
          sessionKey_driverNumber: {
            sessionKey: clip.sessionKey,
            driverNumber: clip.driverNumber,
          },
        },
      });
      const transcript = await transcribeRadioWithGemini({
        recordingUrl: clip.recordingUrl,
        driverLabel: driver?.fullName ?? `Car ${clip.driverNumber}`,
      });

      if (transcript) {
        await prisma.teamRadio.update({
          where: { id: clip.id },
          data: {
            transcriptStatus: "ready",
            transcriptText: transcript.transcript,
            transcriptSummary: transcript.summary,
            transcriptUpdatedAt: new Date(),
          },
        });
        completed += 1;
      }
    } catch (error) {
      console.warn("[pitwall][radio] transcription job failed.", error);
      await prisma.teamRadio.update({
        where: { id: clip.id },
        data: { transcriptStatus: "failed" },
      });
    } finally {
      inFlight.delete(clip.id);
    }
  }

  return { attempted, completed };
}
