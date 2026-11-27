import * as THREE from 'three';

export interface RibbonPathOptions {
  width?: number;
  widthProfile?: (t: number) => number;
  twistTurns?: number;
  crossPlanes?: boolean;
}

export interface BridgeRibbonOptions {
  segments?: number;
  width?: number;
  arcHeight?: number;
  lateralBend?: number;
  taperStart?: number;
  taperEnd?: number;
  twistTurns?: number;
  crossPlanes?: boolean;
}

export interface LightningOptions {
  segments?: number;
  width?: number;
  jitter?: number;
  arcHeight?: number;
  seed?: number;
}

export interface SlashArcOptions {
  radius?: number;
  arcAngle?: number;
  width?: number;
  segments?: number;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * Dynamic procedural mesh builder for card game 3D VFX.
 * Generates ribbons along any 3D point path, bridges between cards,
 * lightning bolts, slash arcs, ground sigils, aura columns, and shield domes.
 */
export class DynamicMeshBuilder {
  /**
   * Computes a smooth quadratic Bezier point between start and end with arc height & lateral bend.
   */
  public static sampleBridgeCurve(
    start: THREE.Vector3,
    end: THREE.Vector3,
    t: number,
    arcHeight = 1.6,
    lateralBend = 0,
    out = new THREE.Vector3()
  ): THREE.Vector3 {
    const midX = (start.x + end.x) * 0.5;
    const midY = (start.y + end.y) * 0.5 + arcHeight;
    const midZ = (start.z + end.z) * 0.5;

    let sideX = -(end.z - start.z);
    let sideZ = end.x - start.x;
    const sideLen = Math.hypot(sideX, sideZ);
    if (sideLen > 0.0001) {
      sideX /= sideLen;
      sideZ /= sideLen;
    } else {
      sideX = 1;
      sideZ = 0;
    }

    const ctrlX = midX + sideX * lateralBend;
    const ctrlY = midY;
    const ctrlZ = midZ + sideZ * lateralBend;

    const inv = 1 - t;
    const w0 = inv * inv;
    const w1 = 2 * inv * t;
    const w2 = t * t;

    out.set(
      start.x * w0 + ctrlX * w1 + end.x * w2,
      start.y * w0 + ctrlY * w1 + end.y * w2,
      start.z * w0 + ctrlZ * w1 + end.z * w2
    );
    return out;
  }

