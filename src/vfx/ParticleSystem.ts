import * as THREE from 'three';
import type { CardEntity } from '../cards/CardEntity';
import { createCurlTurbulenceField, type ForceField } from './core/PhysicsField';
import type { SurfaceFrontierSample } from './core/SurfaceField';

export interface ParticleEmitParams {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  colorStart: THREE.Color;
  colorEnd?: THREE.Color;
  size?: number;
  life?: number;
  gravity?: number;
  drag?: number;
  turbulenceWeight?: number; // 0..1 how strongly physics force fields affect this particle
}

export interface ParticlePatternOptions {
  origin: THREE.Vector3;
  count: number;
  colorA: THREE.ColorRepresentation;
  colorB: THREE.ColorRepresentation;
  speed?: number;
  size?: number;
  life?: number;
  gravity?: number;
  radius?: number;
  turbulenceWeight?: number;
}

export interface FrontierEmitOptions {
  card: CardEntity;
  threshold: number;
  bandWidth: number;
  count: number;
  colorA: THREE.ColorRepresentation;
  colorB: THREE.ColorRepresentation;
  normalSpeed?: number;
  upwardBuoyancy?: number;
  size?: number;
  life?: number;
  gravity?: number;
}

/**
 * Physically-based pooled GPU-rendered particle system (zero per-frame allocations).
 * - Integrates world-space ForceFields (curl turbulence, vortexes, shockwaves)
 * - Supports exact Card SurfaceField frontier emission (aligns particles to shader burn/frost edges)
 * - Renders ultra-soft feathered glow/wisp particles with zero hard edges
 */
export class ParticleSystem {
  public readonly points: THREE.Points;
  private readonly maxParticles: number;

  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly shapes: Float32Array; // 0 = soft spark, 1 = stretched shard, 2 = irregular ember flake
  private readonly rotations: Float32Array;

  private readonly velocities: Float32Array;
  private readonly colorStarts: Float32Array;
  private readonly colorEnds: Float32Array;
  private readonly ages: Float32Array;
  private readonly lifetimes: Float32Array;
  private readonly baseSizes: Float32Array;
  private readonly gravities: Float32Array;
  private readonly drags: Float32Array;
  private readonly turbWeights: Float32Array;

  private readonly forceFields: ForceField[] = [];
  private cursor = 0;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  // Reusable scratch objects (zero GC pressure)
  private readonly scratchColorA = new THREE.Color();
  private readonly scratchColorB = new THREE.Color();
  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchVel = new THREE.Vector3();
  private readonly scratchNormal = new THREE.Vector3();
  private readonly scratchAccel = new THREE.Vector3();
  private readonly scratchSamples: SurfaceFrontierSample[] = [];

