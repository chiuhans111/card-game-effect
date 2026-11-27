import type * as THREE from 'three';

export type EffectPhase = 'anticipation' | 'action' | 'sustain' | 'conclusion' | 'done';

const PHASE_INDEX: Record<EffectPhase, number> = {
  anticipation: 0,
  action: 1,
  sustain: 2,
  conclusion: 3,
  done: 4,
};

export interface EffectPhaseDurations {
  anticipation: number;
  action: number;
  sustain?: number;
  conclusion: number;
}

/**
 * Pure read-only snapshot of an effect's simulation state.
 * Shaders, meshes, particles, and card animations read this snapshot—never mutate it.
 */
export interface EffectStateSnapshot {
  readonly phase: EffectPhase;
  readonly phaseIndex: number;
  readonly phaseProgress: number; // 0..1 within current phase
  readonly totalProgress: number; // 0..1 across entire lifecycle
  readonly elapsed: number;
  readonly charge: number;        // 0..1 anticipation tension buildup
  readonly snap: number;          // 0..1 sudden-motion strike impulse (peaks instantly on action)
  readonly energy: number;        // 0..1 primary body intensity envelope
  readonly decayDistort: number;  // 0..1 progressive secondary distortion & breakup (0 on snap -> 1 on dissolve)
  readonly secondaryLag: number;  // 0..1 asynchronously damped envelope for ~50% decorative texture layer
  readonly enteredPhase: EffectPhase | null; // edge-triggered on the exact frame a phase begins
  readonly isDone: boolean;
}

/**
 * Pure, rendering-agnostic VFX State Machine.
 * Separates conceptual effect state (anticipation -> action -> sustain -> conclusion -> done)
 * from WebGL rendering so state drives animation, shaders, and particles—never the reverse.
 */
export class EffectStateMachine {
  private readonly durations: Required<EffectPhaseDurations>;
  private readonly totalDuration: number;
  private readonly secondaryDamping: number;

  private phase: EffectPhase = 'anticipation';
  private phaseAge = 0;
  private totalAge = 0;
  private secondaryLag = 0;
  private enteredPhase: EffectPhase | null = 'anticipation';
  private firstTick = true;

  public readonly snapshot: EffectStateSnapshot;

  constructor(durations: EffectPhaseDurations, secondaryDamping = 4.2) {
    this.durations = {
      anticipation: Math.max(0.001, durations.anticipation),
      action: Math.max(0.001, durations.action),
      sustain: Math.max(0, durations.sustain ?? 0),
      conclusion: Math.max(0.001, durations.conclusion),
    };
    this.totalDuration =
      this.durations.anticipation +
      this.durations.action +
      this.durations.sustain +
      this.durations.conclusion;
    this.secondaryDamping = secondaryDamping;

    this.snapshot = this.buildSnapshot();
  }

  /**
   * Advances state by `dt` seconds and returns the updated read-only snapshot.
   */
  public step(dt: number): EffectStateSnapshot {
    if (this.phase === 'done') {
      this.enteredPhase = null;
      return this.syncSnapshot();
    }

    if (this.firstTick) {
      this.firstTick = false;
      this.enteredPhase = this.phase;
    } else {
      this.enteredPhase = null;
    }

    this.phaseAge += dt;
    this.totalAge += dt;

    // Advance across phase boundaries deterministically
    const currentDur = this.getPhaseDuration(this.phase);
    if (this.phaseAge >= currentDur) {
      this.phaseAge -= currentDur;
      this.phase = this.nextPhase(this.phase);
      // Skip zero-duration sustain phase cleanly
      if (this.phase === 'sustain' && this.durations.sustain <= 0.0001) {
        this.phase = 'conclusion';
      }
      this.enteredPhase = this.phase;
      if (this.phase === 'done') {
        this.phaseAge = 0;
      }
    }

    // Compute smooth primary energy & asynchronously lagged secondary envelope
    const targetEnergy = this.computeEnergy();
    const lagRate = targetEnergy > this.secondaryLag ? this.secondaryDamping * 0.75 : this.secondaryDamping * 0.48;
    this.secondaryLag += (targetEnergy - this.secondaryLag) * Math.min(1, dt * lagRate);

    return this.syncSnapshot();
  }

  /** Force an external state transition (e.g., cancel, early detonate, or expire status). */
  public transitionTo(target: EffectPhase): void {
    if (this.phase === target || this.phase === 'done') return;
    this.phase = target;
    this.phaseAge = 0;
    this.enteredPhase = target;
  }

  private getPhaseDuration(p: EffectPhase): number {
    switch (p) {
      case 'anticipation':
        return this.durations.anticipation;
      case 'action':
        return this.durations.action;
      case 'sustain':
        return this.durations.sustain;
      case 'conclusion':
        return this.durations.conclusion;
      case 'done':
        return 1;
    }
  }

