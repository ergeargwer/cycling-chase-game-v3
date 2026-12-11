// Two-bone analytical IK solver — pure math, zero dependencies.
// Reused from v2 characters/rig/ik-solver.ts (formulas unchanged).
export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export interface TwoBoneIKResult {
  readonly upperAngle: number;
  readonly lowerAngle: number;
  readonly joint: Vec2;
  readonly end: Vec2;
}

export function solveTwoBoneIK(
  root: Vec2,
  target: Vec2,
  upperLen: number,
  lowerLen: number,
  bendDir: 1 | -1,
): TwoBoneIKResult {
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const rawDist = Math.hypot(dx, dy);
  const minDist = Math.abs(upperLen - lowerLen) + 1;
  const maxDist = (upperLen + lowerLen) * 0.992;
  const dist = Math.max(minDist, Math.min(maxDist, rawDist));
  const baseAngle = Math.atan2(dy, dx);
  const cosAlpha = (upperLen * upperLen + dist * dist - lowerLen * lowerLen) / (2 * upperLen * dist);
  const alpha = Math.acos(Math.max(-1, Math.min(1, cosAlpha)));
  const upperDirAngle = baseAngle - bendDir * alpha;
  const jointX = root.x + Math.cos(upperDirAngle) * upperLen;
  const jointY = root.y + Math.sin(upperDirAngle) * upperLen;
  const endX = root.x + Math.cos(baseAngle) * dist;
  const endY = root.y + Math.sin(baseAngle) * dist;
  const lowerDirAngle = Math.atan2(endY - jointY, endX - jointX);
  return {
    upperAngle: upperDirAngle - Math.PI / 2,
    lowerAngle: lowerDirAngle - Math.PI / 2,
    joint: { x: jointX, y: jointY },
    end: { x: endX, y: endY },
  };
}
