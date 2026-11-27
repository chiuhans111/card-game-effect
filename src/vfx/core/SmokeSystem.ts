import * as THREE from 'three';
import type { CardEntity } from '../../cards/CardEntity';
import { createCurlTurbulenceField, type ForceField } from './PhysicsField';
import type { SurfaceFrontierSample } from './SurfaceField';

export interface SmokeEmitParams {
  position: THREE.Vector3;
  velocity?: THREE.Vector3;
  color?: THREE.ColorRepresentation;
  sizeStart?: number;
  sizeEnd?: number;
  opacity?: number;
  life?: number;
  buoyancy?: number;
}

/**
 * Pooled GPU-rendered atmospheric Smoke System (NormalBlending, zero hard edges).
 * Complements the additive ParticleSystem so effects can layer dark/warm billowing smoke
 * clouds that expand, swirl under curl turbulence, and dissipate cleanly.
 */
export class SmokeSystem {
  public readonly points: THREE.Points;
  private readonly maxPuffs: number;

  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly seeds: Float32Array;

  private readonly velocities: Float32Array;
  private readonly ages: Float32Array;
  private readonly lifetimes: Float32Array;
  private readonly sizeStarts: Float32Array;
  private readonly sizeEnds: Float32Array;
  private readonly baseOpacities: Float32Array;
  private readonly buoyancies: Float32Array;

  private cursor = 0;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly curlField: ForceField;

  private readonly scratchColor = new THREE.Color();
  private readonly scratchPos = new THREE.Vector3();
  private readonly scratchVel = new THREE.Vector3();
  private readonly scratchAccel = new THREE.Vector3();
  private readonly scratchSamples: SurfaceFrontierSample[] = [];

