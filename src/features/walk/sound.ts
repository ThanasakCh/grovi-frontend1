// Sounds of the walk, made here from noise: nothing to download, nobody's rights. Starts after the first key or touch.

export type Floor = "wood" | "gravel" | "grass" | "water";
const STEP: Record<Floor, { low: number; high: number; gain: number; long: number }> = {
  wood: { low: 90, high: 700, gain: 0.5, long: 0.09 },
  gravel: { low: 900, high: 5200, gain: 0.22, long: 0.13 },
  grass: { low: 500, high: 2600, gain: 0.13, long: 0.14 },
  water: { low: 350, high: 3000, gain: 0.34, long: 0.24 },
};

export class Sound {
  private ac: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private stream: GainNode | null = null;
  private on: boolean;
  private bird = 0;
  private closed = false;

  constructor(on: boolean) {
    this.on = on;
  }
  /** For the checks: running, suspended or none; and how many sounds of the body were made. */
  played = 0;
  get state() {
    return this.ac?.state ?? "none";
  }
  /** Browsers allow sound only after an action of the person. */
  wake() {
    if (this.closed || !this.on || typeof AudioContext === "undefined") return;
    if (!this.ac) this.build();
    if (this.ac?.state === "suspended") void this.ac.resume().catch(() => undefined);
  }
  set(on: boolean) {
    this.on = on;
    if (on) this.wake();
    if (this.ac && this.out) this.out.gain.setTargetAtTime(on ? 0.7 : 0, this.ac.currentTime, 0.08);
  }
  private build() {
    const ac = (this.ac = new AudioContext());
    this.out = ac.createGain();
    this.out.gain.value = 0;
    this.out.gain.setTargetAtTime(0.7, ac.currentTime, 0.5);
    this.out.connect(ac.destination);
    const n = (this.noise = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate));
    const d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // Wind in the leaves, slowly up and down; the canal beside it, louder near the water.
    const wind = this.loop(320, 1100, 0.025);
    const slow = ac.createOscillator();
    const depth = ac.createGain();
    slow.frequency.value = 0.07;
    depth.gain.value = 0.014;
    slow.connect(depth).connect(wind.gain);
    slow.start();
    this.stream = this.loop(500, 1700, 0);
  }
  private band(low: number, high: number): [BiquadFilterNode, BiquadFilterNode] {
    const [a, b] = [this.ac!.createBiquadFilter(), this.ac!.createBiquadFilter()];
    a.type = "highpass";
    a.frequency.value = low;
    b.type = "lowpass";
    b.frequency.value = high;
    a.connect(b);
    return [a, b];
  }
  private loop(low: number, high: number, gain: number) {
    const s = this.ac!.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const [a, b] = this.band(low, high);
    const g = this.ac!.createGain();
    g.gain.value = gain;
    s.connect(a);
    b.connect(g).connect(this.out!);
    s.start();
    return g;
  }
  private burst(low: number, high: number, gain: number, long: number, attack = 0.004) {
    if (!this.on || !this.ac || !this.out || this.ac.state !== "running") return;
    this.played++;
    const t = this.ac.currentTime;
    const s = this.ac.createBufferSource();
    s.buffer = this.noise;
    s.playbackRate.value = 0.9 + Math.random() * 0.25;
    const [a, b] = this.band(low, high);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + long);
    s.connect(a);
    b.connect(g).connect(this.out);
    s.start(t, Math.random() * 2, attack + long + 0.05);
  }
  step(floor: Floor, run: boolean) {
    const k = STEP[floor];
    this.burst(k.low, k.high, k.gain * (run ? 1.4 : 1) * (0.85 + Math.random() * 0.3), k.long);
  }
  land(floor: Floor, power: number) {
    const k = STEP[floor];
    this.burst(k.low * 0.7, k.high, Math.min(0.9, k.gain * (1 + power * 0.25)), k.long * 1.5);
  }
  splash(power: number) {
    this.burst(180, 3800, Math.min(0.9, 0.12 + power * 0.12), 0.25 + power * 0.12, 0.012);
    if (power > 2) this.burst(60, 420, Math.min(0.8, power * 0.1), 0.35);
  }
  slide() {
    this.burst(400, 3200, 0.2, 0.3, 0.05);
  }
  stroke() {
    this.burst(260, 1900, 0.16, 0.45, 0.12);
  }
  /** Every frame: how near the water is (0 to 1), and now and then a bird. */
  air(dt: number, water: number, under: boolean) {
    if (!this.on || !this.ac || this.ac.state !== "running") return;
    const t = this.ac.currentTime;
    this.stream?.gain.setTargetAtTime(under ? 0.09 : 0.004 + water * 0.03, t, 0.3);
    this.bird -= dt;
    if (this.bird > 0 || under) return;
    this.bird = 3 + Math.random() * 7;
    const base = 2300 + Math.random() * 1700;
    const n = 2 + Math.floor(Math.random() * 4);
    const pan = this.ac.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(this.out!);
    for (let i = 0; i < n; i++) {
      const o = this.ac.createOscillator();
      const g = this.ac.createGain();
      const s = t + i * (0.11 + Math.random() * 0.05);
      o.frequency.setValueAtTime(base * (0.9 + Math.random() * 0.2), s);
      o.frequency.exponentialRampToValueAtTime(base * (1.1 + Math.random() * 0.35), s + 0.05);
      o.frequency.exponentialRampToValueAtTime(base * 0.85, s + 0.1);
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.022, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + 0.1);
      o.connect(g).connect(pan);
      o.start(s);
      o.stop(s + 0.12);
    }
  }
  dispose() {
    this.closed = true;
    void this.ac?.close().catch(() => undefined);
    this.ac = null;
  }
}
