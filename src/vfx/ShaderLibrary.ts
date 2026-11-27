import * as THREE from 'three';
import { NOISE_AND_WARP_GLSL, SOFT_EDGE_GLSL, VFX_VERTEX_STANDARD } from './core/ShaderChunks';

export interface VFXShaderOptions {
  colorA: THREE.ColorRepresentation;
  colorB: THREE.ColorRepresentation;
  blending?: THREE.Blending;
  side?: THREE.Side;
  vertexDisplaceAmp?: number;
  vertexDisplaceFreq?: number;
  vertexDisplaceSpeed?: number;
  extraUniforms?: Record<string, THREE.IUniform>;
}

/**
 * Unified transparent VFX ShaderMaterial factory.
 * Supports full mesh -> vertex distort -> fragment shader -> screen-space post-fx.
 */
export function createVFXShaderMaterial(
  fragmentShader: string,
  options: VFXShaderOptions
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: options.side ?? THREE.DoubleSide,
    blending: options.blending ?? THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uPhase: { value: 0 },
      uPhaseProgress: { value: 0 },
      uCharge: { value: 0 },
      uSnap: { value: 0 },
      uEnergy: { value: 1 },
      uDecayDistort: { value: 0 },
      uSecondaryLag: { value: 0 },
      uOpacity: { value: 1 },
      uVertexDisplaceAmp: { value: options.vertexDisplaceAmp ?? 0 },
      uVertexDisplaceFreq: { value: options.vertexDisplaceFreq ?? 2.6 },
      uVertexDisplaceSpeed: { value: options.vertexDisplaceSpeed ?? 3.2 },
      uHitOrigin: { value: new THREE.Vector3(0, 0, 1) },
      uHitRipple: { value: 0 },
      uColorA: { value: new THREE.Color(options.colorA) },
      uColorB: { value: new THREE.Color(options.colorB) },
      ...options.extraUniforms,
    },
    vertexShader: VFX_VERTEX_STANDARD,
    fragmentShader,
  });
}

const ENERGY_BEAM_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uProgress;
  uniform float uOpacity;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uSpeed;
  uniform float uNoiseScale;
  uniform float uIntensity;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  ${NOISE_AND_WARP_GLSL}
  ${SOFT_EDGE_GLSL}

  void main() {
    float distCenter = abs(vUv.x - 0.5) * 2.0;

    // Smooth head-to-tail propagation & dissipation
    float head = clamp(uProgress * 2.1, 0.0, 1.3);
    float tail = clamp((uProgress - 0.38) * 1.85, 0.0, 1.15);
    float headMask = 1.0 - smoothstep(head - 0.18, head, vUv.y);
    float tailMask = smoothstep(tail - 0.22, tail, vUv.y);
    // Domain-warped plasma turbulence + noise-eroded silhouette (hides ribbon geometry completely)
    vec2 nUv = vec2(vUv.x * 2.4, vUv.y * uNoiseScale - uTime * uSpeed);
    float plasma = warpedFbm(nUv, uTime * 1.4);

    float endFeather = organicUvFeather(vUv, plasma, 0.24, 0.12);
    float viewSoft = grazingSoftFade(vNormal, vViewDir, 1.25);

    float core = exp(-pow(distCenter * 3.4, 2.0));
    float halo = exp(-pow(distCenter * 1.65, 2.0)) * (0.45 + 0.75 * plasma);
    float pulse = 0.72 + 0.28 * sin(vUv.y * 16.0 - uTime * uSpeed * 3.2);

    vec3 col = mix(uColorB, uColorA, clamp(core * 1.1 + plasma * 0.5, 0.0, 1.0));
    col += vec3(1.0) * pow(core, 3.0) * 0.75;

    float alpha = (halo * 0.7 + core * 0.8) * headMask * tailMask * endFeather * viewSoft * pulse * uOpacity;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col * uIntensity, clamp(alpha, 0.0, 1.0));
  }
