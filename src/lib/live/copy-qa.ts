export const bannedRaceCopyPhrases = [
  "opening incidents reshape the race",
  "the strategy effect is simple",
  "that matters",
  "key read",
  "evidence",
  "tradeoff",
  "what happens next",
  "source confidence",
  "close behind too",
  "clean air now belongs",
  "the useful part is the road ahead",
  "the team has to keep racing",
  "every close fight more expensive",
];

export function flaggedRaceCopy(value: string) {
  const normalized = value.toLowerCase();
  return bannedRaceCopyPhrases.filter((phrase) => normalized.includes(phrase));
}

export function raceCopyIsClean(value: string) {
  return flaggedRaceCopy(value).length === 0;
}
