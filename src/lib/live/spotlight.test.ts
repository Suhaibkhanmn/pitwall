import { describe, expect, it } from "vitest";

import { flaggedRaceCopy } from "@/lib/live/copy-qa";
import {
  createSpotlightDecisionState,
  decideSpotlightStory,
  type SpotlightCandidate,
} from "@/lib/live/spotlight";

function candidate(overrides: Partial<SpotlightCandidate> & Pick<SpotlightCandidate, "id">): SpotlightCandidate {
  const { id, ...rest } = overrides;
  const answer = overrides.answer ?? "Charles Leclerc leads while the group behind stays close.";
  const stakes = overrides.stakes ?? "The leader wants clean pace; the chaser wants pressure without spending the tyres too early.";

  return {
    id,
    kind: "close_battle",
    questionKind: "attack_window",
    driverNumber: 16,
    teamName: "Ferrari",
    question: "Can the chaser force the leader to defend?",
    answer,
    stakes,
    headline: answer,
    summary: answer,
    why: stakes,
    score: 80,
    priority: 5,
    confidence: 0.8,
    immediate: false,
    involvedDriverNumbers: [16, 12],
    publishability: "change",
    publishReason: "Gap crossed the pressure threshold.",
    evidence: ["Lap: 1/57", "Leader: LEC", "Pressure: ANT on LEC"],
    storyFamily: "front_pack",
    eventStrength: "publishable",
    interruptReason: null,
    leaderDriverNumber: 16,
    primaryPressureDriverNumber: 12,
    primaryTargetDriverNumber: 16,
    strategyAngle: "attack_pressure",
    copyVariantKey: "test",
    normalizedCopyKey: "test",
    ...rest,
  };
}

