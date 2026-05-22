"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Flag,
  Gauge,
  Layers3,
  MessageSquareText,
  Radio,
  RefreshCcw,
  Sparkles,
  Timer,
  Users,
} from "lucide-react";

import { cn } from "@/lib/utils";
import type { ExplanationResponse, FocusContext, SessionContextPayload, TimelineEvent } from "@/lib/types";

interface SessionReplayClientProps {
  context: SessionContextPayload;
}

interface ChatItem {
  role: "user" | "assistant";
  content: string;
}

type EventPreset = "story" | "strategy" | "track" | "all";

interface StoryChapter {
  id: string;
  title: string;
  description: string;
  events: TimelineEvent[];
}

const focusTypeLabels: Record<FocusContext["type"], string> = {
  field: "Whole field",
  team: "Team wall",
  driver: "Driver radio",
};

const presetLabels: Record<EventPreset, string> = {
  story: "Story mode",
  strategy: "Strategy",
  track: "Track control",
  all: "Everything",
};

const quickQuestions = [
  "Why did they stop this early?",
  "What were they trying to cover off?",
  "Why this tyre instead of the other one?",
];

function focusKey(focus: FocusContext) {
  return `${focus.type}:${focus.value ?? ""}`;
}

function filterEvents(events: TimelineEvent[], focus: FocusContext) {
  if (focus.type === "field") {
    return events;
  }

  if (focus.type === "team") {
    return events.filter((event) => event.teamName === focus.value || event.driverNumber === null);
  }

  return events.filter((event) => String(event.driverNumber) === focus.value || event.driverNumber === null);
}

function kindLabel(kind: TimelineEvent["kind"]) {
  return kind.replaceAll("_", " ");
}

function kindIcon(kind: TimelineEvent["kind"]) {
  if (kind === "radio") return <Radio className="h-4 w-4" />;
  if (kind === "pace_drop") return <Gauge className="h-4 w-4" />;
  return <Flag className="h-4 w-4" />;
}

