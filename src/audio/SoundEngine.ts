import * as THREE from 'three';

/**
 * Procedural Local Web Audio Foley & Spatial Soundscape Engine.
 * Sound design philosophy:
 *   - Minimal tonality (organic physical pressure, air displacement, crackle, rumble — NOT synth beeps)
 *   - Sculpted brown/pink/crackle noise buffers (NEVER raw harsh white noise)
 *   - Dual-stage resonant filtering + warm saturation + glue bus compression on every voice
 *   - 3D Stereo Panning (with throw-glide) + procedural stereo arena convolution reverb
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;
  private reverbBus: GainNode | null = null;
  private brownNoiseBuf: AudioBuffer | null = null;
  private pinkNoiseBuf: AudioBuffer | null = null;
  private crackleBuf: AudioBuffer | null = null;
  private muted = false;

  public unlock(): void {
    if (this.muted) return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      // Clean studio mastering chain (zero high-frequency breakup or clipping):
      // HPF (26Hz) -> Gentle Air Shelf (+1.2dB @ 6.5kHz) -> Silky LPF (11.5kHz)
      // -> Glue Compressor -> Brickwall Safety Limiter (-2dB, 20:1, 1ms attack)
      const hpf = this.ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = 26;

      const airShelf = this.ctx.createBiquadFilter();
      airShelf.type = 'highshelf';
      airShelf.frequency.value = 6500;
      airShelf.gain.value = 1.2;

      const silkyTop = this.ctx.createBiquadFilter();
      silkyTop.type = 'lowpass';
      silkyTop.frequency.value = 11500;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 20;
      compressor.ratio.value = 3.5;
      compressor.attack.value = 0.006;
      compressor.release.value = 0.16;

      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -3.5;
      limiter.knee.value = 6;
      limiter.ratio.value = 16;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.09;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.62;

      this.dryBus = this.ctx.createGain();
      this.dryBus.gain.value = 0.44;

      // Wide, crisp stereo arena hall convolution reverb
      const convolver = this.ctx.createConvolver();
      convolver.buffer = this.createArenaImpulse(this.ctx, 1.85, 2.7);

      const reverbLpf = this.ctx.createBiquadFilter();
      reverbLpf.type = 'lowpass';
      reverbLpf.frequency.value = 5600;

      const reverbHpf = this.ctx.createBiquadFilter();
      reverbHpf.type = 'highpass';
      reverbHpf.frequency.value = 140;

      this.reverbBus = this.ctx.createGain();
      this.reverbBus.gain.value = 0.4;

      this.dryBus.connect(hpf);
      this.reverbBus.connect(convolver);
      convolver.connect(reverbHpf);
      reverbHpf.connect(reverbLpf);
      reverbLpf.connect(hpf);

      hpf.connect(airShelf);
      airShelf.connect(silkyTop);
      silkyTop.connect(compressor);
      compressor.connect(limiter);
      limiter.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.brownNoiseBuf = this.createBrownNoiseBuffer(this.ctx, 2.5);
      this.pinkNoiseBuf = this.createPinkNoiseBuffer(this.ctx, 2.5);
      this.crackleBuf = this.createCrackleBuffer(this.ctx, 2.5);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.78, this.ctx.currentTime, 0.03);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private createArenaImpulse(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = Math.pow(1 - t, decay);
        const raw = Math.random() * 2 - 1;
        // One-pole lowpass inside IR so reverb tail stays dark & natural, never fizzy
        lp = lp * 0.72 + raw * 0.28;
        const early = i < rate * 0.055 && i % (ch === 0 ? 431 : 521) < 10 ? 0.45 : 0;
        data[i] = lp * env * 0.75 + early * lp * 0.35;
      }
    }
    return buf;
  }

  private createBrownNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * durationSec);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const out = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.03 * white) / 1.03;
      out[i] = THREE.MathUtils.clamp(last * 3.2, -1, 1);
    }
    return buf;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * durationSec);
    // Stereo-decorrelated pink noise so whooshes & air textures feel wide and lush
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      }
    }
    return buf;
  }

  /** Smooth organic granular crackle/debris texture (filtered micro-grains, zero harsh 1-sample digital clicks). */
  private createCrackleBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * durationSec);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      let env = 0;
      let smooth = 0;
      for (let i = 0; i < len; i++) {
        if (Math.random() < 0.0032) {
          env = (0.18 + Math.random() * 0.34) * (Math.random() < 0.5 ? 1 : -1);
        }
        // Soften step edge with one-pole smoothing so grains sound organic, never clipped
        smooth = smooth * 0.65 + env * 0.35;
        out[i] = smooth;
        env *= 0.91;
      }
    }
    return buf;
  }

  private createSpatialOut(
    pos?: THREE.Vector3,
    wetAmount = 0.58,
    panEndPos?: THREE.Vector3,
    panGlideSec = 0
  ): GainNode | null {
    if (this.muted || !this.ctx || !this.dryBus || !this.reverbBus || this.ctx.state !== 'running') {
      return null;
    }
    const input = this.ctx.createGain();
    const panner = this.ctx.createStereoPanner();
    const panStart = pos ? THREE.MathUtils.clamp(pos.x / 5.2, -0.85, 0.85) : 0;
    const now = this.ctx.currentTime;
    panner.pan.setValueAtTime(panStart, now);
    if (panEndPos && panGlideSec > 0) {
      const panEnd = THREE.MathUtils.clamp(panEndPos.x / 5.2, -0.85, 0.85);
      panner.pan.linearRampToValueAtTime(panEnd, now + panGlideSec);
    }

    const distAtten = pos ? THREE.MathUtils.clamp(1.0 - Math.max(0, -pos.z) * 0.045, 0.72, 1.05) : 1.0;
    input.gain.value = distAtten;

    const wet = this.ctx.createGain();
    wet.gain.value = wetAmount;

    input.connect(panner);
    panner.connect(this.dryBus);
    panner.connect(wet);
    wet.connect(this.reverbBus);
    return input;
  }

  /**
   * Sculpted dual-filtered noise texture (brown / pink / crackle — zero raw white hiss).
   */
  private spawnTexture(
    dest: AudioNode,
    opts: {
      source: 'brown' | 'pink' | 'crackle';
      filterType: BiquadFilterType;
      freqStart: number;
      freqEnd?: number;
      q?: number;
      lpfCut?: number;
      gain: number;
      attack: number;
      duration: number;
      delay?: number;
    }
  ): void {
    if (!this.ctx) return;
    const buf =
      opts.source === 'brown'
        ? this.brownNoiseBuf
        : opts.source === 'crackle'
          ? this.crackleBuf
          : this.pinkNoiseBuf;
    if (!buf) return;

    const t0 = this.ctx.currentTime + (opts.delay ?? 0);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const f1 = this.ctx.createBiquadFilter();
    f1.type = opts.filterType;
    f1.Q.value = opts.q ?? 1.6;
    f1.frequency.setValueAtTime(opts.freqStart, t0);
    if (opts.freqEnd !== undefined) {
      f1.frequency.exponentialRampToValueAtTime(Math.max(25, opts.freqEnd), t0 + opts.duration);
    }

    const f2 = this.ctx.createBiquadFilter();
    f2.type = 'lowpass';
    f2.frequency.value = opts.lpfCut ?? 9500;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(opts.gain, t0 + Math.max(0.008, opts.attack));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.duration);

    src.connect(f1);
    f1.connect(f2);
    f2.connect(g);
    g.connect(dest);
    src.start(t0, Math.random() * 1.2);
    src.stop(t0 + opts.duration + 0.05);
  }

  /** Physical sub-bass pressure thump (pure low-end body, zero melodic beep). */
  private spawnSubThump(
    dest: AudioNode,
    opts: { freqStart: number; freqEnd: number; gain: number; duration: number; delay?: number }
  ): void {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + (opts.delay ?? 0);
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(opts.freqStart, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(22, opts.freqEnd), t0 + opts.duration);

    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = 220;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(opts.gain, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.duration);

    osc.connect(lpf);
    lpf.connect(g);
    g.connect(dest);
    osc.start(t0);
    osc.stop(t0 + opts.duration + 0.04);
  }

  public playCharge(element: string, pos?: THREE.Vector3): void {
    const out = this.createSpatialOut(pos, 0.58);
    if (!out) return;
    const peak = element === 'void' ? 780 : element === 'solar' ? 1250 : 1750;
    // Low: sub pressure pull
    this.spawnSubThump(out, { freqStart: 48, freqEnd: 92, gain: 0.24, duration: 0.24 });
    // Mid: inward resonant air suction
    this.spawnTexture(out, { source: 'brown', filterType: 'bandpass', freqStart: 160, freqEnd: peak, q: 1.8, lpfCut: 4200, gain: 0.3, attack: 0.14, duration: 0.24 });
    // High: crisp shimmering air/spark gather
    this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 2400, freqEnd: 6200, q: 1.6, lpfCut: 10500, gain: 0.16, attack: 0.14, duration: 0.24 });
  }

  /** 1. Throw / Launch phase: stereo-gliding doppler wind + crisp high-air shear. */
  public playThrow(element: string, startPos: THREE.Vector3, endPos: THREE.Vector3, flightSec = 0.4): void {
    const out = this.createSpatialOut(startPos, 0.62, endPos, flightSec);
    if (!out) return;
    const dur = Math.max(0.18, flightSec);
    this.spawnSubThump(out, { freqStart: 112, freqEnd: 36, gain: 0.32, duration: 0.22 });
    // Full-bodied low-mid air displacement (wide Q = 0.85, zero nasal resonance)
    this.spawnTexture(out, {
      source: 'brown',
      filterType: 'bandpass',
      freqStart: 240,
      freqEnd: element === 'crimson' ? 2600 : 1650,
      q: 0.9,
      lpfCut: 6500,
      gain: 0.38,
      attack: 0.025,
      duration: dur,
    });
    // Crisp high-frequency silky air-whip (4kHz-9kHz presence so whoosh feels fast & hi-fi!)
    this.spawnTexture(out, {
      source: 'pink',
      filterType: 'bandpass',
      freqStart: 2200,
      freqEnd: element === 'void' ? 1100 : 6800,
      q: 1.2,
      lpfCut: 10500,
      gain: 0.24,
      attack: 0.02,
      duration: dur,
    });
  }

  public playSonicBoom(pos?: THREE.Vector3): void {
    const out = this.createSpatialOut(pos, 0.72);
    if (!out) return;
    // Supersonic pressure punch + wide sweeping air-cone shear + crisp Mach-crack sparkle
    this.spawnSubThump(out, { freqStart: 138, freqEnd: 28, gain: 0.56, duration: 0.45 });
    this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 4800, freqEnd: 650, q: 1.1, lpfCut: 10500, gain: 0.36, attack: 0.006, duration: 0.42 });
    this.spawnTexture(out, { source: 'crackle', filterType: 'highpass', freqStart: 3800, freqEnd: 1600, q: 0.9, lpfCut: 11000, gain: 0.26, attack: 0.004, duration: 0.22 });
    this.spawnTexture(out, { source: 'brown', filterType: 'lowpass', freqStart: 760, freqEnd: 140, q: 1.0, lpfCut: 1800, gain: 0.38, attack: 0.01, duration: 0.48 });
  }

  public playSolarLance(pos?: THREE.Vector3): void {
    const out = this.createSpatialOut(pos, 0.68);
    if (!out) return;
    // Deep roaring combustion jet + bright crisp crackling embers
    this.spawnSubThump(out, { freqStart: 98, freqEnd: 32, gain: 0.44, duration: 0.46 });
    this.spawnTexture(out, { source: 'brown', filterType: 'bandpass', freqStart: 240, freqEnd: 980, q: 1.0, lpfCut: 3600, gain: 0.48, attack: 0.03, duration: 0.54 });
    this.spawnTexture(out, { source: 'crackle', filterType: 'bandpass', freqStart: 5200, freqEnd: 1800, q: 1.2, lpfCut: 11000, gain: 0.38, attack: 0.012, duration: 0.48 });
  }

  public playLightning(pos?: THREE.Vector3): void {
    const out = this.createSpatialOut(pos, 0.86);
    if (!out) return;
    // Clean, controlled high-voltage snap + crackle + deep rolling thunder (zero clipping)
    this.spawnSubThump(out, { freqStart: 125, freqEnd: 26, gain: 0.56, duration: 0.68 });
    this.spawnTexture(out, { source: 'crackle', filterType: 'highpass', freqStart: 3000, freqEnd: 1200, q: 0.9, lpfCut: 9600, gain: 0.38, attack: 0.004, duration: 0.22 });
    this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 5400, freqEnd: 1100, q: 1.0, lpfCut: 9800, gain: 0.28, attack: 0.004, duration: 0.16 });
    this.spawnTexture(out, { source: 'crackle', filterType: 'bandpass', freqStart: 4200, freqEnd: 1400, q: 1.2, lpfCut: 9200, gain: 0.28, attack: 0.005, duration: 0.24, delay: 0.07 });
    this.spawnTexture(out, { source: 'brown', filterType: 'lowpass', freqStart: 380, freqEnd: 75, q: 1.0, lpfCut: 800, gain: 0.52, attack: 0.02, duration: 0.95, delay: 0.03 });
  }

  public playVoidTendril(pos?: THREE.Vector3): void {
    const out = this.createSpatialOut(pos, 0.86);
    if (!out) return;
    // Heavy gravitational sub-warp + silky airy whisper overtone
    this.spawnSubThump(out, { freqStart: 82, freqEnd: 28, gain: 0.5, duration: 0.68 });
    this.spawnTexture(out, { source: 'brown', filterType: 'bandpass', freqStart: 180, freqEnd: 720, q: 2.2, lpfCut: 2400, gain: 0.42, attack: 0.07, duration: 0.64 });
    this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 3600, freqEnd: 1200, q: 1.8, lpfCut: 9500, gain: 0.18, attack: 0.06, duration: 0.65 });
  }

  public playCrimsonSlash(pos?: THREE.Vector3): void {
    const out = this.createSpatialOut(pos, 0.74);
    if (!out) return;
    // Silky razor air-whip + clean shatter transient + severing crunch + sizzling sear
    this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 6200, freqEnd: 1400, q: 1.3, lpfCut: 9800, gain: 0.3, attack: 0.005, duration: 0.18 });
    this.spawnTexture(out, { source: 'crackle', filterType: 'highpass', freqStart: 3200, freqEnd: 1400, q: 1.0, lpfCut: 9600, gain: 0.32, attack: 0.005, duration: 0.22, delay: 0.08 });
    this.spawnSubThump(out, { freqStart: 150, freqEnd: 30, gain: 0.54, duration: 0.4, delay: 0.08 });
    this.spawnTexture(out, { source: 'brown', filterType: 'lowpass', freqStart: 850, freqEnd: 180, q: 1.0, lpfCut: 2200, gain: 0.36, attack: 0.01, duration: 0.36, delay: 0.08 });
    this.spawnTexture(out, { source: 'crackle', filterType: 'bandpass', freqStart: 3800, freqEnd: 1500, q: 1.2, lpfCut: 9200, gain: 0.2, attack: 0.05, duration: 0.85, delay: 0.14 });
  }

  /** 2. Impact phase + crisp high-frequency transient crack + automatic 3. Aftermath Tail. */
  public playImpact(element: string, pos?: THREE.Vector3, power = 1.0): void {
    const out = this.createSpatialOut(pos, 0.76);
    if (!out) return;
    const p = THREE.MathUtils.clamp(power, 0.6, 1.35);
    this.spawnSubThump(out, { freqStart: 132 * p, freqEnd: 28, gain: 0.58 * p, duration: 0.42 });
    this.spawnTexture(out, { source: 'brown', filterType: 'lowpass', freqStart: 1100, freqEnd: 150, q: 1.0, lpfCut: 2400, gain: 0.42 * p, attack: 0.005, duration: 0.34 });
    // Ultra-short crisp transient snap (3.5kHz-9kHz) gives tactile hi-fi impact definition!
    this.spawnTexture(out, { source: 'crackle', filterType: 'highpass', freqStart: 2800, freqEnd: 950, q: 1.0, lpfCut: 11000, gain: 0.44 * p, attack: 0.003, duration: 0.24 });
    this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 5400, freqEnd: 1600, q: 1.1, lpfCut: 10500, gain: 0.24 * p, attack: 0.003, duration: 0.12 });
    this.playTail(element, pos);
  }

  /** 3. Aftermath / Lingering Tail phase: 3-band (Low + Mid + High) atmospheric decay in arena space. */
  public playTail(element: string, pos?: THREE.Vector3): void {
    const out = this.createSpatialOut(pos, 0.94);
    if (!out) return;
    if (element === 'solar') {
      this.spawnTexture(out, { source: 'brown', filterType: 'lowpass', freqStart: 280, freqEnd: 85, q: 1.0, lpfCut: 650, gain: 0.26, attack: 0.08, duration: 1.65 });
      this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 950, freqEnd: 360, q: 1.4, lpfCut: 2800, gain: 0.16, attack: 0.08, duration: 1.45 });
      this.spawnTexture(out, { source: 'crackle', filterType: 'highpass', freqStart: 3200, freqEnd: 1600, q: 1.2, lpfCut: 10500, gain: 0.26, attack: 0.1, duration: 1.5, delay: 0.12 });
    } else if (element === 'storm') {
      this.spawnTexture(out, { source: 'brown', filterType: 'lowpass', freqStart: 220, freqEnd: 58, q: 0.9, lpfCut: 480, gain: 0.36, attack: 0.08, duration: 1.9 });
      this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 1100, freqEnd: 340, q: 1.4, lpfCut: 2800, gain: 0.15, attack: 0.06, duration: 1.4 });
      this.spawnTexture(out, { source: 'crackle', filterType: 'highpass', freqStart: 3800, freqEnd: 1800, q: 1.2, lpfCut: 11000, gain: 0.2, attack: 0.05, duration: 1.15 });
    } else if (element === 'void') {
      this.spawnTexture(out, { source: 'brown', filterType: 'lowpass', freqStart: 190, freqEnd: 55, q: 1.4, lpfCut: 520, gain: 0.3, attack: 0.12, duration: 1.85 });
      this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 780, freqEnd: 240, q: 2.2, lpfCut: 2400, gain: 0.16, attack: 0.12, duration: 1.7 });
      this.spawnTexture(out, { source: 'pink', filterType: 'highpass', freqStart: 3600, freqEnd: 1800, q: 1.1, lpfCut: 9500, gain: 0.1, attack: 0.14, duration: 1.4 });
    } else if (element === 'crimson') {
      this.spawnTexture(out, { source: 'brown', filterType: 'lowpass', freqStart: 260, freqEnd: 80, q: 1.0, lpfCut: 620, gain: 0.22, attack: 0.06, duration: 1.35 });
      this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 1650, freqEnd: 520, q: 2.0, lpfCut: 4200, gain: 0.16, attack: 0.06, duration: 1.4 });
      this.spawnTexture(out, { source: 'crackle', filterType: 'highpass', freqStart: 3400, freqEnd: 1600, q: 1.2, lpfCut: 10500, gain: 0.22, attack: 0.08, duration: 1.35, delay: 0.1 });
    } else {
      this.spawnTexture(out, { source: 'brown', filterType: 'lowpass', freqStart: 240, freqEnd: 75, q: 1.0, lpfCut: 580, gain: 0.22, attack: 0.08, duration: 1.45 });
      this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 1200, freqEnd: 380, q: 1.8, lpfCut: 3600, gain: 0.16, attack: 0.08, duration: 1.45 });
      this.spawnTexture(out, { source: 'pink', filterType: 'highpass', freqStart: 4200, freqEnd: 2200, q: 1.1, lpfCut: 10500, gain: 0.12, attack: 0.08, duration: 1.3 });
    }
  }

  public playBurn(pos?: THREE.Vector3): void {
    const out = this.createSpatialOut(pos, 0.65);
    if (!out) return;
    // Low: ignition sub-boom + combustion rumble
    this.spawnSubThump(out, { freqStart: 92, freqEnd: 30, gain: 0.36, duration: 0.45 });
    // Mid: roaring flame body
    this.spawnTexture(out, { source: 'brown', filterType: 'bandpass', freqStart: 480, freqEnd: 180, q: 1.0, lpfCut: 1800, gain: 0.38, attack: 0.04, duration: 1.35 });
    // High: crisp sizzling ember crackles (3.5kHz-10kHz)
    this.spawnTexture(out, { source: 'crackle', filterType: 'highpass', freqStart: 3200, freqEnd: 1400, q: 1.1, lpfCut: 10800, gain: 0.42, attack: 0.025, duration: 1.45 });
  }

  public playShield(pos?: THREE.Vector3, isReflect = false): void {
    const out = this.createSpatialOut(pos, 0.82);
    if (!out) return;
    if (isReflect) {
      this.spawnSubThump(out, { freqStart: 165, freqEnd: 48, gain: 0.38, duration: 0.28 });
      this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 1600, freqEnd: 540, q: 2.2, lpfCut: 4200, gain: 0.3, attack: 0.005, duration: 0.4 });
      this.spawnTexture(out, { source: 'crackle', filterType: 'highpass', freqStart: 4400, freqEnd: 2000, q: 1.4, lpfCut: 11200, gain: 0.34, attack: 0.004, duration: 0.32 });
    } else {
      this.spawnSubThump(out, { freqStart: 92, freqEnd: 44, gain: 0.26, duration: 0.34 });
      this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 540, freqEnd: 1850, q: 2.2, lpfCut: 4200, gain: 0.26, attack: 0.04, duration: 0.52 });
      this.spawnTexture(out, { source: 'pink', filterType: 'highpass', freqStart: 3800, freqEnd: 6800, q: 1.2, lpfCut: 10800, gain: 0.16, attack: 0.05, duration: 0.48 });
    }
  }

  public playHeal(pos?: THREE.Vector3): void {
    const out = this.createSpatialOut(pos, 0.88);
    if (!out) return;
    // Low: warm gentle air swell
    this.spawnTexture(out, { source: 'brown', filterType: 'lowpass', freqStart: 320, freqEnd: 140, q: 1.0, lpfCut: 680, gain: 0.2, attack: 0.16, duration: 1.1 });
    // Mid: rising silky breeze
    this.spawnTexture(out, { source: 'pink', filterType: 'bandpass', freqStart: 720, freqEnd: 2100, q: 1.8, lpfCut: 4600, gain: 0.22, attack: 0.14, duration: 1.05 });
    // High: delicate shimmering air sparkle
    this.spawnTexture(out, { source: 'pink', filterType: 'highpass', freqStart: 4200, freqEnd: 7400, q: 1.1, lpfCut: 11000, gain: 0.14, attack: 0.12, duration: 0.95 });
  }

  public playDoom(pos?: THREE.Vector3): void {
    const out = this.createSpatialOut(pos, 0.9);
    if (!out) return;
    // Low: heavy dread sub-drop
    this.spawnSubThump(out, { freqStart: 72, freqEnd: 25, gain: 0.46, duration: 0.95 });
    // Mid: hollow sweeping shadow wind
    this.spawnTexture(out, { source: 'brown', filterType: 'bandpass', freqStart: 320, freqEnd: 95, q: 2.4, lpfCut: 1200, gain: 0.34, attack: 0.12, duration: 1.25 });
    // High: eerie gritty whisper rasp
    this.spawnTexture(out, { source: 'crackle', filterType: 'bandpass', freqStart: 3400, freqEnd: 1200, q: 1.5, lpfCut: 9500, gain: 0.18, attack: 0.08, duration: 1.1 });
  }
}
