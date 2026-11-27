import * as THREE from 'three';

export type PostDebugView = 'final' | 'scene' | 'bloom' | 'distortion';
export type PostBlendMode = 'additive' | 'screen' | 'softlight';

const BLEND_MODE_INDEX: Record<PostBlendMode, number> = {
  additive: 0,
  screen: 1,
  softlight: 2,
};

const DEBUG_VIEW_INDEX: Record<PostDebugView, number> = {
  final: 0,
  scene: 1,
  bloom: 2,
  distortion: 3,
};

export interface PostProcessConfig {
  enabled: boolean;
  bloomEnabled: boolean;
  bloomThreshold: number;
  bloomStrength: number;
  blurRadius: number;
  distortionStrength: number;
  heatHaze: number;
  chromaticAberration: number;
  vignetteStrength: number;
  blendMode: PostBlendMode;
  debugView: PostDebugView;
}

interface Shockwave {
  center: THREE.Vector2;
  age: number;
  duration: number;
  strength: number;
  active: boolean;
}

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Pass 1: Extract bright pixels above threshold for bloom/glow
const THRESHOLD_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform float uThreshold;
  varying vec2 vUv;

  void main() {
    vec4 col = texture2D(tDiffuse, vUv);
    float luma = dot(col.rgb, vec3(0.2126, 0.7152, 0.0722));
    float soft = smoothstep(uThreshold * 0.75, uThreshold + 0.25, luma);
    gl_FragColor = vec4(col.rgb * soft, 1.0);
  }
