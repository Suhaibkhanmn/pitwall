import { env } from "@/lib/env";
import type { LiveSetupPayload } from "@/lib/types";

export function getLiveSetupState(): LiveSetupPayload {
  if (env.f1DashApiUrl) {
    return {
      mode: "external_bridge",
      ready: true,
      bridgeUrl: `${env.f1DashApiUrl.replace(/\/$/, "")}/pitwall/live`,
      liveSocketUrl: env.f1DashLiveUrl || null,
      summary: "Pitwall is ready to read a normalized live snapshot from your self-hosted f1-dash bridge.",
      nextSteps: [
        "Keep the self-hosted f1-dash bridge running at the configured API URL.",
        "Make sure the bridge exposes /pitwall/live with session, track, and driver state.",
        "If live updates feel slow, add push updates from your bridge instead of relying only on polling.",
      ],
    };
  }

  if (env.f1DashLiveUrl) {
    return {
      mode: "socket_only",
      ready: true,
      bridgeUrl: "/api/live/dashboard",
      liveSocketUrl: env.f1DashLiveUrl,
      summary:
        "Pitwall is configured to read directly from your f1-dash live source and normalize it into the race companion view.",
      nextSteps: [
        "Use an http(s) URL for a JSON snapshot endpoint or a ws(s) URL for a JSON timing stream.",
        "Keep driver timing fields stable: driver number, position, tyre compound, tyre age, gaps, and lap time.",
        "For more control, you can still point F1_DASH_API_URL at a pre-normalized /pitwall/live bridge.",
      ],
    };
  }

  return {
    mode: "local_bridge",
    ready: true,
    bridgeUrl: "/api/pitwall/live",
    liveSocketUrl: null,
    summary:
      "Pitwall is currently using its local bridge route, which synthesizes a live-style snapshot from cached replay data or a demo fallback.",
    nextSteps: [
      "Run self-hosted f1-dash services when you are ready for true live race data.",
      "Expose a normalized /pitwall/live JSON endpoint from that bridge service.",
      "Set F1_DASH_API_URL to the bridge URL so Pitwall switches from local bridge mode to real live mode.",
    ],
  };
}
