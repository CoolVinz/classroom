export function hasTwoDecimalPlaces(value: number) {
  return Number.isFinite(value) && Math.round(value * 100) / 100 === value;
}

export function totalAssignmentScore(scores: number[]) {
  return scores.reduce((cents, score) => cents + Math.round(score * 100), 0) / 100;
}

export function stepAssignmentScore(score: number, maximum: number, direction: -1 | 1) {
  const cents = Math.round(score * 100) + direction * 100;
  return Math.max(0, Math.min(Math.round(maximum * 100), cents)) / 100;
}
