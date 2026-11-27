import * as THREE from 'three';
import type { CardImpactInterceptor, IncomingImpact } from '../vfx/core/EffectInteraction';
import { SurfaceField } from '../vfx/core/SurfaceField';
import { createEdgeFlameMaterial } from '../vfx/ShaderLibrary';
import { CardData, CardTextureGenerator } from './CardTextureGenerator';

export interface CardStatusState {
  doomed: boolean;
  shielded: boolean;
  dead: boolean;
  split: boolean;
  foilEnabled: boolean;
  wetness: number; // 0..1
  char: number;    // 0..1
}

const CARD_FACE_VERT = /* glsl */ `
  uniform sampler2D tSurfaceField;
  uniform float uTime;
  uniform float uDissolve;
  uniform float uSplitSide;
  uniform vec2 uSplitNormal;

  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec3 pos = position;
    vec3 nrm = normal;

    // Physical burning-paper edge curling along the active burn frontier
    if (uDissolve > 0.002) {
      float f = texture2D(tSurfaceField, uv).r;
      float delta = max(f - uDissolve, 0.0);
      float curlZone = 1.0 - smoothstep(0.0, 0.28, delta);
      float curl = pow(curlZone, 1.65) * smoothstep(0.0, 0.06, uDissolve);
      float flutter = sin(uTime * 10.5 + uv.x * 14.0 + uv.y * 11.0 + f * 6.0) * 0.045;
      // Curl forward/upward off the card plane and slightly shrink inward like charring cardstock
      pos.z += curl * (0.28 + flutter);
      pos.xy += (vec2(0.5) - uv) * curl * 0.14;
      nrm = normalize(nrm + vec3((uv.x - 0.5) * curl * 1.4, (uv.y - 0.5) * curl * 1.4, 0.0));
    }

    // Subtle seared edge curl along the diagonal cut when split in half
    if (abs(uSplitSide) > 0.5) {
      vec2 cUv = uv - 0.5;
      float sideDist = max(dot(cUv, normalize(uSplitNormal)) * uSplitSide, 0.0);
      float cutCurl = pow(1.0 - smoothstep(0.0, 0.14, sideDist), 1.8);
      float flutter = sin(uTime * 9.0 + uv.x * 12.0 + uv.y * 9.0) * 0.02;
      pos.z += cutCurl * (0.11 + flutter);
    }

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    vNormal = normalize(normalMatrix * nrm);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CARD_FACE_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tMap;
  uniform sampler2D tSurfaceField;
  uniform float uTime;
  uniform float uSelected;
  uniform float uHovered;
  uniform float uHitFlash;
  uniform float uDoomAmount;
  uniform float uDissolve;
  uniform float uDissolveBand;
  uniform float uFoil;
  uniform float uWetness;
  uniform float uChar;
  uniform vec3 uDissolveColor;

  // Split-in-half plane clip: uSplitSide = 0 (whole), +1 (half A), -1 (half B)
  uniform float uSplitSide;
  uniform vec2 uSplitNormal;

  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  void main() {
    // True metric-space circular rounded-corner SDF matching ExtrudeGeometry (1.68 x 2.36, r = 0.12)
    vec2 centeredUv = vUv - 0.5;
    vec2 metricPos = centeredUv * vec2(1.68, 2.36);
    float cornerSdf = sdRoundedBox(metricPos, vec2(0.84, 1.18), 0.12);
    float cornerAlpha = 1.0 - smoothstep(-0.008, 0.004, cornerSdf);
    if (cornerAlpha < 0.01) discard;

    // Optional split-in-half cut plane with organic seared/charred edge & glowing ember rim
    float fieldVal = texture2D(tSurfaceField, vUv).r;
    float cutGlow = 0.0;
    float cutChar = 0.0;
    if (abs(uSplitSide) > 0.5) {
      float organicOffset = (fieldVal - 0.5) * 0.022;
      float sideDist = (dot(centeredUv, normalize(uSplitNormal)) + organicOffset) * uSplitSide;
      if (sideDist < 0.0) discard;
      cutChar = 1.0 - smoothstep(0.0, 0.045, sideDist);
      cutGlow = exp(-sideDist * 48.0);
    }

    // Wetness downward dripping distortion
    vec2 sampleUv = vUv;
    if (uWetness > 0.01) {
      float drip = sin(vUv.x * 26.0 + fieldVal * 6.0) * 0.5 + 0.5;
      float streak = smoothstep(0.55, 0.95, drip) * sin(vUv.y * 12.0 + uTime * 2.2) * 0.008;
      sampleUv.y = clamp(sampleUv.y + streak * uWetness, 0.001, 0.999);
    }

    vec4 tex = texture2D(tMap, sampleUv);
    // Decode sRGB canvas texture to linear space for the HDR ACES Filmic pipeline
    vec3 col = pow(max(tex.rgb, vec3(0.0)), vec3(2.2));
    float alpha = cornerAlpha;

    // Synchronized SurfaceField Burn / Dissolve
    if (uDissolve > 0.001) {
      float delta = fieldVal - uDissolve;
      float softCut = smoothstep(0.0, uDissolveBand * 0.35, delta);
      if (softCut < 0.005) discard;
      alpha *= softCut;

      float charBand = 1.0 - smoothstep(0.0, uDissolveBand * 1.45, delta);
      float emberCore = 1.0 - smoothstep(0.0, uDissolveBand * 0.65, delta);
      col = mix(col, col * 0.16, charBand * 0.85);
      col += uDissolveColor * emberCore * 2.4 + vec3(1.0, 0.95, 0.8) * pow(emberCore, 3.0) * 1.5;
    }

    // Wetness material response: darker saturated albedo + glossy fresnel sheen
    vec3 nrm = normalize(vNormal);
    vec3 vdir = normalize(vViewDir);
    float ndv = clamp(dot(nrm, vdir), 0.0, 1.0);
    float fresnel = pow(1.0 - ndv, 3.0);
    if (uWetness > 0.01) {
      col *= mix(1.0, 0.68, uWetness);
      float gloss = pow(max(0.0, sin(vUv.y * 10.0 + uTime * 1.6 + fieldVal * 5.0)), 8.0);
      col += vec3(0.55, 0.78, 1.0) * (fresnel * 0.75 + gloss * 0.25) * uWetness;
    }

    // Charred / burned lingering surface state
    if (uChar > 0.01) {
      float scorch = smoothstep(0.15, 0.85, fieldVal);
      col = mix(col, col * 0.22 + vec3(0.05, 0.02, 0.01), uChar * scorch * 0.88);
      float emberVein = smoothstep(0.76, 0.94, fieldVal) * (0.6 + 0.4 * sin(uTime * 3.0 + fieldVal * 8.0));
      col += vec3(1.0, 0.32, 0.06) * emberVein * uChar * 1.2;
    }

    // Subtle linear-space holographic foil sheen (refined glint, never loud neon stripes)
    if (uFoil > 0.01) {
      float angle = (vUv.x + vUv.y) * 5.0 + ndv * 4.5 + uTime * 0.9;
      vec3 rainbow = 0.5 + 0.5 * cos(angle + vec3(0.0, 2.094, 4.188));
      float sheen = pow(max(0.0, sin(vUv.x * 8.0 - vUv.y * 5.0 + uTime * 1.2)), 8.0);
      col += rainbow * (0.012 + sheen * 0.042) * uFoil;
    }

    // Doomed corruption creeping organically from borders (keeps card art crisp & legible)
    if (uDoomAmount > 0.01) {
      float creep = smoothstep(uDoomAmount + 0.25, uDoomAmount - 0.15, fieldVal);
      float pulse = 0.75 + 0.25 * sin(uTime * 3.8 + fieldVal * 6.0);
      vec3 doomCol = mix(vec3(0.02, 0.002, 0.05), vec3(0.16, 0.015, 0.26), creep);
      col = mix(col, col * 0.35 + doomCol * pulse, creep * uDoomAmount * 0.56);
    }

    // Ultra-soft rounded-corner SDF selection / hover rim glow (linear space, zero harsh band)
    float roundedRim = smoothstep(-0.26, -0.005, cornerSdf) * cornerAlpha;
    if (uSelected > 0.01) {
      float p = 0.88 + 0.12 * sin(uTime * 4.0);
      col += vec3(0.18, 0.65, 1.0) * roundedRim * 0.28 * uSelected * p;
    } else if (uHovered > 0.01) {
      col += vec3(0.85, 0.72, 0.35) * roundedRim * 0.12 * uHovered;
    }

    // Subtle card thickness rim-light catch on edges
    col += vec3(0.3, 0.5, 0.85) * fresnel * roundedRim * 0.12;

    // Seared charred cut rim + linear HDR glowing ember edge
    if (cutChar > 0.01) {
      col = mix(col, col * 0.12, cutChar * 0.85);
    }
    if (cutGlow > 0.01) {
      col += vec3(1.6, 0.28, 0.02) * cutGlow * 1.4;
    }

    // Energy-preserving linear hit flash (keeps artwork readable, never a solid white slab)
    if (uHitFlash > 0.01) {
      col += col * 0.85 * uHitFlash + vec3(0.32, 0.28, 0.24) * (0.14 + fresnel * 0.55) * uHitFlash;
    }

    gl_FragColor = vec4(col, alpha);
  }
`;

