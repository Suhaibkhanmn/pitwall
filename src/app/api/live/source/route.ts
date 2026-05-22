import { apiError, liveJson, parseJsonBody, UpstreamError } from "@/lib/api";
import { env } from "@/lib/env";
import { getLiveSourceSnapshot, getLiveSourceStatus, ingestLiveSourceSnapshot } from "@/lib/f1dash/live-source";

function assertAuthorized(request: Request) {
  if (!env.pitwallLiveIngestToken) return;

  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  const headerToken = request.headers.get("x-pitwall-live-token")?.trim();

  if (bearer === env.pitwallLiveIngestToken || headerToken === env.pitwallLiveIngestToken) return;
  throw new UpstreamError("Unauthorized live source request.", 401);
}

export async function GET(request: Request) {
  try {
    assertAuthorized(request);
    const snapshot = await getLiveSourceSnapshot();
    return liveJson({
      status: getLiveSourceStatus(),
      snapshot,
    });
  } catch (error) {
    return apiError(error, "Failed to read the live source.", 503);
  }
}

export async function POST(request: Request) {
  try {
    assertAuthorized(request);
    const snapshot = ingestLiveSourceSnapshot(await parseJsonBody(request));
    return liveJson({
      ok: true,
      status: getLiveSourceStatus(),
      accepted: {
        session: snapshot.session,
        driverCount: snapshot.drivers.length,
        incidentCount: snapshot.incidents?.length ?? 0,
        sourceNoteCount: snapshot.sourceNotes?.length ?? 0,
      },
    });
  } catch (error) {
    if (error instanceof Error && /recognizable driver timing data/i.test(error.message)) {
      return apiError(new UpstreamError(error.message, 400), "Invalid live source payload.", 400);
    }
    return apiError(error, "Failed to ingest the live source snapshot.");
  }
}