function payloadString(event: TimelineEvent | null, key: string) {
  const value = event?.payload?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function radioTranscriptLabel(event: TimelineEvent | null) {
  if (event?.kind !== "radio") return null;
  const status = payloadString(event, "transcriptStatus") ?? "pending";
  if (status === "ready") return "Transcript ready";
  if (status === "failed") return "Transcript failed";
  return "Transcript pending";
}

function formatLap(event: TimelineEvent | null) {
  if (!event) {
    return "No moment selected";
  }

  return event.lapNumber ? `Lap ${event.lapNumber}` : "Trackside moment";
}

function eventPresetMatches(event: TimelineEvent, preset: EventPreset) {
  if (preset === "all") {
    return true;
  }

  if (preset === "track") {
    return ["safety_car", "virtual_safety_car", "yellow_flag", "red_flag", "radio", "warning", "investigation", "penalty", "no_further_action"].includes(event.kind);
  }

  if (preset === "strategy") {
    return ["pit_stop", "compound_change", "pace_drop", "overtake_window", "position_change", "incident", "spin", "contact", "damage"].includes(event.kind);
  }

  return (
    event.kind === "pit_stop" ||
    event.kind === "compound_change" ||
    event.kind === "safety_car" ||
    event.kind === "virtual_safety_car" ||
    event.kind === "incident" ||
    event.kind === "spin" ||
    event.kind === "contact" ||
    event.kind === "damage" ||
    event.kind === "pace_drop" ||
    event.kind === "position_change"
  );
}

function eventPriority(event: TimelineEvent) {
  const base: Partial<Record<TimelineEvent["kind"], number>> = {
    pit_stop: 100,
    compound_change: 95,
    incident: 98,
    spin: 98,
    contact: 98,
    damage: 94,
    penalty: 98,
    safety_car: 92,
    virtual_safety_car: 88,
    investigation: 84,
    warning: 78,
    pace_drop: 76,
    radio: 72,
    overtake_window: 68,
    position_change: 64,
    no_further_action: 58,
    stint_start: 44,
    yellow_flag: 40,
    red_flag: 96,
  };

  const compoundBonus = event.compoundFrom && event.compoundTo && event.compoundFrom !== event.compoundTo ? 12 : 0;
  const driverBonus = event.driverNumber ? 4 : 0;
  return (base[event.kind] ?? 50) + compoundBonus + driverBonus;
}

function buildStoryChapters(events: TimelineEvent[]) {
  if (events.length === 0) {
    return [];
  }

  const maxLap = Math.max(...events.map((event) => event.lapNumber ?? 0), 0);
  const earlyCutoff = maxLap > 0 ? Math.max(8, Math.round(maxLap * 0.25)) : 15;
  const middleCutoff = maxLap > 0 ? Math.round(maxLap * 0.7) : 40;

  const chapters: StoryChapter[] = [
    {
      id: "opening-phase",
      title: "Opening Phase",
      description: "Early tyre choices, first warning signs, and the start of the strategic shape.",
      events: [],
    },
    {
      id: "strategy-pivots",
      title: "Strategy Pivots",
      description: "The core race calls where teams start trading tyre life for position.",
      events: [],
    },
    {
      id: "late-race",
      title: "Late Race Pressure",
      description: "Closing decisions, late-race pace swings, and position-defence moments.",
      events: [],
    },
    {
      id: "track-control",
      title: "Track Control",
      description: "Flags, safety car periods, and race control interventions that reshape the race.",
      events: [],
    },
  ];

  for (const event of events) {
    if (["safety_car", "virtual_safety_car", "yellow_flag", "red_flag"].includes(event.kind)) {
      chapters[3].events.push(event);
      continue;
    }

    const lap = event.lapNumber ?? 0;
    if (lap <= earlyCutoff) {
      chapters[0].events.push(event);
      continue;
    }

    if (lap <= middleCutoff) {
      chapters[1].events.push(event);
      continue;
    }

    chapters[2].events.push(event);
  }

  return chapters.filter((chapter) => chapter.events.length > 0);
}

function pickFeaturedEvents(events: TimelineEvent[]) {
  const seenKinds = new Set<string>();

  return [...events]
    .sort((left, right) => eventPriority(right) - eventPriority(left) || left.sortKey - right.sortKey)
    .filter((event) => {
      const dedupeKey = `${event.kind}:${event.driverNumber ?? "field"}`;
      if (seenKinds.has(dedupeKey)) {
        return false;
      }

      seenKinds.add(dedupeKey);
      return true;
    })
    .slice(0, 5);
}

export function SessionReplayClient({ context }: SessionReplayClientProps) {
  const [focusType, setFocusType] = useState<FocusContext["type"]>("field");
  const [focus, setFocus] = useState<FocusContext>(context.focusOptions[0]);
  const [preset, setPreset] = useState<EventPreset>("story");
  const [selectedEventId, setSelectedEventId] = useState<string | null>(context.timelineEvents[0]?.eventId ?? null);
  const [explanation, setExplanation] = useState<ExplanationResponse | null>(null);
  const [question, setQuestion] = useState("");
  const [chatItems, setChatItems] = useState<ChatItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const focusChoices = context.focusOptions.filter((option) => option.type === focusType);
  const focusEvents = useMemo(() => filterEvents(context.timelineEvents, focus), [context.timelineEvents, focus]);
  const visibleEvents = useMemo(
    () => focusEvents.filter((event) => eventPresetMatches(event, preset)),
    [focusEvents, preset],
  );
  const selectedEvent = visibleEvents.find((event) => event.eventId === selectedEventId) ?? visibleEvents[0] ?? null;
  const featuredEvents = useMemo(() => pickFeaturedEvents(focusEvents), [focusEvents]);
  const storyChapters = useMemo(() => buildStoryChapters(visibleEvents), [visibleEvents]);

  useEffect(() => {
    const nextFocusChoices = context.focusOptions.filter((option) => option.type === focusType);
    const matchingFocus = nextFocusChoices.find((option) => focusKey(option) === focusKey(focus));

    if (!matchingFocus) {
      const fallbackFocus =
        nextFocusChoices[0] ??
        context.focusOptions.find((option) => option.type === "field") ??
        context.focusOptions[0];

      if (fallbackFocus) {
        setFocus(fallbackFocus);
      }
    }
  }, [context.focusOptions, focus, focusType]);

  useEffect(() => {
    if (!selectedEvent) {
      setSelectedEventId(null);
      return;
    }

    if (selectedEvent.eventId !== selectedEventId) {
      setSelectedEventId(selectedEvent.eventId);
    }
  }, [selectedEvent, selectedEventId]);

  useEffect(() => {
    if (!selectedEvent) {
      setExplanation(null);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    fetch("/api/explain", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionKey: context.session.sessionKey,
        focusContext: focus,
        eventId: selectedEvent.eventId,
      }),
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error((await response.json()).error ?? "Failed to explain this event.");
        }

        return response.json();
      })
      .then((payload: ExplanationResponse) => {
        if (!cancelled) {
          setExplanation(payload);
          setError(null);
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "Failed to explain this event.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [context.session.sessionKey, focus, selectedEvent]);

  async function askQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question.trim()) {
      return;
    }

    const currentQuestion = question.trim();
    setQuestion("");
    setChatItems((items) => [...items, { role: "user", content: currentQuestion }]);

    try {
      const response = await fetch("/api/explain", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionKey: context.session.sessionKey,
          focusContext: focus,
          eventId: selectedEvent?.eventId,
          manualQuestion: currentQuestion,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Failed to answer that question.");
      }

      const nextExplanation = payload as ExplanationResponse;
      setExplanation(nextExplanation);
      setChatItems((items) => [...items, { role: "assistant", content: nextExplanation.whyLikely }]);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to answer that question.");
    }
  }

  return (
    <main className="mx-auto min-h-screen w-full max-w-[1540px] px-5 py-8 sm:px-8 xl:px-10">
      <div className="mb-8 border-b border-[var(--line)] pb-8">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/"
                className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--panel-soft)] px-4 py-2 text-sm text-[var(--muted)] transition hover:border-[var(--accent-2)] hover:text-[var(--ink)]"
              >
                <ArrowLeft className="h-4 w-4" />
                Back to sessions
              </Link>
              <span className="rounded-full border border-[var(--line)] bg-[var(--panel-soft)] px-4 py-2 text-xs uppercase tracking-[0.12em] text-[var(--muted)]">
                Replay cockpit
              </span>
            </div>

            <div>
              <p className="section-label">Grand Prix replay</p>
              <h1 className="mt-3 text-5xl font-semibold tracking-[-0.035em] sm:text-6xl">
                {context.session.countryName} strategy board
              </h1>
              <p className="mt-5 max-w-3xl text-base leading-8 text-[var(--muted)] sm:text-lg">
                Rebuild the race one decision at a time. Pick a moment, lock onto a driver or team,
                and let Pitwall translate the pit lane logic into normal language.
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3 lg:min-w-[520px]">
            <div className="soft-card rounded-lg p-5">
              <p className="section-label">Circuit</p>
              <p className="mt-2 text-lg font-semibold">{context.session.circuitShortName}</p>
              <p className="mt-1 text-sm text-[var(--muted)]">{context.session.location}</p>
            </div>
            <div className="soft-card rounded-lg p-5">
              <p className="section-label">Replay date</p>
              <p className="mt-2 text-lg font-semibold">
                {new Date(context.session.dateStart).toLocaleDateString(undefined, {
                  dateStyle: "medium",
                })}
              </p>
              <p className="mt-1 text-sm text-[var(--muted)]">
                {new Date(context.session.dateStart).toLocaleTimeString(undefined, {
                  timeStyle: "short",
                })}
              </p>
            </div>
            <div className="soft-card rounded-lg p-5">
              <p className="section-label">Story density</p>
              <p className="mt-2 text-lg font-semibold">{focusEvents.length} moments</p>
              <p className="mt-1 text-sm text-[var(--muted)]">{featuredEvents.length} featured calls ready</p>
            </div>
          </div>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-[280px_minmax(0,1fr)_420px]">
        <aside className="h-fit xl:sticky xl:top-6">
          <div className="space-y-5">
            <div className="soft-card rounded-lg p-5">
              <div className="flex items-center gap-2 text-sm font-medium text-[var(--muted)]">
                <Layers3 className="h-4 w-4 text-[var(--accent)]" />
                Focus mode
              </div>
              <div className="mt-4 grid grid-cols-1 gap-2">
                {(Object.keys(focusTypeLabels) as Array<FocusContext["type"]>).map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => {
                      setFocusType(type);
                      setChatItems([]);
                    }}
                    className={cn(
                      "rounded-md px-4 py-3 text-left text-sm transition",
                      focusType === type
                        ? "bg-[var(--ink)] text-white"
                        : "bg-[var(--panel-soft)] text-[var(--muted)] hover:text-[var(--ink)]",
                    )}
                  >
                    {focusTypeLabels[type]}
                  </button>
                ))}
              </div>

              <div className="mt-3">
                <label className="section-label" htmlFor="focus-target">
                  Selected target
                </label>
                <select
                  id="focus-target"
                  className="mt-2 w-full rounded-md border border-[var(--line)] bg-[var(--panel-soft)] px-4 py-3 outline-none"
                  value={focusKey(focus)}
                  onChange={(event) => {
                    const nextFocus =
                      focusChoices.find((option) => focusKey(option) === event.target.value) ??
                      focusChoices[0] ??
                      context.focusOptions[0];
                    setFocus(nextFocus);
                    setChatItems([]);
                  }}
                >
                  {focusChoices.map((option) => (
                    <option key={focusKey(option)} value={focusKey(option)}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="soft-card rounded-lg p-5">
              <div className="flex items-center gap-2 text-sm font-medium text-[var(--muted)]">
                <Sparkles className="h-4 w-4 text-[var(--accent)]" />
                Featured moments
              </div>
              <div className="mt-3 space-y-2">
                {featuredEvents.map((event, index) => (
                  <button
                    key={event.eventId}
                    type="button"
                    onClick={() => setSelectedEventId(event.eventId)}
                    className={cn(
                      "w-full rounded-md border px-4 py-4 text-left transition",
                      selectedEvent?.eventId === event.eventId
                        ? "border-[var(--accent)]/45 bg-[var(--panel-strong)]"
                        : "border-[var(--line)] bg-[var(--panel-soft)] hover:border-[var(--accent-2)]",
                    )}
                  >
                    <p className="text-[11px] uppercase tracking-[0.2em] text-[var(--muted)]">
                      Highlight {index + 1} / {formatLap(event)}
                    </p>
                    <p className="mt-2 text-sm font-semibold">{event.title}</p>
                    <p className="mt-1 text-sm leading-6 text-[var(--muted)]">{event.summary}</p>
                  </button>
                ))}
              </div>
            </div>

            <div className="soft-card rounded-lg p-5">
              <div className="flex items-center gap-2 text-sm font-medium text-[var(--muted)]">
                <Timer className="h-4 w-4 text-[var(--accent)]" />
                Selected moment
              </div>
              <h2 className="mt-3 text-2xl font-semibold tracking-[-0.04em]">
                {selectedEvent?.title ?? "Choose an event"}
              </h2>
              <p className="mt-2 text-sm leading-7 text-[var(--muted)]">
                {selectedEvent?.summary ??
                  "The explanation panel will update as soon as you pick a race moment."}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <span className="pill text-xs uppercase tracking-[0.2em] text-[var(--muted)]">
                  {formatLap(selectedEvent)}
                </span>
                <span className="pill text-xs uppercase tracking-[0.2em] text-[var(--muted)]">
                  {selectedEvent ? kindLabel(selectedEvent.kind) : "Awaiting selection"}
                </span>
                {radioTranscriptLabel(selectedEvent) ? (
                  <span className="pill text-xs uppercase tracking-[0.2em] text-[var(--muted)]">
                    {radioTranscriptLabel(selectedEvent)}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </aside>

        <section className="min-w-0">
          <div className="flex flex-col gap-5 border-b border-[var(--line)] pb-5">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="section-label">Timeline</p>
                <h2 className="mt-2 text-4xl font-semibold tracking-[-0.03em]">Race story</h2>
                <p className="mt-3 text-base leading-7 text-[var(--muted)]">
                  Browse the replay as strategic chapters instead of one giant event feed.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-sm">
                <span className="pill text-[var(--muted)]">
                  <Users className="h-4 w-4" />
                  {focus.label}
                </span>
                <span className="pill text-[var(--muted)]">
                  <Flag className="h-4 w-4" />
                  {visibleEvents.length} visible
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {(Object.keys(presetLabels) as EventPreset[]).map((option) => (
                  <button
                  key={option}
                  type="button"
                  onClick={() => setPreset(option)}
                  className={cn(
                    "rounded-full px-4 py-2.5 text-sm transition",
                    preset === option
                      ? "bg-[var(--ink)] text-white"
                      : "border border-[var(--line)] bg-[var(--panel-soft)] text-[var(--muted)] hover:border-[var(--accent-2)] hover:text-[var(--ink)]",
                  )}
                >
                  {presetLabels[option]}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-6 grid max-h-[calc(100vh-14rem)] gap-7 overflow-y-auto pr-2">
            {storyChapters.length > 0 ? (
              storyChapters.map((chapter) => (
                <div key={chapter.id} className="space-y-3">
                  <div className="flex items-end justify-between gap-3 border-b border-[var(--line)] pb-3">
                    <div>
                      <p className="section-label">{chapter.title}</p>
                      <p className="mt-1 text-sm leading-6 text-[var(--muted)]">{chapter.description}</p>
                    </div>
                    <span className="rounded-full bg-black/5 px-3 py-1 text-xs text-[var(--muted)]">
                      {chapter.events.length} moments
                    </span>
                  </div>

                  <div className="grid gap-3">
                    {chapter.events.map((event) => {
                      const isActive = selectedEvent?.eventId === event.eventId;

                      return (
                        <button
                          key={event.eventId}
                          type="button"
                          onClick={() => setSelectedEventId(event.eventId)}
                          className={cn(
                            "soft-card rounded-lg px-5 py-5 text-left transition",
                            isActive
                              ? "border-[var(--accent)]/45 bg-[var(--panel-strong)] shadow-[0_12px_24px_rgba(0,0,0,0.08)]"
                              : "hover:-translate-y-0.5 hover:border-[var(--accent-2)]",
                          )}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="pill text-xs uppercase tracking-[0.18em] text-[var(--muted)]">
                                  {kindIcon(event.kind)}
                                  {kindLabel(event.kind)}
                                </span>
                                {event.driverNumber ? (
                                  <span className="rounded-full bg-[var(--accent)]/10 px-3 py-1 text-xs font-medium text-[var(--accent-3)]">
                                    Car {event.driverNumber}
                                  </span>
                                ) : null}
                                {event.teamName ? (
                                  <span className="rounded-full bg-black/5 px-3 py-1 text-xs text-[var(--muted)]">
                                    {event.teamName}
                                  </span>
                                ) : null}
                                {radioTranscriptLabel(event) ? (
                                  <span className="rounded-full bg-[var(--accent)]/10 px-3 py-1 text-xs font-medium text-[var(--accent-3)]">
                                    {radioTranscriptLabel(event)}
                                  </span>
                                ) : null}
                              </div>

                              <div>
                                <h3 className="text-lg font-semibold tracking-[-0.02em]">{event.title}</h3>
                                <p className="mt-2 max-w-3xl text-sm leading-7 text-[var(--muted)]">
                                  {event.summary}
                                </p>
                              </div>
                            </div>

                            <div className="text-right">
                              <p className="text-xs uppercase tracking-[0.18em] text-[var(--muted)]">
                                {event.lapNumber ? `Lap ${event.lapNumber}` : "Trackside"}
                              </p>
                              {(event.compoundFrom || event.compoundTo) && (
                                <p className="mt-2 text-sm font-medium text-[var(--muted-strong)]">
                                  {(event.compoundFrom ?? "Unknown").toUpperCase()} to{" "}
                                  {(event.compoundTo ?? "Unknown").toUpperCase()}
                                </p>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            ) : (
              <div className="soft-card rounded-lg p-5 text-sm leading-7 text-[var(--muted)]">
                No events matched this preset for the current focus. Try switching back to Story
                mode or broadening the focus to the whole field.
              </div>
            )}
          </div>
        </section>

        <aside className="soft-card flex h-fit flex-col rounded-lg p-5 xl:sticky xl:top-6">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] pb-5">
            <div>
              <p className="section-label">Explainer</p>
              <h2 className="mt-2 text-3xl font-semibold tracking-[-0.025em]">
                {selectedEvent?.title ?? "Pick an event"}
              </h2>
              <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
                {focus.label} / {formatLap(selectedEvent)}
              </p>
            </div>
            {isLoading ? (
              <span className="inline-flex items-center gap-2 rounded-full bg-[var(--accent)]/10 px-3 py-1 text-xs text-[var(--accent-3)]">
                <RefreshCcw className="h-3.5 w-3.5 animate-spin" />
                Thinking
              </span>
            ) : null}
          </div>

          <div className="mt-4 space-y-4">
            {error ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {error}
              </div>
            ) : null}

            {explanation ? (
              <>
                <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-strong)] p-5">
                  <div className="flex items-center justify-between gap-3">
                    <p className="section-label">What happened</p>
                    <span className="rounded-full bg-black/5 px-3 py-1 text-xs text-[var(--muted)]">
                      {Math.round(explanation.confidence * 100)}% / {explanation.source}
                    </span>
                  </div>
                  <p className="mt-3 text-sm leading-7">{explanation.whatHappened}</p>
                </div>

                <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-soft)] p-5">
                  <p className="section-label">Why this was likely the call</p>
                  <p className="mt-3 text-sm leading-7">{explanation.whyLikely}</p>
                </div>

                <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-soft)] p-5">
                  <p className="section-label">Tradeoff</p>
                  <p className="mt-3 text-sm leading-7">{explanation.tradeoff}</p>
                </div>

                <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-soft)] p-5">
                  <p className="section-label">Watch next</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {explanation.watchNext.map((item) => (
                      <span
                        key={item}
                        className="rounded-full bg-black/5 px-3 py-2 text-sm text-[var(--muted-strong)]"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-[var(--line)] bg-[var(--panel-soft)] p-5">
                  <p className="section-label">Supporting factors</p>
                  <div className="mt-3 space-y-3">
                    {explanation.factors.map((factor) => (
                      <div key={factor.id} className="rounded-lg border border-[var(--line)] bg-[var(--panel-strong)] px-3 py-3">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-sm font-semibold">{factor.label}</p>
                          <span className="font-mono text-xs text-[var(--muted)]">
                            {Math.round(factor.score * 100)}%
                          </span>
                        </div>
                        <p className="mt-2 text-sm leading-7 text-[var(--muted)]">{factor.summary}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="soft-card rounded-lg p-5 text-sm leading-7 text-[var(--muted)]">
                Pick a timeline event to see the strategic explanation.
              </div>
            )}
          </div>

          <div className="mt-5 rounded-lg border border-[var(--line)] bg-[var(--panel-strong)] p-5">
            <div className="flex items-center gap-2 text-sm font-medium text-[var(--muted)]">
              <MessageSquareText className="h-4 w-4 text-[var(--accent)]" />
              Ask follow-up questions
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {quickQuestions.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setQuestion(item)}
                  className="rounded-full bg-white px-3 py-2 text-sm text-[var(--muted)] transition hover:bg-[var(--panel-strong)]"
                >
                  {item}
                </button>
              ))}
            </div>
            <form onSubmit={askQuestion} className="mt-3 space-y-3">
              <textarea
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                rows={4}
                className="w-full rounded-lg border border-[var(--line)] bg-[var(--panel-soft)] px-4 py-3 outline-none"
                placeholder="Why hards instead of mediums here? What were they protecting against?"
              />
              <button
                type="submit"
                className="w-full rounded-full bg-[var(--ink)] px-4 py-3 text-sm font-medium text-white transition hover:opacity-90"
              >
                Ask Pitwall
              </button>
            </form>

            {chatItems.length > 0 ? (
              <div className="mt-4 space-y-3">
                {chatItems.map((item, index) => (
                  <div
                    key={`${item.role}-${index}`}
                    className={cn(
                      "rounded-lg px-4 py-3 text-sm leading-7",
                      item.role === "user"
                        ? "bg-[var(--ink)] text-white"
                        : "bg-white text-[var(--muted-strong)]",
                    )}
                  >
                    {item.content}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </aside>
      </div>
    </main>
  );
}
