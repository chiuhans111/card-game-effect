import * as THREE from 'three';
import { ArenaScene } from './arena/ArenaScene';
import { CardEntity } from './cards/CardEntity';
import { CardData } from './cards/CardTextureGenerator';
import { PostProcessPipeline } from './engine/PostProcessPipeline';
import { WebGLEngine } from './engine/WebGLEngine';
import { ArenaLayoutId, TestbedUI } from './ui/TestbedUI';
import { VFXManager } from './vfx/VFXManager';
import { BUILTIN_BRIDGE_EFFECTS } from './vfx/presets/BridgeEffects';
import { BUILTIN_TARGET_EFFECTS } from './vfx/presets/TargetEffects';

// Generic starter deck covering diverse card archetypes for immediate VFX testing
const DEMO_CARDS: CardData[] = [
  // Player row (front)
  {
    id: 'p-arcane',
    name: 'Aether Weaver',
    subtitle: 'Channel Arcane Comet',
    mana: 4,
    attack: 5,
    health: 6,
    rarity: 'epic',
    archetype: 'arcane',
    team: 'player',
    attackEffectId: 'arcane-beam',
    onHitEffectId: 'impact-burst',
    statusEffectId: 'arcane-shield',
  },
  {
    id: 'p-solar',
    name: 'Solar Vanguard',
    subtitle: 'Radiant Burn Lance',
    mana: 6,
    attack: 7,
    health: 8,
    rarity: 'legendary',
    archetype: 'solar',
    team: 'player',
    attackEffectId: 'solar-lance',
    onHitEffectId: 'soul-kill',
    statusEffectId: 'radiant-heal',
  },
  {
    id: 'p-storm',
    name: 'Volt Striker',
    subtitle: 'Arc Chain Lightning',
    mana: 3,
    attack: 4,
    health: 4,
    rarity: 'rare',
    archetype: 'storm',
    team: 'player',
    attackEffectId: 'chain-lightning',
    onHitEffectId: 'impact-burst',
    statusEffectId: 'impact-burst',
  },
  // Enemy row (back)
  {
    id: 'e-void',
    name: 'Void Reaper',
    subtitle: 'Curse & Soul Siphon',
    mana: 5,
    attack: 6,
    health: 5,
    rarity: 'epic',
    archetype: 'void',
    team: 'enemy',
    attackEffectId: 'void-tendril',
    onHitEffectId: 'doomed-curse',
    statusEffectId: 'doomed-curse',
  },
  {
    id: 'e-crimson',
    name: 'Blood Ronin',
    subtitle: 'Twin Crescent Slash',
    mana: 4,
    attack: 6,
    health: 5,
    rarity: 'legendary',
    archetype: 'crimson',
    team: 'enemy',
    attackEffectId: 'crimson-slash',
    onHitEffectId: 'impact-burst',
    statusEffectId: 'soul-kill',
  },
  {
    id: 'e-frost',
    name: 'Frost Warden',
    subtitle: 'Glacial Hex Barrier',
    mana: 5,
    attack: 3,
    health: 9,
    rarity: 'rare',
    archetype: 'frost',
    team: 'enemy',
    attackEffectId: 'arcane-beam',
    onHitEffectId: 'impact-burst',
    statusEffectId: 'arcane-shield',
  },
];

class CardVFXTestbedApp {
  private readonly engine: WebGLEngine;
  private readonly postProcess: PostProcessPipeline;
  private readonly arena: ArenaScene;
  private readonly vfx: VFXManager;
  private readonly ui: TestbedUI;

  private cards: CardEntity[] = [];
  private selectedCard: CardEntity | null = null;
  private hoveredCard: CardEntity | null = null;

  private activeBridgeEffectId = 'auto';
  private activeTargetEffectId = 'auto';
  private foilEnabled = true;
  private lastAction: (() => void) | null = null;
  private readonly speedPresets = [1, 0.5, 0.25, 0.1];
  private speedIdx = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private statsTimer = 0;

