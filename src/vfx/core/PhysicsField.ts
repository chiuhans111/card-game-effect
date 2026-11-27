import * as THREE from 'three';

/**
 * Physically-based world-space force field interface.
 * Evaluates an acceleration vector `outAccel` (m/s²) at world position `(px, py, pz)`
 * and time `elapsed`. Effects can attach temporary or persistent force fields
 * (turbulence, vortexes, shockwaves, buoyancy, wind) to the simulation.
 */
export interface ForceField {
  id: string;
  active: boolean;
  /** Adds acceleration (m/s²) into outAccel */
  evaluate: (px: number, py: number, pz: number, elapsed: number, outAccel: THREE.Vector3) => void;
  /** Optional lifecycle update; return false to auto-remove */
  update?: (dt: number) => boolean;
}

/**
 * Divergence-free analytic 3D curl-like turbulence field.
 * Produces organic swirling eddies for embers, smoke, arcane wisps, and ash
 * with zero heap allocations per particle.
 */
export function createCurlTurbulenceField(
  id: string,
  strength = 2.4,
  frequency = 0.85,
  timeSpeed = 0.9
): ForceField {
  return {
    id,
    active: true,
    evaluate: (px, py, pz, elapsed, out) => {
      const t = elapsed * timeSpeed;
      const x = px * frequency;
      const y = py * frequency;
      const z = pz * frequency;

      // Smooth pseudo-curl of trigonometric potential (fast & mobile-safe)
      const cx = Math.cos(y + t) * Math.sin(z - t * 0.7) - Math.sin(z + t * 0.6) * Math.cos(x);
      const cy = Math.cos(z + t * 0.8) * Math.sin(x + t * 0.5) - Math.sin(x - t * 0.9) * Math.cos(y);
      const cz = Math.cos(x - t * 0.7) * Math.sin(y + t * 0.9) - Math.sin(y - t * 0.5) * Math.cos(z);

      out.x += cx * strength;
      out.y += cy * strength;
      out.z += cz * strength;
    },
  };
}

/**
 * Point Vortex / Attractor force field (pull + tangential swirl around a 3D center).
 * Great for void siphons, black holes, soul harvest, and orbital energy rings.
 */
export function createVortexField(
  id: string,
  center: THREE.Vector3,
  options: {
    pullStrength?: number;
    swirlStrength?: number;
    radius?: number;
    duration?: number;
  } = {}
): ForceField {
  const { pullStrength = 6.0, swirlStrength = 8.5, radius = 4.5, duration = 1.5 } = options;
  let age = 0;

  return {
    id,
    active: true,
    evaluate: (px, py, pz, _elapsed, out) => {
      const dx = center.x - px;
      const dy = center.y - py;
      const dz = center.z - pz;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > radius * radius || distSq < 0.01) return;

      const dist = Math.sqrt(distSq);
      const falloff = 1.0 - dist / radius;
      const invD = 1.0 / dist;

      // Radial attraction
      const pull = pullStrength * falloff;
      out.x += dx * invD * pull;
      out.y += dy * invD * pull;
      out.z += dz * invD * pull;

      // Tangential swirl around Y axis
      const swirl = swirlStrength * falloff;
      out.x += -dz * invD * swirl;
      out.z += dx * invD * swirl;
    },
    update: (dt) => {
      age += dt;
      return age < duration;
    },
  };
}

/**
 * Expanding physical radial impulse shockwave that pushes nearby particles outward
 * as the wavefront passes through their world position.
 */
export function createRadialShockwaveField(
  id: string,
  origin: THREE.Vector3,
  options: {
    strength?: number;
    speed?: number;
    bandWidth?: number;
    duration?: number;
  } = {}
): ForceField {
  const { strength = 22.0, speed = 7.5, bandWidth = 1.1, duration = 0.65 } = options;
  let age = 0;

  return {
    id,
    active: true,
    evaluate: (px, py, pz, _elapsed, out) => {
      const dx = px - origin.x;
      const dy = py - origin.y;
      const dz = pz - origin.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.01) return;

      const frontR = age * speed;
      const delta = Math.abs(dist - frontR);
      if (delta > bandWidth) return;

      const envelope = (1.0 - delta / bandWidth) * (1.0 - age / duration);
      const push = strength * envelope;
      out.x += (dx / dist) * push;
      out.y += (dy / dist) * push + push * 0.25;
      out.z += (dz / dist) * push;
    },
    update: (dt) => {
      age += dt;
      return age < duration;
    },
  };
}
