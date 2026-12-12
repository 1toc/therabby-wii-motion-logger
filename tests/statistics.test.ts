import { test } from "node:test";
import assert from "node:assert/strict";
import { RunningStatistics } from "../shared/utilities/statistics.js";
test("online statistics retain population mean/deviation with constant memory", () => {
  const s = new RunningStatistics(2);
  for (const v of [
    [1, 5],
    [2, 5],
    [3, 5],
  ])
    s.add(v);
  assert.deepEqual(s.mean, [2, 5]);
  assert.ok(Math.abs(s.sd[0] - Math.sqrt(2 / 3)) < 1e-10);
  assert.equal(s.sd[1], 0);
  s.add([NaN, 2]);
  assert.equal(s.count, 3);
});