  private nextPhase(p: EffectPhase): EffectPhase {
    switch (p) {
      case 'anticipation':
        return 'action';
      case 'action':
        return 'sustain';
      case 'sustain':
        return 'conclusion';
      case 'conclusion':
      case 'done':
        return 'done';
    }
  }

  private computeCharge(): number {
    if (this.phase === 'anticipation') {
      const p = Math.min(1, this.phaseAge / this.durations.anticipation);
      return p * p; // accelerating tension curve
    }
    if (this.phase === 'action') {
      const p = Math.min(1, this.phaseAge / this.durations.action);
      return 1 - p;
    }
    return 0;
  }

  private computeSnap(): number {
    if (this.phase === 'action') {
      const p = Math.min(1, this.phaseAge / this.durations.action);
      return Math.pow(1 - p, 2.2); // instant 1.0 BAMMM on action entry, fast punchy release
    }
    return 0;
  }

  private computeDecayDistort(): number {
    if (this.phase === 'anticipation' || this.phase === 'action') return 0;
    if (this.phase === 'sustain') {
      const p = Math.min(1, this.phaseAge / Math.max(0.0001, this.durations.sustain));
      return p * 0.35; // begins distorting softly during sustain
    }
    if (this.phase === 'conclusion') {
      const p = Math.min(1, this.phaseAge / this.durations.conclusion);
      return 0.35 + p * 0.65; // ramps to full breakup & dissolve during conclusion
    }
    return 1;
  }

  private computeEnergy(): number {
    const p = Math.min(1, this.phaseAge / Math.max(0.0001, this.getPhaseDuration(this.phase)));
    switch (this.phase) {
      case 'anticipation':
        return p * 0.32;
      case 'action':
        return 0.32 + Math.sin(Math.min(1, p * 1.4) * Math.PI * 0.5) * 0.68;
      case 'sustain':
        return 0.9 + 0.1 * Math.sin(this.totalAge * 4.5);
      case 'conclusion':
        return Math.pow(1 - p, 1.8);
      case 'done':
        return 0;
    }
  }

  private buildSnapshot(): EffectStateSnapshot {
    return {
      phase: this.phase,
      phaseIndex: PHASE_INDEX[this.phase],
      phaseProgress: 0,
      totalProgress: 0,
      elapsed: 0,
      charge: 0,
      snap: 0,
      energy: 0,
      decayDistort: 0,
      secondaryLag: 0,
      enteredPhase: this.enteredPhase,
      isDone: false,
    };
  }

  private syncSnapshot(): EffectStateSnapshot {
    const s = this.snapshot as {
      phase: EffectPhase;
      phaseIndex: number;
      phaseProgress: number;
      totalProgress: number;
      elapsed: number;
      charge: number;
      snap: number;
      energy: number;
      decayDistort: number;
      secondaryLag: number;
      enteredPhase: EffectPhase | null;
      isDone: boolean;
    };
    const dur = Math.max(0.0001, this.getPhaseDuration(this.phase));
    s.phase = this.phase;
    s.phaseIndex = PHASE_INDEX[this.phase];
    s.phaseProgress = this.phase === 'done' ? 1 : Math.min(1, this.phaseAge / dur);
    s.totalProgress = Math.min(1, this.totalAge / this.totalDuration);
    s.elapsed = this.totalAge;
    s.charge = this.computeCharge();
    s.snap = this.computeSnap();
    s.energy = this.computeEnergy();
    s.decayDistort = this.computeDecayDistort();
    s.secondaryLag = this.secondaryLag;
    s.enteredPhase = this.enteredPhase;
    s.isDone = this.phase === 'done';
    return this.snapshot;
  }
}

/**
 * Pushes a pure EffectStateSnapshot into any ShaderMaterial that declares standard state uniforms.
 */
export function syncShaderToState(
  material: THREE.ShaderMaterial,
  state: EffectStateSnapshot,
  globalTime: number
): void {
  const u = material.uniforms;
  if (u.uTime) u.uTime.value = globalTime;
  if (u.uProgress) u.uProgress.value = state.totalProgress;
  if (u.uPhase) u.uPhase.value = state.phaseIndex;
  if (u.uPhaseProgress) u.uPhaseProgress.value = state.phaseProgress;
  if (u.uCharge) u.uCharge.value = state.charge;
  if (u.uSnap) u.uSnap.value = state.snap;
  if (u.uEnergy) u.uEnergy.value = state.energy;
  if (u.uDecayDistort) u.uDecayDistort.value = state.decayDistort;
  if (u.uSecondaryLag) u.uSecondaryLag.value = state.secondaryLag;
}