const OUTER_AURA_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uSplitSide;
  uniform vec2 uSplitNormal;
  varying vec2 vUv;

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  void main() {
    vec2 p = vUv - 0.5;
    float splitMask = 1.0;
    if (abs(uSplitSide) > 0.5) {
      float sideDist = dot(p, normalize(uSplitNormal)) * uSplitSide;
      // Soft feather across the split cut so the aura cleanly follows the cut half
      splitMask = smoothstep(-0.025, 0.025, sideDist);
      if (splitMask < 0.005) discard;
    }

    // Metric-space rounded card footprint (1.68 x 2.36, r = 0.12) inside a wide 2.2x aura quad
    // Pure smooth Gaussian falloff + radial fade (zero square Chebyshev clipping!)
    vec2 metricPos = p * vec2(1.68 * 2.2, 2.36 * 2.2);
    float sdf = max(0.0, sdRoundedBox(metricPos, vec2(0.82, 1.16), 0.16));
    float softGauss = exp(-sdf * sdf * 3.2) * exp(-sdf * 1.4);
    float radialFade = smoothstep(1.0, 0.18, length(p * 2.0));
    float a = softGauss * radialFade * splitMask * uIntensity;
    if (a < 0.002) discard;
    gl_FragColor = vec4(uColor, clamp(a, 0.0, 0.55));
  }