`;

const LIGHTNING_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uProgress;
  uniform float uOpacity;
  uniform float uDecayDistort; // 0 = straight crisp BAMMM beam, 1 = slowly drifting distorted dissolve
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;

  ${NOISE_AND_WARP_GLSL}
  ${SOFT_EDGE_GLSL}

  void main() {
    // Slow, continuous organic drift & warp (no harsh stepped jitter!)
    float slowWarp = (warpedFbm(vec2(vUv.y * 4.5, uTime * 0.9), uTime * 0.6) - 0.5) * mix(0.05, 0.55, uDecayDistort);
    float d = abs((vUv.x - 0.5) + slowWarp) * 2.0;

    float core = exp(-pow(d * mix(6.5, 2.4, uDecayDistort), 2.0));
    float glow = exp(-pow(d * mix(2.2, 1.35, uDecayDistort), 2.0));

    // Smooth rising dissolve breakup during conclusion
    float breakupNoise = warpedFbm(vec2(vUv.x * 3.0, vUv.y * 5.5 - uTime * 1.1), uTime * 0.5);
    float dissolveMask = smoothstep(uDecayDistort * 0.95 - 0.22, uDecayDistort * 0.95 + 0.22, breakupNoise);

    float feather = softUvFeather(vUv, 0.14, 0.06);
    vec3 col = mix(uColorB, uColorA, glow * 0.85) + vec3(0.85, 0.95, 1.0) * core * mix(0.75, 0.3, uDecayDistort);
    float alpha = (glow * 0.55 + core * 0.9) * dissolveMask * feather * uOpacity;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col * 1.25, clamp(alpha, 0.0, 0.92));
  }
`;

const SLASH_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uProgress;
  uniform float uOpacity;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;

  ${NOISE_AND_WARP_GLSL}
  ${SOFT_EDGE_GLSL}

  void main() {
    float n = warpedFbm(vec2(vUv.x * 4.5 - uTime * 3.5, vUv.y * 7.0), uTime);
    // Feathered blade edge & soft trailing mist (zero hard cutoff)
    float edge = exp(-pow((vUv.x - 0.84) / 0.12, 2.0));
    float trail = smoothstep(0.0, 0.82, vUv.x) * smoothstep(1.0, 0.84, vUv.x) * (0.4 + 0.75 * n);

    float sweep = smoothstep(uProgress - 0.5, uProgress, vUv.y) *
                  (1.0 - smoothstep(uProgress + 0.05, uProgress + 0.3, vUv.y));
    float fade = 1.0 - smoothstep(0.55, 1.0, uProgress);
    float feather = softUvFeather(vUv, 0.08, 0.12);

    vec3 col = mix(uColorB, uColorA, trail) + vec3(0.95, 0.6, 0.65) * edge * 0.55;
    float alpha = (edge * 0.9 + trail * 0.55) * (0.3 + 0.7 * sweep) * fade * feather * uOpacity;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col * 1.15, clamp(alpha, 0.0, 0.92));
  }
`;

const SIGIL_RING_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uProgress;
  uniform float uOpacity;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uIsShockwave;
  varying vec2 vUv;

  ${NOISE_AND_WARP_GLSL}

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r >= 1.0) discard;
    float outerFade = smoothstep(1.0, 0.72, r);
    float angle = atan(p.y, p.x);

    if (uIsShockwave > 0.5) {
      float targetR = mix(0.12, 0.86, uProgress);
      float ring = exp(-pow((r - targetR) / 0.22, 2.0));
      float n = warpedFbm(vec2(angle * 2.0, r * 5.0 - uTime * 2.5), uTime);
      float fade = pow(1.0 - uProgress, 2.2);
      vec3 col = mix(uColorB, uColorA, ring * 0.85) + vec3(0.25) * pow(ring, 3.0);
      float alpha = ring * (0.45 + 0.55 * n) * fade * outerFade * uOpacity * 0.48;
      if (alpha < 0.004) discard;
      gl_FragColor = vec4(col * 1.15, clamp(alpha, 0.0, 0.65));
      return;
    }

    float outerRing = exp(-pow((r - 0.76) / 0.055, 2.0));
    float innerRing = exp(-pow((r - 0.50) / 0.045, 2.0));
    float mist = warpedFbm(p * 3.2 + vec2(0.0, -uTime * 0.5), uTime) * exp(-r * r * 2.2);
    float spokes = pow(abs(sin(angle * 6.0 - uTime * 1.1)), 8.0) *
                   smoothstep(0.16, 0.48, r) * smoothstep(0.82, 0.52, r);

    float pattern = outerRing * 0.75 + innerRing * 0.55 + mist * 0.45 + spokes * 0.32;
    float pulse = 0.84 + 0.16 * sin(uTime * 3.5);
    vec3 col = mix(uColorB, uColorA, clamp(outerRing + mist, 0.0, 1.0));
    float alpha = pattern * pulse * outerFade * uOpacity * 0.68;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col * 1.05, clamp(alpha, 0.0, 0.82));
  }
`;

