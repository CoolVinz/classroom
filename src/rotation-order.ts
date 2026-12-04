export function rotationAssignments(teams: string[], stations: string[], round: number) {
  const rounds = Math.max(teams.length, stations.length);
  return teams.map((team, index) => {
    const slot = (index + round) % rounds;
    return { team, station: slot < stations.length ? stations[slot] : null };
  });
}