  constructor() {
    const canvas = document.getElementById('webgl-canvas') as HTMLCanvasElement;
    const uiRoot = document.getElementById('ui-root') as HTMLElement;

    this.engine = new WebGLEngine(canvas);
    this.postProcess = new PostProcessPipeline(
      this.engine.renderer,
      window.innerWidth,
      window.innerHeight
    );
    this.arena = new ArenaScene(this.engine.scene);
    this.vfx = new VFXManager(this.engine, this.arena, this.postProcess);

    // Register all built-in generic effects
    for (const def of BUILTIN_BRIDGE_EFFECTS) {
      this.vfx.registerBridgeEffect(def);
    }
    for (const def of BUILTIN_TARGET_EFFECTS) {
      this.vfx.registerTargetEffect(def);
    }

    this.ui = new TestbedUI(
      uiRoot,
      this.vfx.getBridgeEffects(),
      this.vfx.getTargetEffects(),
      {
        onSelectBridgeEffect: (id) => {
          this.activeBridgeEffectId = id;
        },
        onSelectTargetEffect: (id) => {
          this.activeTargetEffectId = id;
        },
        onCastDemo: () => this.runAutoDemoCast(),
        onApplyTargetToSelected: () => this.applyTargetStatusToCard(),
        onResetCards: () => this.resetAllCards(),
        onChangeLayout: (layout) => this.buildLayout(layout),
        onTogglePause: () => {
          const paused = this.engine.togglePaused();
          this.ui.updateStats(this.engine.getStats());
          return paused;
        },
        onStepFrame: (frames) => {
          this.engine.stepFrames(frames);
          setTimeout(() => this.ui.updateStats(this.engine.getStats()), 20);
        },
        onCycleSpeed: () => {
          this.speedIdx = (this.speedIdx + 1) % this.speedPresets.length;
          const scale = this.speedPresets[this.speedIdx];
          this.engine.setTimeScale(scale);
          this.ui.updateStats(this.engine.getStats());
          return scale;
        },
        onReplayLast: () => this.replayLastAction(),
      }
    );

    this.buildLayout('duel');
    this.bindPointerEvents(canvas);

    // Unlock procedural Web Audio synth engine on first user interaction
    const unlockAudio = () => this.vfx.audio.unlock();
    window.addEventListener('pointerdown', unlockAudio, { passive: true });
    window.addEventListener('keydown', unlockAudio, { passive: true });

    this.engine.start(
      (dt, elapsed) => this.update(dt, elapsed),
      () => this.postProcess.render(this.engine.scene, this.engine.camera),
      (w, h) => this.postProcess.resize(w, h)
    );

    // Lightweight deterministic debug hook for fast frame-by-frame inspection
    (window as unknown as Record<string, unknown>).__vfxTestbed = {
      select: (idx: number) => this.selectCard(this.cards[idx] ?? null),
      cast: (attackId: string, receiveId: string, srcIdx = 0, tgtIdx = 3) => {
        const s = this.cards[srcIdx];
        const t = this.cards[tgtIdx];
        if (s && t) this.executeBridgeAttack(attackId, receiveId, s, t);
      },
      status: (statusId: string, tgtIdx = 3) => {
        const t = this.cards[tgtIdx];
        if (t) this.executeTargetStatus(statusId, t);
      },
      split: (tgtIdx = 3, angle = 0.55) => {
        this.cards[tgtIdx]?.triggerSplit(angle);
      },
      pause: () => {
        this.engine.setPaused(true);
        this.ui.setPausedState(true);
      },
      play: () => {
        this.engine.setPaused(false);
        this.ui.setPausedState(false);
      },
      step: (frames = 1) => {
        this.engine.stepFrames(frames);
        this.ui.setPausedState(true);
      },
      speed: (scale: number) => this.engine.setTimeScale(scale),
      replay: () => this.replayLastAction(),
      reset: () => this.resetAllCards(),
      layout: (id: ArenaLayoutId) => this.buildLayout(id),
      cam: (preset: string) => this.applyDebugCamera(preset),
    };

    // URL-driven deterministic frame inspection:
    // e.g. ?inspect=arcane-beam:impact-burst&frame=26&layout=hero&src=0&tgt=1&cam=side&isolate=1
    //      ?inspect=status:soul-kill&frame=36&layout=single&tgt=0&cam=closeup
    this.applyUrlInspectIfPresent();
  }