const AURA_CYLINDER_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vWorldPos;

  ${NOISE_AND_WARP_GLSL}
  ${SOFT_EDGE_GLSL}

  void main() {
    // Seamless cylindrical noise (zero vertical UV wrap seam) + grazing silhouette feather + ground fade
    float angle = vUv.x * 6.2831853;
    vec2 cylCoord = vec2(cos(angle), sin(angle)) * 1.65;
    vec2 nUv = cylCoord + vec2(sin(vUv.y * 3.5 - uTime * 1.4) * 0.45, vUv.y * 2.8 - uTime * 1.65);
    float n = warpedFbm(nUv, uTime);
    float wisps = smoothstep(0.32, 0.85, n);

    float vFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.32, vUv.y);
    float edgeSoft = grazingSoftFade(vNormal, vViewDir, 1.75);
    float groundSoft = groundSoftFade(vWorldPos.y, 0.5);

    vec3 col = mix(uColorB, uColorA, wisps);
    float alpha = wisps * vFade * edgeSoft * groundSoft * uOpacity * 0.55;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col * 0.95, clamp(alpha, 0.0, 0.85));
  }
`;

const SHIELD_DOME_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uGrowth;       // 0..1 shield growth radiating from uHitOrigin
  uniform vec3 uHitOrigin;
  uniform float uHitRipple;    // 0..1 impact shockwave traveling across sphere
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  ${NOISE_AND_WARP_GLSL}

  void main() {
    vec3 dirP = normalize(vLocalPos + vec3(0.0001));
    vec3 dirH = normalize(uHitOrigin + vec3(0.0001));
    // Angular distance 0 at hit point -> 1 at opposite pole of sphere
    float angDist = acos(clamp(dot(dirP, dirH), -1.0, 1.0)) / 3.14159265;

    // Organic shield growth spreading from contact origin
    float n = warpedFbm(vUv * 6.0 + vec2(0.0, -uTime * 0.7), uTime);
    float growEdge = uGrowth * 1.25;
    float growMask = 1.0 - smoothstep(growEdge - 0.22, growEdge, angDist + (n - 0.5) * 0.16);
    float growRim = exp(-pow((angDist - growEdge + 0.08) / 0.08, 2.0)) * step(uGrowth, 0.98);

    // Traveling impact shockwave across the sphere from uHitOrigin (fast & crisp)
    float wave = 0.0;
    if (uHitRipple > 0.001 && uHitRipple < 1.0) {
      float front = uHitRipple * 1.15;
      wave = exp(-pow((angDist - front) / 0.085, 2.0)) * (1.0 - uHitRipple) * 1.9;
    }

    float ndv = clamp(abs(dot(normalize(vNormal), normalize(vViewDir))), 0.0, 1.0);
    // Ultra-soft ethereal energy barrier (NO UV wireframe globe! Flowing 3D-like plasma caustics + soft Fresnel)
    float silhouetteSoft = smoothstep(0.08, 0.56, ndv);
    float fresnel = pow(1.0 - ndv, 2.5) * silhouetteSoft;

    // Seamless spherical caustics sampled from 3D local direction (zero UV pole pinching or grid lines)
    vec2 flowA = dirP.xy * 3.2 + vec2(uTime * 0.25, -uTime * 0.45);
    vec2 flowB = dirP.zy * 3.2 + vec2(-uTime * 0.3, uTime * 0.35);
    float caustic = warpedFbm(flowA, uTime * 0.6) * 0.55 + warpedFbm(flowB, uTime * 0.5) * 0.45;
    float shimmer = smoothstep(0.42, 0.88, caustic);

    vec3 col = mix(uColorB, uColorA, clamp(fresnel * 1.15 + shimmer * 0.55 + wave, 0.0, 1.0));
    col += vec3(0.85, 0.96, 1.0) * (wave * 0.8 + growRim * 0.65);

    float alpha = (fresnel * 0.72 + shimmer * 0.14 + wave * 0.75 + growRim * 0.5) * silhouetteSoft * growMask * uOpacity;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col * 1.25, clamp(alpha, 0.0, 0.82));
  }
`;

