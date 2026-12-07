type Point = { x: number; y: number; z: number };

export function segmentHitFraction(from: Point, to: Point, center: Point, radius?: number): number | null;
export function playerHitFraction(from: Point, to: Point, player: { x: number; z: number }, jump?: number): number | null;