describe("decideSpotlightStory cadence", () => {
  it("does not publish a normal opening-lap card before 10 seconds", () => {
    let state = createSpotlightDecisionState();

    const first = decideSpotlightStory({
      candidates: [candidate({ id: "front-pack-a", answer: "Lap 1 first card." })],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });
    state = first.state;

    const second = decideSpotlightStory({
      candidates: [candidate({ id: "front-pack-b", answer: "Lap 1 second card." })],
      state,
      nowMs: 5_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(second.published).toBe(false);
    expect(second.story.storyId).toBe("front-pack-a");
    expect(second.story.answer).toBe("Lap 1 first card.");
  });

  it("publishes a scheduled opening-lap card around the target refresh", () => {
    let state = createSpotlightDecisionState();

    state = decideSpotlightStory({
      candidates: [candidate({ id: "front-pack-a" })],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const next = decideSpotlightStory({
      candidates: [
        candidate({
          id: "midfield-pack-b",
          kind: "gap_swing",
          questionKind: "pack_shuffle",
          storyFamily: "midfield_pack",
          strategyAngle: "track_position",
          score: 90,
        }),
      ],
      state,
      nowMs: 12_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(next.published).toBe(true);
    expect(next.story.storyId).toBe("midfield-pack-b");
    expect(next.story.publishMode).toBe("scheduled_read");
  });

  it("freezes visible text on non-published same-story updates", () => {
    let state = createSpotlightDecisionState();

    state = decideSpotlightStory({
      candidates: [candidate({ id: "front-pack-a", answer: "Frozen visible answer." })],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const next = decideSpotlightStory({
      candidates: [candidate({ id: "front-pack-a", answer: "Updated raw answer that should not be visible." })],
      state,
      nowMs: 3_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(next.published).toBe(false);
    expect(next.story.answer).toBe("Frozen visible answer.");
  });

  it("does not publish another close-battle lane back to back", () => {
    let state = createSpotlightDecisionState();
    const repeatedAnswer = "Carlos Sainz (SAI) is close enough to attack Pierre Gasly (GAS) if the car ahead makes a small mistake. ALB and OCO are close behind too.";
    const repeatedStakes = "Early passes are valuable because they buy cleaner laps before the pack spreads and the easy tow disappears.";

    state = decideSpotlightStory({
      candidates: [
        candidate({
          id: "attack-a",
          questionKind: "attack_window",
          answer: repeatedAnswer,
          stakes: repeatedStakes,
          evidence: ["Lap: 1/57", "Pressure: SAI on GAS", "Gap ahead: 0.3s"],
          normalizedCopyKey: "repeated-template",
        }),
      ],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const next = decideSpotlightStory({
      candidates: [
        candidate({
          id: "attack-b",
          questionKind: "attack_window",
          answer: repeatedAnswer,
          stakes: repeatedStakes,
          evidence: ["Lap: 1/57", "Pressure: PER on STR", "Gap ahead: 0.2s"],
          normalizedCopyKey: "repeated-template",
          score: 90,
        }),
      ],
      state,
      nowMs: 12_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(next.published).toBe(false);
    expect(next.story.storyId).toBe("attack-a");
    expect(next.state.pendingStory).toBeNull();
  });

  it("queues a normal incident during the opening hold", () => {
    let state = createSpotlightDecisionState();

    state = decideSpotlightStory({
      candidates: [candidate({ id: "front-pack-a" })],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const incident = candidate({
      id: "incident-ver-spin",
      kind: "incident",
      questionKind: "big_mover",
      answer: "Max Verstappen spun on lap 1 and dropped into recovery traffic.",
      stakes: "The race is now about clearing cars without overheating the tyres.",
      publishability: "consequence",
      eventStrength: "major",
      interruptReason: "Max Verstappen spun.",
      involvedDriverNumbers: [1],
      driverNumber: 1,
      evidence: ["Lap: 1/57", "Source: replay annotation", "Driver: Max Verstappen"],
      storyFamily: "lower_pack",
    });

    const next = decideSpotlightStory({
      candidates: [incident],
      state,
      nowMs: 1_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(next.published).toBe(false);
    expect(next.story.storyId).toBe("front-pack-a");
    expect(next.state.pendingStory?.storyId).toBe("incident-ver-spin");
  });

  it("publishes the queued incident when the readable hold expires", () => {
    let state = createSpotlightDecisionState();

    state = decideSpotlightStory({
      candidates: [candidate({ id: "front-pack-a" })],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const incident = candidate({
      id: "incident-ham-col",
      kind: "incident",
      questionKind: "big_mover",
      answer: "Lewis Hamilton and Franco Colapinto made contact on lap 1.",
      stakes: "Hamilton has damage to manage, so close fights can cost more lap time.",
      publishability: "consequence",
      eventStrength: "major",
      interruptReason: "Hamilton and Colapinto made contact.",
      involvedDriverNumbers: [44, 43],
      driverNumber: 44,
      evidence: ["Lap: 1/57", "Source: replay annotation"],
      storyFamily: "lower_pack",
    });

    state = decideSpotlightStory({
      candidates: [incident],
      state,
      nowMs: 3_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const next = decideSpotlightStory({
      candidates: [incident],
      state,
      nowMs: 12_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(next.published).toBe(true);
    expect(next.story.storyId).toBe("incident-ham-col");
    expect(next.story.startedAtMs).toBe(12_000);
    expect(next.state.pendingStory).toBeNull();
  });

  it("drops a queued opening story if the replay has moved too far ahead", () => {
    let state = createSpotlightDecisionState();

    state = decideSpotlightStory({
      candidates: [candidate({ id: "front-pack-a" })],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const oldLapStory = candidate({
      id: "lap-one-pending",
      answer: "Lap one fight that should be stale by lap five.",
      evidence: ["Lap: 1/57"],
      score: 95,
    });

    state = decideSpotlightStory({
      candidates: [oldLapStory],
      state,
      nowMs: 3_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const currentLapStory = candidate({
      id: "lap-five-current",
      kind: "gap_swing",
      questionKind: "pack_shuffle",
      storyFamily: "midfield_pack",
      strategyAngle: "track_position",
      answer: "Current lap five fight.",
      evidence: ["Lap: 5/57"],
      score: 80,
    });

    const next = decideSpotlightStory({
      candidates: [currentLapStory],
      state,
      nowMs: 12_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(next.published).toBe(true);
    expect(next.story.storyId).toBe("lap-five-current");
    expect(next.state.pendingStory).toBeNull();
  });

  it("still lets safety car interrupt immediately", () => {
    let state = createSpotlightDecisionState();

    state = decideSpotlightStory({
      candidates: [candidate({ id: "front-pack-a" })],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const safetyCar = candidate({
      id: "cheap-stop-window",
      kind: "safety_car",
      questionKind: "cheap_stop",
      answer: "The safety car has bunched the field.",
      stakes: "A stop can cost less under neutralized pace.",
      publishability: "risk",
      eventStrength: "major",
      interruptReason: "Safety car changes pit loss.",
      involvedDriverNumbers: [],
      driverNumber: null,
      evidence: ["Lap: 1/57", "Track status: SC"],
      storyFamily: "neutralized_race",
    });

    const next = decideSpotlightStory({
      candidates: [safetyCar],
      state,
      nowMs: 1_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(next.published).toBe(true);
    expect(next.decision).toBe("interrupt");
    expect(next.story.kind).toBe("safety_car");
  });

  it("queues a normal multi-position swing during the readable hold", () => {
    let state = createSpotlightDecisionState();

    state = decideSpotlightStory({
      candidates: [candidate({ id: "front-pack-a" })],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const positionSwing = candidate({
      id: "position-swing-ver",
      kind: "position_loss",
      questionKind: "big_mover",
      answer: "Max Verstappen has dropped five places and is now in traffic.",
      stakes: "Recovery traffic makes the first stint harder because each pass costs tyre life.",
      publishability: "consequence",
      eventStrength: "major",
      interruptReason: "Position swing.",
      involvedDriverNumbers: [1],
      driverNumber: 1,
      evidence: ["Lap: 1/57", "Position: P10 to P15"],
      storyFamily: "lower_pack",
    });

    const next = decideSpotlightStory({
      candidates: [positionSwing],
      state,
      nowMs: 3_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(next.published).toBe(false);
    expect(next.story.storyId).toBe("front-pack-a");
    expect(next.state.pendingStory?.storyId).toBe("position-swing-ver");
  });

  it("prefers a different story over repeated position-gain wording", () => {
    let state = createSpotlightDecisionState();

    const firstMover = candidate({
      id: "big-mover-str",
      kind: "overtake",
      questionKind: "big_mover",
      storyFamily: "lower_pack",
      strategyAngle: "track_position",
      eventStrength: "major",
      answer: "Lance STROLL (STR) jumps from P19 to P16. That changes the traffic picture for the whole stint.",
      stakes: "Lance STROLL (STR) now has Arvid LINDBLAD (LIN) ahead. If the gap stays small, this becomes the next fight rather than a settled gain.",
      evidence: ["Lap: 1/57", "Driver: Lance STROLL (STR)", "Position: P19 to P16"],
      normalizedCopyKey: "driver jumps traffic picture next fight",
      score: 120,
    });

    state = decideSpotlightStory({
      candidates: [firstMover],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    }).state;

    const repeatedMover = candidate({
      id: "big-mover-per",
      kind: "overtake",
      questionKind: "big_mover",
      storyFamily: "lower_pack",
      strategyAngle: "track_position",
      eventStrength: "major",
      answer: "Sergio PEREZ (PER) jumps from P19 to P17. That changes the traffic picture for the whole stint.",
      stakes: "Sergio PEREZ (PER) now has Lance STROLL (STR) ahead. If the gap stays small, this becomes the next fight rather than a settled gain.",
      evidence: ["Lap: 2/57", "Driver: Sergio PEREZ (PER)", "Position: P19 to P17"],
      normalizedCopyKey: "driver jumps traffic picture next fight",
      score: 140,
    });

    const attackStory = candidate({
      id: "midfield-attack-window",
      kind: "close_battle",
      questionKind: "attack_window",
      storyFamily: "midfield_pack",
      strategyAngle: "attack_pressure",
      eventStrength: "publishable",
      answer: "George Russell is close enough to hurry the car ahead into the braking zone.",
      stakes: "The defender has to protect the inside line without giving away corner exit.",
      evidence: ["Lap: 2/57", "Pressure: RUS on NOR"],
      normalizedCopyKey: "driver close braking zone defender line",
      score: 90,
    });

    const next = decideSpotlightStory({
      candidates: [repeatedMover, attackStory],
      state,
      nowMs: 12_000,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(next.published).toBe(true);
    expect(next.story.storyId).toBe("midfield-attack-window");
  });

  it("keeps selected candidate specifics in the rendered story", () => {
    const state = createSpotlightDecisionState();
    const selected = candidate({
      id: "incident-ham-col",
      kind: "incident",
      questionKind: "big_mover",
      answer: "Lewis Hamilton and Franco Colapinto made contact on lap 1.",
      stakes: "Hamilton now has damage to manage, so close fights can cost more lap time.",
      publishability: "consequence",
      eventStrength: "major",
      interruptReason: "Hamilton and Colapinto made contact.",
      involvedDriverNumbers: [44, 43],
      driverNumber: 44,
      evidence: ["Lap: 1/57", "Source: replay annotation", "Cause: opening-lap contact"],
      storyFamily: "lower_pack",
    });

    const decision = decideSpotlightStory({
      candidates: [selected],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(decision.story.storyId).toBe("incident-ham-col");
    expect(decision.story.involvedDriverNumbers).toEqual([44, 43]);
    expect(decision.story.evidence).toContain("Source: replay annotation");
    expect(flaggedRaceCopy(`${decision.story.question} ${decision.story.answer} ${decision.story.stakes}`)).toEqual([]);
  });

  it("keeps neutralized stop headlines synced with the stop-window body", () => {
    const state = createSpotlightDecisionState();
    const decision = decideSpotlightStory({
      candidates: [
        candidate({
          id: "cheap-stop-window",
          kind: "safety_car",
          questionKind: "cheap_stop",
          question: "RUS has a cheap stop window",
          answer:
            "RUS is in a high-pressure stop window on ageing tyres: projected pit loss is 11s and rejoin traffic risk is low with about 1.8s/lap of fresh-tyre gain.",
          stakes: "Estimated pit loss: 11s; Projected rejoin: P7; Traffic risk: low; Projected fresh-tyre gain: 1.8s/lap",
          driverNumber: 63,
          evidence: ["Lap: 7/57", "Estimated pit loss: 11s", "Projected rejoin: P7"],
          storyFamily: "neutralized_race",
          strategyAngle: "neutralized",
          eventStrength: "major",
          publishability: "risk",
        }),
      ],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(decision.story.question).toBe("Lap 7: RUS has a cheaper stop window");
    expect(decision.story.answer).toContain("RUS is in a high-pressure stop window");
    expect(decision.story.stakes).toContain("Projected rejoin: P7");
  });

  it("does not put the leader in the headline for an unrelated pack fight", () => {
    const state = createSpotlightDecisionState();
    const decision = decideSpotlightStory({
      candidates: [
        candidate({
          id: "front-pack-bor-alo",
          kind: "gap_swing",
          questionKind: "pack_shuffle",
          storyFamily: "front_pack",
          answer: "Charles Leclerc leads. Gabriel Bortoleto is 0.23s behind Fernando Alonso.",
          stakes: "A clean pass here is worth more than waiting until the field spreads out.",
          evidence: ["Lap: 1/57", "Leader: LEC", "Pressure: BOR on ALO"],
          strategyAngle: "attack_pressure",
        }),
      ],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(decision.story.question).toBe("Lap 1: BOR closes on ALO");
  });

  it("does not pad pack-fight body copy with generic nearby cars", () => {
    const state = createSpotlightDecisionState();
    const decision = decideSpotlightStory({
      candidates: [
        candidate({
          id: "front-pack-per-bor",
          kind: "gap_swing",
          questionKind: "pack_shuffle",
          storyFamily: "front_pack",
          answer: "Sergio Perez (PER) is 0.26s behind Gabriel Bortoleto (BOR) for P2.",
          stakes: "This is the early window: attack now, or get stuck in the train.",
          evidence: ["Lap: 1/57", "Leader: LEC", "Pressure: PER on BOR"],
          strategyAngle: "attack_pressure",
        }),
      ],
      state,
      nowMs: 0,
      minHoldMs: 10_000,
      maxHoldMs: 15_000,
      publishIntervalMs: 12_000,
    });

    expect(decision.story.answer).not.toMatch(/close behind too/i);
  });
});