export interface BeamShaderParams {
  colorA: THREE.ColorRepresentation;
  colorB: THREE.ColorRepresentation;
  speed?: number;
  noiseScale?: number;
  intensity?: number;
  blending?: THREE.Blending;
}

export function createEnergyBeamMaterial(params: BeamShaderParams): THREE.ShaderMaterial {
  return createVFXShaderMaterial(ENERGY_BEAM_FRAG, {
    colorA: params.colorA,
    colorB: params.colorB,
    blending: params.blending,
    vertexDisplaceAmp: 0.055,
    vertexDisplaceFreq: 2.8,
    vertexDisplaceSpeed: 4.5,
    extraUniforms: {
      uSpeed: { value: params.speed ?? 3.6 },
      uNoiseScale: { value: params.noiseScale ?? 5.5 },
      uIntensity: { value: params.intensity ?? 2.0 },
    },
  });
}

export function createLightningMaterial(
  colorA: THREE.ColorRepresentation,
  colorB: THREE.ColorRepresentation
): THREE.ShaderMaterial {
  return createVFXShaderMaterial(LIGHTNING_FRAG, { colorA, colorB });
}

export function createSlashMaterial(
  colorA: THREE.ColorRepresentation,
  colorB: THREE.ColorRepresentation
): THREE.ShaderMaterial {
  return createVFXShaderMaterial(SLASH_FRAG, { colorA, colorB });
}

export function createSigilRingMaterial(
  colorA: THREE.ColorRepresentation,
  colorB: THREE.ColorRepresentation,
  isShockwave = false
): THREE.ShaderMaterial {
  return createVFXShaderMaterial(SIGIL_RING_FRAG, {
    colorA,
    colorB,
    extraUniforms: { uIsShockwave: { value: isShockwave ? 1.0 : 0.0 } },
  });
}

export function createAuraCylinderMaterial(
  colorA: THREE.ColorRepresentation,
  colorB: THREE.ColorRepresentation
): THREE.ShaderMaterial {
  return createVFXShaderMaterial(AURA_CYLINDER_FRAG, { colorA, colorB });
}

