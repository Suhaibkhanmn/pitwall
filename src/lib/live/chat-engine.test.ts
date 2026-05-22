import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/gemini", () => ({ rewriteChatAnswerWithGemini: vi.fn(async () => null) }));

import { answerGroundedLiveQuestion, validatePolishDoesNotAddFacts } from "@/lib/live/chat-engine";
import type { DriverRaceArc, FocusContext, IncidentEvent, LiveDriverState, LiveSessionState, LiveTrackState, RaceSourceNote } from "@/lib/types";

const session: LiveSessionState = { provider: "test", health: "demo", connectionMessage: "test", sessionName: "Miami Grand Prix", sessionType: "Race", countryName: "United States", circuitShortName: "Miami", year: 2026, phase: "race", currentLap: 28, totalLaps: 57, trackStatus: "GREEN", lastUpdated: "2026-05-03T20:00:00.000Z" };
const track: LiveTrackState = { safetyCar: false, virtualSafetyCar: false, yellowFlag: false, redFlag: false, rainfall: 0, trackTemperature: 42 };
const focus: FocusContext = { type: "field", value: null, label: "Whole field" };

function driver(input: Partial<LiveDriverState> & Pick<LiveDriverState, "driverNumber" | "fullName" | "nameAcronym">): LiveDriverState {
  return { teamName: "Test Team", teamColour: null, position: null, startingPosition: null, compound: null, tyreAge: null, gapToLeaderSeconds: null, gapToAheadSeconds: null, lastLapTime: null, bestLapTime: null, pitStops: 0, pitStopHistory: [], recentDelta: null, stintTimeline: [], ...input };
}

const drivers: LiveDriverState[] = [
  driver({ driverNumber: 12, fullName: "Andrea Kimi Antonelli", nameAcronym: "ANT", teamName: "Mercedes", position: 5, compound: "HARD", tyreAge: 1, gapToLeaderSeconds: 21.2, gapToAheadSeconds: 0.8, pitStops: 1, pitStopHistory: [{ lapNumber: 27, pitDuration: null, stopDuration: null, laneDuration: null }], stintTimeline: [{ compound: "MEDIUM", lapStart: 1, lapEnd: 26 }, { compound: "HARD", lapStart: 27, lapEnd: 57 }] }),
  driver({ driverNumber: 44, fullName: "Lewis Hamilton", nameAcronym: "HAM", teamName: "Ferrari", position: 12, startingPosition: 6, compound: "HARD", gapToLeaderSeconds: 34, gapToAheadSeconds: 1.2 }),
  driver({ driverNumber: 43, fullName: "Franco Colapinto", nameAcronym: "COL", teamName: "Alpine", position: 11, startingPosition: 8, compound: "HARD", gapToLeaderSeconds: 31, gapToAheadSeconds: 0.8 }),
  driver({ driverNumber: 1, fullName: "Max Verstappen", nameAcronym: "VER", teamName: "Red Bull Racing", position: 10, startingPosition: 2, compound: "HARD", gapToLeaderSeconds: 6.7, gapToAheadSeconds: 1.1 }),
  driver({ driverNumber: 6, fullName: "Isack Hadjar", nameAcronym: "HAD", teamName: "Racing Bulls", position: 14, startingPosition: 19, compound: "HARD", gapToLeaderSeconds: 14.4, gapToAheadSeconds: 0.3 }),
  driver({ driverNumber: 27, fullName: "Nico Hulkenberg", nameAcronym: "HUL", teamName: "Kick Sauber", position: 22, startingPosition: 10, compound: "HARD" }),
];