  private applyDebugCamera(
    preset: string,
    focusCenter?: THREE.Vector3,
    targetCenter?: THREE.Vector3
  ): void {
    const focus = focusCenter ?? new THREE.Vector3(0, 1.55, 0);
    const tgt = targetCenter ?? focus;

    switch (preset) {
      case 'hero':
        // Crisp 3/4 cinematic close-up showing full 3D depth without clutter
        this.engine.setCameraPreset(
          new THREE.Vector3(focus.x + 3.4, focus.y + 2.5, focus.z + 5.2),
          new THREE.Vector3(focus.x, focus.y + 0.1, focus.z),
          40,
          true
        );
        break;
      case 'side':
        // Side profile view: exposes Z-depth, cone shape, flame uprightness, edge curling & card clipping
        this.engine.setCameraPreset(
          new THREE.Vector3(focus.x + 6.4, focus.y + 1.35, focus.z + 0.35),
          new THREE.Vector3(focus.x, focus.y + 0.15, focus.z),
          38,
          true
        );
        break;
      case 'top':
        // High overhead 75° view: exposes ground scars, cracks, rings, lateral arcs & footprint
        this.engine.setCameraPreset(
          new THREE.Vector3(focus.x, focus.y + 7.2, focus.z + 2.1),
          new THREE.Vector3(focus.x, 0.35, focus.z),
          42,
          true
        );
        break;
      case 'closeup':
        // Tight macro on the target card: exposes burn curl, gray-black smoke, seams, caustics & sparks
        this.engine.setCameraPreset(
          new THREE.Vector3(tgt.x + 1.25, tgt.y + 1.05, tgt.z + 3.15),
          new THREE.Vector3(tgt.x, tgt.y + 0.15, tgt.z),
          36,
          true
        );
        break;
      case 'low':
        // Low dramatic angle: exposes vertical smoke plumes, rising flames & silhouette height
        this.engine.setCameraPreset(
          new THREE.Vector3(tgt.x - 2.3, 0.85, tgt.z + 4.1),
          new THREE.Vector3(tgt.x, tgt.y + 0.55, tgt.z),
          42,
          true
        );
        break;
      default:
        this.engine.unlockCamera();
        break;
    }
  }

  private applyUrlInspectIfPresent(): void {
    const params = new URLSearchParams(window.location.search);
    const inspect = params.get('inspect');
    if (!inspect) return;

    const layoutParam = params.get('layout') as ArenaLayoutId | null;
    if (layoutParam === 'duel' || layoutParam === 'hero' || layoutParam === 'single') {
      this.buildLayout(layoutParam);
    }

    const srcIdx = parseInt(params.get('src') ?? '0', 10);
    const tgtIdx = parseInt(params.get('tgt') ?? (layoutParam === 'single' ? '0' : layoutParam === 'hero' ? '1' : '3'), 10);
    const frame = parseInt(params.get('frame') ?? '24', 10);
    const isolate = params.get('isolate') === '1';
    const camPreset = params.get('cam') ?? 'default';

    if (params.get('hud') === '0') {
      const uiRoot = document.getElementById('ui-root');
      if (uiRoot) uiRoot.style.display = 'none';
    }

    const source = this.cards[srcIdx] ?? null;
    const target = this.cards[tgtIdx] ?? null;
    const isBridge = inspect !== 'select' && inspect !== 'split' && !inspect.startsWith('status:');

    if (isolate) {
      for (const c of this.cards) {
        const keep = isBridge ? c === source || c === target : c === target;
        c.group.visible = keep;
      }
    }

    // Position multi-angle debug camera around the active effect focus
    if (camPreset !== 'default') {
      const tgtPos = target ? target.getCenterWorldPos() : new THREE.Vector3(0, 1.55, 0);
      const focusPos =
        isBridge && source && target
          ? source.getCenterWorldPos().lerp(tgtPos, 0.55)
          : tgtPos.clone();
      this.applyDebugCamera(camPreset, focusPos, tgtPos);
    }

    if (inspect === 'select') {
      this.selectCard(source);
    } else if (inspect === 'split') {
      target?.triggerSplit(parseFloat(params.get('angle') ?? '0.55'));
    } else if (inspect.startsWith('status:')) {
      const statusId = inspect.slice('status:'.length);
      if (target) this.executeTargetStatus(statusId, target);
    } else {
      const [attackId, receiveId = 'impact-burst'] = inspect.split(':');
      if (source && target) this.executeBridgeAttack(attackId, receiveId, source, target);
    }

    // Deterministically advance exact N frames at 1/60s and freeze for inspection!
    this.engine.stepFramesSync(frame);
    this.ui.setPausedState(true);
    this.ui.updateStats(this.engine.getStats());
  }