const DECORATIVE_VEIL_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uSecondaryLag;
  uniform float uOpacity;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uScrollSpeed;
  uniform float uDetailScale;
  uniform float uCylindrical;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  varying vec3 vWorldPos;

  ${NOISE_AND_WARP_GLSL}
  ${SOFT_EDGE_GLSL}

  void main() {
    // Asynchronous secondary motion: slower drift + fine-grained smoke/filament detail
    // Reads uSecondaryLag so it naturally trails and lingers behind the main effect body
    vec2 baseCoord;
    float edgeMask;
    if (uCylindrical > 0.5) {
      float angle = vUv.x * 6.2831853;
      baseCoord = vec2(cos(angle), sin(angle)) * (uDetailScale * 0.45) + vec2(0.0, vUv.y * uDetailScale * 0.7);
      edgeMask = smoothstep(0.0, 0.3, vUv.y) * smoothstep(1.0, 0.25, vUv.y) * groundSoftFade(vWorldPos.y, 0.45);
    } else {
      baseCoord = vec2(vUv.x * uDetailScale * 0.65, vUv.y * uDetailScale);
      edgeMask = softUvFeather(vUv, 0.24, 0.14);
    }

    float tAsync = uTime * uScrollSpeed + 1.73; // phase-offset from main body
    float fineSmoke = warpedFbm(baseCoord + vec2(sin(tAsync * 0.5) * 0.4, -tAsync), tAsync * 0.8);
    float filaments = fbm(baseCoord * 2.3 + vec2(-tAsync * 0.3, -tAsync * 1.35));
    float textureLayer = smoothstep(0.26, 0.86, mix(fineSmoke, filaments, 0.45));

    float viewSoft = grazingSoftFade(vNormal, vViewDir, 1.35);
    vec3 col = mix(uColorB, uColorA, filaments);

    // ~50% decorative visual weight: enriches texture without overpowering the main body
    float alpha = textureLayer * edgeMask * viewSoft * uSecondaryLag * uOpacity * 0.52;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col * 1.25, clamp(alpha, 0.0, 1.0));
  }
`;

export function createDecorativeVeilMaterial(params: {
  colorA: THREE.ColorRepresentation;
  colorB: THREE.ColorRepresentation;
  scrollSpeed?: number;
  detailScale?: number;
  cylindrical?: boolean;
  blending?: THREE.Blending;
}): THREE.ShaderMaterial {
  return createVFXShaderMaterial(DECORATIVE_VEIL_FRAG, {
    colorA: params.colorA,
    colorB: params.colorB,
    blending: params.blending ?? THREE.AdditiveBlending,
    extraUniforms: {
      uScrollSpeed: { value: params.scrollSpeed ?? 1.45 },
      uDetailScale: { value: params.detailScale ?? 5.5 },
      uCylindrical: { value: params.cylindrical ? 1.0 : 0.0 },
    },
  });
}

const DISTORTION_MESH_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uProgress;
  uniform float uOpacity;
  uniform float uStrength;
  uniform float uCylindrical;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  ${NOISE_AND_WARP_GLSL}
  ${SOFT_EDGE_GLSL}

  void main() {
    // High-frequency rising thermal air shimmer
    vec2 nUv = uCylindrical > 0.5
      ? vec2(cos(vUv.x * 6.2831853), sin(vUv.x * 6.2831853)) * 3.5 + vec2(0.0, vUv.y * 8.0 - uTime * 6.0)
      : vec2(vUv.x * 7.5, vUv.y * 12.0 - uTime * 6.5);

    float nx = fbm(nUv) - 0.5;
    float ny = fbm(nUv + vec2(5.3, 2.7)) - 0.5;

    // Follow beam head-to-tail travel when uProgress > 0 so distortion stays tight to the flame
    float travelMask = 1.0;
    if (uProgress > 0.001 && uCylindrical < 0.5) {
      float head = clamp(uProgress * 2.2, 0.0, 1.3);
      float tail = clamp((uProgress - 0.35) * 1.85, 0.0, 1.15);
      travelMask = (1.0 - smoothstep(head - 0.18, head, vUv.y)) * smoothstep(tail - 0.25, tail, vUv.y);
    }

    float distCenter = abs(vUv.x - 0.5) * 2.0;
    float edgeSoft = uCylindrical > 0.5
      ? smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.15, vUv.y)
      : exp(-pow(distCenter * 2.1, 2.0)) * softUvFeather(vUv, 0.15, 0.12);
    float viewSoft = grazingSoftFade(vNormal, vViewDir, 1.2);
    float mask = clamp(edgeSoft * travelMask * viewSoft * uOpacity * uStrength, 0.0, 1.0);
    if (mask < 0.004) discard;

    vec2 encoded = clamp(vec2(nx, ny) * 1.4 + 0.5, 0.0, 1.0);
    gl_FragColor = vec4(encoded.x, encoded.y, 0.0, mask);
  }
`;