  /**
   * Core reusable ribbon triangulation primitive along any 3D polyline.
   * Builds 1 or 2 perpendicular cross-planes with orthonormal frames and clean UV.x (width) / UV.y (length).
   */
  public static buildRibbonFromPoints(
    points: readonly THREE.Vector3[],
    options: RibbonPathOptions = {}
  ): THREE.BufferGeometry {
    const {
      width = 0.6,
      widthProfile = () => 1.0,
      twistTurns = 0,
      crossPlanes = true,
    } = options;

    const segments = Math.max(1, points.length - 1);
    const planeCount = crossPlanes ? 2 : 1;
    const vertsPerPlane = (segments + 1) * 2;
    const indicesPerPlane = segments * 6;

    const positions = new Float32Array(vertsPerPlane * planeCount * 3);
    const uvs = new Float32Array(vertsPerPlane * planeCount * 2);
    const indices = new Uint16Array(indicesPerPlane * planeCount);

    const tangent = new THREE.Vector3();
    const side = new THREE.Vector3();
    const binormal = new THREE.Vector3();
    const offset = new THREE.Vector3();

    for (let p = 0; p < planeCount; p++) {
      const baseAngle = p * (Math.PI * 0.5);
      const vBase = p * vertsPerPlane;
      const iBase = p * indicesPerPlane;

      for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const curr = points[i];
        const prev = points[Math.max(0, i - 1)];
        const next = points[Math.min(segments, i + 1)];

        tangent.subVectors(next, prev);
        if (tangent.lengthSq() < 0.00001) tangent.set(0, 0, 1);
        else tangent.normalize();

        side.crossVectors(tangent, WORLD_UP);
        if (side.lengthSq() < 0.0001) side.set(1, 0, 0);
        else side.normalize();
        binormal.crossVectors(side, tangent).normalize();

        const angle = baseAngle + t * twistTurns * Math.PI * 2;
        offset
          .set(0, 0, 0)
          .addScaledVector(side, Math.cos(angle))
          .addScaledVector(binormal, Math.sin(angle));

        const halfW = width * 0.5 * widthProfile(t);
        const vi = (vBase + i * 2) * 3;
        positions[vi] = curr.x - offset.x * halfW;
        positions[vi + 1] = curr.y - offset.y * halfW;
        positions[vi + 2] = curr.z - offset.z * halfW;

        positions[vi + 3] = curr.x + offset.x * halfW;
        positions[vi + 4] = curr.y + offset.y * halfW;
        positions[vi + 5] = curr.z + offset.z * halfW;

        const ui = (vBase + i * 2) * 2;
        uvs[ui] = 0;
        uvs[ui + 1] = t;
        uvs[ui + 2] = 1;
        uvs[ui + 3] = t;

        if (i < segments) {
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

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();
    return geo;
  }

  /**
   * Generates a dynamic curved bridge/beam ribbon mesh connecting `start` to `end`.
   */
  public static createBridgeRibbon(
    start: THREE.Vector3,
    end: THREE.Vector3,
    options: BridgeRibbonOptions = {}
  ): THREE.BufferGeometry {
    const {
      segments = 36,
      width = 0.65,
      arcHeight = 1.5,
      lateralBend = 0,
      taperStart = 0.25,
      taperEnd = 0.45,
      twistTurns = 0,
      crossPlanes = true,
    } = options;

    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= segments; i++) {
      points.push(this.sampleBridgeCurve(start, end, i / segments, arcHeight, lateralBend));
    }

    return this.buildRibbonFromPoints(points, {
      width,
      twistTurns,
      crossPlanes,
      widthProfile: (t) => {
        if (t < 0.15) return THREE.MathUtils.lerp(taperStart, 1.0, t / 0.15);
        if (t > 0.85) return THREE.MathUtils.lerp(1.0, taperEnd, (t - 0.85) / 0.15);
        return 1.0;
      },
    });
  }

  /**
   * Generates a crisp, iconic fractal lightning bolt using recursive midpoint subdivision
   * (sharp angular kinks perpendicular to the strike line — never a smooth arc or tangled yarn ball).
   */
  public static createLightningRibbon(
    start: THREE.Vector3,
    end: THREE.Vector3,
    options: LightningOptions = {}
  ): THREE.BufferGeometry {
    const { width = 0.34, jitter = 0.65, arcHeight = 0.15, seed = 1.0 } = options;

    const dir = new THREE.Vector3().subVectors(end, start).normalize();
    const side = new THREE.Vector3().crossVectors(dir, WORLD_UP);
    if (side.lengthSq() < 0.0001) side.set(1, 0, 0);
    else side.normalize();
    const up = new THREE.Vector3().crossVectors(side, dir).normalize();

    let s = seed * 17.31 + 1.0;
    const rand = () => {
      s = (Math.sin(s * 127.1 + 311.7) * 43758.5453) % 1;
      return (s < 0 ? s + 1 : s) * 2 - 1;
    };

    // 4-level recursive midpoint displacement -> 16 clean angular segments
    let pts: THREE.Vector3[] = [start.clone(), end.clone()];
    let amp = jitter;
    for (let level = 0; level < 4; level++) {
      const nextPts: THREE.Vector3[] = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
        mid.addScaledVector(side, rand() * amp);
        mid.addScaledVector(up, rand() * amp * 0.65 + (level === 0 ? arcHeight : 0));
        nextPts.push(mid, b);
      }
      pts = nextPts;
      amp *= 0.52;
    }

    return this.buildRibbonFromPoints(pts, {
      width,
      crossPlanes: true,
      widthProfile: (t) => 0.45 + 0.55 * Math.sin(t * Math.PI),
    });
  }