`;

// Soft radial Gaussian ground shadow / ambient glow (zero hard circle edges)
const GROUND_GLOW_FRAG = /* glsl */ `
  precision highp float;
  uniform vec3 uColor;
  uniform float uGlowIntensity;
  uniform float uShadowIntensity;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    // Slightly elongated ellipse matching card footprint
    float d = length(vec2(p.x * 1.15, p.y * 0.95));
    if (d >= 1.0) discard;

    float softFalloff = exp(-d * d * 2.1) * smoothstep(1.0, 0.08, d);
    vec3 glow = uColor * softFalloff * uGlowIntensity;
    float alpha = softFalloff * max(uGlowIntensity, uShadowIntensity);
    if (alpha < 0.003) discard;

    gl_FragColor = vec4(glow, clamp(alpha, 0.0, 0.65));
  }
`;

/**
 * Builds a rounded-rectangle beveled 3D card body for realistic thickness & rim light.
 */
function createRoundedCardEdgeGeometry(w: number, h: number, depth: number, radius: number): THREE.ExtrudeGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const r = Math.min(radius, hw, hh);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.008,
    bevelThickness: 0.008,
  });
  geo.center();
  return geo;
}

/**
 * Generic 3D Card Entity for the VFX framework.
 * - Rounded beveled 3D body with rim-light thickness
 * - Rounded-SDF selection glow + soft Gaussian ground shadow/glow (zero hard edges)
 * - CPU+GPU SurfaceField sync, wetness/dripping, char, burn dissolve, and split-in-half
 * - Motion-aligned attack rotation & card-level impact interceptors
 */
export class CardEntity {
  public readonly data: CardData;
  public readonly group: THREE.Group;
  public readonly hitMesh: THREE.Mesh; // raycast target (front face)
  public readonly surfaceField: SurfaceField;
  public readonly status: CardStatusState = {
    doomed: false,
    shielded: false,
    dead: false,
    split: false,
    foilEnabled: true,
    wetness: 0,
    char: 0,
  };

  public readonly basePosition = new THREE.Vector3();
  public readonly baseRotation = new THREE.Euler(-0.32, 0, 0);

  private readonly frontMat: THREE.ShaderMaterial;
  private readonly bodyMesh: THREE.Mesh;
  private readonly rimMat: THREE.MeshStandardMaterial;
  private readonly backMesh: THREE.Mesh;
  private readonly backMat: THREE.MeshStandardMaterial;
  private readonly groundGlowMesh: THREE.Mesh;
  private readonly groundGlowMat: THREE.ShaderMaterial;
  private readonly outerAuraMesh: THREE.Mesh;
  private readonly outerAuraMat: THREE.ShaderMaterial;
  private readonly frontTexture: THREE.CanvasTexture;

  // Optional split-in-half second mesh + matching outer aura half + rooted cut-edge flame strips
  private splitHalfMesh: THREE.Mesh | null = null;
  private splitHalfMat: THREE.ShaderMaterial | null = null;
  private splitAuraMesh: THREE.Mesh | null = null;
  private splitAuraMat: THREE.ShaderMaterial | null = null;
  private cutFlameMeshA: THREE.Mesh | null = null;
  private cutFlameMeshB: THREE.Mesh | null = null;
  private cutFlameMat: THREE.ShaderMaterial | null = null;
  private splitProgress = 0;
  private splitDir = new THREE.Vector2(0.85, 0.52);

  // Effect interaction interceptors (e.g., Shield, Counter, Mirror)
  private readonly interceptors = new Map<string, CardImpactInterceptor>();

  private isSelected = false;
  private isHovered = false;
  private floatPhase = Math.random() * Math.PI * 2;

  private hitFlash = 0;
  private shakeTime = 0;
  private chargeOffset = 0;
  private lungeProgress = 0;
  private lungeTarget = new THREE.Vector3();
  private lungeActive = false;

  // Physical spring-damper impact recoil (directional knockback + rotational tilt)
  private readonly impactPosOffset = new THREE.Vector3();
  private readonly impactPosVel = new THREE.Vector3();
  private readonly impactRotOffset = new THREE.Vector3(); // x=pitch, y=yaw, z=roll
  private readonly impactRotVel = new THREE.Vector3();
  private dissolveTarget = 0;
  private dissolveValue = 0;
  private doomTarget = 0;
  private doomValue = 0;

  private readonly cardWidth = 1.68;
  private readonly cardHeight = 2.36;
  private readonly cardDepth = 0.018;

  private static sharedBackTexture: THREE.CanvasTexture | null = null;
  private static sharedBodyGeo: THREE.ExtrudeGeometry | null = null;

  constructor(data: CardData) {
    this.data = data;
    this.group = new THREE.Group();
    this.group.name = `card_${data.id}`;

    this.frontTexture = CardTextureGenerator.createCardFrontTexture(data);
    if (!CardEntity.sharedBackTexture) {
      CardEntity.sharedBackTexture = CardTextureGenerator.createCardBackTexture();
    }
    if (!CardEntity.sharedBodyGeo) {
      CardEntity.sharedBodyGeo = createRoundedCardEdgeGeometry(
        this.cardWidth,
        this.cardHeight,
        this.cardDepth,
        0.12
      );
    }

    this.surfaceField = new SurfaceField(64);
    this.frontMat = this.createFaceMaterial(0);

    // Beveled metallic body conveys subtle 3D thickness via soft rim light
    this.rimMat = new THREE.MeshStandardMaterial({
      color: data.team === 'player' ? 0x1e3a5f : 0x4c1d2e,
      roughness: 0.36,
      metalness: 0.75,
      emissive: data.team === 'player' ? 0x0c4a6e : 0x4c0519,
      emissiveIntensity: 0.18,
      transparent: true,
      opacity: 1,
    });
    this.bodyMesh = new THREE.Mesh(CardEntity.sharedBodyGeo, this.rimMat);
    this.group.add(this.bodyMesh);

    // Subdivided front face so burning & split edges physically curl in 3D
    const faceGeo = new THREE.PlaneGeometry(this.cardWidth, this.cardHeight, 24, 34);
    this.hitMesh = new THREE.Mesh(faceGeo, this.frontMat);
    this.hitMesh.position.z = this.cardDepth * 0.5 + 0.009;
    this.hitMesh.userData.cardId = data.id;
    this.group.add(this.hitMesh);

    // Back face
    this.backMat = new THREE.MeshStandardMaterial({
      map: CardEntity.sharedBackTexture,
      roughness: 0.45,
      metalness: 0.35,
      transparent: true,
      opacity: 1,
    });
    this.backMesh = new THREE.Mesh(faceGeo, this.backMat);
    this.backMesh.position.z = -(this.cardDepth * 0.5 + 0.009);
    this.backMesh.rotation.y = Math.PI;
    this.group.add(this.backMesh);

    // Wide, faint ambient ground glow (glows far & soft, never a harsh bright spot)
    const glowGeo = new THREE.PlaneGeometry(4.8, 4.8);
    glowGeo.rotateX(-Math.PI / 2);
    this.groundGlowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(data.team === 'player' ? 0x38bdf8 : 0xf43f5e) },
        uGlowIntensity: { value: 0.06 },
        uShadowIntensity: { value: 0.05 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: GROUND_GLOW_FRAG,
    });
    this.groundGlowMesh = new THREE.Mesh(glowGeo, this.groundGlowMat);
    this.group.add(this.groundGlowMesh);

    // Wide 2.2x soft outer halo aura behind card (plenty of room to fade to 0 before edges)
    const auraGeo = new THREE.PlaneGeometry(this.cardWidth * 2.2, this.cardHeight * 2.2);
    this.outerAuraMat = this.createAuraMaterial(0);
    this.outerAuraMesh = new THREE.Mesh(auraGeo, this.outerAuraMat);
    this.outerAuraMesh.position.z = -0.05;
    this.group.add(this.outerAuraMesh);
  }

  private createAuraMaterial(splitSide: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(0x38bdf8) },
        uIntensity: { value: 0 },
        uSplitSide: { value: splitSide },
        uSplitNormal: { value: this.splitDir.clone() },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: OUTER_AURA_FRAG,
    });
  }

  private createFaceMaterial(splitSide: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        tMap: { value: this.frontTexture },
        tSurfaceField: { value: this.surfaceField.texture },
        uTime: { value: 0 },
        uSelected: { value: 0 },
        uHovered: { value: 0 },
        uHitFlash: { value: 0 },
        uDoomAmount: { value: 0 },
        uDissolve: { value: 0 },
        uDissolveBand: { value: 0.14 },
        uFoil: { value: 0.65 },
        uWetness: { value: 0 },
        uChar: { value: 0 },
        uDissolveColor: { value: new THREE.Color(0xff5a1f) },
        uSplitSide: { value: splitSide },
        uSplitNormal: { value: this.splitDir.clone() },
      },
      vertexShader: CARD_FACE_VERT,
      fragmentShader: CARD_FACE_FRAG,
      transparent: true,
      side: THREE.DoubleSide,
    });
  }

  // --- Effect Interaction Protocol ---

  public registerInterceptor(id: string, fn: CardImpactInterceptor): void {
    this.interceptors.set(id, fn);
  }

  public unregisterInterceptor(id: string): void {
    this.interceptors.delete(id);
  }

  /**
   * Passes an incoming effect impact through all active interceptors on this card
   * (e.g. Shields can block/reflect and react directionally from the exact hit point).
   */
  public receiveImpact(impact: IncomingImpact): IncomingImpact {
    for (const fn of this.interceptors.values()) {
      fn(impact);
    }
    // Apply directional physical recoil momentum to the card itself (strong on hit, braced on block)
    const recoilPower = impact.outcome === 'hit' ? impact.power : impact.power * 0.28;
    this.applyImpactImpulse(impact.incomingDir, recoilPower);
    return impact;
  }

  /**
   * Injects a directional physical knockback + rotational torque impulse into the card's spring-damper.
   */
  public applyImpactImpulse(incomingDir: THREE.Vector3, strength = 1.0): void {
    const dir = incomingDir.clone();
    if (dir.lengthSq() < 0.0001) dir.set(0, 0, -1);
    else dir.normalize();

    // Linear knockback along attack direction + slight upward pop
    this.impactPosVel.x += dir.x * 5.2 * strength;
    this.impactPosVel.y += (0.8 + Math.abs(dir.y) * 1.4) * strength;
    this.impactPosVel.z += dir.z * 5.2 * strength;

    // Rotational recoil: pitch back away from strike, twist yaw from lateral angle, roll
    this.impactRotVel.x += (dir.z < 0 ? -1 : 1) * 4.6 * strength;
    this.impactRotVel.y += dir.x * 3.8 * strength;
    this.impactRotVel.z += -dir.x * 3.2 * strength;
  }

  // --- Transform & Surface State API ---

  public setBaseTransform(pos: THREE.Vector3, tiltX = -0.32): void {
    this.basePosition.copy(pos);
    this.baseRotation.set(tiltX, 0, 0);
    this.group.position.copy(pos);
    this.group.rotation.copy(this.baseRotation);
  }

  public setSelected(selected: boolean): void {
    this.isSelected = selected;
  }

  public setHovered(hovered: boolean): void {
    this.isHovered = hovered;
  }

  public setFoil(enabled: boolean): void {
    this.status.foilEnabled = enabled;
    this.frontMat.uniforms.uFoil.value = enabled ? 0.65 : 0.0;
  }

  public setSurfaceState(opts: { wetness?: number; char?: number }): void {
    if (opts.wetness !== undefined) {
      this.status.wetness = THREE.MathUtils.clamp(opts.wetness, 0, 1);
      this.frontMat.uniforms.uWetness.value = this.status.wetness;
    }
    if (opts.char !== undefined) {
      this.status.char = THREE.MathUtils.clamp(opts.char, 0, 1);
      this.frontMat.uniforms.uChar.value = this.status.char;
    }
  }

  public setAnticipationCharge(charge: number, targetWorldPos?: THREE.Vector3): void {
    this.chargeOffset = THREE.MathUtils.clamp(charge, 0, 1);
    if (targetWorldPos) this.lungeTarget.copy(targetWorldPos);
  }

  public triggerAttackLunge(targetWorldPos: THREE.Vector3): void {
    this.lungeActive = true;
    this.lungeProgress = 0;
    this.lungeTarget.copy(targetWorldPos);
  }

  public triggerHit(flashStrength = 1.0, shakeDuration = 0.35): void {
    this.hitFlash = Math.min(1.0, flashStrength);
    this.shakeTime = Math.max(this.shakeTime, shakeDuration);
    // Fallback subtle backward recoil when triggered standalone without an IncomingImpact
    if (this.impactPosVel.lengthSq() < 0.1) {
      this.applyImpactImpulse(new THREE.Vector3(0, 0, this.data.team === 'enemy' ? -1 : 1), 0.55);
    }
  }

  public setDoomed(doomed: boolean): void {
    this.status.doomed = doomed;
    this.doomTarget = doomed ? 1.0 : 0.0;
  }

  public triggerKill(dissolveColor: THREE.ColorRepresentation = 0xff4d1a): void {
    this.status.dead = true;
    this.dissolveTarget = 1.05;
    this.frontMat.uniforms.uDissolveColor.value.set(dissolveColor);
    this.hitFlash = 0.9;
    this.shakeTime = 0.45;
  }

  /**
   * Splits the card into two independently separating halves along a diagonal cut angle.
   */
  public triggerSplit(angleRad = 0.55): void {
    this.status.split = true;
    this.splitProgress = 0.001;
    this.splitDir.set(Math.cos(angleRad), Math.sin(angleRad)).normalize();

    this.frontMat.uniforms.uSplitSide.value = 1;
    this.frontMat.uniforms.uSplitNormal.value.copy(this.splitDir);
    this.outerAuraMat.uniforms.uSplitSide.value = 1;
    this.outerAuraMat.uniforms.uSplitNormal.value.copy(this.splitDir);
    this.bodyMesh.visible = false;
    this.backMesh.visible = false;

    if (!this.splitHalfMesh) {
      this.splitHalfMat = this.createFaceMaterial(-1);
      this.splitHalfMesh = new THREE.Mesh(this.hitMesh.geometry, this.splitHalfMat);
      this.group.add(this.splitHalfMesh);

      this.splitAuraMat = this.createAuraMaterial(-1);
      this.splitAuraMesh = new THREE.Mesh(this.outerAuraMesh.geometry, this.splitAuraMat);
      this.group.add(this.splitAuraMesh);

      // Subdivided flame strip with bottom edge (y=0) rooted on the cut line, standing UP off the card face
      const flameGeo = new THREE.PlaneGeometry(1.95, 0.54, 20, 10);
      flameGeo.translate(0, 0.27, 0); // pivot at bottom edge (vUv.y = 0)
      this.cutFlameMat = createEdgeFlameMaterial();
      this.cutFlameMeshA = new THREE.Mesh(flameGeo, this.cutFlameMat);
      this.cutFlameMeshB = new THREE.Mesh(flameGeo, this.cutFlameMat);
      this.hitMesh.add(this.cutFlameMeshA);
      this.splitHalfMesh.add(this.cutFlameMeshB);
    }

    // Compute exact 3D cut tangent in card rectangle space (accounting for cardWidth vs cardHeight aspect ratio!)
    let tx = -this.splitDir.y * this.cardWidth;
    let ty = this.splitDir.x * this.cardHeight;
    if (tx < 0) {
      tx = -tx;
      ty = -ty;
    }
    const cutAngle = Math.atan2(ty, tx);
    const tLen = Math.hypot(tx, ty);
    const nxT = Math.abs(tx / tLen);
    const nyT = Math.abs(ty / tLen);
    const exactCutSpan = Math.min(
      nxT > 0.001 ? this.cardWidth / nxT : this.cardHeight,
      nyT > 0.001 ? this.cardHeight / nyT : this.cardWidth
    );
    const scaleX = (exactCutSpan * 0.94) / 1.95;

    // Stand the flame strips upright (~68° forward off the card face around the cut line!)
    // so flames rise OUT of the cut gap into 3D space instead of smearing flat over the card art
    this.cutFlameMeshA!.visible = true;
    this.cutFlameMeshA!.position.set(0, 0, 0.015);
    this.cutFlameMeshA!.rotation.order = 'ZYX';
    this.cutFlameMeshA!.rotation.set(1.18, 0, cutAngle);
    this.cutFlameMeshA!.scale.set(scaleX, 1, 1);

    this.cutFlameMeshB!.visible = true;
    this.cutFlameMeshB!.position.set(0, 0, 0.015);
    this.cutFlameMeshB!.rotation.order = 'ZYX';
    this.cutFlameMeshB!.rotation.set(1.18, 0, cutAngle);
    this.cutFlameMeshB!.scale.set(scaleX, 1, 1);
    this.cutFlameMat!.uniforms.uFlameGrowth.value = 0;
    this.cutFlameMat!.uniforms.uOpacity.value = 0;
    this.splitHalfMat!.uniforms.uSplitSide.value = -1;
    this.splitHalfMat!.uniforms.uSplitNormal.value.copy(this.splitDir);
    this.splitHalfMesh.visible = true;
    this.splitHalfMesh.position.set(0, 0, this.cardDepth * 0.5 + 0.025);
    this.splitHalfMesh.rotation.set(0, 0, 0);

    this.splitAuraMat!.uniforms.uSplitSide.value = -1;
    this.splitAuraMat!.uniforms.uSplitNormal.value.copy(this.splitDir);
    this.splitAuraMesh!.visible = true;
    this.splitAuraMesh!.position.set(0, 0, -0.05);
    this.splitAuraMesh!.rotation.set(0, 0, 0);
  }

  public resetState(): void {
    this.status.doomed = false;
    this.status.shielded = false;
    this.status.dead = false;
    this.status.split = false;
    this.status.wetness = 0;
    this.status.char = 0;
    this.doomTarget = 0;
    this.dissolveTarget = 0;
    this.hitFlash = 0;
    this.shakeTime = 0;
    this.chargeOffset = 0;
    this.lungeActive = false;
    this.splitProgress = 0;
    this.impactPosOffset.set(0, 0, 0);
    this.impactPosVel.set(0, 0, 0);
    this.impactRotOffset.set(0, 0, 0);
    this.impactRotVel.set(0, 0, 0);

    this.frontMat.uniforms.uWetness.value = 0;
    this.frontMat.uniforms.uChar.value = 0;
    this.frontMat.uniforms.uSplitSide.value = 0;
    this.outerAuraMat.uniforms.uSplitSide.value = 0;
    this.outerAuraMesh.position.set(0, 0, -0.05);
    this.outerAuraMesh.rotation.set(0, 0, 0);
    this.hitMesh.visible = true;
    this.hitMesh.position.set(0, 0, this.cardDepth * 0.5 + 0.025);
    this.hitMesh.rotation.set(0, 0, 0);
    this.bodyMesh.visible = true;
    this.backMesh.visible = true;
    if (this.splitHalfMesh) this.splitHalfMesh.visible = false;
    if (this.splitAuraMesh) this.splitAuraMesh.visible = false;
    if (this.cutFlameMeshA) this.cutFlameMeshA.visible = false;
    if (this.cutFlameMeshB) this.cutFlameMeshB.visible = false;
    this.group.scale.setScalar(1);
  }

  public getCenterWorldPos(out = new THREE.Vector3()): THREE.Vector3 {
    this.hitMesh.getWorldPosition(out);
    return out;
  }

  public getBaseWorldPos(out = new THREE.Vector3()): THREE.Vector3 {
    out.set(this.basePosition.x, 0.05, this.basePosition.z);
    return out;
  }

  public uvToWorldPos(u: number, v: number, normalOffset = 0.035, out = new THREE.Vector3()): THREE.Vector3 {
    out.set((u - 0.5) * this.cardWidth, (v - 0.5) * this.cardHeight, normalOffset);
    this.hitMesh.localToWorld(out);
    return out;
  }

  /** Projects a world-space impact point onto the card's front surface UV `(u, v in [0, 1])`. */
  public worldPosToUv(worldPos: THREE.Vector3, out = new THREE.Vector2()): THREE.Vector2 {
    const local = this.hitMesh.worldToLocal(worldPos.clone());
    out.set(
      THREE.MathUtils.clamp(local.x / this.cardWidth + 0.5, 0.05, 0.95),
      THREE.MathUtils.clamp(local.y / this.cardHeight + 0.5, 0.05, 0.95)
    );
    return out;
  }

  public getSurfaceNormalWorld(out = new THREE.Vector3()): THREE.Vector3 {
    out.set(0, 0, 1).applyQuaternion(this.group.quaternion).normalize();
    return out;
  }

  public getDissolveProgress(): number {
    return this.dissolveValue;
  }

  public getDoomProgress(): number {
    return this.doomValue;
  }

  public update(dt: number, elapsed: number): void {
    const u = this.frontMat.uniforms;
    u.uTime.value = elapsed;

    u.uSelected.value = THREE.MathUtils.lerp(u.uSelected.value, this.isSelected ? 1 : 0, Math.min(1, dt * 10));
    u.uHovered.value = THREE.MathUtils.lerp(u.uHovered.value, this.isHovered ? 1 : 0, Math.min(1, dt * 10));

    if (this.hitFlash > 0.001) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 3.8);
    }
    u.uHitFlash.value = this.hitFlash;

    this.doomValue = THREE.MathUtils.lerp(this.doomValue, this.doomTarget, Math.min(1, dt * 3.2));
    u.uDoomAmount.value = this.doomValue;

    const dissolveSpeed = this.dissolveTarget > this.dissolveValue ? 1.05 : 2.8;
    this.dissolveValue = THREE.MathUtils.lerp(this.dissolveValue, this.dissolveTarget, Math.min(1, dt * dissolveSpeed));
    u.uDissolve.value = this.dissolveValue;

    const frameAlpha = Math.max(0, 1.0 - this.dissolveValue * 1.45);
    const isDissolving = this.dissolveValue > 0.01;
    this.frontMat.depthWrite = !isDissolving;
    this.rimMat.opacity = frameAlpha;
    this.rimMat.depthWrite = frameAlpha >= 0.99;
    this.backMat.opacity = frameAlpha;
    this.backMat.depthWrite = frameAlpha >= 0.99;

    const isVisible = this.dissolveValue < 0.99;
    this.hitMesh.visible = isVisible;
    if (!this.status.split) {
      const showFrame = frameAlpha > 0.01 && isVisible;
      this.bodyMesh.visible = showFrame;
      this.backMesh.visible = showFrame;
    }

    // Split-in-half separation animation (syncs both card halves & both outer glow halves!)
    if (this.status.split && this.splitHalfMesh && this.splitHalfMat) {
      this.splitProgress = Math.min(1, this.splitProgress + dt * 1.4);
      const ease = 1 - Math.pow(1 - this.splitProgress, 3);
      const sep = ease * 0.42;

      this.hitMesh.position.set(this.splitDir.x * sep, this.splitDir.y * sep, this.cardDepth * 0.5 + 0.025);
      this.hitMesh.rotation.z = -ease * 0.22;
      this.outerAuraMesh.position.set(this.splitDir.x * sep, this.splitDir.y * sep, -0.05);
      this.outerAuraMesh.rotation.z = -ease * 0.22;

      this.splitHalfMesh.position.set(-this.splitDir.x * sep, -this.splitDir.y * sep, this.cardDepth * 0.5 + 0.025);
      this.splitHalfMesh.rotation.z = ease * 0.26;
      if (this.splitAuraMesh) {
        this.splitAuraMesh.position.set(-this.splitDir.x * sep, -this.splitDir.y * sep, -0.05);
        this.splitAuraMesh.rotation.z = ease * 0.26;
      }

      const su = this.splitHalfMat.uniforms;
      su.uTime.value = elapsed;
      su.uSelected.value = u.uSelected.value;
      su.uHovered.value = u.uHovered.value;
      su.uHitFlash.value = u.uHitFlash.value;
      su.uDoomAmount.value = u.uDoomAmount.value;
      su.uDissolve.value = this.dissolveValue;
      su.uWetness.value = u.uWetness.value;
      su.uChar.value = u.uChar.value;
      this.splitHalfMat.depthWrite = !isDissolving;
      this.splitHalfMesh.visible = isVisible;

      // Grow & swing flames rooted directly along both cut edges
      if (this.cutFlameMat) {
        const growth = Math.min(1, this.splitProgress * 1.45);
        this.cutFlameMat.uniforms.uTime.value = elapsed;
        this.cutFlameMat.uniforms.uFlameGrowth.value = growth;
        this.cutFlameMat.uniforms.uOpacity.value = growth * (isVisible ? 0.92 : 0);
      }
    }

    // Floating + selected lift
    const hoverLift = this.isSelected ? 0.5 : this.isHovered ? 0.22 : 0;
    const floatY = Math.sin(elapsed * 2.1 + this.floatPhase) * 0.075;
    let targetX = this.basePosition.x;
    let targetY = this.basePosition.y + hoverLift + floatY;
    let targetZ = this.basePosition.z;

    let rotX = this.baseRotation.x + (this.isSelected ? 0.14 : 0);
    let rotY = Math.sin(elapsed * 1.1 + this.floatPhase) * 0.05;
    let rotZ = 0;

    // Motion-aligned anticipation & attack lunge (turns toward target along attack vector!)
    const dx = this.lungeTarget.x - this.basePosition.x;
    const dz = this.lungeTarget.z - this.basePosition.z;
    const aimYaw = Math.atan2(dx, Math.abs(dz) + 0.5) * 0.45;

    if (this.chargeOffset > 0.001) {
      targetY += this.chargeOffset * 0.34;
      targetZ += (this.data.team === 'player' ? 1 : -1) * this.chargeOffset * 0.28;
      rotX += this.chargeOffset * 0.2;
      rotY += aimYaw * this.chargeOffset;
      rotZ += Math.sin(elapsed * 38.0) * this.chargeOffset * 0.03;
    }

    if (this.lungeActive) {
      this.lungeProgress += dt * 2.6;
      if (this.lungeProgress >= 1) {
        this.lungeActive = false;
      } else {
        const thrust = Math.sin(this.lungeProgress * Math.PI);
        const dir = new THREE.Vector3(dx, 0, dz);
        if (dir.lengthSq() > 0.01) dir.normalize();
        targetX += dir.x * thrust * 0.85;
        targetZ += dir.z * thrust * 0.85;
        targetY += thrust * 0.38;
        rotX -= thrust * 0.34; // lean forward into motion
        rotY += aimYaw * thrust * 1.25;
        rotZ -= dir.x * thrust * 0.18; // bank slightly into horizontal travel
      }
    }

    // Integrate physical spring-damper impact recoil (natural knockback, tilt, overshoot & settle)
    const posK = 145.0;
    const posDamp = 13.5;
    this.impactPosVel.x += (-posK * this.impactPosOffset.x - posDamp * this.impactPosVel.x) * dt;
    this.impactPosVel.y += (-posK * this.impactPosOffset.y - posDamp * this.impactPosVel.y) * dt;
    this.impactPosVel.z += (-posK * this.impactPosOffset.z - posDamp * this.impactPosVel.z) * dt;
    this.impactPosOffset.addScaledVector(this.impactPosVel, dt);

    const rotK = 130.0;
    const rotDamp = 11.5;
    this.impactRotVel.x += (-rotK * this.impactRotOffset.x - rotDamp * this.impactRotVel.x) * dt;
    this.impactRotVel.y += (-rotK * this.impactRotOffset.y - rotDamp * this.impactRotVel.y) * dt;
    this.impactRotVel.z += (-rotK * this.impactRotOffset.z - rotDamp * this.impactRotVel.z) * dt;
    this.impactRotOffset.addScaledVector(this.impactRotVel, dt);

    targetX += this.impactPosOffset.x;
    targetY += this.impactPosOffset.y;
    targetZ += this.impactPosOffset.z;
    rotX += this.impactRotOffset.x;
    rotY += this.impactRotOffset.y;
    rotZ += this.impactRotOffset.z;

    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const amp = this.shakeTime * 0.22;
      targetX += (Math.random() - 0.5) * amp;
      targetY += (Math.random() - 0.5) * amp * 0.5;
    }

    const lerpK = Math.min(1, dt * 11);
    this.group.position.x = THREE.MathUtils.lerp(this.group.position.x, targetX, lerpK);
    this.group.position.y = THREE.MathUtils.lerp(this.group.position.y, targetY, lerpK);
    this.group.position.z = THREE.MathUtils.lerp(this.group.position.z, targetZ, lerpK);

    this.group.rotation.x = THREE.MathUtils.lerp(this.group.rotation.x, rotX, lerpK);
    this.group.rotation.y = THREE.MathUtils.lerp(this.group.rotation.y, rotY, lerpK);
    this.group.rotation.z = THREE.MathUtils.lerp(this.group.rotation.z, rotZ, lerpK);

    // Faint, far-reaching ambient ground glow + soft outer card halo (zero sharp edges)
    const targetGlow = this.isSelected ? 0.24 : this.isHovered ? 0.13 : 0.06;
    this.groundGlowMat.uniforms.uGlowIntensity.value = THREE.MathUtils.lerp(
      this.groundGlowMat.uniforms.uGlowIntensity.value,
      targetGlow * frameAlpha,
      lerpK
    );
    const targetAura = this.isSelected ? 0.22 : this.isHovered ? 0.1 : 0.0;
    const nextAura = THREE.MathUtils.lerp(
      this.outerAuraMat.uniforms.uIntensity.value,
      targetAura * frameAlpha,
      lerpK
    );
    this.outerAuraMat.uniforms.uIntensity.value = nextAura;
    if (this.splitAuraMat) {
      this.splitAuraMat.uniforms.uIntensity.value = nextAura;
    }
    this.groundGlowMesh.rotation.set(-this.group.rotation.x, -this.group.rotation.y, -this.group.rotation.z);
    this.groundGlowMesh.position.set(0, -this.group.position.y + 0.03, 0);
  }

  public dispose(): void {
    this.hitMesh.geometry.dispose();
    this.frontMat.dispose();
    this.backMat.dispose();
    this.rimMat.dispose();
    this.frontTexture.dispose();
    this.surfaceField.dispose();
    this.groundGlowMesh.geometry.dispose();
    this.groundGlowMat.dispose();
    this.outerAuraMesh.geometry.dispose();
    this.outerAuraMat.dispose();
    if (this.splitHalfMat) this.splitHalfMat.dispose();
    if (this.splitAuraMat) this.splitAuraMat.dispose();
    if (this.cutFlameMeshA) this.cutFlameMeshA.geometry.dispose();
    if (this.cutFlameMat) this.cutFlameMat.dispose();
  }
}
