// Presentation only. Use game active time so pausing also freezes the blend.
export function swingWeights(
  age: number,
  reducedMotion = false,
): [number, number, number] {
  if (age < 0 || !Number.isFinite(age) || age >= 380) return [1, 0, 0];
  if (reducedMotion) return age < 130 ? [0, 1, 0] : [0, 0, 1];
  const ease = (t: number) => t * t * (3 - 2 * t);
  if (age < 40) {
    const t = ease(age / 40);
    return [1 - t, t, 0];
  }
  if (age < 110) return [0, 1, 0];
  if (age < 170) {
    const t = ease((age - 110) / 60);
    return [0, 1 - t, t];
  }
  if (age < 280) return [0, 0, 1];
  const t = ease((age - 280) / 100);
  return [t, 0, 1 - t];
}

export function smoothSwingWeights(age: number): [number, number, number] {
  if (age < 0 || age >= 440) return [1, 0, 0];
  // Zero velocity and acceleration at the ends of each blend.
  const blend = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  if (age < 55) {
    const t = blend(age / 55);
    return [1 - t, t, 0];
  }
  if (age < 75) return [0, 1, 0];
  if (age < 205) {
    const t = blend((age - 75) / 130);
    return [0, 1 - t, t];
  }
  const t = blend((age - 205) / 235);
  return [t, 0, 1 - t];
}
