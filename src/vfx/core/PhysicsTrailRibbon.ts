import * as THREE from 'three';

export interface PhysicsTrailOptions {
  segments?: number;
  width?: number;
  headTaper?: number;
  tailExpand?: number;    // >1 widens like smoke/comet wake, <1 tapers to a point
  sampleInterval?: number; // seconds between spawning new trail segments
  driftUp?: number;        // upward buoyancy drift (m/s)
  driftScatter?: number;   // random lateral drift velocity (m/s)
  turbulence?: number;     // 3D curl-like turbulence strength
  drag?: number;           // velocity damping
  crossPlanes?: boolean;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * Mesh-based physical trail ribbon:
 * - Only node 0 (the head) stays locked to the attack trajectory.
 * - Every trailing segment is released into world space and physically drifts,
 *   swirls under turbulence, expands/tapers, and fades away along `vUv.y` (0 = head -> 1 = tail).
 * - Multiple strips can be composed with different widths, offsets, and drift speeds
 *   for comet tails, silk ribbons, smoke wakes, or pixel-distortion trails.
 */
export class PhysicsTrailRibbon {
  public readonly geometry: THREE.BufferGeometry;
  public readonly mesh: THREE.Mesh;

  private readonly segments: number;
  private readonly planeCount: number;
  private readonly baseWidth: number;
  private readonly headTaper: number;
  private readonly tailExpand: number;
  private readonly sampleInterval: number;
  private readonly driftUp: number;
  private readonly driftScatter: number;
  private readonly turbulence: number;
  private readonly drag: number;

  // Ring-like ordered node arrays: index 0 = live head, index `segments` = oldest tail
  private readonly nodePos: THREE.Vector3[];
  private readonly nodeVel: THREE.Vector3[];
  private readonly positions: Float32Array;
  private readonly uvs: Float32Array;

  private sampleAccum = 0;
  private initialized = false;
  private activeHead = true;

  // Scratch vectors (zero per-frame allocations)
  private readonly tangent = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly binormal = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();