`;

// Pass 2 & 3: Separable 9-tap Gaussian blur (mobile-friendly half-res ping-pong)
const BLUR_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform vec2 uDirection;
  uniform vec2 uTexelSize;
  uniform float uRadius;
  varying vec2 vUv;

  void main() {
    vec2 stepUv = uDirection * uTexelSize * uRadius;
    vec3 sum = texture2D(tDiffuse, vUv).rgb * 0.227027;
    sum += texture2D(tDiffuse, vUv + stepUv * 1.0).rgb * 0.1945946;
    sum += texture2D(tDiffuse, vUv - stepUv * 1.0).rgb * 0.1945946;
    sum += texture2D(tDiffuse, vUv + stepUv * 2.0).rgb * 0.1216216;
    sum += texture2D(tDiffuse, vUv - stepUv * 2.0).rgb * 0.1216216;
    sum += texture2D(tDiffuse, vUv + stepUv * 3.0).rgb * 0.054054;
    sum += texture2D(tDiffuse, vUv - stepUv * 3.0).rgb * 0.054054;
    sum += texture2D(tDiffuse, vUv + stepUv * 4.0).rgb * 0.016216;
    sum += texture2D(tDiffuse, vUv - stepUv * 4.0).rgb * 0.016216;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

// Pass 4: Composite + Screen-space Resampling Distortion + Chromatic Aberration + Blending + Vignette
const COMPOSITE_FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform sampler2D tDistortion;
  uniform float uTime;
  uniform float uAspect;
  uniform float uBloomEnabled;
  uniform float uBloomStrength;
  uniform float uDistortionStrength;
  uniform float uHeatHaze;
  uniform float uChromatic;
  uniform float uVignette;
  uniform int uBlendMode;   // 0 = additive, 1 = screen, 2 = softlight
  uniform int uDebugView;   // 0 = final, 1 = scene, 2 = bloom, 3 = distortion

  // Up to 4 simultaneous shockwaves in screen UV space
  uniform vec4 uShockwaves[4]; // xy = center UV, z = progress (0..1), w = strength

  varying vec2 vUv;

  vec2 computeDistortion(vec2 uv) {
    vec2 offset = vec2(0.0);

    // 1. Dedicated 3D Distortion Mesh Buffer (subtle optical heat shimmer, never smeared fish-eye)
    vec4 meshDist = texture2D(tDistortion, uv);
    if (meshDist.a > 0.002) {
      vec2 meshOffset = (meshDist.rg - 0.5) * 2.0 * meshDist.a;
      offset += meshOffset * 0.011 * uDistortionStrength;
    }

    // 2. Subtle procedural heat-haze / energy shimmer
    if (uHeatHaze > 0.001) {
      float waveX = sin(uv.y * 28.0 + uTime * 3.8) * cos(uv.x * 16.0 - uTime * 2.1);
      float waveY = cos(uv.x * 24.0 + uTime * 3.1) * sin(uv.y * 18.0 + uTime * 2.7);
      offset += vec2(waveX, waveY) * 0.0025 * uHeatHaze;
    }

    // 3. Soft, subtle single-crest radial pressure wave (zero sharp high-frequency rings)
    for (int i = 0; i < 4; i++) {
      vec4 sw = uShockwaves[i];
      if (sw.w > 0.001 && sw.z > 0.0 && sw.z < 1.0) {
        vec2 delta = uv - sw.xy;
        vec2 aspectDelta = vec2(delta.x * uAspect, delta.y);
        float dist = length(aspectDelta);
        float radius = sw.z * 0.72;
        float band = 0.15 + sw.z * 0.12;
        float x = (dist - radius) / band;
        float ring = exp(-x * x);
        float fade = pow(1.0 - sw.z, 2.4);
        vec2 dir = dist > 0.0001 ? normalize(delta) : vec2(0.0);
        // Smooth single-pulse refraction instead of sharp multi-ring sine ripples
        float wave = -x * ring * fade * sw.w;
        offset += dir * wave * 0.018 * uDistortionStrength;
      }
    }

    return offset;
  }

  vec3 blendBloom(vec3 base, vec3 bloom, int mode) {
    if (mode == 1) {
      // Screen blend
      return 1.0 - (1.0 - clamp(base, 0.0, 1.0)) * (1.0 - clamp(bloom, 0.0, 1.0));
    } else if (mode == 2) {
      // Soft-light inspired glow lift
      return base + bloom * (0.65 + 0.35 * (1.0 - base));
    }
    // Additive (default)
    return base + bloom;
  }

  // ACES Filmic tone mapping (color-science accurate: high-intensity HDR glows naturally desaturate toward white)
  vec3 acesFilmic(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void main() {
    vec2 distOffset = computeDistortion(vUv);

    if (uDebugView == 3) {
      vec3 vis = vec3(0.5 + distOffset.x * 18.0, 0.5 + distOffset.y * 18.0, 0.5 + length(distOffset) * 28.0);
      gl_FragColor = vec4(vis, 1.0);
      return;
    }

    vec2 sampleUv = clamp(vUv + distOffset, 0.001, 0.999);

    if (uDebugView == 1) {
      gl_FragColor = vec4(pow(acesFilmic(texture2D(tScene, sampleUv).rgb), vec3(1.0 / 2.2)), 1.0);
      return;
    }

    if (uDebugView == 2) {
      vec3 b = texture2D(tBloom, sampleUv).rgb * uBloomStrength;
      gl_FragColor = vec4(pow(acesFilmic(b), vec3(1.0 / 2.2)), 1.0);
      return;
    }

    // Resample linear HDR scene buffer with optional chromatic aberration
    float ca = uChromatic * 0.003 + length(distOffset) * 0.25;
    vec2 caDir = (sampleUv - 0.5) * ca;

    vec3 sceneCol;
    sceneCol.r = texture2D(tScene, clamp(sampleUv + caDir, 0.001, 0.999)).r;
    sceneCol.g = texture2D(tScene, sampleUv).g;
    sceneCol.b = texture2D(tScene, clamp(sampleUv - caDir, 0.001, 0.999)).b;

    vec3 col = sceneCol;
    if (uBloomEnabled > 0.5) {
      vec3 bloomCol = texture2D(tBloom, sampleUv).rgb * uBloomStrength;
      col = blendBloom(col, bloomCol, uBlendMode);
    }

    // Subtle dark arena vignette in linear space before tone mapping
    float distFromCenter = length((vUv - 0.5) * vec2(1.15, 1.0));
    float vig = smoothstep(0.98, 0.32, distFromCenter);
    col *= mix(1.0, vig, uVignette);

    // Filmic tone map (bright HDR glow naturally shifts toward incandescent white) + sRGB gamma
    col = acesFilmic(col * 1.08);
    col = pow(col, vec3(1.0 / 2.2));

    gl_FragColor = vec4(col, 1.0);
  }
`;

/**
 * Multi-pass Render-to-Buffer & Resample Post-Processing Pipeline.
 * Designed for mobile WebGL: half-resolution separable bloom blur + full-res
 * screen-space distortion/resampling & blending.
 */
export class PostProcessPipeline {
  public readonly config: PostProcessConfig = {
    enabled: true,
    bloomEnabled: true,
    bloomThreshold: 0.7,
    bloomStrength: 0.62,
    blurRadius: 1.75,
    distortionStrength: 0.9,
    heatHaze: 0.0,
    chromaticAberration: 0.15,
    vignetteStrength: 0.42,
    blendMode: 'additive',
    debugView: 'final',
  };

  /** Dedicated 3D scene for refractive / distortion meshes (sonic booms, heat wakes, gravity lenses). */
  public readonly distortionScene = new THREE.Scene();

