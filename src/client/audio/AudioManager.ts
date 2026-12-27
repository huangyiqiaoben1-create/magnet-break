import type { Settings, WeaponId } from '../../shared/types';

type Wave = OscillatorType;

// ---------------------------------------------------------------------------
// Procedural score themes — every menu / mode / story stage gets its own
// tempo, root, scale, drum pattern and timbre so no two stages sound alike.
// ---------------------------------------------------------------------------

interface MusicTheme {
  bpm: number;
  /** bass root frequency (Hz) */
  root: number;
  /** semitone-ratio scale used by the arpeggio */
  scale: number[];
  /** pad chord ratios */
  pad: number[];
  /** 0 = four-on-floor, 1 = half-time, 2 = syncopated, 3 = sparse */
  kick: number;
  /** hat offbeat divisor: 2 = every offbeat, 4 = sparse */
  hatDiv: number;
  arpWave: Wave;
  arpGain: number;
  bassWave: Wave;
}

const MUSIC_SCALES: number[][] = [
  [1, 1.189, 1.335, 1.498, 1.782, 2], // natural minor
  [1, 1.122, 1.26, 1.498, 1.782, 2], // dorian
  [1, 1.06, 1.26, 1.498, 1.782, 2], // phrygian
  [1, 1.122, 1.26, 1.498, 1.682, 2], // major
  [1, 1.1487, 1.335, 1.498, 1.782, 2], // harmonic minor
];
const MUSIC_ROOTS = [55, 49, 65.41, 58.27, 73.42, 82.41, 61.74, 44];
const MUSIC_PAD = [
  [1, 1.19, 1.5, 1.78],
  [1, 1.26, 1.5, 1.89],
  [1, 1.12, 1.34, 1.78],
  [1, 1.335, 1.5, 2],
];
const ARP_WAVES: Wave[] = ['triangle', 'sine', 'sawtooth'];
const BASS_WAVES: Wave[] = ['sawtooth', 'triangle', 'square'];

/** 28 deterministic themes: indices 0-4 serve menus/other modes,
 *  story stage N uses theme N (1..21), WILDSHIFT regions use 22..26. */
const MUSIC_THEMES: MusicTheme[] = Array.from({ length: 28 }, (_, i) => ({
  bpm: 92 + ((i * 11) % 5) * 12 + (i % 3) * 4,
  root: MUSIC_ROOTS[(i * 5 + 1) % MUSIC_ROOTS.length],
  scale: MUSIC_SCALES[(i * 7 + 2) % MUSIC_SCALES.length],
  pad: MUSIC_PAD[i % MUSIC_PAD.length],
  kick: i % 4,
  hatDiv: i % 3 === 0 ? 4 : 2,
  arpWave: ARP_WAVES[i % ARP_WAVES.length],
  arpGain: 0.03 + ((i * 13) % 4) * 0.006,
  bassWave: BASS_WAVES[(i >> 1) % BASS_WAVES.length],
}));

