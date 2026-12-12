export class RunningStatistics {
  count = 0;
  mean: number[];
  private m2: number[];
  constructor(size: number) {
    this.mean = Array(size).fill(0);
    this.m2 = Array(size).fill(0);
  }
  add(values: number[]) {
    if (
      values.length !== this.mean.length ||
      values.some((v) => !Number.isFinite(v))
    )
      return;
    this.count++;
    values.forEach((v, i) => {
      const d = v - this.mean[i];
      this.mean[i] += d / this.count;
      this.m2[i] += d * (v - this.mean[i]);
    });
  }
  get sd() {
    return this.m2.map((v) => (this.count ? Math.sqrt(v / this.count) : 0));
  }
}