  private buildLayout(layout: ArenaLayoutId): void {
    // Clear existing cards
    this.selectedCard = null;
    this.hoveredCard = null;
    this.vfx.clearAll();
    for (const c of this.cards) {
      this.engine.scene.remove(c.group);
      c.dispose();
    }
    this.cards = [];

    if (layout === 'duel') {
      const playerCards = DEMO_CARDS.filter((c) => c.team === 'player');
      const enemyCards = DEMO_CARDS.filter((c) => c.team === 'enemy');

      playerCards.forEach((data, i) => {
        const card = new CardEntity(data);
        card.setBaseTransform(new THREE.Vector3((i - 1) * 2.45, 1.45, 2.35), -0.34);
        card.setFoil(this.foilEnabled);
        this.engine.scene.add(card.group);
        this.cards.push(card);
      });

      enemyCards.forEach((data, i) => {
        const card = new CardEntity(data);
        card.setBaseTransform(new THREE.Vector3((i - 1) * 2.45, 1.45, -2.55), -0.26);
        card.setFoil(this.foilEnabled);
        this.engine.scene.add(card.group);
        this.cards.push(card);
      });
      this.ui.setHint('Tap a card to act, then tap a target card');
    } else if (layout === 'hero') {
      const hero = new CardEntity(DEMO_CARDS[1]);
      hero.setBaseTransform(new THREE.Vector3(0, 1.55, 2.2), -0.32);
      hero.setFoil(this.foilEnabled);

      const boss = new CardEntity(DEMO_CARDS[3]);
      boss.setBaseTransform(new THREE.Vector3(0, 1.55, -2.35), -0.25);
      boss.setFoil(this.foilEnabled);

      this.engine.scene.add(hero.group, boss.group);
      this.cards.push(hero, boss);
      this.ui.setHint('Hero 1v1 — tap Hero then tap Boss');
    } else {
      const centerCard = new CardEntity(DEMO_CARDS[0]);
      centerCard.setBaseTransform(new THREE.Vector3(0, 1.75, 0.2), -0.22);
      centerCard.setFoil(this.foilEnabled);
      this.engine.scene.add(centerCard.group);
      this.cards.push(centerCard);
      this.selectCard(centerCard);
      this.ui.setHint('Single Card Showcase — tap "Status Only" to test card shaders & auras');
    }
  }

  private resolveBridgeEffect(source: CardEntity): string {
    if (this.activeBridgeEffectId !== 'auto') return this.activeBridgeEffectId;
    return source.data.attackEffectId ?? BUILTIN_BRIDGE_EFFECTS[0].id;
  }

  private resolveReceiveEffect(source: CardEntity | null, target: CardEntity): string {
    if (this.activeTargetEffectId !== 'auto') return this.activeTargetEffectId;
    // Attacking another card uses attacker's on-hit effect (or target's defensive reaction if self-cast)
    if (source && source !== target) {
      return source.data.onHitEffectId ?? BUILTIN_TARGET_EFFECTS[0].id;
    }
    return target.data.statusEffectId ?? BUILTIN_TARGET_EFFECTS[0].id;
  }