  constructor(maxParticles = 1800) {
    this.maxParticles = maxParticles;

    this.positions = new Float32Array(maxParticles * 3);
    this.colors = new Float32Array(maxParticles * 3);
    this.sizes = new Float32Array(maxParticles);
    this.alphas = new Float32Array(maxParticles);
    this.shapes = new Float32Array(maxParticles);
    this.rotations = new Float32Array(maxParticles);

    this.velocities = new Float32Array(maxParticles * 3);
    this.colorStarts = new Float32Array(maxParticles * 3);
    this.colorEnds = new Float32Array(maxParticles * 3);
    this.ages = new Float32Array(maxParticles);
    this.lifetimes = new Float32Array(maxParticles);
    this.baseSizes = new Float32Array(maxParticles);
    this.gravities = new Float32Array(maxParticles);
    this.drags = new Float32Array(maxParticles);
    this.turbWeights = new Float32Array(maxParticles);

    // Subtle global ambient curl turbulence so every ember & wisp moves organically
    this.forceFields.push(createCurlTurbulenceField('global-curl', 2.2, 0.9, 0.85));

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geometry.setAttribute('aShape', new THREE.BufferAttribute(this.shapes, 1));
    this.geometry.setAttribute('aRot', new THREE.BufferAttribute(this.rotations, 1));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute float aShape;
        attribute float aRot;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vShape;
        varying float vRot;

        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vShape = aShape;
          vRot = aRot;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uPixelRatio * (270.0 / max(-mvPos.z, 0.5));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vShape;
        varying float vRot;

        void main() {
          if (vAlpha <= 0.004) discard;
          vec2 c = gl_PointCoord - 0.5;
          float ca = cos(vRot);
          float sa = sin(vRot);
          vec2 rc = mat2(ca, -sa, sa, ca) * c;

          float d;
          if (vShape < 0.5) {
            // Soft organic spark
            d = length(rc) * 2.0;
          } else if (vShape < 1.5) {
            // Elongated directional streak / ember shard
            d = length(vec2(rc.x * 3.4, rc.y * 1.15)) * 2.0;
          } else {
            // Irregular faceted ember flake (diamond-like soft glow)
            d = (abs(rc.x) * 1.45 + abs(rc.y) * 1.95) * 1.65;
          }

          if (d >= 1.0) discard;
          float edgeFade = smoothstep(1.0, 0.12, d);
          float core = exp(-d * d * 5.2);
          float halo = exp(-d * d * 1.9) * edgeFade;
          vec3 col = vColor * (halo * 0.8 + core * 1.5);
          float a = (halo * 0.62 + core * 0.58) * edgeFade * vAlpha;
          gl_FragColor = vec4(col * 1.35, clamp(a, 0.0, 1.0));
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
  }

  public addForceField(field: ForceField): void {
    this.forceFields.push(field);
  }

  public removeForceField(id: string): void {
    const idx = this.forceFields.findIndex((f) => f.id === id);
    if (idx !== -1) this.forceFields.splice(idx, 1);
  }

  public emit(p: ParticleEmitParams): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxParticles;

    const i3 = i * 3;
    this.positions[i3] = p.position.x;
    this.positions[i3 + 1] = p.position.y;
    this.positions[i3 + 2] = p.position.z;

    this.velocities[i3] = p.velocity.x;
    this.velocities[i3 + 1] = p.velocity.y;
    this.velocities[i3 + 2] = p.velocity.z;

    // Natural per-particle color temperature & brightness variation + multi-shape randomization
    const tempShift = 0.82 + Math.random() * 0.38;
    const warmBias = (Math.random() - 0.5) * 0.18;
    this.colorStarts[i3] = Math.min(1.5, Math.max(0, p.colorStart.r * tempShift + warmBias));
    this.colorStarts[i3 + 1] = Math.min(1.5, Math.max(0, p.colorStart.g * tempShift));
    this.colorStarts[i3 + 2] = Math.min(1.5, Math.max(0, p.colorStart.b * tempShift - warmBias * 0.6));

    const endCol = p.colorEnd ?? p.colorStart;
    this.colorEnds[i3] = endCol.r * tempShift;
    this.colorEnds[i3 + 1] = endCol.g * tempShift;
    this.colorEnds[i3 + 2] = endCol.b * tempShift;

    // Log-normal-like size spread: many fine sparks + occasional larger bright embers
    const sizeRand = 0.42 + Math.pow(Math.random(), 1.8) * 1.25;
    this.ages[i] = 0;
    this.lifetimes[i] = (p.life ?? 0.8) * (0.7 + Math.random() * 0.6);
    this.baseSizes[i] = (p.size ?? 0.28) * sizeRand;
    this.gravities[i] = p.gravity ?? -1.8;
    this.drags[i] = p.drag ?? 1.5;
    this.turbWeights[i] = p.turbulenceWeight ?? 0.75;
    this.shapes[i] = Math.floor(Math.random() * 3); // 0=spark, 1=streak, 2=ember flake
    this.rotations[i] = Math.random() * Math.PI * 2;
    this.alphas[i] = 0;
    this.sizes[i] = this.baseSizes[i];
  }

