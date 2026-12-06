export type ExhibitCost = { triangles: number; textureBytes: number; draws: number };
type Candidate = { id: string; distance: number; resident: boolean; cost?: ExhibitCost };

export function prioritizeExhibits(candidates: Candidate[]) {
  const wanted = new Set<string>();
  let triangles = 0, bytes = 0, draws = 0;
  for (const candidate of candidates.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))) {
    if (wanted.size >= 12) break;
    if (candidate.distance >= (candidate.resident ? 62 : 50)) continue;
    const cost = candidate.cost;
    if (cost) {
      if (triangles + cost.triangles > 1_000_000 || bytes + cost.textureBytes > 128 * 1024 * 1024 || draws + cost.draws > 120) continue;
      triangles += cost.triangles;
      bytes += cost.textureBytes;
      draws += cost.draws;
    }
    wanted.add(candidate.id);
  }
  return wanted;
}
