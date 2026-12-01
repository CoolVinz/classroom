import { allocateGroups, shuffleIds } from "./group-allocation";

export type DrawBatch = string[][];
export type DrawHistory = Record<string, DrawBatch[]>;
export type DrawMode = "entries" | "sized" | "balanced";

export function remainingDrawIds(ids: string[], history: DrawBatch[]) {
  const drawn = new Set(history.flat(2));
  return ids.filter((id) => !drawn.has(id));
}

export function drawLimit(remaining: number, mode: DrawMode, size: number) {
  if (mode !== "sized") return remaining;
  return Number.isSafeInteger(size) && size > 0 ? Math.ceil(remaining / size) : 0;
}

export function drawBatch(ids: string[], mode: DrawMode, count: number, size: number): DrawBatch {
  if (!Number.isSafeInteger(count) || count < 1 || count > drawLimit(ids.length, mode, size)) return [];
  if (mode === "balanced") return allocateGroups(ids, count, null).groups;
  const shuffled = shuffleIds(ids);
  if (mode === "entries") return shuffled.slice(0, count).map((id) => [id]);
  return Array.from({ length: count }, (_, index) => shuffled.slice(index * size, (index + 1) * size));
}

export function readDrawHistory(value: string | null): DrawHistory {
  try {
    const parsed: unknown = JSON.parse(value ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([key, batches]) =>
      (key === "students" || key === "temporary" || /^group:[0-9a-f-]{36}$/i.test(key)) &&
      Array.isArray(batches) && batches.every((batch) => Array.isArray(batch) && batch.length > 0 &&
        batch.every((entry) => Array.isArray(entry) && entry.length > 0 && entry.every((id) => typeof id === "string")))));
  } catch { return {}; }
}
