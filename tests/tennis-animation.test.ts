import { test } from "node:test";
import assert from "node:assert/strict";
import { swingWeights } from "../apps/tennis/animation.js";

test("tennis poses blend continuously at any display refresh rate using active game time", () => {
  assert.deepEqual(swingWeights(Infinity), [1, 0, 0]);
  assert.deepEqual(swingWeights(0), [1, 0, 0]);
  assert.deepEqual(swingWeights(85), [0, 1, 0]);
  assert.deepEqual(swingWeights(240), [0, 0, 1]);
  assert.deepEqual(swingWeights(380), [1, 0, 0]);
  for (let age = 0; age <= 500; age += 0.5) {
    const weights = swingWeights(age);
    assert.ok(weights.every((w) => w >= 0 && w <= 1));
    assert.ok(Math.abs(weights.reduce((a, b) => a + b, 0) - 1) < 1e-12);
    const next = swingWeights(age + 0.5);
    assert.ok(weights.every((w, i) => Math.abs(w - next[i]) < 0.02));
  }
  // No stateful lerp: a stalled frame jumps to the correct animation time,
  // and repeated renders while paused cannot advance the pose.
  assert.deepEqual(swingWeights(140), [0, 0.5, 0.5]);
  assert.deepEqual(swingWeights(140), swingWeights(140));
});

test("reduced motion uses static poses without a crossfade", () => {
  for (let age = 0; age < 600; age += 13) {
    const weights = swingWeights(age, true);
    assert.equal(weights.filter((w) => w === 1).length, 1);
    assert.ok(weights.every((w) => w === 0 || w === 1));
  }
});
