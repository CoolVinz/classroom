export type ActivityKind = "quiz" | "discussion" | "poll" | "word-cloud" | "mystery-box" | "reaction-sprint";
export type PollMode = "private" | "walk";
export type PollSnapshot = { mode: PollMode; choices: string[] };
export type ReactionSelection = "first" | "last";
export type ReactionResult = { studentId: string; reactionMs: number; falseStart: boolean };
export type RaceResult = { studentId: string; finishMs: number; falseStart: boolean };
export type RaceStatus = "won" | "finished" | "did-not-finish" | "false-start" | "spectator";
export const avatarRaceSeconds = 15;

export function chooseReactionWinner(results: ReactionResult[], selection: ReactionSelection,
  chooseTie: (students: string[]) => string = (students) => students[Math.floor(Math.random() * students.length)]): string | null {
  const valid = results.filter((result) => !result.falseStart);
  if (!valid.length) return null;
  const edge = valid.reduce((best, result) => selection === "first"
    ? Math.min(best, result.reactionMs) : Math.max(best, result.reactionMs), valid[0].reactionMs);
  return chooseTie(valid.filter((result) => result.reactionMs === edge).map((result) => result.studentId));
}

export function chooseRaceWinner(results: RaceResult[], selection: ReactionSelection,
  chooseTie: (students: string[]) => string = (students) => students[Math.floor(Math.random() * students.length)]): string | null {
  const valid = results.filter((result) => !result.falseStart);
  if (!valid.length) return null;
  const edge = valid.reduce((best, result) => selection === "first"
    ? Math.min(best, result.finishMs) : Math.max(best, result.finishMs), valid[0].finishMs);
  return chooseTie(valid.filter((result) => result.finishMs === edge).map((result) => result.studentId));
}
export type CloudTerm = { text: string; count: number };

export function termKey(text: string) {
  return text.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
}

export function wordCloud(ideas: { text: string; approved: boolean }[]): CloudTerm[] {
  const terms = new Map<string, CloudTerm>();
  for (const { text, approved } of ideas) {
    if (!approved) continue;
    const key = termKey(text);
    const term = terms.get(key);
    if (term) term.count++;
    else terms.set(key, { text, count: 1 });
  }
  return [...terms.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, "th"));
}