const hamiltonIncident: IncidentEvent = { id: "incident-ham-col", lapNumber: 1, timestamp: "2026-05-03T20:01:00.000Z", driverNumbers: [44], kind: "damage", status: "confirmed", source: "replay_annotation", confidence: 0.9, headline: "Hamilton has damage", summary: "Lewis Hamilton and Franco Colapinto made contact on lap 1, leaving Hamilton with damage to manage.", cause: "Opening-lap contact" };
const hamiltonRaceControlIncident: IncidentEvent = { id: "race-control-ham-col", lapNumber: 3, timestamp: "2026-05-03T20:03:00.000Z", driverNumbers: [], kind: "investigation", status: "unconfirmed", source: "race_control", confidence: 0.68, headline: "TURN 11 INCIDENT INVOLVING CARS 43 (COL) AND 44 (HAM) NOTED - CAUSING A COLLISION", summary: "TURN 11 INCIDENT INVOLVING CARS 43 (COL) AND 44 (HAM) NOTED - CAUSING A COLLISION. Race control has opened the review flow; this is not a penalty unless a later decision confirms it.", cause: null };
const bannedChatPhrases = /temperature and energy machine|under the 2026 rules|for (this|a) 2026 race read|engineering layer|that matters|key read|strategy effect is simple|source confidence|race control says|replay note says|team radio says|source says|the feed says|best source note|confirmed by/i;
function sourceNote(input: Partial<RaceSourceNote> & Pick<RaceSourceNote, "id" | "driverNumbers" | "headline" | "summary">): RaceSourceNote { return { kind: "replay_annotation", category: "incident", status: "confirmed", lapNumber: 1, timestamp: "2026-05-03T20:01:00.000Z", confidence: 0.9, sourceLabel: "replay note", ...input }; }
function hadjarArc(): DriverRaceArc { return { driverNumber: 6, driverCode: "HAD", driverName: "Isack Hadjar", teamName: "Racing Bulls", startingPosition: 19, currentPosition: 14, netPositionChange: 5, highestPosition: 14, lowestPosition: 19, pitStops: 1, latestPitLap: 24, currentCompound: "HARD", tyreAge: 2, incidentKinds: [], incidentLapNumbers: [], incidentSummary: null, spinLap: null, contactLap: null, damageLap: null, hasDamageNote: false, hasSpinNote: false, hasContactNote: false, phase: "post_stop_recovery", headlineContext: "Isack Hadjar is working through traffic after the stop", shortContext: "Isack Hadjar stopped on lap 24 and is now P14.", unresolvedQuestion: "whether the newer tyres clear traffic quickly" }; }
async function ask(question: string, overrides: Partial<Parameters<typeof answerGroundedLiveQuestion>[0]> = {}) { return answerGroundedLiveQuestion({ question, session, track, drivers, incidents: [], sourceNotes: [], driverRaceArcs: [], moments: [], focus, conversationHistory: [], ...overrides }); }

