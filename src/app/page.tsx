import { LiveHomeClient } from "@/components/live-home-client";
import { listReplayableSessions } from "@/lib/session-service";

export const dynamic = "force-dynamic";

export default async function Home() {
  const sessions = await listReplayableSessions()
    .then((items) => items.slice(0, 12))
    .catch(() => []);

  return <LiveHomeClient replaySessions={sessions} />;
}
