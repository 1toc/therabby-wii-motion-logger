// Short, locally synthesized racket sounds. No network or audio-file dependency.
export class TennisAudio {
  enabled = true;
  private context: AudioContext | null = null;
  private voices = new Set<AudioScheduledSourceNode>();
  get available() {
    return typeof globalThis.AudioContext !== "undefined";
  }
  async unlock() {
    if (!this.enabled || !this.available) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === "suspended") await this.context.resume();
    } catch {
      /* Audio must never prevent a match or its recording. */
    }
  }
  setEnabled(value: boolean) {
    this.enabled = value;
    if (!value) this.stop();
  }
  hit(power = 0.5, perfect = false, opponent = false) {
    this.play(opponent ? 550 : perfect ? 920 : 760, power, false);
  }
  bounce(strength = 0.7) {
    this.play(210, strength, true);
  }
  private play(frequency: number, power: number, bounce: boolean) {
    const c = this.context;
    // Do not queue a sound while the browser blocks/suspends audio.
    if (!this.enabled || !c || c.state !== "running") return;
    try {
      const t = c.currentTime;
      const oscillator = c.createOscillator();
      const gain = c.createGain();
      oscillator.type = "triangle";
      oscillator.frequency.setValueAtTime(frequency, t);
      oscillator.frequency.exponentialRampToValueAtTime(
        bounce ? 65 : 180,
        t + 0.065,
      );
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(
        (bounce ? 0.018 : 0.055) +
          Math.min(1, Math.max(0, power)) * (bounce ? 0.025 : 0.035),
        t + 0.003,
      );
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      oscillator.connect(gain).connect(c.destination);
      this.voices.add(oscillator);
      oscillator.onended = () => {
        this.voices.delete(oscillator);
        oscillator.disconnect();
        gain.disconnect();
      };
      oscillator.start(t);
      oscillator.stop(t + 0.1);
    } catch {
      /* Remain playable when audio resources are unavailable. */
    }
  }
  stop() {
    for (const voice of this.voices) {
      try {
        voice.stop();
      } catch {}
    }
    this.voices.clear();
  }
  dispose() {
    this.stop();
    void this.context?.close().catch(() => {});
  }
}