  private bindPointerEvents(canvas: HTMLCanvasElement): void {
    const updateNdc = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickCard = (): CardEntity | null => {
      this.raycaster.setFromCamera(this.pointerNdc, this.engine.camera);
      const meshes = this.cards.map((c) => c.hitMesh);
      const hits = this.raycaster.intersectObjects(meshes, false);
      if (hits.length === 0) return null;
      const cardId = hits[0].object.userData.cardId as string;
      return this.cards.find((c) => c.data.id === cardId) ?? null;
    };

    canvas.addEventListener('pointermove', (e) => {
      updateNdc(e);
      this.engine.setParallaxTarget(this.pointerNdc.x, this.pointerNdc.y);
      if (e.pointerType === 'touch') return;
      const hit = pickCard();
      if (this.hoveredCard !== hit) {
        this.hoveredCard?.setHovered(false);
        this.hoveredCard = hit;
        this.hoveredCard?.setHovered(true);
      }
    });

    canvas.addEventListener('pointerdown', (e) => {
      updateNdc(e);
      const hit = pickCard();
      if (!hit) {
        this.selectCard(null);
        this.ui.setHint('Tap a card to act, then tap a target card');
        return;
      }

      if (!this.selectedCard) {
        this.selectCard(hit);
        this.ui.setHint(`Actor: ${hit.data.name} — tap any target card to cast`);
      } else if (this.selectedCard === hit) {
        const statusId = this.resolveReceiveEffect(null, hit);
        this.executeTargetStatus(statusId, hit);
        this.selectCard(null);
      } else {
        const actor = this.selectedCard;
        const attackId = this.resolveBridgeEffect(actor);
        const receiveId = this.resolveReceiveEffect(actor, hit);
        this.executeBridgeAttack(attackId, receiveId, actor, hit);
        this.selectCard(null);
      }
    });
  }

  private selectCard(card: CardEntity | null): void {
    if (this.selectedCard) this.selectedCard.setSelected(false);
    this.selectedCard = card;
    if (this.selectedCard) this.selectedCard.setSelected(true);
  }

  private executeBridgeAttack(attackId: string, receiveId: string, actor: CardEntity, target: CardEntity): void {
    this.lastAction = () => {
      this.vfx.playBridgeAttack(attackId, receiveId, actor, target);
      this.ui.setHint(`${actor.data.name} (${attackId}) → ${target.data.name}`);
    };
    this.lastAction();
  }

  private executeTargetStatus(statusId: string, target: CardEntity): void {
    this.lastAction = () => {
      this.vfx.playTargetEffect(statusId, target);
      this.ui.setHint(`${target.data.name}: ${statusId}`);
    };
    this.lastAction();
  }

  private replayLastAction(): void {
    if (!this.lastAction) {
      this.runAutoDemoCast();
      return;
    }
    this.vfx.clearAll();
    this.arena.clearGroundScars();
    this.cards.forEach((c) => c.resetState());
    this.engine.resetSimClock();
    this.lastAction();
  }

  private runAutoDemoCast(): void {
    if (this.cards.length === 0) return;
    if (this.cards.length === 1) {
      this.executeTargetStatus(this.resolveReceiveEffect(null, this.cards[0]), this.cards[0]);
      return;
    }

    const source = this.selectedCard ?? this.cards[Math.floor(Math.random() * Math.min(3, this.cards.length))];
    const candidates = this.cards.filter((c) => c !== source && !c.status.dead);
    const target =
      candidates.find((c) => c.data.team !== source.data.team) ??
      candidates[0] ??
      this.cards.find((c) => c !== source)!;

    const attackId = this.resolveBridgeEffect(source);
    const receiveId = this.resolveReceiveEffect(source, target);
    this.executeBridgeAttack(attackId, receiveId, source, target);
    this.selectCard(null);
  }

  private applyTargetStatusToCard(): void {
    if (this.cards.length === 0) return;
    const target =
      this.selectedCard ??
      this.cards.find((c) => c.data.team === 'enemy') ??
      this.cards[0];
    const statusId = this.resolveReceiveEffect(null, target);
    this.executeTargetStatus(statusId, target);
  }

  private resetAllCards(): void {
    this.vfx.clearAll();
    this.arena.clearGroundScars();
    this.cards.forEach((c) => c.resetState());
    this.selectCard(null);
    this.ui.setHint('All cards & effects reset');
  }

  private update(dt: number, elapsed: number): void {
    this.arena.update(dt, elapsed);
    for (const card of this.cards) {
      card.update(dt, elapsed);
    }
    this.vfx.update(dt, elapsed);
    this.postProcess.update(dt, elapsed);

    this.statsTimer += dt;
    if (this.statsTimer >= 0.4) {
      this.statsTimer = 0;
      this.ui.updateStats(this.engine.getStats());
    }
  }
}

new CardVFXTestbedApp();
