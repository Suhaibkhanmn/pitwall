import { notFound } from "next/navigation";
import Link from "next/link";

import { SessionReplayClient } from "@/components/session-replay-client";
import { getSessionContext } from "@/lib/session-service";

export const dynamic = "force-dynamic";

export default async function SessionPage({
  params,
}: {
  params: Promise<{ sessionKey: string }>;
}) {
  const { sessionKey } = await params;
  const parsed = Number(sessionKey);

  if (!Number.isFinite(parsed)) {
    notFound();
  }

  let context;

  try {
    context = await getSessionContext(parsed);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "This replay is not available right now.";

    return (
      <main className="mx-auto flex min-h-screen w-full max-w-3xl items-center justify-center px-6 py-10">
        <div className="glass-panel grid-noise w-full rounded-[2rem] p-8 text-center sm:p-10">
          <p className="text-sm font-medium uppercase tracking-[0.3em] text-[var(--accent-3)]">
            Pitwall
          </p>
          <h1 className="mt-4 text-4xl font-semibold tracking-[-0.04em] text-[var(--ink)]">
            Replay unavailable
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-base leading-8 text-[var(--muted)]">
            {message}
          </p>
          <Link
            href="/"
            className="mt-8 inline-flex min-w-44 items-center justify-center rounded-full bg-[var(--ink)] px-5 py-3 text-sm font-medium leading-none text-white! transition hover:opacity-90"
          >
            Back to sessions
          </Link>
        </div>
      </main>
    );
  }

  return <SessionReplayClient context={context} />;
}
