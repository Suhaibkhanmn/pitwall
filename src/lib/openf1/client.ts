import { env } from "@/lib/env";

function sleep(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function timeoutSignal(milliseconds: number) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), milliseconds);

  return {
    signal: controller.signal,
    clear: () => clearTimeout(timeout),
  };
}

export async function fetchOpenF1<T>(
  endpoint: string,
  params: Record<string, string | number | undefined> = {},
): Promise<T> {
  const url = new URL(`${env.openF1BaseUrl}/${endpoint}`);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, String(value));
    }
  }

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const timeout = timeoutSignal(Number.isFinite(env.openF1TimeoutMs) ? env.openF1TimeoutMs : 10_000);

    try {
      const response = await fetch(url, {
        headers: {
          Accept: "application/json",
        },
        cache: "no-store",
        signal: timeout.signal,
      });

      if (response.ok) {
        return (await response.json()) as T;
      }

      if (response.status === 429 && attempt < 3) {
        await sleep(600 * (attempt + 1));
        continue;
      }

      throw new Error(`OpenF1 request failed: ${response.status} ${response.statusText}`);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error("OpenF1 request timed out.");
      }

      throw error;
    } finally {
      timeout.clear();
    }
  }

  throw new Error("OpenF1 request failed after retries.");
}