const SONIC_BOOM_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  ${NOISE_AND_WARP_GLSL}
  ${SOFT_EDGE_GLSL}

  void main() {
    // Aerodynamic supersonic Mach cone: bright spear nose + swept-back velocity streaks + subtle shock ring
    float angle = vUv.x * 6.2831853;
    vec2 streakUv = vec2(cos(angle) * 3.8, sin(angle) * 3.8) + vec2(0.0, vUv.y * 2.2 - uTime * 12.0);
    float streaks = pow(fbm(streakUv), 1.8);
    float fineShear = fbm(vec2(cos(angle) * 7.0, vUv.y * 3.5 - uTime * 16.0));

    // Bright piercing nose spear (vUv.y near 0) + swept-back streaked wake (no hollow moon hole!)
    float noseSpear = exp(-vUv.y * 6.5);
    float machRing = exp(-pow((vUv.y - 0.34) / 0.06, 2.0)) * (0.45 + 0.55 * fineShear);
    float wake = smoothstep(0.0, 0.12, vUv.y) * pow(1.0 - vUv.y, 1.35) * (streaks * 0.85 + fineShear * 0.35);

    // Soft silhouette feather so the cone never reads as a sharp geometric triangle
    float ndv = abs(dot(normalize(vNormal), normalize(vViewDir)));
    float softEdge = smoothstep(0.1, 0.58, ndv);

    vec3 col = mix(uColorB, uColorA, clamp(noseSpear * 1.1 + machRing * 0.7 + streaks * 0.4, 0.0, 1.0));
    col += vec3(0.85, 0.96, 1.0) * noseSpear * 0.85;

    float alpha = (noseSpear * 0.8 + machRing * 0.55 + wake * 0.65) * softEdge * uOpacity;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col * 1.35, clamp(alpha, 0.0, 0.9));
  }
`;

const COMET_TAIL_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uSpeed;
  uniform float uIntensity;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  ${NOISE_AND_WARP_GLSL}
  ${SOFT_EDGE_GLSL}

  void main() {
    // vUv.y = 0 at live comet head -> 1 at oldest drifting tail segment
    float distCenter = abs(vUv.x - 0.5) * 2.0;
    float n = warpedFbm(vec2(vUv.x * 2.6, vUv.y * 4.8 - uTime * uSpeed), uTime);

    // Soft cross-section + smooth head-to-tail dissipation + full edge-on plane fade (zero X-seam)
    float across = exp(-pow(distCenter * 2.2, 2.0)) * smoothstep(1.0, 0.22, distCenter);
    float lengthFade = smoothstep(0.0, 0.08, vUv.y) * pow(1.0 - vUv.y, 1.5);
    float wisps = smoothstep(0.24, 0.86, n + (1.0 - vUv.y) * 0.32);
    float viewSoft = grazingSoftFade(vNormal, vViewDir, 1.2);

    vec3 col = mix(uColorB, uColorA, clamp((1.0 - vUv.y) * 0.85 + across * 0.4, 0.0, 1.0));
    float alpha = across * lengthFade * wisps * viewSoft * uOpacity;
    if (alpha < 0.004) discard;

    gl_FragColor = vec4(col * uIntensity, clamp(alpha, 0.0, 0.88));
  }
`;

export function createDistortionMeshMaterial(params: {
  strength?: number;
  cylindrical?: boolean;
} = {}): THREE.ShaderMaterial {
  return createVFXShaderMaterial(DISTORTION_MESH_FRAG, {
    colorA: 0xffffff,
    colorB: 0xffffff,
    blending: THREE.NormalBlending,
    extraUniforms: {
      uStrength: { value: params.strength ?? 0.9 },
      uCylindrical: { value: params.cylindrical ? 1.0 : 0.0 },
    },
  });
}

export function createSonicBoomMaterial(
  colorA: THREE.ColorRepresentation,
  colorB: THREE.ColorRepresentation
): THREE.ShaderMaterial {
  return createVFXShaderMaterial(SONIC_BOOM_FRAG, {
    colorA,
    colorB,
    blending: THREE.AdditiveBlending,
    vertexDisplaceAmp: 0.025,
    vertexDisplaceFreq: 3.5,
    vertexDisplaceSpeed: 6.0,
  });
}

