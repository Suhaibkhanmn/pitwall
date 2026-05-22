import { NextResponse } from "next/server";
import { ZodError } from "zod";

import type { FocusContext } from "@/lib/types";

export class UpstreamError extends Error {
  constructor(
    message: string,
    public readonly status = 503,
  ) {
    super(message);
    this.name = "UpstreamError";
  }
}

export function parseFocus(searchParams: URLSearchParams): FocusContext {
  const type = searchParams.get("type");
  const value = searchParams.get("value");
  const label = searchParams.get("label") ?? "Whole field";

  if ((type === "team" || type === "driver") && value) {
    return {
      type,
      value,
      label,
    };
  }

  return {
    type: "field",
    value: null,
    label: "Whole field",
  };
}

export async function parseJsonBody(request: Request) {
  try {
    return await request.json();
  } catch {
    throw new ZodError([
      {
        code: "custom",
        path: [],
        message: "Request body must be valid JSON.",
      },
    ]);
  }
}

export function liveJson<T>(payload: T, init?: ResponseInit) {
  const headers = new Headers(init?.headers);
  headers.set("Cache-Control", "no-store, no-cache, max-age=0, must-revalidate");
  headers.set("Pragma", "no-cache");
  return NextResponse.json(payload, { ...init, headers });
}

export function apiError(error: unknown, fallback: string, defaultStatus = 500) {
  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: "Invalid request.",
        issues: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  if (error instanceof UpstreamError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }

  if (error instanceof Error && /OpenF1|f1-dash|timed out|request failed/i.test(error.message)) {
    console.error("[pitwall][upstream]", error);
    return NextResponse.json({ error: fallback }, { status: 503 });
  }

  console.error("[pitwall][api]", error);
  return NextResponse.json({ error: fallback }, { status: defaultStatus });
}