  constructor(material: THREE.Material, options: PhysicsTrailOptions = {}) {
    this.segments = options.segments ?? 24;
    this.planeCount = (options.crossPlanes ?? true) ? 2 : 1;
    this.baseWidth = options.width ?? 0.36;
    this.headTaper = options.headTaper ?? 0.25;
    this.tailExpand = options.tailExpand ?? 1.45;
    this.sampleInterval = options.sampleInterval ?? 0.018;
    this.driftUp = options.driftUp ?? 0.85;
    this.driftScatter = options.driftScatter ?? 0.9;
    this.turbulence = options.turbulence ?? 1.8;
    this.drag = options.drag ?? 1.6;

    const count = this.segments + 1;
    this.nodePos = Array.from({ length: count }, () => new THREE.Vector3());
    this.nodeVel = Array.from({ length: count }, () => new THREE.Vector3());

    const vertsPerPlane = count * 2;
    this.positions = new Float32Array(vertsPerPlane * this.planeCount * 3);
    this.uvs = new Float32Array(vertsPerPlane * this.planeCount * 2);
    const indices = new Uint16Array(this.segments * 6 * this.planeCount);

    for (let p = 0; p < this.planeCount; p++) {
      const vBase = p * vertsPerPlane;
      const iBase = p * this.segments * 6;
      for (let i = 0; i <= this.segments; i++) {
        const t = i / this.segments;
        const ui = (vBase + i * 2) * 2;
        this.uvs[ui] = 0;
        this.uvs[ui + 1] = t;
        this.uvs[ui + 2] = 1;
        this.uvs[ui + 3] = t;

        if (i < this.segments) {
          const ii = iBase + i * 6;
          const a = vBase + i * 2;
          indices[ii] = a;
          indices[ii + 1] = a + 2;
          indices[ii + 2] = a + 1;
          indices[ii + 3] = a + 1;
          indices[ii + 4] = a + 2;
          indices[ii + 5] = a + 3;
        }
      }
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(this.uvs, 2));
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));

    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
  }

  /** Releases the head so the entire ribbon detaches and drifts freely during conclusion. */
  public releaseHead(): void {
    this.activeHead = false;
  }

  /**
   * Advances physics on all trailing segments and updates head position if attached.
   */
  public update(headPos: THREE.Vector3, dt: number, elapsed: number): void {
    if (!this.initialized) {
      this.initialized = true;
      for (let i = 0; i <= this.segments; i++) {
        this.nodePos[i].copy(headPos);
        this.nodeVel[i].set(0, 0, 0);
      }
    }

    // Shift trail nodes backward at fixed interval so only node 0 tracks the live path
    this.sampleAccum += dt;
    while (this.sampleAccum >= this.sampleInterval) {
      this.sampleAccum -= this.sampleInterval;
      for (let i = this.segments; i >= 1; i--) {
        this.nodePos[i].copy(this.nodePos[i - 1]);
        this.nodeVel[i].copy(this.nodeVel[i - 1]);
      }
      // Give the newly released segment (node 1) a physical outward/upward drift velocity
      if (this.activeHead) {
        this.nodeVel[1].set(
          (Math.random() - 0.5) * this.driftScatter,
          this.driftUp * (0.4 + Math.random() * 0.8),
          (Math.random() - 0.5) * this.driftScatter
        );
      }
    }

    if (this.activeHead) {
      this.nodePos[0].copy(headPos);
      this.nodeVel[0].set(0, 0, 0);
    }

    // Physically integrate trailing segments (start index 1 if head locked, 0 if released)
    const startIdx = this.activeHead ? 1 : 0;
    const dragFactor = Math.max(0, 1 - this.drag * dt);
    for (let i = startIdx; i <= this.segments; i++) {
      const p = this.nodePos[i];
      const v = this.nodeVel[i];
      const tailFactor = i / this.segments;

      // Subtle analytic 3D curl eddy that grows stronger as the tail ages
      const t = elapsed * 1.1;
      const cx = Math.cos(p.y * 1.2 + t) * Math.sin(p.z * 1.2 - t * 0.7);
      const cy = Math.cos(p.z * 1.2 + t * 0.8) * Math.sin(p.x * 1.2 + t * 0.5);
      const cz = Math.cos(p.x * 1.2 - t * 0.7) * Math.sin(p.y * 1.2 + t * 0.9);
      const turb = this.turbulence * (0.25 + tailFactor * 0.9);

      v.x = v.x * dragFactor + cx * turb * dt;
      v.y = v.y * dragFactor + (cy * turb + this.driftUp * 0.45) * dt;
      v.z = v.z * dragFactor + cz * turb * dt;

      p.addScaledVector(v, dt);
    }

    this.rebuildVertices();
  }

  private rebuildVertices(): void {
    const vertsPerPlane = (this.segments + 1) * 2;

    for (let p = 0; p < this.planeCount; p++) {
      const baseAngle = p * (Math.PI * 0.5);
      const vBase = p * vertsPerPlane;

      for (let i = 0; i <= this.segments; i++) {
        const t = i / this.segments;
        const curr = this.nodePos[i];
        const prev = this.nodePos[Math.max(0, i - 1)];
        const next = this.nodePos[Math.min(this.segments, i + 1)];

        this.tangent.subVectors(next, prev);
        if (this.tangent.lengthSq() < 0.000001) this.tangent.set(0, 0, -1);
        else this.tangent.normalize();

        this.side.crossVectors(this.tangent, WORLD_UP);
        if (this.side.lengthSq() < 0.0001) this.side.set(1, 0, 0);
        else this.side.normalize();
        this.binormal.crossVectors(this.side, this.tangent).normalize();

        const cosA = Math.cos(baseAngle);
        const sinA = Math.sin(baseAngle);
        this.offset
          .set(0, 0, 0)
          .addScaledVector(this.side, cosA)
          .addScaledVector(this.binormal, sinA);

        // Width profile: smooth taper at nose -> body -> expand/taper along drifting tail
        const nose = t < 0.14 ? THREE.MathUtils.lerp(this.headTaper, 1.0, t / 0.14) : 1.0;
        const tailScale = THREE.MathUtils.lerp(1.0, this.tailExpand, t);
        const halfW = this.baseWidth * 0.5 * nose * tailScale;

        const vi = (vBase + i * 2) * 3;
        this.positions[vi] = curr.x - this.offset.x * halfW;
        this.positions[vi + 1] = curr.y - this.offset.y * halfW;
        this.positions[vi + 2] = curr.z - this.offset.z * halfW;

        this.positions[vi + 3] = curr.x + this.offset.x * halfW;
        this.positions[vi + 4] = curr.y + this.offset.y * halfW;
        this.positions[vi + 5] = curr.z + this.offset.z * halfW;
      }
    }

    (this.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.geometry.computeVertexNormals();
  }

  public dispose(): void {
    this.geometry.dispose();
  }
}
