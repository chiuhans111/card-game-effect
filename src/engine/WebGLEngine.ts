import * as THREE from 'three';

export interface EngineStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  pixelRatio: number;
  paused: boolean;
  timeScale: number;
  simTime: number;
  frameIndex: number;
}

export class WebGLEngine {
  public readonly canvas: HTMLCanvasElement;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private rafId = 0;
  private lastTime = 0;
  private elapsedTime = 0;
  private frameCount = 0;
  private fpsAccum = 0;
  private currentFps = 60;

  // Deterministic frame-by-frame simulation clock + anime impact hitstop
  private paused = false;
  private timeScale = 1.0;
  private hitstopRemaining = 0;
  private simFrameIndex = 0;
  private pendingStepFrames = 0;
  private readonly fixedStepDt = 1 / 60;

  // Camera shake & subtle pointer parallax state
  private shakeIntensity = 0;
  private shakeDecay = 5.0;
  private cameraLocked = false;
  private readonly parallaxTarget = new THREE.Vector2(0, 0);
  private readonly parallaxCurrent = new THREE.Vector2(0, 0);
  private readonly baseCameraPos = new THREE.Vector3(0, 7.6, 9.8);
  private readonly baseCameraTarget = new THREE.Vector3(0, 0.45, -0.35);