export function createCometTailMaterial(params: {
  colorA: THREE.ColorRepresentation;
  colorB: THREE.ColorRepresentation;
  speed?: number;
  intensity?: number;
  blending?: THREE.Blending;
}): THREE.ShaderMaterial {
  return createVFXShaderMaterial(COMET_TAIL_FRAG, {
    colorA: params.colorA,
    colorB: params.colorB,
    blending: params.blending ?? THREE.NormalBlending,
    extraUniforms: {
      uSpeed: { value: params.speed ?? 2.4 },
      uIntensity: { value: params.intensity ?? 1.15 },
    },
  });
}

const EDGE_FLAME_VERT = /* glsl */ `
  uniform float uTime;
  uniform float uFlameGrowth;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec3 pos = position;

    // Rooted at bottom (vUv.y == 0), grows & swings organically toward wispy tips (vUv.y == 1)
    float flex = pow(uv.y, 1.5);
    pos.y *= uFlameGrowth;

    float swayX = sin(uTime * 5.8 + uv.x * 9.5 - uv.y * 4.2) * 0.11 * flex;
    float swayZ = cos(uTime * 4.8 + uv.x * 7.5 - uv.y * 3.5) * 0.12 * flex;
    pos.x += swayX;
    pos.z += swayZ;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const EDGE_FLAME_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;

  ${NOISE_AND_WARP_GLSL}

  void main() {
    // Fine-grained licking fire tongues rising from the cut edge (vUv.y = 0 -> 1)
    vec2 nUv = vec2(vUv.x * 9.5, vUv.y * 3.4 - uTime * 4.2);
    float n1 = warpedFbm(nUv, uTime * 1.5);
    float n2 = fbm(vec2(vUv.x * 16.0 + 2.1, vUv.y * 5.5 - uTime * 5.8));
    float flameShape = mix(n1, n2, 0.35);

    // Taper cleanly at both ends of cut line
    float edgeX = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
    // High-contrast wispy tongues that narrow & break into licks toward the tips
    float verticalEnv = smoothstep(0.0, 0.06, vUv.y) * smoothstep(0.95, 0.08, vUv.y + (0.55 - flameShape) * 0.85);
    float licks = smoothstep(0.32, 0.82, flameShape + (1.0 - vUv.y) * 0.38);

    float intensity = edgeX * verticalEnv * licks * uOpacity;
    if (intensity < 0.008) discard;

    // True linear HDR fire blackbody ramp (deep crimson -> rich orange -> incandescent root)
    // ACES Filmic tone-maps the hot root smoothly toward warm white without muddy khaki!
    vec3 deepRed = vec3(0.32, 0.015, 0.002);
    vec3 richOrange = vec3(1.15, 0.18, 0.01);
    vec3 hotCore = vec3(2.2, 0.75, 0.14);

    float heat = clamp((1.0 - vUv.y) * 0.85 + licks * 0.45, 0.0, 1.0);
    vec3 col = mix(deepRed, richOrange, smoothstep(0.15, 0.65, heat));
    col = mix(col, hotCore, smoothstep(0.68, 0.98, heat) * pow(1.0 - vUv.y, 1.8));

    gl_FragColor = vec4(col * intensity, clamp(intensity, 0.0, 1.0));
  }
`;

export function createEdgeFlameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uFlameGrowth: { value: 0 },
    },
    vertexShader: EDGE_FLAME_VERT,
    fragmentShader: EDGE_FLAME_FRAG,
  });
}

export function createShieldMaterial(
  colorA: THREE.ColorRepresentation,
  colorB: THREE.ColorRepresentation
): THREE.ShaderMaterial {
  return createVFXShaderMaterial(SHIELD_DOME_FRAG, {
    colorA,
    colorB,
    side: THREE.FrontSide,
    vertexDisplaceAmp: 0.035,
    vertexDisplaceFreq: 3.0,
    vertexDisplaceSpeed: 2.4,
    extraUniforms: {
      uGrowth: { value: 1.0 },
    },
  });
}
