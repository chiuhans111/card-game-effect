import type { EngineStats } from '../engine/WebGLEngine';
import type { BridgeEffectDef, TargetEffectDef } from '../vfx/VFXManager';

export type ArenaLayoutId = 'duel' | 'hero' | 'single';

export interface TestbedUICallbacks {
  onSelectBridgeEffect: (id: string) => void;
  onSelectTargetEffect: (id: string) => void;
  onCastDemo: () => void;
  onApplyTargetToSelected: () => void;
  onResetCards: () => void;
  onChangeLayout: (layout: ArenaLayoutId) => void;
  onTogglePause: () => boolean;
  onStepFrame: (frames: number) => void;
  onCycleSpeed: () => number;
  onReplayLast: () => void;
}

/**
 * Minimal flat WebGL demo strip:
 * - Single-line unobtrusive top status + low-key FPS
 * - Uncluttered flat bottom bar (Attack, Target, Layout, Cast, Reset)
 * - Frame-by-frame debug transport available via keyboard (Space, ., Shift+., R)
 */
export class TestbedUI {
  private readonly statsEl: HTMLElement;
  private readonly hintEl: HTMLElement;

  constructor(
    root: HTMLElement,
    bridgeEffects: BridgeEffectDef[],
    targetEffects: TargetEffectDef[],
    callbacks: TestbedUICallbacks
  ) {
    const bridgeOptions =
      `<option value="auto" selected>Attack: Auto</option>` +
      bridgeEffects.map((e) => `<option value="${e.id}">${e.name}</option>`).join('');
    const targetOptions =
      `<option value="auto" selected>Target: Auto</option>` +
      targetEffects.map((e) => `<option value="${e.id}">${e.name}</option>`).join('');

    root.innerHTML = `
      <div class="hud-top">
        <span class="hud-hint" id="hud-hint">tap card → target</span>
        <span class="hud-stats" id="hud-stats">60 fps</span>
      </div>
      <div class="hud-bar">
        <select id="sel-bridge" title="Attack Effect">${bridgeOptions}</select>
        <select id="sel-target" title="Target Effect">${targetOptions}</select>
        <select id="sel-layout" title="Board Layout" style="flex:0 1 68px">
          <option value="duel">3v3</option>
          <option value="hero">1v1</option>
          <option value="single">1 card</option>
        </select>
        <button class="btn-cast" id="btn-demo">Cast</button>
        <button id="btn-reset">Reset</button>
      </div>
    `;

    this.statsEl = root.querySelector('#hud-stats')!;
    this.hintEl = root.querySelector('#hud-hint')!;

    const selBridge = root.querySelector<HTMLSelectElement>('#sel-bridge')!;
    selBridge.addEventListener('change', () => callbacks.onSelectBridgeEffect(selBridge.value));

    const selTarget = root.querySelector<HTMLSelectElement>('#sel-target')!;
    selTarget.addEventListener('change', () => callbacks.onSelectTargetEffect(selTarget.value));

    const selLayout = root.querySelector<HTMLSelectElement>('#sel-layout')!;
    selLayout.addEventListener('change', () => callbacks.onChangeLayout(selLayout.value as ArenaLayoutId));

    root.querySelector('#btn-demo')!.addEventListener('click', callbacks.onCastDemo);
    root.querySelector('#btn-reset')!.addEventListener('click', callbacks.onResetCards);

    // Keyboard debug shortcuts: Space = pause/play, . / ArrowRight = +1f (Shift = +5f), R = replay
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        callbacks.onTogglePause();
      } else if (e.code === 'ArrowRight' || e.key === '.') {
        e.preventDefault();
        callbacks.onStepFrame(e.shiftKey ? 5 : 1);
      } else if (e.key === 'r' || e.key === 'R') {
        callbacks.onReplayLast();
      }
    });
  }

  public setPausedState(_paused: boolean): void {
    // Reflected concisely in stats readout
  }

  public setHint(message: string): void {
    this.hintEl.textContent = message;
  }

  public updateStats(stats: EngineStats): void {
    if (stats.paused) {
      this.statsEl.textContent = `paused · f${stats.frameIndex}`;
    } else {
      this.statsEl.textContent = `${stats.fps} fps`;
    }
  }
}
