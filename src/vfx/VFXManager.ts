import * as THREE from 'three';
import type { ArenaScene } from '../arena/ArenaScene';
import { SoundEngine } from '../audio/SoundEngine';
import { CardEntity } from '../cards/CardEntity';
import { PostProcessPipeline } from '../engine/PostProcessPipeline';
import { WebGLEngine } from '../engine/WebGLEngine';
import type { IncomingImpact } from './core/EffectInteraction';
import { SmokeSystem } from './core/SmokeSystem';
import { ParticleSystem } from './ParticleSystem';

export interface VFXInstance {
  id: string;
  tag?: string; // e.g., cardId + status for replacing persistent auras
  update: (dt: number, elapsed: number) => boolean; // returns false when finished
  dispose: () => void;
}

export interface VFXContext {
  scene: THREE.Scene;
  /** Dedicated 3D scene rendered into the screen-space pixel distortion buffer. */
  distortionScene: THREE.Scene;
  camera: THREE.Camera;
  engine: WebGLEngine;
  arena: ArenaScene;
  postProcess: PostProcessPipeline;
  particles: ParticleSystem;
  smoke: SmokeSystem;
  audio: SoundEngine;
  acquireLight: () => THREE.PointLight | null;
  releaseLight: (light: THREE.PointLight | null) => void;
  spawn: (instance: VFXInstance) => void;
  clearByTag: (tag: string) => void;
}

export interface BridgeEffectDef {
  id: string;
  name: string;
  description: string;
  accentColor: string;
  play: (
    ctx: VFXContext,
    source: CardEntity,
    target: CardEntity,
    onImpact?: (impact?: IncomingImpact) => void
  ) => void;
}

export interface TargetEffectDef {
  id: string;
  name: string;
  description: string;
  accentColor: string;
  play: (ctx: VFXContext, target: CardEntity, impact?: IncomingImpact) => void;
}

/**
 * Central VFX Orchestrator & Extensible Effect Registry.
 * - Pre-allocates a fixed pool of PointLights (avoids WebGL shader recompilation!)
 * - Manages lifecycle & cleanup of all active dynamic meshes and shaders
 * - Allows registering new Bridge (attack) or Target (reaction/status) effects dynamically
 */
export class VFXManager {
  public readonly particles: ParticleSystem;
  public readonly smoke: SmokeSystem;
  public readonly audio: SoundEngine;
  private readonly bridgeRegistry = new Map<string, BridgeEffectDef>();
  private readonly targetRegistry = new Map<string, TargetEffectDef>();
  private readonly activeInstances: VFXInstance[] = [];

  // Fixed pool of dynamic point lights to avoid runtime shader recompilation
  private readonly lightPool: { light: THREE.PointLight; inUse: boolean }[] = [];
  private readonly ctx: VFXContext;

  constructor(engine: WebGLEngine, arena: ArenaScene, postProcess: PostProcessPipeline) {
    this.smoke = new SmokeSystem(600);
    this.particles = new ParticleSystem(1600);
    this.audio = new SoundEngine();
    engine.scene.add(this.smoke.points, this.particles.points);

    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 12, 1.8);
      light.position.set(0, -100, 0);
      engine.scene.add(light);
      this.lightPool.push({ light, inUse: false });
    }

    this.ctx = {
      scene: engine.scene,
      distortionScene: postProcess.distortionScene,
      camera: engine.camera,
      engine,
      arena,
      postProcess,
      particles: this.particles,
      smoke: this.smoke,
      audio: this.audio,
      acquireLight: () => {
        const slot = this.lightPool.find((l) => !l.inUse);
        if (!slot) return null;
        slot.inUse = true;
        return slot.light;
      },
      releaseLight: (light) => {
        if (!light) return;
        const slot = this.lightPool.find((l) => l.light === light);
        if (slot) {
          slot.inUse = false;
          slot.light.intensity = 0;
          slot.light.position.set(0, -100, 0);
        }
      },
      spawn: (instance) => {
        if (instance.tag) {
          this.clearByTag(instance.tag);
        }
        this.activeInstances.push(instance);
      },
      clearByTag: (tag) => this.clearByTag(tag),
    };
  }

  public registerBridgeEffect(def: BridgeEffectDef): void {
    this.bridgeRegistry.set(def.id, def);
  }

  public registerTargetEffect(def: TargetEffectDef): void {
    this.targetRegistry.set(def.id, def);
  }

  public getBridgeEffects(): BridgeEffectDef[] {
    return Array.from(this.bridgeRegistry.values());
  }

  public getTargetEffects(): TargetEffectDef[] {
    return Array.from(this.targetRegistry.values());
  }

  public playBridgeAttack(
    bridgeEffectId: string,
    targetEffectId: string,
    source: CardEntity,
    target: CardEntity
  ): void {
    const bridgeDef = this.bridgeRegistry.get(bridgeEffectId);
    const targetDef = this.targetRegistry.get(targetEffectId);
    if (!bridgeDef) return;

    bridgeDef.play(this.ctx, source, target, (impact) => {
      if (targetDef) {
        targetDef.play(this.ctx, target, impact);
      }
    });
  }

  public playTargetEffect(targetEffectId: string, target: CardEntity): void {
    const def = this.targetRegistry.get(targetEffectId);
    if (!def) return;
    def.play(this.ctx, target);
  }

  public clearByTag(tag: string): void {
    for (let i = this.activeInstances.length - 1; i >= 0; i--) {
      if (this.activeInstances[i].tag === tag) {
        this.activeInstances[i].dispose();
        this.activeInstances.splice(i, 1);
      }
    }
  }

  public clearAll(): void {
    for (const inst of this.activeInstances) {
      inst.dispose();
    }
    this.activeInstances.length = 0;
  }

  public update(dt: number, elapsed: number): void {
    this.smoke.update(dt, elapsed);
    this.particles.update(dt, elapsed);

    for (let i = this.activeInstances.length - 1; i >= 0; i--) {
      const inst = this.activeInstances[i];
      const keepAlive = inst.update(dt, elapsed);
      if (!keepAlive) {
        inst.dispose();
        this.activeInstances.splice(i, 1);
      }
    }
  }

  public dispose(): void {
    this.clearAll();
    this.smoke.dispose();
    this.particles.dispose();
  }
}