  /**
   * Emits particles physically aligned to the active contour band of a card's SurfaceField!
   * Particles spawn at the exact glowing burn/frost/corruption edge on the 3D card surface.
   */
  public emitFromCardFrontier(opts: FrontierEmitOptions): void {
    const {
      card,
      threshold,
      bandWidth,
      count,
      colorA,
      colorB,
      normalSpeed = 0.85,
      upwardBuoyancy = 1.65,
      size = 0.26,
      life = 0.95,
      gravity = 0.45,
    } = opts;

    const samples = card.surfaceField.sampleFrontier(threshold, bandWidth, count, this.scratchSamples);
    if (samples.length === 0) return;

    this.scratchColorA.set(colorA);
    this.scratchColorB.set(colorB);
    card.getSurfaceNormalWorld(this.scratchNormal);

    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      card.uvToWorldPos(s.u, s.v, 0.04, this.scratchPos);

      const nSpd = normalSpeed * (0.4 + Math.random() * 0.9);
      this.scratchVel.set(
        this.scratchNormal.x * nSpd + (Math.random() - 0.5) * 0.55,
        this.scratchNormal.y * nSpd + upwardBuoyancy * (0.6 + Math.random() * 0.8),
        this.scratchNormal.z * nSpd + (Math.random() - 0.5) * 0.55
      );

      this.emit({
        position: this.scratchPos,
        velocity: this.scratchVel,
        colorStart: this.scratchColorA,
        colorEnd: this.scratchColorB,
        size: size * (0.55 + s.intensity * 0.75),
        life: life * (0.65 + Math.random() * 0.65),
        gravity,
        drag: 0.9,
        turbulenceWeight: 1.0,
      });
    }
  }

  public emitBurst(opts: ParticlePatternOptions): void {
    const {
      origin,
      count,
      colorA,
      colorB,
      speed = 4.5,
      size = 0.28,
      life = 0.75,
      gravity = -2.2,
      turbulenceWeight = 0.65,
    } = opts;
    this.scratchColorA.set(colorA);
    this.scratchColorB.set(colorB);

    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = speed * (0.35 + Math.random() * 0.85);
      this.scratchVel.set(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.abs(Math.cos(phi)) * spd * 0.9 + 0.5,
        Math.sin(phi) * Math.sin(theta) * spd
      );
      this.emit({
        position: origin,
        velocity: this.scratchVel,
        colorStart: this.scratchColorA,
        colorEnd: this.scratchColorB,
        size: size * (0.6 + Math.random() * 0.85),
        life: life * (0.6 + Math.random() * 0.6),
        gravity,
        drag: 1.5,
        turbulenceWeight,
      });
    }
  }

  public emitRing(opts: ParticlePatternOptions): void {
    const { origin, count, colorA, colorB, speed = 5.0, size = 0.26, life = 0.7 } = opts;
    this.scratchColorA.set(colorA);
    this.scratchColorB.set(colorB);

    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
      const spd = speed * (0.75 + Math.random() * 0.45);
      this.scratchVel.set(Math.cos(a) * spd, 0.2 + Math.random() * 0.8, Math.sin(a) * spd);
      this.emit({
        position: origin,
        velocity: this.scratchVel,
        colorStart: this.scratchColorA,
        colorEnd: this.scratchColorB,
        size: size * (0.7 + Math.random() * 0.6),
        life: life * (0.7 + Math.random() * 0.4),
        gravity: -0.35,
        drag: 2.3,
        turbulenceWeight: 0.7,
      });
    }
  }

  public emitRisingMotes(opts: ParticlePatternOptions): void {
    const { origin, count, colorA, colorB, radius = 1.0, speed = 2.0, size = 0.24 } = opts;
    this.scratchColorA.set(colorA);
    this.scratchColorB.set(colorB);

    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius;
      this.scratchPos.set(
        origin.x + Math.cos(a) * r,
        origin.y + (Math.random() - 0.5) * 0.6,
        origin.z + Math.sin(a) * r
      );
      this.scratchVel.set((Math.random() - 0.5) * 0.5, speed * (0.6 + Math.random() * 0.8), (Math.random() - 0.5) * 0.5);
      this.emit({
        position: this.scratchPos,
        velocity: this.scratchVel,
        colorStart: this.scratchColorA,
        colorEnd: this.scratchColorB,
        size: size * (0.6 + Math.random() * 0.8),
        life: 0.95 + Math.random() * 0.65,
        gravity: 0.3,
        drag: 0.55,
        turbulenceWeight: 1.0,
      });
    }
  }

  public update(dt: number, elapsed = 0): void {
    // Update active transient force fields
    for (let f = this.forceFields.length - 1; f >= 0; f--) {
      const field = this.forceFields[f];
      if (field.update && !field.update(dt)) {
        this.forceFields.splice(f, 1);
      }
    }

    let anyActive = false;
    const fieldCount = this.forceFields.length;

    for (let i = 0; i < this.maxParticles; i++) {
      const life = this.lifetimes[i];
      if (life <= 0) continue;

      this.ages[i] += dt;
      const t = this.ages[i] / life;
      if (t >= 1) {
        this.lifetimes[i] = 0;
        this.alphas[i] = 0;
        this.sizes[i] = 0;
        continue;
      }

      anyActive = true;
      const i3 = i * 3;
      const px = this.positions[i3];
      const py = this.positions[i3 + 1];
      const pz = this.positions[i3 + 2];

      // Integrate physical force fields
      const tw = this.turbWeights[i];
      this.scratchAccel.set(0, this.gravities[i], 0);
      if (tw > 0.001) {
        for (let f = 0; f < fieldCount; f++) {
          const field = this.forceFields[f];
          if (field.active) {
            field.evaluate(px, py, pz, elapsed, this.scratchAccel);
          }
        }
        this.scratchAccel.x *= tw;
        this.scratchAccel.z *= tw;
        this.scratchAccel.y = this.gravities[i] + (this.scratchAccel.y - this.gravities[i]) * tw;
      }

      const dragFactor = Math.max(0, 1 - this.drags[i] * dt);
      this.velocities[i3] = this.velocities[i3] * dragFactor + this.scratchAccel.x * dt;
      this.velocities[i3 + 1] = this.velocities[i3 + 1] * dragFactor + this.scratchAccel.y * dt;
      this.velocities[i3 + 2] = this.velocities[i3 + 2] * dragFactor + this.scratchAccel.z * dt;

      this.positions[i3] += this.velocities[i3] * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += this.velocities[i3 + 2] * dt;

      if (this.positions[i3 + 1] < 0.04) {
        this.positions[i3 + 1] = 0.04;
        this.velocities[i3 + 1] *= -0.35;
      }

      this.colors[i3] = THREE.MathUtils.lerp(this.colorStarts[i3], this.colorEnds[i3], t);
      this.colors[i3 + 1] = THREE.MathUtils.lerp(this.colorStarts[i3 + 1], this.colorEnds[i3 + 1], t);
      this.colors[i3 + 2] = THREE.MathUtils.lerp(this.colorStarts[i3 + 2], this.colorEnds[i3 + 2], t);

      // Smooth fade-in and cubic fade-out (never pops in or out abruptly)
      const fadeIn = Math.min(1, t / 0.18);
      const fadeOut = 1 - t;
      this.alphas[i] = fadeIn * fadeOut * fadeOut;
      this.sizes[i] = this.baseSizes[i] * (0.5 + 0.7 * Math.sin(t * Math.PI));
    }

    if (anyActive) {
      (this.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.attributes.aShape as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.attributes.aRot as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