  /**
   * Generates a crescent slash arc mesh in the XZ plane (ready to be tilted & spun).
   */
  public static createSlashArc(options: SlashArcOptions = {}): THREE.BufferGeometry {
    const { radius = 1.6, arcAngle = Math.PI * 1.15, width = 0.72, segments = 32 } = options;
    const positions = new Float32Array((segments + 1) * 2 * 3);
    const uvs = new Float32Array((segments + 1) * 2 * 2);
    const indices = new Uint16Array(segments * 6);

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const angle = (t - 0.5) * arcAngle;
      const rInner = Math.max(0.05, radius - width * Math.sin(t * Math.PI));
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);

      const vi = i * 6;
      positions[vi] = cosA * rInner;
      positions[vi + 1] = 0;
      positions[vi + 2] = sinA * rInner;
      positions[vi + 3] = cosA * radius;
      positions[vi + 4] = 0;
      positions[vi + 5] = sinA * radius;

      const ui = i * 4;
      uvs[ui] = 0;
      uvs[ui + 1] = t;
      uvs[ui + 2] = 1;
      uvs[ui + 3] = t;

      if (i < segments) {
        const ii = i * 6;
        const a = i * 2;
        indices[ii] = a;
        indices[ii + 1] = a + 2;
        indices[ii + 2] = a + 1;
        indices[ii + 3] = a + 1;
        indices[ii + 4] = a + 2;
        indices[ii + 5] = a + 3;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    return geo;
  }

  public static createGroundDisc(radius = 1.6): THREE.BufferGeometry {
    const geo = new THREE.PlaneGeometry(radius * 2, radius * 2, 1, 1);
    geo.rotateX(-Math.PI / 2);
    return geo;
  }

  public static createAuraCylinder(radius = 1.05, height = 2.6, segments = 32): THREE.BufferGeometry {
    return new THREE.CylinderGeometry(radius * 0.92, radius * 1.08, height, segments, 1, true);
  }

  public static createShieldDome(radius = 1.35): THREE.BufferGeometry {
    return new THREE.IcosahedronGeometry(radius, 3);
  }

  /**
   * Open-ended parabolic sonic-boom / Mach cone oriented along +Z (nose at z = +length*0.35,
   * wide trailing skirt at z = -length*0.65) so `mesh.lookAt(nextPos)` aligns it with flight velocity.
   */
  public static createSonicBoomCone(radius = 0.62, length = 2.35, segments = 32): THREE.BufferGeometry {
    const rings = 12;
    const positions = new Float32Array((rings + 1) * (segments + 1) * 3);
    const uvs = new Float32Array((rings + 1) * (segments + 1) * 2);
    const indices: number[] = [];

    for (let r = 0; r <= rings; r++) {
      const v = r / rings; // 0 = sharp supersonic nose tip, 1 = swept-back trailing skirt
      // Aerodynamic swept-back Mach cone profile (pointed nose -> flared wake)
      const curR = Math.pow(v, 0.88) * radius + 0.015;
      const z = (0.25 - v) * length;

      for (let s = 0; s <= segments; s++) {
        const u = s / segments;
        const a = u * Math.PI * 2;
        const idx = r * (segments + 1) + s;
        positions[idx * 3] = Math.cos(a) * curR;
        positions[idx * 3 + 1] = Math.sin(a) * curR;
        positions[idx * 3 + 2] = z;

        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = v;

        if (r < rings && s < segments) {
          const a0 = idx;
          const b0 = idx + 1;
          const a1 = idx + segments + 1;
          const b1 = a1 + 1;
          indices.push(a0, a1, b0, b0, a1, b1);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }
}
