import * as THREE from 'three';

export interface SurfaceFrontierSample {
  u: number;
  v: number;
  intensity: number; // 0..1 strength along the active frontier
}

export type FieldPatternGenerator = (u: number, v: number, seed: number) => number;

/**
 * Deterministic CPU+GPU Synchronized 2D Scalar Field for Card Surfaces.
 *
 * A single 64x64 field is generated on the CPU and uploaded as a DataTexture to the card's shader.
 * Any shader effect (burn/dissolve, frost spread, corruption veins, crack propagation) reads this
 * exact texture, while the particle/physics system samples `sampleFrontier(threshold, bandWidth)`
 * on the same grid so particles spawn *precisely* along the visible active edge on the card.
 */
export class SurfaceField {
  public readonly size: number;
  public readonly data: Float32Array;
  public readonly texture: THREE.DataTexture;
  private readonly texBytes: Uint8Array;

  constructor(size = 64) {
    this.size = size;
    this.data = new Float32Array(size * size);
    this.texBytes = new Uint8Array(size * size * 4);

    this.texture = new THREE.DataTexture(
      this.texBytes,
      size,
      size,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;

    this.populate(SurfaceField.organicBurnPattern, 1.0);
  }

  /**
   * Populates the scalar field using any custom generator `f(u, v, seed) -> [0, 1]`
   * and uploads it to the GPU DataTexture.
   */
  public populate(generator: FieldPatternGenerator, seed = Math.random() * 100): void {
    const n = this.size;
    for (let y = 0; y < n; y++) {
      const v = y / (n - 1);
      for (let x = 0; x < n; x++) {
        const u = x / (n - 1);
        const val = THREE.MathUtils.clamp(generator(u, v, seed), 0, 1);
        const idx = y * n + x;
        this.data[idx] = val;

        const byte = Math.round(val * 255);
        const b4 = idx * 4;
        this.texBytes[b4] = byte;
        this.texBytes[b4 + 1] = byte;
        this.texBytes[b4 + 2] = byte;
        this.texBytes[b4 + 3] = 255;
      }
    }
    this.texture.needsUpdate = true;
  }

  /**
   * Samples points `(u, v)` lying strictly along the active contour band
   * where `threshold <= field(u, v) <= threshold + bandWidth`.
   * Used to physically align emitted particles (embers, smoke, frost, sparks) with the shader edge.
   */
  public sampleFrontier(
    threshold: number,
    bandWidth: number,
    maxSamples: number,
    out: SurfaceFrontierSample[] = []
  ): SurfaceFrontierSample[] {
    out.length = 0;
    if (threshold <= 0.001 || threshold >= 0.995 || maxSamples <= 0) return out;

    const n = this.size;
    const minV = threshold;
    const maxV = threshold + bandWidth;

    // Collect candidate cells on the active contour (stride 2 for mobile speed)
    const candidates: number[] = [];
    for (let y = 1; y < n - 1; y += 2) {
      const row = y * n;
      for (let x = 1; x < n - 1; x += 2) {
        const val = this.data[row + x];
        if (val >= minV && val <= maxV) {
          candidates.push(row + x);
        }
      }
    }

    if (candidates.length === 0) return out;

    const count = Math.min(maxSamples, candidates.length);
    for (let i = 0; i < count; i++) {
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      const x = pick % n;
      const y = (pick - x) / n;
      const val = this.data[pick];
      const norm = 1.0 - (val - minV) / Math.max(bandWidth, 0.0001);
      // Add sub-cell jitter for smooth continuous emission
      out.push({
        u: (x + (Math.random() - 0.5) * 1.5) / (n - 1),
        v: (y + (Math.random() - 0.5) * 1.5) / (n - 1),
        intensity: THREE.MathUtils.clamp(norm, 0, 1),
      });
    }
    return out;
  }

  public dispose(): void {
    this.texture.dispose();
  }

  // --- Built-in Field Pattern Generators ---

  private static hash2(x: number, y: number, seed: number): number {
    const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  private static valueNoise(x: number, y: number, seed: number): number {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = this.hash2(ix, iy, seed);
    const b = this.hash2(ix + 1, iy, seed);
    const c = this.hash2(ix, iy + 1, seed);
    const d = this.hash2(ix + 1, iy + 1, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }

  private static fbm(u: number, v: number, scale: number, seed: number): number {
    let sum = 0;
    let amp = 0.55;
    let freq = scale;
    for (let i = 0; i < 4; i++) {
      sum += amp * this.valueNoise(u * freq, v * freq, seed + i * 19.3);
      freq *= 2.03;
      amp *= 0.5;
    }
    return sum;
  }

  /** Burns organically from edges / bottom-up with multi-octave fBm tendrils */
  public static organicBurnPattern: FieldPatternGenerator = (u, v, seed) => {
    const n = SurfaceField.fbm(u, v, 4.5, seed);
    const edgeDist = Math.min(Math.min(u, 1 - u), Math.min(v, 1 - v)) * 2.0;
    return THREE.MathUtils.clamp(n * 0.65 + v * 0.25 + edgeDist * 0.2, 0, 1);
  };

  /** Radial spread starting from an exact card UV impact point `(originU, originV)` */
  public static radialFromPoint(originU: number, originV: number): FieldPatternGenerator {
    return (u, v, seed) => {
      const dx = u - originU;
      const dy = v - originV;
      const r = Math.hypot(dx, dy) * 1.25;
      const n = SurfaceField.fbm(u, v, 5.5, seed);
      return THREE.MathUtils.clamp(r * 0.72 + n * 0.34, 0, 1);
    };
  }

  /** Radial impact spread outward from card center */
  public static radialImpactPattern: FieldPatternGenerator = (u, v, seed) => {
    const dx = u - 0.5;
    const dy = v - 0.5;
    const r = Math.hypot(dx, dy) * 1.414;
    const n = SurfaceField.fbm(u, v, 6.0, seed);
    return THREE.MathUtils.clamp(r * 0.72 + n * 0.35, 0, 1);
  };

  /** Veiny corruption / frost creeping inward from card borders */
  public static borderCreepPattern: FieldPatternGenerator = (u, v, seed) => {
    const edge = Math.min(Math.min(u, 1 - u), Math.min(v, 1 - v)) * 2.0;
    const n = SurfaceField.fbm(u, v, 7.5, seed);
    return THREE.MathUtils.clamp(edge * 0.68 + n * 0.42, 0, 1);
  };
}