describe("answerGroundedLiveQuestion", () => {
  it("answers pit status with pit lap, count, tyre, and position", async () => {
    const answer = await ask("did antonelli pit?");
    expect(answer.answer).toContain("Yes.");
    expect(answer.answer).toContain("Andrea Kimi Antonelli");
    expect(answer.answer).toContain("pitted on lap 27");
    expect(answer.answer).toContain("1st stop");
    expect(answer.answer).toContain("Hard tyres");
    expect(answer.answer).toContain("P5");
  });

  it("does not invent the damaged part", async () => {
    const answer = await ask("what damage did hamilton get?", { incidents: [hamiltonIncident], sourceNotes: [sourceNote({ id: "note-ham-col", driverNumbers: [44], headline: hamiltonIncident.headline, summary: hamiltonIncident.summary })] });
    expect(answer.answer.toLowerCase()).toContain("exact damaged part is not confirmed yet");
    expect(answer.answer.toLowerCase()).not.toContain("front wing");
  });

  it("answers beginner F1 terms directly", async () => {
    const delta = await ask("what is delta?");
    const apex = await ask("what is apex?");
    const braking = await ask("what is braking zone?");
    expect(delta.intent).toBe("term_explain");
    expect(delta.answer).toContain("Delta means a time difference");
    expect(delta.answer).toContain("Engineers use it");
    expect(delta.answer).not.toContain("In this moment");
    expect(apex.intent).toBe("term_explain");
    expect(apex.answer).toContain("inside point of a corner");
    expect(braking.answer).toContain("tyre load");
    expect(braking.answer).not.toMatch(bannedChatPhrases);
  });

  it("explains safety car through the engineering effect", async () => {
    const answer = await ask("why does safety car make stops cheaper?");

    expect(answer.intent).toBe("term_explain");
    expect(answer.answer).toContain("pit loss");
    expect(answer.answer).toContain("costs less race time");
  });

  it("explains why drivers do not push every lap as an engineering question", async () => {
    const answer = await ask("why not push every lap?");
    const casual = await ask("why arent they going in speed?");

    expect(answer.intent).toBe("term_explain");
    expect(answer.answer).toContain("tyres can slide");
    expect(answer.answer).toContain("battery");
    expect(casual.intent).toBe("term_explain");
    expect(casual.answer).toContain("not always going full speed");
    expect(casual.answer).toContain("tyres, brakes, battery, and cooling");
    expect(casual.answer).not.toMatch(bannedChatPhrases);
  });

  it("answers normal-language tyre and following questions without dumping the race snapshot", async () => {
    const answer = await ask("how does following a car for too long hurt the tyres?");

    expect(answer.intent).toBe("term_explain");
    expect(answer.answer).toContain("messy air");
    expect(answer.answer).toContain("Sliding heats the tyre surface");
    expect(answer.answer).toContain("cool the tyres");
    expect(answer.answer).not.toContain("Charles Leclerc");
    expect(answer.answer).not.toContain("Weather:");
    expect(answer.answer).not.toMatch(bannedChatPhrases);
  });

  it("answers mixed driver and racecraft questions instead of falling into driver status", async () => {
    const answer = await ask("how does kimi have to work harder on straight? we can only overtake in the corners right?");

    expect(answer.intent).toBe("term_explain");
    expect(answer.source).toBe("deterministic");
    expect(answer.answer).toContain("built on the straight");
    expect(answer.answer).toContain("finished at the braking zone");
    expect(answer.answer).toContain("battery");
    expect(answer.answer).not.toContain("Andrea Kimi Antonelli is P5");
    expect(answer.answer).not.toContain("No pit stop is confirmed");
    expect(answer.answer).not.toContain("current tyre compound is not confirmed");
    expect(answer.answer).not.toMatch(bannedChatPhrases);
  });

  it("handles informal racecraft questions without needing exact glossary wording", async () => {
    const pass = await ask("why cant kimi just pass leclerc in the corner?");
    const tow = await ask("if the tow is good why not sit behind forever?");
    const backOff = await ask("why is he backing off if he looks faster?", { contextDriverNumber: 12 });
    const dirtyAir = await ask("whats the difference between tow and dirty air?");

    expect(pass.intent).toBe("term_explain");
    expect(pass.answer).toContain("get close before braking");
    expect(pass.answer).toContain("battery");
    expect(pass.answer).not.toContain("No pit stop is confirmed");
    expect(tow.intent).toBe("term_explain");
    expect(tow.answer).toContain("get close, use the tow, make the move quickly");
    expect(tow.answer).toContain("cool the tyres");
    expect(backOff.intent).toBe("term_explain");
    expect(backOff.answer).toContain("tyres can slide");
    expect(dirtyAir.intent).toBe("term_explain");
    expect(dirtyAir.answer).toContain("tow helps on the straight");
    expect(dirtyAir.answer).toContain("Dirty air hurts in the corners");
  });

  it("answers 2026-era terms without stiff regulation wording", async () => {
    const drs = await ask("what is DRS?");
    const energy = await ask("why save battery?");

    expect(drs.intent).toBe("term_explain");
    expect(drs.answer).toContain("older F1");
    expect(drs.answer).toContain("aero mode");
    expect(drs.answer).not.toMatch(bannedChatPhrases);
    expect(energy.answer).toContain("Battery");
    expect(energy.answer).not.toMatch(bannedChatPhrases);
  });

  it("uses weather facts for rain questions", async () => {
    const answer = await ask("is it gonna rain?");
    expect(answer.intent).toBe("weather");
    expect(answer.answer).toContain("No rain is showing");
    expect(answer.answer).toContain("do not have a forward forecast");
    expect(answer.answer).toContain("heat, not rain");
  });

  it("answers tyre overview only from confirmed compounds", async () => {
    const answer = await ask("what tyres are they using?");
    expect(answer.intent).toBe("tyre_overview");
    expect(answer.answer).toContain("Confirmed tyres");
    expect(answer.answer).toContain("Andrea Kimi Antonelli");
    expect(answer.answer).toContain("Hard tyres");

    const missing = await ask("what tyres are they using?", {
      drivers: drivers.map((item) => ({ ...item, compound: null, tyreAge: null, stintTimeline: [] })),
    });
    expect(missing.answer).toContain("not confirmed");
    expect(missing.answer).not.toContain("Hard tyres");
  });

  it("keeps top-five tyre answers scoped to the top five", async () => {
    const answer = await ask("what tyres are the top 5 on?", {
      drivers: [
        driver({ driverNumber: 16, fullName: "Charles Leclerc", nameAcronym: "LEC", position: 1, compound: null }),
        driver({ driverNumber: 4, fullName: "Lando Norris", nameAcronym: "NOR", position: 2, compound: null }),
        driver({ driverNumber: 81, fullName: "Oscar Piastri", nameAcronym: "PIA", position: 3, compound: null }),
        driver({ driverNumber: 63, fullName: "George Russell", nameAcronym: "RUS", position: 4, compound: "HARD", tyreAge: 2 }),
        driver({ driverNumber: 44, fullName: "Lewis Hamilton", nameAcronym: "HAM", position: 5, compound: null }),
        driver({ driverNumber: 1, fullName: "Max Verstappen", nameAcronym: "VER", position: 8, compound: "HARD", tyreAge: 12 }),
      ],
    });

    expect(answer.intent).toBe("tyre_overview");
    expect(answer.answer).toContain("Current top 5");
    expect(answer.answer).toContain("George Russell");
    expect(answer.answer).not.toContain("Max Verstappen");
  });

  it("answers starting position and pronoun questions from race context", async () => {
    const explicit = await ask("where did hadjar start from?", { driverRaceArcs: [hadjarArc()] });
    const pronoun = await ask("where did he start from?", { contextDriverNumber: 6, driverRaceArcs: [hadjarArc()] });
    expect(explicit.intent).toBe("starting_position");
    expect(explicit.answer).toContain("started P19");
    expect(explicit.answer).toContain("now P14");
    expect(pronoun.answer).toContain("Isack Hadjar started P19");
  });

  it("answers who was at the front of the starting grid", async () => {
    const answer = await ask("who were in the front grid at the beginning of the race?", {
      drivers: [
        driver({ driverNumber: 16, fullName: "Charles LECLERC", nameAcronym: "LEC", position: 1, startingPosition: 1 }),
        driver({ driverNumber: 12, fullName: "Andrea Kimi ANTONELLI", nameAcronym: "ANT", position: 2, startingPosition: 2 }),
        driver({ driverNumber: 4, fullName: "Lando NORRIS", nameAcronym: "NOR", position: 3, startingPosition: 3 }),
        driver({ driverNumber: 81, fullName: "Oscar PIASTRI", nameAcronym: "PIA", position: 4, startingPosition: 4 }),
      ],
    });

    expect(answer.intent).toBe("starting_grid_overview");
    expect(answer.answer).toContain("The front of the grid was");
    expect(answer.answer).toContain("P1 Charles Leclerc (LEC)");
    expect(answer.answer).toContain("P2 Andrea Kimi Antonelli (ANT)");
  });

  it("answers why a damaged driver is not pitting without inventing the damaged part", async () => {
    const answer = await ask("why isnt hamilton pitting? he got his car damaged right?", {
      incidents: [hamiltonIncident],
      sourceNotes: [sourceNote({ id: "note-ham-col", driverNumbers: [44], headline: hamiltonIncident.headline, summary: hamiltonIncident.summary })],
    });

    expect(answer.intent).toBe("strategy_why");
    expect(answer.answer).toContain("Lewis Hamilton");
    expect(answer.answer).toContain("No stop is confirmed yet");
    expect(answer.answer).toContain("exact damaged part is not confirmed yet");
    expect(answer.answer).not.toContain("front wing");
  });

  it("connects race-control car-code incidents to driver chat even when driverNumbers are missing", async () => {
    const answer = await ask("why isnt hamilton pitting? he got his car damaged right?", {
      incidents: [hamiltonRaceControlIncident],
      sourceNotes: [
        sourceNote({
          id: "note-race-control-ham-col",
          kind: "race_control",
          category: "race_control",
          status: "unconfirmed",
          sourceLabel: "Race control",
          driverNumbers: [],
          headline: hamiltonRaceControlIncident.headline,
          summary: hamiltonRaceControlIncident.summary,
        }),
      ],
    });

    expect(answer.intent).toBe("strategy_why");
    expect(answer.answer).toContain("Lewis Hamilton");
    expect(answer.answer).toContain("Franco Colapinto");
    expect(answer.answer).toContain("No damaged part is confirmed yet");
    expect(answer.answer).toContain("No stop is confirmed yet");
    expect(answer.answer).not.toContain("front wing");
    expect(answer.answer).not.toMatch(bannedChatPhrases);
  });

  it("answers multi-driver incident questions without falling into unrelated context", async () => {
    const answer = await ask("what had happened to hamilton and franco?", {
      incidents: [hamiltonRaceControlIncident],
      sourceNotes: [
        sourceNote({
          id: "note-race-control-ham-col",
          kind: "race_control",
          category: "race_control",
          status: "unconfirmed",
          sourceLabel: "Race control",
          driverNumbers: [],
          headline: hamiltonRaceControlIncident.headline,
          summary: hamiltonRaceControlIncident.summary,
        }),
        sourceNote({
          id: "note-hadjar-unrelated",
          kind: "race_control",
          category: "race_control",
          status: "unconfirmed",
          sourceLabel: "Race control",
          driverNumbers: [],
          headline: "FIA STEWARDS: INCIDENT INVOLVING CAR 3 (VER)",
          summary: "FIA STEWARDS: INCIDENT INVOLVING CAR 3 (VER) WILL BE INVESTIGATED AFTER THE RACE.",
        }),
      ],
    });

    expect(answer.intent).toBe("incident_damage");
    expect(answer.answer).toContain("Lewis Hamilton");
    expect(answer.answer).toContain("Franco Colapinto");
    expect(answer.answer).toContain("had contact at Turn 11");
    expect(answer.answer).not.toContain("Isack Hadjar");
    expect(answer.answer).not.toContain("VER");
    expect(answer.answer).not.toMatch(bannedChatPhrases);
  });

  it("does not answer a two-driver question with an unrelated race-control note", async () => {
    const doubleYellow: IncidentEvent = {
      id: "double-yellow-sector-15",
      lapNumber: 3,
      timestamp: "2026-05-03T20:03:10.000Z",
      driverNumbers: [],
      kind: "yellow_flag",
      status: "confirmed",
      source: "race_control",
      confidence: 0.8,
      headline: "DOUBLE YELLOW IN TRACK SECTOR 15",
      summary: "DOUBLE YELLOW IN TRACK SECTOR 15",
      cause: null,
    };
    const answer = await ask("what happened between hamilton and franco?", { incidents: [doubleYellow] });

    expect(answer.intent).toBe("incident_damage");
    expect(answer.answer).toContain("Lewis Hamilton");
    expect(answer.answer).toContain("Franco Colapinto");
    expect(answer.answer).toContain("do not have a confirmed incident");
    expect(answer.answer).not.toContain("DOUBLE YELLOW");
  });

  it("answers the lap for a named two-driver contact instead of listing yellow flags", async () => {
    const doubleYellow: IncidentEvent = {
      id: "double-yellow-sector-18",
      lapNumber: 1,
      timestamp: "2026-05-03T20:00:05.000Z",
      driverNumbers: [],
      kind: "yellow_flag",
      status: "confirmed",
      source: "race_control",
      confidence: 0.8,
      headline: "DOUBLE YELLOW IN TRACK SECTOR 18",
      summary: "DOUBLE YELLOW IN TRACK SECTOR 18",
      cause: null,
    };
    const answer = await ask("in which lap did hamilton and franco had contact?", {
      incidents: [doubleYellow, hamiltonRaceControlIncident],
      sourceNotes: [
        sourceNote({
          id: "note-ham-col-lap-1",
          driverNumbers: [44, 43],
          headline: "Hamilton and Colapinto contact",
          summary: "Lewis Hamilton and Franco Colapinto made contact on lap 1.",
        }),
      ],
    });

    expect(answer.intent).toBe("incident_damage");
    expect(answer.answer).toContain("Lewis Hamilton");
    expect(answer.answer).toContain("Franco Colapinto");
    expect(answer.answer).toContain("lap 1");
    expect(answer.answer).not.toContain("Isack Hadjar");
    expect(answer.answer).not.toContain("Double yellow");
    expect(answer.answer).not.toContain("Yellow flag");
  });

  it("answers contact noted lap from source data, not a stale hero lap", async () => {
    const reviewed: IncidentEvent = {
      id: "race-control-ham-col-reviewed",
      lapNumber: 4,
      timestamp: "2026-05-03T20:04:00.000Z",
      driverNumbers: [],
      kind: "no_further_action",
      status: "resolved",
      source: "race_control",
      confidence: 0.98,
      headline: "FIA STEWARDS: TURN 11 INCIDENT INVOLVING CARS 43 (COL) AND 44 (HAM) REVIEWED NO FURTHER INVESTIGATION - CAUSING A COLLISION",
      summary: "FIA STEWARDS: TURN 11 INCIDENT INVOLVING CARS 43 (COL) AND 44 (HAM) REVIEWED NO FURTHER INVESTIGATION - CAUSING A COLLISION",
      cause: null,
    };
    const answer = await ask("in which lap did franco and hamilton made contact?", {
      incidents: [hamiltonRaceControlIncident, reviewed],
      contextDriverLabel: "Lap 6: unrelated incident involving other cars",
    });

    expect(answer.answer).toContain("Lewis Hamilton");
    expect(answer.answer).toContain("Franco Colapinto");
    expect(answer.answer).toContain("noted on lap 3");
    expect(answer.answer).toContain("reviewed on lap 4");
    expect(answer.answer).not.toContain("lap 6");
  });

  it("uses the visible hero context for a two-driver incident when the source window has moved on", async () => {
    const doubleYellow: IncidentEvent = {
      id: "double-yellow-sector-15",
      lapNumber: 3,
      timestamp: "2026-05-03T20:03:10.000Z",
      driverNumbers: [],
      kind: "yellow_flag",
      status: "confirmed",
      source: "race_control",
      confidence: 0.8,
      headline: "DOUBLE YELLOW IN TRACK SECTOR 15",
      summary: "DOUBLE YELLOW IN TRACK SECTOR 15",
      cause: null,
    };
    const answer = await ask("what happened between hamilton and franco?", {
      incidents: [doubleYellow],
      contextDriverLabel: "Lap 3: Franco Colapinto and Lewis Hamilton collision noted. Race control is reviewing contact between Franco Colapinto and Lewis Hamilton.",
    });

    expect(answer.intent).toBe("incident_damage");
    expect(answer.answer).toContain("Lewis Hamilton");
    expect(answer.answer).toContain("Franco Colapinto");
    expect(answer.answer).toContain("involved in contact");
    expect(answer.answer).not.toContain("damaged part");
    expect(answer.answer).not.toContain("DOUBLE YELLOW");
    expect(answer.answer).not.toMatch(bannedChatPhrases);
  });

  it("answers what happened to a driver without adding damage caveats unless asked", async () => {
    const answer = await ask("what happened to verstappen?", {
      sourceNotes: [
        sourceNote({
          id: "note-ver-drop",
          kind: "timing",
          category: "timing",
          sourceLabel: "Timing",
          driverNumbers: [1],
          headline: "Max Verstappen lost places",
          summary: "VER has dropped from P2 to P9. Timing confirms the position loss, but the cause is not confirmed.",
        }),
      ],
    });

    expect(answer.intent).toBe("incident_damage");
    expect(answer.answer).toContain("dropped from P2 to P9");
    expect(answer.answer).toContain("reason is not confirmed yet");
    expect(answer.answer).not.toContain("damaged part");
    expect(answer.answer).not.toContain("damage detail");
  });

  it("does not treat 'not a damage diagnosis' telemetry as confirmed damage", async () => {
    const answer = await ask("what happened to verstappen?", {
      sourceNotes: [
        sourceNote({
          id: "note-ver-telemetry",
          kind: "telemetry",
          category: "telemetry",
          sourceLabel: "Telemetry",
          driverNumbers: [1],
          headline: "Max VERSTAPPEN has a pace drop",
          summary: "Max VERSTAPPEN lost about 47.4s versus their recent lap rhythm on lap 6; speed-trap peak is about 147 km/h lower than the recent median. This is a clue, not a damage diagnosis by itself.",
        }),
      ],
    });

    expect(answer.intent).toBe("incident_damage");
    expect(answer.answer).toContain("lost about 47.4s");
    expect(answer.answer).toContain("does not name the cause");
    expect(answer.answer).not.toContain("has damage to manage");
    expect(answer.answer).not.toContain("damaged part");
  });

  it("lists incident overview without latching onto focus/context driver", async () => {
    const verstappenSpin: IncidentEvent = {
      id: "ver-spin",
      lapNumber: 1,
      timestamp: "2026-05-03T20:01:05.000Z",
      driverNumbers: [1],
      kind: "spin",
      status: "confirmed",
      source: "replay_annotation",
      confidence: 0.9,
      headline: "Verstappen spun",
      summary: "Max Verstappen spun on lap 1 and dropped into traffic.",
      cause: "Opening-lap spin",
    };
    const answer = await ask("what all incidents had occurred till now?", {
      focus: { type: "driver", value: "6", label: "Isack Hadjar" },
      contextDriverNumber: 6,
      contextDriverLabel: "Isack Hadjar is within 0.24s of the car ahead.",
      incidents: [verstappenSpin, hamiltonIncident],
    });

    expect(answer.intent).toBe("incident_damage");
    expect(answer.answer).toContain("So far:");
    expect(answer.answer).toContain("Max Verstappen spun");
    expect(answer.answer).toContain("Lewis Hamilton and Franco Colapinto made contact");
    expect(answer.answer).not.toContain("Isack Hadjar started");
    expect(answer.answer).not.toMatch(bannedChatPhrases);
  });

  it("matches first-name questions to the right driver", async () => {
    const answer = await ask("where is franco?");
    expect(answer.answer).toContain("Franco Colapinto");
    expect(answer.answer).not.toContain("Isack Hadjar");
  });

  it("uses a ready radio transcript as the strongest damage source", async () => {
    const radioNote = sourceNote({
      id: "note-radio-ham",
      kind: "team_radio",
      category: "radio",
      sourceLabel: "Team radio",
      transcriptStatus: "ready",
      transcriptText: "I have front wing damage after the contact.",
      driverNumbers: [44],
      headline: "Hamilton radio",
      summary: "Radio transcript is ready.",
    });
    const answer = await ask("what damage did hamilton get?", { sourceNotes: [radioNote] });

    expect(answer.intent).toBe("incident_damage");
    expect(answer.answer).toContain("front wing damage");
    expect(answer.answer).not.toMatch(bannedChatPhrases);
  });

  it("does not guess radio content before transcription", async () => {
    const radioNote = sourceNote({
      id: "note-radio-pending-ham",
      kind: "team_radio",
      category: "radio",
      sourceLabel: "Team radio",
      transcriptStatus: "pending",
      driverNumbers: [44],
      headline: "Hamilton radio clip",
      summary: "Team radio clip is available for this moment.",
    });
    const answer = await ask("what did hamilton say on radio?", { sourceNotes: [radioNote] });

    expect(answer.intent).toBe("incident_damage");
    expect(answer.answer).toContain("not transcribed yet");
    expect(answer.answer).not.toContain("front wing");
  });

  it("uses driver race context for broad driver questions", async () => {
    const answer = await ask("what is happening with Hadjar?", { driverRaceArcs: [hadjarArc()] });
    expect(answer.intent).toBe("unknown_general");
    expect(answer.answer).toContain("Isack Hadjar started P19");
    expect(answer.answer).toContain("lap 24");
    expect(answer.answer).not.toContain("Ask me about");
  });

  it("gives useful race context for broad questions", async () => {
    const answer = await ask("what should I understand here?");
    expect(answer.intent).toBe("unknown_general");
    expect(answer.answer).toContain("Andrea Kimi Antonelli leads");
    expect(answer.answer).not.toContain("I do not have enough grounded race data");
    expect(answer.answer).not.toMatch(bannedChatPhrases);
  });

  it("answers source inventory questions directly", async () => {
    const answer = await ask("what sources do you have for this race?", {
      sourceNotes: [
        sourceNote({ id: "note-rc", kind: "race_control", category: "race_control", sourceLabel: "Race control", driverNumbers: [], headline: "Race control note", summary: "Race control note" }),
        sourceNote({ id: "note-radio", kind: "team_radio", category: "radio", sourceLabel: "Team radio", transcriptStatus: "pending", driverNumbers: [44], headline: "Radio clip", summary: "Team radio clip is available." }),
      ],
    });

    expect(answer.answer).toContain("I have live timing");
    expect(answer.answer).toContain("Race control notes");
    expect(answer.answer).toContain("Radio clips");
    expect(answer.answer).toContain("Timing alone only proves the position change");
  });

  it("does not speculate on movement causes when timing lacks a source", async () => {
    const answer = await ask("why did Nico lose 12 places?", { sourceNotes: [sourceNote({ id: "note-timing-pos-27", kind: "timing", category: "timing", driverNumbers: [27], headline: "Nico Hulkenberg has lost 12 places", summary: "HUL has dropped from P10 to P22. Timing confirms the position loss, but this feed does not confirm the cause." })] });
    expect(answer.intent).toBe("driver_movement");
    expect(answer.answer).toContain("dropped from P10 to P22");
    expect(answer.answer).toContain("reason is not confirmed yet");
    expect(answer.answer).not.toContain("traffic, damage");
  });
});

describe("validatePolishDoesNotAddFacts", () => {
  it("rejects a polished answer that adds an unsupported driver", () => {
    const ok = validatePolishDoesNotAddFacts({ polished: "Yes. Max Verstappen pitted on lap 27.", factPack: { intent: "pit_status", question: "did antonelli pit?", draftAnswer: "Yes. Andrea Kimi Antonelli pitted on lap 27.", confidence: "confirmed", factText: "Andrea Kimi Antonelli ANT pitStopHistory lap 27", driverNames: ["Andrea Kimi Antonelli", "ANT"] }, knownDrivers: drivers });
    expect(ok).toBe(false);
  });

  it("rejects polished answers with banned robotic phrases", () => {
    const ok = validatePolishDoesNotAddFacts({ polished: "Under the 2026 rules, this is the engineering layer.", factPack: { intent: "term_explain", question: "why are they slow?", draftAnswer: "They are not always going full speed because tyres and battery have limits.", confidence: "confirmed", factText: "tyres battery 2026 energy", driverNames: [] }, knownDrivers: drivers });
    expect(ok).toBe(false);
  });
});
