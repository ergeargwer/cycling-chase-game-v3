// IK solver unit tests (pure math, no Pixi).
import test from 'node:test';
import assert from 'node:assert/strict';
import { solveTwoBoneIK } from '../characters/rig/ik-solver';

test('solveTwoBoneIK: joint is exactly upperLen from root, end is on the root→target line', () => {
  const root = { x: 0, y: 0 };
  const target = { x: 60, y: 80 };
  const r = solveTwoBoneIK(root, target, 96, 104, 1);
  const jointDist = Math.hypot(r.joint.x - root.x, r.joint.y - root.y);
  assert.ok(Math.abs(jointDist - 96) < 1e-9);
  const lowerDist = Math.hypot(r.end.x - r.joint.x, r.end.y - r.joint.y);
  assert.ok(Math.abs(lowerDist - 104) < 1e-9);
  // End lies on the root→target ray (target is reachable: dist 100 < 200).
  assert.ok(Math.abs(r.end.x - target.x) < 1e-9);
  assert.ok(Math.abs(r.end.y - target.y) < 1e-9);
});

test('solveTwoBoneIK: unreachable target is clamped, never NaN', () => {
  const r = solveTwoBoneIK({ x: 0, y: 0 }, { x: 1000, y: 0 }, 96, 104, 1);
  assert.ok(Number.isFinite(r.upperAngle) && Number.isFinite(r.lowerAngle));
  assert.ok(Number.isFinite(r.joint.x) && Number.isFinite(r.end.x));
  const endDist = Math.hypot(r.end.x, r.end.y);
  assert.ok(endDist <= (96 + 104) * 0.992 + 1e-9);
});

test('solveTwoBoneIK: bend direction flips the knee side', () => {
  const fwd = solveTwoBoneIK({ x: 0, y: 0 }, { x: 0, y: 150 }, 96, 104, 1);
  const back = solveTwoBoneIK({ x: 0, y: 0 }, { x: 0, y: 150 }, 96, 104, -1);
  assert.ok(fwd.joint.x !== back.joint.x);
  assert.ok(fwd.joint.x > 0 && back.joint.x < 0);
});