  private readonly renderer: THREE.WebGLRenderer;
  private sceneTarget: THREE.WebGLRenderTarget;
  private bloomTargetA: THREE.WebGLRenderTarget;
  private bloomTargetB: THREE.WebGLRenderTarget;
  private distortionTarget: THREE.WebGLRenderTarget;

  private readonly quadScene: THREE.Scene;
  private readonly quadCamera: THREE.OrthographicCamera;
  private readonly quadMesh: THREE.Mesh;

  private readonly thresholdMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;

  private readonly shockwaves: Shockwave[] = Array.from({ length: 4 }, () => ({
    center: new THREE.Vector2(0.5, 0.5),
    age: 0,
    duration: 0.6,
    strength: 0,
    active: false,
  }));

  private width = 1;
  private height = 1;

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number) {
    this.renderer = renderer;
    const dpr = renderer.getPixelRatio();
    this.width = Math.max(1, Math.floor(width * dpr));
    this.height = Math.max(1, Math.floor(height * dpr));

    const targetOpts: THREE.RenderTargetOptions = {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: false,
    };

    this.sceneTarget = new THREE.WebGLRenderTarget(this.width, this.height, targetOpts);

    const bloomW = Math.max(1, Math.floor(this.width * 0.5));
    const bloomH = Math.max(1, Math.floor(this.height * 0.5));
    const bloomOpts: THREE.RenderTargetOptions = {
      ...targetOpts,
      depthBuffer: false,
    };
    this.bloomTargetA = new THREE.WebGLRenderTarget(bloomW, bloomH, bloomOpts);
    this.bloomTargetB = new THREE.WebGLRenderTarget(bloomW, bloomH, bloomOpts);
    this.distortionTarget = new THREE.WebGLRenderTarget(bloomW, bloomH, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
    });

    this.quadScene = new THREE.Scene();
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.thresholdMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: THRESHOLD_FRAG,
      uniforms: {
        tDiffuse: { value: null },
        uThreshold: { value: this.config.bloomThreshold },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLUR_FRAG,
      uniforms: {
        tDiffuse: { value: null },
        uDirection: { value: new THREE.Vector2(1, 0) },
        uTexelSize: { value: new THREE.Vector2(1 / bloomW, 1 / bloomH) },
        uRadius: { value: this.config.blurRadius },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      uniforms: {
        tScene: { value: this.sceneTarget.texture },
        tBloom: { value: this.bloomTargetA.texture },
        tDistortion: { value: this.distortionTarget.texture },
        uTime: { value: 0 },
        uAspect: { value: this.width / Math.max(this.height, 1) },
        uBloomEnabled: { value: 1 },
        uBloomStrength: { value: this.config.bloomStrength },
        uDistortionStrength: { value: this.config.distortionStrength },
        uHeatHaze: { value: this.config.heatHaze },
        uChromatic: { value: this.config.chromaticAberration },
        uVignette: { value: this.config.vignetteStrength },
        uBlendMode: { value: 0 },
        uDebugView: { value: 0 },
        uShockwaves: {
          value: [
            new THREE.Vector4(0.5, 0.5, 0, 0),
            new THREE.Vector4(0.5, 0.5, 0, 0),
            new THREE.Vector4(0.5, 0.5, 0, 0),
            new THREE.Vector4(0.5, 0.5, 0, 0),
          ],
        },
      },
      depthTest: false,
      depthWrite: false,
    });

    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quadMesh = new THREE.Mesh(quadGeo, this.compositeMat);
    this.quadScene.add(this.quadMesh);
  }

  /**
   * Triggers a screen-space distortion shockwave at a 3D world position.
   */
  public triggerWorldShockwave(
    worldPos: THREE.Vector3,
    camera: THREE.Camera,
    strength = 1.0,
    duration = 0.65
  ): void {
    const projected = worldPos.clone().project(camera);
    const uvX = projected.x * 0.5 + 0.5;
    const uvY = projected.y * 0.5 + 0.5;
    this.triggerShockwave(uvX, uvY, strength, duration);
  }

  public triggerShockwave(uvX: number, uvY: number, strength = 1.0, duration = 0.65): void {
    // Reuse inactive slot or oldest slot
    let slot = this.shockwaves.find((s) => !s.active);
    if (!slot) {
      slot = this.shockwaves.reduce((a, b) => (a.age / a.duration > b.age / b.duration ? a : b));
    }
    slot.center.set(uvX, uvY);
    slot.age = 0;
    slot.duration = duration;
    slot.strength = strength;
    slot.active = true;
  }

  public update(dt: number, elapsed: number): void {
    this.compositeMat.uniforms.uTime.value = elapsed;
    const swUniforms = this.compositeMat.uniforms.uShockwaves.value as THREE.Vector4[];
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (sw.active) {
        sw.age += dt;
        const p = sw.age / sw.duration;
        if (p >= 1) {
          sw.active = false;
          swUniforms[i].set(0.5, 0.5, 0, 0);
        } else {
          swUniforms[i].set(sw.center.x, sw.center.y, p, sw.strength);
        }
      }
    }
  }

  public resize(width: number, height: number): void {
    const dpr = this.renderer.getPixelRatio();
    this.width = Math.max(1, Math.floor(width * dpr));
    this.height = Math.max(1, Math.floor(height * dpr));
    const bloomW = Math.max(1, Math.floor(this.width * 0.5));
    const bloomH = Math.max(1, Math.floor(this.height * 0.5));

    this.sceneTarget.setSize(this.width, this.height);
    this.bloomTargetA.setSize(bloomW, bloomH);
    this.bloomTargetB.setSize(bloomW, bloomH);
    this.distortionTarget.setSize(bloomW, bloomH);
    this.blurMat.uniforms.uTexelSize.value.set(1 / bloomW, 1 / bloomH);
    this.compositeMat.uniforms.uAspect.value = this.width / Math.max(this.height, 1);
  }

  private renderBloomPasses(): void {
    this.thresholdMat.uniforms.tDiffuse.value = this.sceneTarget.texture;
    this.thresholdMat.uniforms.uThreshold.value = this.config.bloomThreshold;
    this.quadMesh.material = this.thresholdMat;
    this.renderer.setRenderTarget(this.bloomTargetA);
    this.renderer.render(this.quadScene, this.quadCamera);

    this.quadMesh.material = this.blurMat;

    // 2-iteration separable Gaussian blur (tight + wide halo)
    for (const scale of [1.0, 1.85]) {
      this.blurMat.uniforms.uRadius.value = this.config.blurRadius * scale;

      this.blurMat.uniforms.tDiffuse.value = this.bloomTargetA.texture;
      this.blurMat.uniforms.uDirection.value.set(1, 0);
      this.renderer.setRenderTarget(this.bloomTargetB);
      this.renderer.render(this.quadScene, this.quadCamera);

      this.blurMat.uniforms.tDiffuse.value = this.bloomTargetB.texture;
      this.blurMat.uniforms.uDirection.value.set(0, 1);
      this.renderer.setRenderTarget(this.bloomTargetA);
      this.renderer.render(this.quadScene, this.quadCamera);
    }
  }

  public render(scene: THREE.Scene, camera: THREE.Camera): void {
    if (!this.config.enabled) {
      this.renderer.setRenderTarget(null);
      this.renderer.clear();
      this.renderer.render(scene, camera);
      return;
    }

    // 1. Render main 3D scene into offscreen buffer
    this.renderer.setRenderTarget(this.sceneTarget);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    // 1b. Render 3D distortion meshes into distortion buffer (cleared to neutral 0.5, 0.5, 0, 0)
    this.renderer.setRenderTarget(this.distortionTarget);
    this.renderer.setClearColor(0x808000, 0);
    this.renderer.clear(true, false, false);
    if (this.distortionScene.children.length > 0) {
      this.renderer.render(this.distortionScene, camera);
    }
    this.renderer.setClearColor(0x07090f, 1);

    // 2. Half-res Bloom extraction & blur
    if (this.config.bloomEnabled || this.config.debugView === 'bloom') {
      this.renderBloomPasses();
    }

    // 3. Final composite & resample to screen
    const u = this.compositeMat.uniforms;
    u.tScene.value = this.sceneTarget.texture;
    u.tBloom.value = this.bloomTargetA.texture;
    u.uBloomEnabled.value = this.config.bloomEnabled ? 1 : 0;
    u.uBloomStrength.value = this.config.bloomStrength;
    u.uDistortionStrength.value = this.config.distortionStrength;
    u.uHeatHaze.value = this.config.heatHaze;
    u.uChromatic.value = this.config.chromaticAberration;
    u.uVignette.value = this.config.vignetteStrength;
    u.uBlendMode.value = BLEND_MODE_INDEX[this.config.blendMode];
    u.uDebugView.value = DEBUG_VIEW_INDEX[this.config.debugView];

    this.quadMesh.material = this.compositeMat;
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  public dispose(): void {
    this.sceneTarget.dispose();
    this.bloomTargetA.dispose();
    this.bloomTargetB.dispose();
    this.distortionTarget.dispose();
    this.thresholdMat.dispose();
    this.blurMat.dispose();
    this.compositeMat.dispose();
    this.quadMesh.geometry.dispose();
  }
}
