import type { Vec3 } from '../../shared/types.js';

/** Conservative rest detection for an already bias-calibrated sensor stream.
 * A constant rotation below the rate bound cannot be distinguished from bias,
 * especially about gravity. Keep this limitation separate from sensor accuracy.
 */
export class StationaryDetector {
  private samples: { a: Vec3; g: Vec3; time: number }[] = [];
  reset() { this.samples = []; }
  update(a: Vec3 | null, g: Vec3 | null, time: number): boolean {
    const last = this.samples.at(-1);
    if (!a || !g || !Number.isFinite(time) ||
      [a.x, a.y, a.z, g.x, g.y, g.z].some(v => !Number.isFinite(v)) ||
      (last && (time <= last.time || time - last.time > 200)) ||
      Math.abs(Math.hypot(a.x, a.y, a.z) - 1) > 0.12 || Math.hypot(g.x, g.y, g.z) > 2) {
      this.reset(); return false;
    }
    this.samples.push({ a: { ...a }, g: { ...g }, time });
    while (this.samples.length > 1 && time - this.samples[1].time >= 800) this.samples.shift();
    if (this.samples.length > 200) { this.reset(); return false; }
    if (this.samples.length < 20 || time - this.samples[0].time < 800) return false;
    const mean = (kind: 'a' | 'g', axis: keyof Vec3) => this.samples.reduce((s, r) => s + r[kind][axis], 0) / this.samples.length;
    const gm = { x: mean('g', 'x'), y: mean('g', 'y'), z: mean('g', 'z') };
    if (Math.hypot(gm.x, gm.y, gm.z) > 1.25) return false;
    return (['x', 'y', 'z'] as const).every(axis => {
      const am = mean('a', axis), gmean = gm[axis];
      const av = this.samples.reduce((s, r) => s + (r.a[axis] - am) ** 2, 0) / this.samples.length;
      const gv = this.samples.reduce((s, r) => s + (r.g[axis] - gmean) ** 2, 0) / this.samples.length;
      const range = Math.max(...this.samples.map(r => r.a[axis])) - Math.min(...this.samples.map(r => r.a[axis]));
      return av <= 0.02 ** 2 && gv <= 0.7 ** 2 && range <= 0.08;
    });
  }
}