/**
 * All audio is synthesised at runtime with the WebAudio API, so the game ships
 * with no external audio assets and every sound is original.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private uiBus!: GainNode;
  private noiseBuf: AudioBuffer | null = null;
  private settings: Settings | null = null;
  private hum: { osc1: OscillatorNode; osc2: OscillatorNode; gain: GainNode } | null = null;
  private musicTimer = 0;
  private musicStep = 0;
  private musicOn = false;
  private nextNoteTime = 0;
  private bpm = 104;
  private musicTheme = 0;
  private theme: MusicTheme = MUSIC_THEMES[0];
  private lastUi = 0;

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  init(settings: Settings): void {
    this.settings = settings;
    if (this.ctx) {
      void this.ctx.resume();
      this.applyVolumes();
      return;
    }
    const Ctor: typeof AudioContext =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = settings.masterVolume;
    this.master.connect(this.ctx.destination);

    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 24;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.25;
    comp.connect(this.master);

    this.musicBus = this.ctx.createGain();
    this.musicBus.gain.value = settings.musicVolume * 0.55;
    this.musicBus.connect(comp);

    this.sfxBus = this.ctx.createGain();
    this.sfxBus.gain.value = settings.sfxVolume;
    this.sfxBus.connect(comp);

    this.uiBus = this.ctx.createGain();
    this.uiBus.gain.value = settings.uiVolume * 0.7;
    this.uiBus.connect(comp);

    const len = Math.floor(this.ctx.sampleRate * 1.2);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
  }

  applyVolumes(): void {
    if (!this.ctx || !this.settings) return;
    const s = this.settings;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.masterVolume, now, 0.05);
    this.musicBus.gain.setTargetAtTime(s.musicVolume * 0.55, now, 0.05);
    this.sfxBus.gain.setTargetAtTime(s.sfxVolume, now, 0.05);
    this.uiBus.gain.setTargetAtTime(s.uiVolume * 0.7, now, 0.05);
  }

  updateSettings(settings: Settings): void {
    this.settings = settings;
    this.applyVolumes();
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private tone(
    freq: number,
    endFreq: number,
    dur: number,
    type: Wave,
    gain: number,
    dest: GainNode,
    delay = 0,
    filterFreq = 0,
    q = 1,
  ): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.012, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node: AudioNode = g;
    if (filterFreq > 0) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filterFreq;
      f.Q.value = q;
      g.connect(f);
      node = f;
    }
    osc.connect(g);
    node.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private noise(dur: number, gain: number, dest: GainNode, freq: number, q = 1, type: BiquadFilterType = 'bandpass', delay = 0): void {
    if (!this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 1;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private sfx(): GainNode | null {
    return this.ctx ? this.sfxBus : null;
  }

  // ---------------------------------------------------------------- weapon sfx

  shoot(weapon: WeaponId): void {
    const bus = this.sfx();
    if (!bus) return;
    switch (weapon) {
      case 'coil':
        this.tone(880, 240, 0.16, 'square', 0.16, bus, 0, 2400);
        this.noise(0.09, 0.09, bus, 2400, 1.4);
        break;
      case 'pulse':
        this.tone(1400, 500, 0.06, 'sawtooth', 0.09, bus, 0, 3400);
        this.noise(0.045, 0.05, bus, 3200, 1.2);
        break;
      case 'arc':
        this.tone(320, 1200, 0.22, 'sine', 0.15, bus, 0, 3000);
        this.tone(620, 240, 0.3, 'triangle', 0.08, bus);
        break;
      case 'rail':
        this.tone(180, 1800, 0.32, 'sawtooth', 0.18, bus, 0, 2600, 2);
        this.noise(0.28, 0.14, bus, 1800, 0.8, 'highpass');
        break;
      case 'scrap':
        this.noise(0.22, 0.2, bus, 1200, 0.6, 'bandpass');
        this.tone(220, 70, 0.2, 'square', 0.12, bus, 0, 900);
        break;
      case 'tether':
        this.tone(1600, 300, 0.18, 'triangle', 0.12, bus);
        this.noise(0.1, 0.06, bus, 2600, 2);
        break;
      case 'anchor':
        this.tone(140, 60, 0.3, 'sine', 0.2, bus);
        this.tone(520, 260, 0.12, 'square', 0.07, bus, 0, 1400);
        break;
      case 'hammer':
        this.noise(0.18, 0.22, bus, 420, 0.9, 'lowpass');
        this.tone(120, 42, 0.28, 'square', 0.16, bus, 0, 500);
        break;
      case 'prism':
        this.tone(600, 1800, 0.1, 'sine', 0.12, bus);
        this.tone(1800, 600, 0.12, 'triangle', 0.06, bus, 0.04);
        break;
      case 'mortar':
        this.noise(0.14, 0.12, bus, 500, 0.8, 'lowpass');
        this.tone(140, 80, 0.16, 'square', 0.1, bus, 0, 700);
        break;
      case 'flak':
        this.tone(700, 300, 0.08, 'square', 0.1, bus, 0, 1800);
        this.noise(0.06, 0.06, bus, 2000, 1.6);
        break;
      case 'thrum':
        this.tone(90, 45, 0.5, 'sine', 0.22, bus);
        this.tone(180, 90, 0.4, 'triangle', 0.12, bus, 0.02);
        this.noise(0.3, 0.1, bus, 300, 0.6, 'lowpass');
        break;
      case 'tagger':
        this.tone(1900, 2600, 0.07, 'sine', 0.1, bus);
        this.tone(2600, 1400, 0.09, 'triangle', 0.06, bus, 0.05);
        break;
      case 'vortex':
        this.tone(70, 160, 0.45, 'sine', 0.18, bus);
        this.tone(210, 70, 0.4, 'triangle', 0.1, bus, 0.03);
        this.noise(0.28, 0.09, bus, 240, 0.5, 'lowpass');
        break;
      case 'kickback':
        this.tone(500, 240, 0.12, 'square', 0.12, bus, 0, 1600);
        this.noise(0.08, 0.08, bus, 2200, 1.8);
        break;
    }
  }

  meleeSwing(kind: 'light' | 'heavy' = 'light'): void {
    const bus = this.sfx();
    if (!bus) return;
    if (kind === 'heavy') {
      this.noise(0.16, 0.13, bus, 700, 0.8, 'lowpass');
      this.tone(160, 60, 0.14, 'square', 0.08, bus, 0, 600);
    } else {
      this.noise(0.09, 0.07, bus, 2000, 1.5);
    }
  }

  chargeTick(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(700, 900, 0.06, 'sine', 0.05, bus);
  }

  chargeReady(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(900, 1500, 0.12, 'sine', 0.09, bus);
  }

  /** Rising ping when charge crosses into a higher tier (1 = 35%, 2 = 70%). */
  chargeStage(stage: number): void {
    const bus = this.sfx();
    if (!bus) return;
    const f = 480 + stage * 300;
    this.tone(f, f * 1.6, 0.1, 'sine', 0.08, bus);
    this.tone(f * 1.6, f * 2.1, 0.07, 'triangle', 0.04, bus, 0.05);
  }

  reload(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.noise(0.05, 0.08, bus, 1800, 1.2, 'bandpass');
    this.tone(320, 220, 0.08, 'square', 0.06, bus, 0.14, 1200);
  }

  hit(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(1500, 900, 0.07, 'triangle', 0.1, bus);
    this.noise(0.05, 0.05, bus, 3000, 2);
  }

  critical(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(1800, 1200, 0.1, 'square', 0.09, bus);
    this.tone(2400, 1600, 0.08, 'sine', 0.06, bus);
  }

  kill(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(600, 1200, 0.1, 'triangle', 0.12, bus);
    this.tone(900, 1800, 0.14, 'sine', 0.09, bus, 0.08);
    this.noise(0.18, 0.08, bus, 2200, 1.4, 'highpass');
  }

  damage(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(220, 90, 0.22, 'sawtooth', 0.14, bus, 0, 900);
    this.noise(0.16, 0.12, bus, 600, 0.8, 'lowpass');
  }

  jump(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(420, 700, 0.12, 'sine', 0.06, bus);
  }

  land(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.noise(0.12, 0.12, bus, 340, 0.7, 'lowpass');
    this.tone(120, 60, 0.14, 'sine', 0.1, bus);
  }

  private stepAlt = false;

  /** Subtle boot-tap laid on the movement footstep rhythm (local player only). */
  footstep(intensity: number): void {
    const bus = this.sfx();
    if (!bus) return;
    this.stepAlt = !this.stepAlt;
    const v = 0.016 + Math.min(1, intensity) * 0.045;
    const f = this.stepAlt ? 230 : 185;
    this.noise(0.045, v, bus, f * 3.4, 1.2, 'bandpass');
    this.tone(f, f * 0.5, 0.045, 'sine', v * 0.8, bus);
  }

  /** Low-HP heartbeat: lub-dub sine thump pair; intensity 0..1 scales gain. */
  heartbeat(intensity: number): void {
    const bus = this.sfx();
    if (!bus) return;
    const v = 0.045 + Math.min(1, intensity) * 0.085;
    this.tone(62, 38, 0.14, 'sine', v, bus, 0, 240);
    this.tone(54, 36, 0.11, 'sine', v * 0.65, bus, 0.17, 200);
  }

  dash(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.noise(0.22, 0.14, bus, 900, 0.5, 'bandpass');
    this.tone(260, 900, 0.2, 'sawtooth', 0.06, bus, 0, 1800);
  }

  metalImpact(strength = 1): void {
    const bus = this.sfx();
    if (!bus) return;
    const f = 220 + Math.random() * 180;
    this.tone(f, f * 0.7, 0.18 + strength * 0.1, 'triangle', 0.06 + strength * 0.06, bus, 0, 2600);
    this.noise(0.12, 0.07 * strength, bus, 1400, 1.6);
  }

  magnetStart(): void {
    const bus = this.sfx();
    if (!bus || !this.ctx) return;
    this.tone(180, 420, 0.25, 'sawtooth', 0.07, bus, 0, 1400, 3);
    if (this.hum) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    osc1.type = 'sawtooth';
    osc2.type = 'sine';
    osc1.frequency.value = 68;
    osc2.frequency.value = 137;
    filter.type = 'lowpass';
    filter.frequency.value = 620;
    filter.Q.value = 4;
    gain.gain.value = 0;
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(bus);
    osc1.start();
    osc2.start();
    this.hum = { osc1, osc2, gain };
  }

  magnetSet(intensity: number): void {
    if (!this.hum || !this.ctx) return;
    const g = Math.min(0.16, intensity * 0.16);
    this.hum.gain.gain.setTargetAtTime(g, this.ctx.currentTime, 0.06);
    this.hum.osc1.frequency.setTargetAtTime(64 + intensity * 46, this.ctx.currentTime, 0.1);
    this.hum.osc2.frequency.setTargetAtTime(128 + intensity * 120, this.ctx.currentTime, 0.1);
  }

  magnetStop(): void {
    if (!this.hum || !this.ctx) return;
    this.hum.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
  }

  /** Heavy metallic clamp sound (combine / anchor placed). */
  anchor(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(96, 54, 0.34, 'square', 0.14, bus, 0, 600);
    this.tone(320, 180, 0.16, 'triangle', 0.09, bus, 0, 2000);
    this.noise(0.16, 0.12, bus, 520, 1.1, 'lowpass');
  }

  ability(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(180, 760, 0.5, 'sawtooth', 0.12, bus, 0, 2400, 2);
    this.tone(760, 1200, 0.35, 'sine', 0.09, bus, 0.08);
    this.noise(0.5, 0.08, bus, 1600, 0.8, 'highpass');
  }

  explosion(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.noise(0.6, 0.3, bus, 300, 0.6, 'lowpass');
    this.tone(120, 32, 0.6, 'sine', 0.24, bus);
  }

  respawn(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(300, 900, 0.3, 'sine', 0.08, bus);
    this.tone(600, 1500, 0.35, 'sine', 0.05, bus, 0.06);
  }

  /** REVIVAL RAIL: energy body forming at the revival point. */
  revivalForm(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(140, 620, 0.55, 'sawtooth', 0.07, bus, 0, 1800, 3);
    this.tone(90, 320, 0.5, 'sine', 0.1, bus);
    this.noise(0.45, 0.06, bus, 2400, 1.2, 'highpass');
  }

  /** REVIVAL RAIL: rail confirmed — launch whoosh down the conduit. */
  revivalLaunch(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.noise(0.5, 0.16, bus, 1400, 0.7, 'bandpass');
    this.tone(220, 1400, 0.45, 'sawtooth', 0.09, bus, 0, 2600, 2);
    this.tone(440, 2200, 0.3, 'sine', 0.05, bus, 0.05);
  }

  score(): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(520, 780, 0.16, 'triangle', 0.1, bus);
    this.tone(780, 1040, 0.24, 'sine', 0.08, bus, 0.1);
  }

  countdown(final = false): void {
    const bus = this.sfx();
    if (!bus) return;
    this.tone(final ? 880 : 520, final ? 880 : 520, 0.18, 'square', 0.1, bus, 0, 1800);
  }

  uiClick(): void {
    if (!this.ctx) return;
    const now = performance.now();
    if (now - this.lastUi < 35) return;
    this.lastUi = now;
    this.tone(700, 950, 0.05, 'sine', 0.05, this.uiBus);
  }

  uiHover(): void {
    if (!this.ctx) return;
    this.tone(500, 620, 0.03, 'sine', 0.025, this.uiBus);
  }

  uiBack(): void {
    if (!this.ctx) return;
    this.tone(520, 320, 0.1, 'sine', 0.05, this.uiBus);
  }

  // ------------------------------------------------------------------ music

  startMusic(theme: number): void {
    if (!this.ctx) return;
    this.musicTheme = theme;
    this.theme = MUSIC_THEMES[((theme % MUSIC_THEMES.length) + MUSIC_THEMES.length) % MUSIC_THEMES.length];
    this.bpm = this.theme.bpm;
    if (this.musicOn) return;
    this.musicOn = true;
    this.musicStep = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.15;
  }

  stopMusic(): void {
    this.musicOn = false;
  }

  update(dt: number): void {
    if (!this.ctx || !this.musicOn || this.ctx.state !== 'running') return;
    this.musicTimer += dt;
    const stepDur = 60 / this.bpm / 2; // eighth notes
    while (this.nextNoteTime < this.ctx.currentTime + 0.25) {
      this.scheduleMusicStep(this.musicStep, this.nextNoteTime);
      this.musicStep = (this.musicStep + 1) % 64;
      this.nextNoteTime += stepDur;
    }
    if (this.musicTimer > 3600) this.musicTimer = 0;
  }

  private scheduleMusicStep(step: number, time: number): void {
    if (!this.ctx) return;
    const th = this.theme;
    const root = th.root;
    const bus = this.musicBus;
    const play = (freq: number, dur: number, type: Wave, gain: number, filterFreq = 900) => {
      const t = time;
      const osc = this.ctx!.createOscillator();
      const g = this.ctx!.createGain();
      const f = this.ctx!.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filterFreq;
      osc.type = type;
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(g);
      g.connect(f);
      f.connect(bus);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    };

    // kick — pattern varies per theme
    const kickSteps =
      th.kick === 0 ? [0, 8, 16, 24, 32, 40, 48, 56]
      : th.kick === 1 ? [0, 16, 32, 48]
      : th.kick === 2 ? [0, 10, 16, 26, 32, 42, 48, 58]
      : [0, 24];
    if (kickSteps.includes(step)) {
      const t = time;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(120, t);
      osc.frequency.exponentialRampToValueAtTime(40, t + 0.14);
      g.gain.setValueAtTime(0.34, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.connect(g);
      g.connect(bus);
      osc.start(t);
      osc.stop(t + 0.22);
    }
    // hat
    if (step % th.hatDiv === 1) {
      if (!this.noiseBuf) return;
      const t = time;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 7200;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.05, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
      src.connect(f);
      f.connect(g);
      g.connect(bus);
      src.start(t);
      src.stop(t + 0.06);
    }
    // bass pulse — waveform varies per theme
    if (step % 4 === 0) play(root, 0.34, th.bassWave, 0.12, 420);
    // pad every 16 steps
    if (step % 16 === 0) {
      th.pad.forEach((m, i) => {
        play(root * 2 * m, 2.6, 'sine', 0.035 - i * 0.004, 1200);
      });
    }
    // arpeggio
    if (step % 2 === 0 && step % 8 !== 0) {
      const note = th.scale[(step * 3 + this.musicTheme) % th.scale.length];
      play(root * note, 0.22, th.arpWave, th.arpGain, 2600);
    }
    if (step % 32 === 24) {
      play(root * 4, 0.5, 'sine', 0.03, 3200);
    }
  }

  dispose(): void {
    this.stopMusic();
    this.hum = null;
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