  private onUpdate?: (dt: number, elapsed: number) => void;
  private onRender?: () => void;
  private onResizeCallback?: (width: number, height: number) => void;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    // Mobile-first WebGL best practices:
    // - Cap DPR at 2 to avoid massive fill-rate cost on 3x mobile displays
    // - Use powerPreference high-performance, antialias disabled when post-processing is active
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
    });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.autoClear = false;
    this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x07090f);
    this.scene.fog = new THREE.FogExp2(0x07090f, 0.036);

    // Classic card-game camera angle: looking forward and slightly downward
    const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    this.camera = new THREE.PerspectiveCamera(this.computeFov(aspect), aspect, 0.1, 100);
    this.applyResponsiveCamera(aspect);

    window.addEventListener('resize', this.handleResize);
  }

  private computeFov(aspect: number): number {
    // Widen FOV slightly on portrait mobile screens so 3 cards per row remain comfortably visible
    if (aspect < 0.75) return 56;
    if (aspect < 1.0) return 50;
    return 42;
  }

  public applyResponsiveCamera(aspect: number): void {
    this.camera.fov = this.computeFov(aspect);
    if (aspect < 0.75) {
      this.baseCameraPos.set(0, 9.6, 12.4);
      this.baseCameraTarget.set(0, -0.45, -0.15);
    } else if (aspect < 1.0) {
      this.baseCameraPos.set(0, 8.8, 11.4);
      this.baseCameraTarget.set(0, -0.4, -0.15);
    } else {
      this.baseCameraPos.set(0, 7.6, 10.2);
      this.baseCameraTarget.set(0, -0.3, -0.15);
    }
    this.camera.position.copy(this.baseCameraPos);
    this.camera.lookAt(this.baseCameraTarget);
    this.camera.updateProjectionMatrix();
  }

  public setCameraPreset(pos: THREE.Vector3, target: THREE.Vector3, fov?: number, lock = false): void {
    this.cameraLocked = lock;
    this.baseCameraPos.copy(pos);
    this.baseCameraTarget.copy(target);
    if (fov !== undefined) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.copy(pos);
    this.camera.lookAt(target);
  }

  public unlockCamera(): void {
    this.cameraLocked = false;
    const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    this.applyResponsiveCamera(aspect);
  }

  public setParallaxTarget(ndcX: number, ndcY: number): void {
    this.parallaxTarget.set(
      THREE.MathUtils.clamp(ndcX, -1, 1),
      THREE.MathUtils.clamp(ndcY, -1, 1)
    );
  }

  public addScreenShake(intensity: number, decay = 5.5): void {
    this.shakeIntensity = Math.min(1.0, Math.max(this.shakeIntensity, intensity));
    this.shakeDecay = decay;
  }

  /**
   * Brief anime/AAA impact hitstop (micro freeze-frame at contact) for tactile strike weight.
   */
  public triggerHitstop(durationSec = 0.055): void {
    this.hitstopRemaining = Math.max(this.hitstopRemaining, durationSec);
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public togglePaused(): boolean {
    this.paused = !this.paused;
    return this.paused;
  }

  public setTimeScale(scale: number): void {
    this.timeScale = Math.max(0.05, Math.min(2.0, scale));
  }

  public getTimeScale(): number {
    return this.timeScale;
  }

  /**
   * Advances the simulation by an exact number of 60fps frames (1/60s each).
   * Automatically pauses if running so you can inspect every frame deterministically.
   */
  public stepFrames(frames = 1): void {
    this.paused = true;
    this.pendingStepFrames += Math.max(1, Math.round(frames));
  }

  /**
   * Synchronously advances the simulation by `frames` exact 1/60s steps and renders immediately.
   * Used by URL-driven `?inspect=...&frame=N` deterministic frame debugging.
   */
  public stepFramesSync(frames: number): void {
    this.paused = true;
    this.pendingStepFrames = 0;
    const count = Math.max(0, Math.round(frames));
    for (let i = 0; i < count; i++) {
      this.advanceSimulation(this.fixedStepDt);
    }
    this.renderer.info.reset();
    if (this.onRender) {
      this.onRender();
    } else {
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
    }
  }

  public resetSimClock(): void {
    this.simFrameIndex = 0;
  }

  public getStats(): EngineStats {
    return {
      fps: Math.round(this.currentFps),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      pixelRatio: this.renderer.getPixelRatio(),
      paused: this.paused,
      timeScale: this.timeScale,
      simTime: this.elapsedTime,
      frameIndex: this.simFrameIndex,
    };
  }

  public start(
    onUpdate: (dt: number, elapsed: number) => void,
    onRender: () => void,
    onResize?: (width: number, height: number) => void
  ): void {
    this.onUpdate = onUpdate;
    this.onRender = onRender;
    this.onResizeCallback = onResize;
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    // FPS meter
    this.frameCount++;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.4) {
      this.currentFps = this.frameCount / this.fpsAccum;
      this.frameCount = 0;
      this.fpsAccum = 0;
    }

    // Advance simulation either continuously (with hitstop & timeScale) or in exact 1/60s steps when paused
    if (!this.paused) {
      if (this.hitstopRemaining > 0) {
        this.hitstopRemaining = Math.max(0, this.hitstopRemaining - rawDt);
        // Micro-crawl during hitstop (5% speed) so impact feels heavy and tactile
        this.advanceSimulation(Math.min(rawDt, 0.05) * this.timeScale * 0.05);
      } else {
        const dt = Math.min(rawDt, 0.05) * this.timeScale;
        this.advanceSimulation(dt);
      }
    } else if (this.pendingStepFrames > 0) {
      const steps = this.pendingStepFrames;
      this.pendingStepFrames = 0;
      for (let i = 0; i < steps; i++) {
        this.advanceSimulation(this.fixedStepDt);
      }
    }

    this.renderer.info.reset();
    if (this.onRender) {
      this.onRender();
    } else {
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
    }
  };

  private advanceSimulation(dt: number): void {
    this.elapsedTime += dt;
    this.simFrameIndex++;

    // Smooth camera parallax for strong 3D depth across floating cards & arena
    const pLerp = Math.min(1, dt * 5.5);
    this.parallaxCurrent.x = THREE.MathUtils.lerp(this.parallaxCurrent.x, this.parallaxTarget.x, pLerp);
    this.parallaxCurrent.y = THREE.MathUtils.lerp(this.parallaxCurrent.y, this.parallaxTarget.y, pLerp);

    const px = this.cameraLocked ? 0 : this.parallaxCurrent.x * 0.72;
    const py = this.cameraLocked ? 0 : this.parallaxCurrent.y * 0.36;

    if (!this.cameraLocked && this.shakeIntensity > 0.001) {
      const sx = (Math.random() - 0.5) * 2 * this.shakeIntensity * 0.35;
      const sy = (Math.random() - 0.5) * 2 * this.shakeIntensity * 0.25;
      this.camera.position.set(
        this.baseCameraPos.x + px + sx,
        this.baseCameraPos.y + py + sy,
        this.baseCameraPos.z
      );
      this.camera.lookAt(this.baseCameraTarget);
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * this.shakeDecay * this.shakeIntensity);
    } else {
      this.camera.position.set(
        this.baseCameraPos.x + px,
        this.baseCameraPos.y + py,
        this.baseCameraPos.z
      );
      this.camera.lookAt(this.baseCameraTarget);
    }

    this.onUpdate?.(dt, this.elapsedTime);
  }

  private handleResize = (): void => {
    const width = window.innerWidth;
    const height = Math.max(window.innerHeight, 1);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    const aspect = width / height;
    this.camera.aspect = aspect;
    if (!this.cameraLocked) {
      this.applyResponsiveCamera(aspect);
    } else {
      this.camera.updateProjectionMatrix();
    }
    this.onResizeCallback?.(width, height);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
  }
}