  constructor(maxPuffs = 600) {
    this.maxPuffs = maxPuffs;
    this.curlField = createCurlTurbulenceField('smoke-curl', 1.6, 0.75, 0.55);

    this.positions = new Float32Array(maxPuffs * 3);
    this.colors = new Float32Array(maxPuffs * 3);
    this.sizes = new Float32Array(maxPuffs);
    this.alphas = new Float32Array(maxPuffs);
    this.seeds = new Float32Array(maxPuffs);

    this.velocities = new Float32Array(maxPuffs * 3);
    this.ages = new Float32Array(maxPuffs);
    this.lifetimes = new Float32Array(maxPuffs);
    this.sizeStarts = new Float32Array(maxPuffs);
    this.sizeEnds = new Float32Array(maxPuffs);
    this.baseOpacities = new Float32Array(maxPuffs);
    this.buoyancies = new Float32Array(maxPuffs);

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(this.seeds, 1));

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute float aSeed;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSeed;

        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vSeed = aSeed;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uPixelRatio * (330.0 / max(-mvPos.z, 0.5));
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vSeed;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          if (vAlpha <= 0.004) discard;
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c) * 2.0;
          if (d >= 1.0) discard;

          // Slowly rotating procedural billowy cumulus puff (zero hard edges)
          float ang = vSeed * 6.283 + uTime * 0.28 * (vSeed > 0.5 ? 1.0 : -1.0);
          mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
          vec2 rc = rot * c;
          float n = vnoise(rc * 3.4 + vec2(vSeed * 17.0, -uTime * 0.42)) * 0.62
                  + vnoise(rc * 7.2 + vec2(vSeed * 31.0, uTime * 0.28)) * 0.38;

          float radialSoft = exp(-d * d * 2.15) * smoothstep(1.0, 0.16, d);
          float cloud = radialSoft * smoothstep(0.16, 0.78, n + (1.0 - d) * 0.42);
          float a = cloud * vAlpha;
          if (a < 0.004) discard;

          // Delicate wispy dark-charcoal smoke in linear HDR space (never heavy/milky)
          float topLight = clamp(0.5 - c.y, 0.0, 1.0);
          float billowHighlight = smoothstep(0.35, 0.88, n) * (0.45 + 0.55 * topLight);
          vec3 sootCore = vColor * 0.18;
          vec3 grayRim = vColor * 0.72 + vec3(0.028, 0.030, 0.036) * billowHighlight;
          vec3 litCol = mix(sootCore, grayRim, billowHighlight * 0.72 + topLight * 0.28);
          gl_FragColor = vec4(litCol, clamp(a, 0.0, 0.30));
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
  }

  public emit(p: SmokeEmitParams): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxPuffs;

    const i3 = i * 3;
    this.positions[i3] = p.position.x;
    this.positions[i3 + 1] = p.position.y;
    this.positions[i3 + 2] = p.position.z;

    const v = p.velocity;
    this.velocities[i3] = v ? v.x : (Math.random() - 0.5) * 0.4;
    this.velocities[i3 + 1] = v ? v.y : 0.7 + Math.random() * 0.5;
    this.velocities[i3 + 2] = v ? v.z : (Math.random() - 0.5) * 0.4;

    this.scratchColor.set(p.color ?? 0x262936);
    this.colors[i3] = this.scratchColor.r;
    this.colors[i3 + 1] = this.scratchColor.g;
    this.colors[i3 + 2] = this.scratchColor.b;

    this.ages[i] = 0;
    this.lifetimes[i] = p.life ?? 1.6;
    this.sizeStarts[i] = p.sizeStart ?? 0.55;
    this.sizeEnds[i] = p.sizeEnd ?? 1.85;
    this.baseOpacities[i] = p.opacity ?? 0.42;
    this.buoyancies[i] = p.buoyancy ?? 0.65;
    this.seeds[i] = Math.random();
    this.alphas[i] = 0;
    this.sizes[i] = this.sizeStarts[i];
  }

  /**
   * Emits soft rising smoke directly along the active burn/cut contour of a card's SurfaceField.
   */
  public emitFromCardFrontier(
    card: CardEntity,
    threshold: number,
    bandWidth: number,
    count: number,
    color: THREE.ColorRepresentation = 0x625e68
  ): void {
    const samples = card.surfaceField.sampleFrontier(threshold, bandWidth, count, this.scratchSamples);
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      card.uvToWorldPos(s.u, s.v, 0.1, this.scratchPos);
      this.scratchVel.set((Math.random() - 0.5) * 0.95, 1.35 + Math.random() * 0.9, (Math.random() - 0.5) * 0.95);
      // Mix dark charcoal soot and subtle smoky ash puffs for airy drifting volume
      const shade = Math.random() < 0.5 ? 0x1e1c22 : color;
      this.emit({
        position: this.scratchPos,
        velocity: this.scratchVel,
        color: shade,
        sizeStart: 0.55,
        sizeEnd: 2.0,
        opacity: 0.26,
        life: 1.55 + Math.random() * 0.55,
        buoyancy: 0.9,
      });
    }
  }

  public update(dt: number, elapsed: number): void {
    this.material.uniforms.uTime.value = elapsed;
    let anyActive = false;

    for (let i = 0; i < this.maxPuffs; i++) {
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

      this.scratchAccel.set(0, this.buoyancies[i], 0);
      this.curlField.evaluate(px, py, pz, elapsed, this.scratchAccel);

      const drag = Math.max(0, 1 - 1.15 * dt);
      this.velocities[i3] = this.velocities[i3] * drag + this.scratchAccel.x * dt;
      this.velocities[i3 + 1] = this.velocities[i3 + 1] * drag + this.scratchAccel.y * dt;
      this.velocities[i3 + 2] = this.velocities[i3 + 2] * drag + this.scratchAccel.z * dt;

      this.positions[i3] += this.velocities[i3] * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += this.velocities[i3 + 2] * dt;

      // Ultra-smooth fade-in and long silky cubic fade-out while expanding (never pops!)
      const fadeIn = Math.min(1, t / 0.28);
      const smoothIn = fadeIn * fadeIn * (3 - 2 * fadeIn);
      const fadeOut = Math.pow(1 - t, 2.2);
      this.alphas[i] = smoothIn * fadeOut * this.baseOpacities[i];
      this.sizes[i] = THREE.MathUtils.lerp(this.sizeStarts[i], this.sizeEnds[i], Math.pow(t, 0.75));
    }

    if (anyActive) {
      (this.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
      (this.geometry.attributes.aSeed as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
