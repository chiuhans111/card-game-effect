import * as THREE from 'three';

export type GroundScarType = 'burn-hole' | 'crack';

interface GroundScarSlot {
  x: number;
  z: number;
  radius: number;
  type: number; // 1 = burn-hole, 2 = crack
  age: number;
  duration: number;
  active: boolean;
}

const GROUND_VERT = /* glsl */ `
  varying vec2 vWorldXZ;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldXZ = wp.xz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const GROUND_FRAG = /* glsl */ `
  precision highp float;
  uniform float uTime;
  uniform vec3 uAccentColor;
  // Up to 6 simultaneous ground scars:
  // uScarPos[i]  = (worldX, worldZ, radius, type: 1=burn-hole, 2=crack)
  // uScarMeta[i] = (intensity 0..1, progress 0..1, 0, 0)
  uniform vec4 uScarPos[6];
  uniform vec4 uScarMeta[6];

  varying vec2 vWorldXZ;
  varying vec2 vUv;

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

  float fbm5(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 5; i++) {
      v += a * vnoise(p);
      p = rot * p * 2.08;
      a *= 0.5;
    }
    return v;
  }

  // Procedural radial jagged fracture field for realistic 3D-depth ground cracks
  // Returns x = chasm depth (0..1), y = fine crack mask (0..1)
  vec2 radialCrackField(vec2 d, float maxR) {
    float dist = length(d);
    if (dist > maxR * 1.15) return vec2(0.0);

    float normR = dist / maxR;
    float radialEnv = (1.0 - smoothstep(0.18, 1.02, normR)) * smoothstep(0.0, 0.08, normR + 0.04);

    // Domain warp coordinates with multi-octave fBm so fracture lines zag like real stone
    vec2 warp = vec2(fbm5(d * 3.8 + vec2(1.3, 4.7)), fbm5(d * 3.8 + vec2(8.2, 2.1))) - 0.5;
    vec2 wd = d + warp * (0.28 + normR * 0.22);

    float ang = atan(wd.y, wd.x);
    // 5 primary radial fracture spokes + 9 finer secondary fork branches
    float spoke1 = abs(sin(ang * 2.5 + 0.6));
    float spoke2 = abs(sin(ang * 4.5 - 1.1 + fbm5(wd * 2.5) * 1.4));

    float width1 = mix(0.085, 0.015, normR);
    float width2 = mix(0.045, 0.008, normR);

    float c1 = (1.0 - smoothstep(0.0, width1, spoke1)) * radialEnv;
    float c2 = (1.0 - smoothstep(0.0, width2, spoke2)) * radialEnv * 0.72;
    float centerPit = (1.0 - smoothstep(0.04, 0.24, normR)) * 0.85;

    float chasm = clamp(max(max(c1, c2), centerPit), 0.0, 1.0);
    float fineEdge = clamp(max(c1, c2 * 0.85), 0.0, 1.0);
    return vec2(chasm, fineEdge);
  }

  void main() {
    float r = length(vWorldXZ);

    // Subtle dark obsidian grid & soft duel rings (feathered, never razor sharp)
    vec2 gridUv = abs(fract(vWorldXZ * 0.5 - 0.5) - 0.5) / 0.055;
    float gridLine = 1.0 - smoothstep(0.4, 1.0, min(gridUv.x, gridUv.y));

    float ring1 = exp(-pow((r - 3.6) / 0.1, 2.0));
    float ring2 = exp(-pow((r - 6.8) / 0.14, 2.0));
    float centerLine = exp(-pow(abs(vWorldXZ.y) / 0.08, 2.0)) * smoothstep(7.2, 1.5, abs(vWorldXZ.x));

    float fade = 1.0 - smoothstep(4.5, 16.5, r);

    // True linear-space dark obsidian ground values (tone-maps cleanly to deep dark sRGB)
    vec3 baseCol = mix(vec3(0.0022, 0.0032, 0.007), vec3(0.0055, 0.008, 0.016), exp(-r * 0.14));
    vec3 glow = uAccentColor * (gridLine * 0.014 + ring1 * 0.055 + ring2 * 0.03 + centerLine * 0.035);
    glow *= 0.88 + 0.12 * sin(uTime * 1.6);

    vec3 col = (baseCol + glow) * fade;

    // Interactive ground scars (high-res volcanic burn holes & Voronoi stone cracks)
    for (int i = 0; i < 6; i++) {
      vec4 sp = uScarPos[i];
      vec4 sm = uScarMeta[i];
      if (sm.x > 0.005 && sp.w > 0.5) {
        vec2 d = vWorldXZ - sp.xy;
        float dist = length(d);
        float maxR = sp.z;
        if (dist < maxR * 1.6) {
          float n = fbm5(vWorldXZ * 3.4);
          float fine = fbm5(vWorldXZ * 11.5 + vec2(4.2, -2.7));

          if (sp.w < 1.5) {
            // High-resolution volcanic charred crater + dark cooled basalt crust + thin glowing magma veins
            float noisyR = dist / maxR + (n - 0.5) * 0.44 + (fine - 0.5) * 0.16;
            float craterPit = 1.0 - smoothstep(0.22, 0.58, noisyR);
            float crustBand = exp(-pow((noisyR - 0.62) / 0.24, 2.0));
            float outerScorch = 1.0 - smoothstep(0.45, 1.45, noisyR);

            // Thin fractured magma veins between dark cooled basalt crust plates
            float vein1 = pow(1.0 - abs(n * 2.0 - 1.0), 6.0);
            float vein2 = pow(1.0 - abs(fine * 2.0 - 1.0), 7.0);
            float magmaVein = clamp(vein1 * 0.8 + vein2 * 0.7, 0.0, 1.0) * crustBand;

            // Deep charred black pit + scorched outer ring
            col = mix(col, vec3(0.0005, 0.0004, 0.001), craterPit * sm.x * 0.98);
            col = mix(col, col * 0.15, outerScorch * sm.x * 0.85);
            // Subtle key-lit crater rim highlight on upper-left edge
            float rimLip = exp(-pow((noisyR - 0.78) / 0.12, 2.0)) * clamp(dot(normalize(-d + vec2(0.001)), vec2(-0.6, -0.8)), 0.0, 1.0);
            col += vec3(0.035, 0.025, 0.02) * rimLip * sm.x;

            float pulse = 0.8 + 0.2 * sin(uTime * 4.5 + n * 7.0);
            vec3 glowCol = mix(vec3(0.42, 0.025, 0.002), vec3(1.45, 0.32, 0.02), magmaVein);
            col += glowCol * (magmaVein * 0.95 + craterPit * vein2 * 0.45) * sm.x * pulse;
          } else {
            // Crisp dark obsidian radial fracture lines + subtle lit stone edge (NO blurry blue circular fog!)
            vec2 crack = radialCrackField(d, maxR);
            vec2 crackLit = radialCrackField(d + vec2(-0.028, -0.032), maxR);
            float chasm = crack.x;
            float bevelHighlight = max(0.0, crackLit.y - crack.y);

            // Pitch-black sharp fracture chasm
            col = mix(col, vec3(0.0002, 0.0002, 0.0005), chasm * sm.x * 0.98);

            // Crisp stone bevel catch-light along upper-left crack lip
            col += vec3(0.08, 0.11, 0.16) * bevelHighlight * sm.x * 2.4;

            // Thin, sharp energy glint strictly inside the fissure line (never a wide blue blob)
            float thinLine = pow(crack.y, 2.2);
            col += vec3(0.12, 0.48, 0.95) * thinLine * sm.x * 0.75;
          }
        }
      }
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Dark-themed card game testing arena with interactive ground scars (burn holes & Voronoi cracks)
 * and 3-point studio lighting (Main Key, Cool Fill, Back Rim).
 */
export class ArenaScene {
  public readonly root = new THREE.Group();
  private readonly groundMat: THREE.ShaderMaterial;
  private readonly dustPoints: THREE.Points;
  private readonly scars: GroundScarSlot[] = Array.from({ length: 6 }, () => ({
    x: 0,
    z: 0,
    radius: 1,
    type: 0,
    age: 0,
    duration: 5,
    active: false,
  }));

  constructor(scene: THREE.Scene) {
    this.root.name = 'arena_root';
    this.groundMat = this.createGround();
    this.setupLighting();
    this.dustPoints = this.createAmbientDust();
    scene.add(this.root);
  }

  private createGround(): THREE.ShaderMaterial {
    const groundGeo = new THREE.PlaneGeometry(38, 38, 1, 1);
    groundGeo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      vertexShader: GROUND_VERT,
      fragmentShader: GROUND_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uAccentColor: { value: new THREE.Color(0x38bdf8) },
        uScarPos: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
        uScarMeta: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
      },
    });
    const groundMesh = new THREE.Mesh(groundGeo, mat);
    groundMesh.position.y = 0;
    this.root.add(groundMesh);
    return mat;
  }

  private setupLighting(): void {
    // Classic 3-point studio lighting: Main Key + Soft Cool Fill + Crisp Back Rim
    const ambientHemi = new THREE.HemisphereLight(0x7aa2f7, 0x090c14, 0.55);

    const mainKeyLight = new THREE.DirectionalLight(0xfff1dc, 1.65);
    mainKeyLight.position.set(4.5, 9.5, 6.5);

    const fillLight = new THREE.DirectionalLight(0x60a5fa, 0.65);
    fillLight.position.set(-6.5, 4.5, 4.5);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 1.85);
    rimLight.position.set(-2.5, 6.0, -8.5);

    this.root.add(ambientHemi, mainKeyLight, fillLight, rimLight);
  }

  private createAmbientDust(): THREE.Points {
    const dustCount = 120;
    const dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] = (Math.random() - 0.5) * 18;
      dustPos[i * 3 + 1] = 0.4 + Math.random() * 6.5;
      dustPos[i * 3 + 2] = (Math.random() - 0.5) * 14;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        uniform float uPixelRatio;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = 0.09 * uPixelRatio * (240.0 / max(-mv.z, 1.0));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          if (d >= 1.0) discard;
          float a = exp(-d * d * 4.5) * smoothstep(1.0, 0.2, d) * 0.22;
          gl_FragColor = vec4(0.22, 0.45, 0.85, a);
        }
      `,
    });
    const points = new THREE.Points(dustGeo, dustMat);
    this.root.add(points);
    return points;
  }

  public addGroundScar(
    worldPos: THREE.Vector3,
    type: GroundScarType,
    radius = 1.65,
    duration = 6.5
  ): void {
    let slot = this.scars.find((s) => !s.active);
    if (!slot) {
      slot = this.scars.reduce((a, b) => (a.age / a.duration > b.age / b.duration ? a : b));
    }
    slot.x = worldPos.x;
    slot.z = worldPos.z;
    slot.radius = radius;
    slot.type = type === 'burn-hole' ? 1 : 2;
    slot.age = 0;
    slot.duration = duration;
    slot.active = true;
  }

  public clearGroundScars(): void {
    for (const s of this.scars) s.active = false;
  }

  public update(dt: number, elapsed: number): void {
    this.groundMat.uniforms.uTime.value = elapsed;
    this.dustPoints.rotation.y = elapsed * 0.03;

    const posArr = this.groundMat.uniforms.uScarPos.value as THREE.Vector4[];
    const metaArr = this.groundMat.uniforms.uScarMeta.value as THREE.Vector4[];

    for (let i = 0; i < this.scars.length; i++) {
      const s = this.scars[i];
      if (!s.active) {
        metaArr[i].set(0, 0, 0, 0);
        continue;
      }
      s.age += dt;
      const p = s.age / s.duration;
      if (p >= 1) {
        s.active = false;
        metaArr[i].set(0, 0, 0, 0);
        continue;
      }
      const openIn = Math.min(1, s.age / 0.25);
      const coolOut = p > 0.7 ? 1 - (p - 0.7) / 0.3 : 1;
      const intensity = openIn * coolOut;
      posArr[i].set(s.x, s.z, s.radius * (0.4 + 0.6 * openIn), s.type);
      metaArr[i].set(intensity, p, 0, 0);
    }
  }

  public dispose(): void {
    this.groundMat.dispose();
    this.dustPoints.geometry.dispose();
    (this.dustPoints.material as THREE.Material).dispose();
  }
}
