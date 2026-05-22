import type { RaceFeedAdapter, SessionBundle } from "@/lib/feeds/types";
import { fetchOpenF1 } from "@/lib/openf1/client";
import type {
  OpenF1Driver,
  OpenF1Interval,
  OpenF1Lap,
  OpenF1Pit,
  OpenF1Position,
  OpenF1RaceControl,
  OpenF1Session,
  OpenF1StartingGrid,
  OpenF1Stint,
  OpenF1TeamRadio,
  OpenF1Weather,
} from "@/lib/openf1/types";
import type { ReplayableSession } from "@/lib/types";

function sleep(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function toReplayableSession(session: OpenF1Session, cached = false): ReplayableSession {
  return {
    sessionKey: session.session_key,
    meetingKey: session.meeting_key,
    sessionName: session.session_name,
    sessionType: session.session_type,
    dateStart: session.date_start,
    dateEnd: session.date_end,
    circuitShortName: session.circuit_short_name,
    countryName: session.country_name,
    countryCode: session.country_code,
    location: session.location,
    year: session.year,
    cached,
  };
}

function isCompletedSession(session: OpenF1Session) {
  const reference = session.date_end ?? session.date_start;
  return new Date(reference).getTime() <= Date.now();
}

export class OpenF1HistoricalAdapter implements RaceFeedAdapter {
  async listRaceSessions() {
    const currentYear = new Date().getUTCFullYear();
    const years = [currentYear, currentYear - 1, currentYear - 2];

    const sessions = (
      await Promise.all(
        years.map((year) =>
          fetchOpenF1<OpenF1Session[]>("sessions", {
            year,
            session_name: "Race",
          }),
        ),
      )
    ).flat();

    return sessions
      .filter(isCompletedSession)
      .sort((left, right) => right.date_start.localeCompare(left.date_start))
      .map((session) => toReplayableSession(session));
  }

  async loadRaceSessionBundle(sessionKey: number): Promise<SessionBundle> {
    const read = async <T>(endpoint: string) => {
      const result = await fetchOpenF1<T>(endpoint, { session_key: sessionKey });
      await sleep(250);
      return result;
    };
    const readOptional = async <T>(endpoint: string, fallback: T) => {
      try {
        return await read<T>(endpoint);
      } catch (error) {
        if (error instanceof Error && error.message.includes("404")) {
          return fallback;
        }

        throw error;
      }
    };

    const sessionResponse = await read<OpenF1Session[]>("sessions");
    const drivers = await read<OpenF1Driver[]>("drivers");
    const laps = await read<OpenF1Lap[]>("laps");
    const stints = await readOptional<OpenF1Stint[]>("stints", []);
    const pitStops = await readOptional<OpenF1Pit[]>("pit", []);
    const positions = await read<OpenF1Position[]>("position");
    const startingGrid = await readOptional<OpenF1StartingGrid[]>("starting_grid", []);
    const intervals = await read<OpenF1Interval[]>("intervals");
    const weather = await readOptional<OpenF1Weather[]>("weather", []);
    const raceControl = await readOptional<OpenF1RaceControl[]>("race_control", []);
    const teamRadio = await readOptional<OpenF1TeamRadio[]>("team_radio", []);

    const session = sessionResponse[0];

    if (!session) {
      throw new Error(`No OpenF1 race session found for session_key=${sessionKey}`);
    }

    return {
      session,
      drivers,
      laps,
      stints,
      pitStops,
      positions,
      startingGrid,
      intervals,
      weather,
      raceControl,
      teamRadio,
    };
  }

  async loadTeamRadio(sessionKey: number): Promise<OpenF1TeamRadio[]> {
    try {
      return await fetchOpenF1<OpenF1TeamRadio[]>("team_radio", { session_key: sessionKey });
    } catch (error) {
      if (error instanceof Error && error.message.includes("404")) {
        return [];
      }

      throw error;
    }
  }
}
