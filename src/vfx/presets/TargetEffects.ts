import * as THREE from 'three';
import { EffectStateMachine, syncShaderToState } from '../core/EffectState';
import { createRadialShockwaveField, createVortexField } from '../core/PhysicsField';
import { SurfaceField } from '../core/SurfaceField';
import { DynamicMeshBuilder } from '../DynamicMeshBuilder';
import {
  createAuraCylinderMaterial,
  createDecorativeVeilMaterial,
  createShieldMaterial,
  createSigilRingMaterial,
} from '../ShaderLibrary';
import { TargetEffectDef } from '../VFXManager';

/**
 * Built-in generic Target / Status Effects.
 * Demonstrates hit impact, Doomed curse aura, Kill / Soul Dissolve, Shield dome, and Radiant Heal.
 */
export const BUILTIN_TARGET_EFFECTS: TargetEffectDef[] = [
  {
    id: 'impact-burst',
    name: 'Hit Impact Shockwave',
    description: '2-layer target surface impact (card-face shock ripple + async elemental aura veil) + ground crack, sparks & smoke',
    accentColor: '#38bdf8',
    play: (ctx, target, impact) => {
      const center = target.getCenterWorldPos();
      const base = target.getBaseWorldPos();

      // Match impact palette to incoming element so every attack leaves a cohesive 2-layer surface reaction
      const palettes: Record<string, { a: number; b: number; smoke: number }> = {
        arcane: { a: 0xe0f2fe, b: 0x0284c7, smoke: 0x475569 },
        solar: { a: 0xfef08a, b: 0xea580c, smoke: 0x57534e },
        storm: { a: 0xe0f2fe, b: 0x06b6d4, smoke: 0x475569 },
        void: { a: 0xf0abfc, b: 0x6b21a8, smoke: 0x3b2f4a },
        crimson: { a: 0xfecdd3, b: 0xe11d48, smoke: 0x4a3b40 },
      };
      const pal = palettes[impact?.element ?? 'arcane'] ?? palettes.arcane;

      target.triggerHit(1.0, 0.38);
      ctx.audio.playImpact(impact?.element ?? 'arcane', center, impact?.power ?? 1.0);
      ctx.arena.addGroundScar(base, 'crack', 1.95, 6.5);

      // Airy wispy gray-black impact smoke rising from the floor crack & card impact
      for (let s = 0; s < 4; s++) {
        ctx.smoke.emit({
          position: new THREE.Vector3(
            center.x + (Math.random() - 0.5) * 1.15,
            0.4 + Math.random() * 1.1,
            center.z + (Math.random() - 0.5) * 0.65
          ),
          color: s % 2 === 0 ? pal.smoke : 0x1e1c22,
          sizeStart: 0.62,
          sizeEnd: 2.1,
          opacity: 0.32,
          life: 1.55 + Math.random() * 0.45,
          buoyancy: 0.68,
        });
      }

      // Surface Layer 1: Card-face directional shock-ripple ring aligned right onto the target card surface
      const faceRingGeo = DynamicMeshBuilder.createGroundDisc(1.85);
      faceRingGeo.rotateX(Math.PI / 2); // stand upright facing the card face
      const faceRingMat = createSigilRingMaterial(pal.a, pal.b, true);
      const faceRingMesh = new THREE.Mesh(faceRingGeo, faceRingMat);
      faceRingMesh.position.copy(center).add(new THREE.Vector3(0, 0.05, 0.22));
      faceRingMesh.rotation.x = -0.28;

      // Surface Layer 2: Async wrapping elemental impact aura cylinder around the target card (~50% lag)
      const wrapGeo = DynamicMeshBuilder.createAuraCylinder(1.02, 2.35, 28);
      const wrapMat = createAuraCylinderMaterial(pal.a, pal.b);
      const wrapMesh = new THREE.Mesh(wrapGeo, wrapMat);
      wrapMesh.position.copy(center);

      // Surface Layer 2 (Smoke): Async NormalBlending smoky-gray veil billowing upward off the card
      const veilGeo = DynamicMeshBuilder.createAuraCylinder(1.28, 2.85, 28);
      const veilMat = createDecorativeVeilMaterial({
        colorA: pal.smoke,
        colorB: 0x141218,
        scrollSpeed: 1.3,
        detailScale: 5.2,
        cylindrical: true,
        blending: THREE.NormalBlending,
      });
      const veilMesh = new THREE.Mesh(veilGeo, veilMat);
      veilMesh.position.copy(center);

      // Ground shockwave ring at base
      const discGeo = DynamicMeshBuilder.createGroundDisc(2.35);
      const discMat = createSigilRingMaterial(pal.a, pal.b, true);
      const discMesh = new THREE.Mesh(discGeo, discMat);
      discMesh.position.copy(base);

      ctx.scene.add(faceRingMesh, wrapMesh, veilMesh, discMesh);

      ctx.particles.emitBurst({ origin: center, count: 44, colorA: pal.a, colorB: pal.b, speed: 5.6, size: 0.24, life: 0.68, gravity: -2.5 });
      ctx.particles.emitRing({ origin: base, count: 30, colorA: pal.a, colorB: pal.b, speed: 5.0, size: 0.22, life: 0.58 });

      const fsm = new EffectStateMachine(
        { anticipation: 0.01, action: 0.22, sustain: 0.14, conclusion: 0.58 },
        2.6
      );

      ctx.spawn({
        id: `impact-${Date.now()}`,
        update: (dt, elapsed) => {
          const state = fsm.step(dt);
          const liveCenter = target.getCenterWorldPos();

          faceRingMesh.position.copy(liveCenter).add(new THREE.Vector3(0, 0.05, 0.24));
          wrapMesh.position.copy(liveCenter);
          wrapMesh.rotation.y = elapsed * 1.4;
          veilMesh.position.copy(liveCenter);
          veilMesh.rotation.y = -elapsed * 0.7;

          syncShaderToState(faceRingMat, state, elapsed);
          syncShaderToState(wrapMat, state, elapsed);
          syncShaderToState(veilMat, state, elapsed);
          syncShaderToState(discMat, state, elapsed);

          const pFast = Math.min(1, state.elapsed / 0.52);
          faceRingMat.uniforms.uProgress.value = pFast;
          faceRingMat.uniforms.uOpacity.value = (1 - pFast) * 1.15;
          wrapMat.uniforms.uOpacity.value = state.energy * 0.92;
          veilMat.uniforms.uOpacity.value = state.secondaryLag * 0.58;
          discMat.uniforms.uProgress.value = Math.min(1, state.elapsed / 0.68);
          discMat.uniforms.uOpacity.value = state.energy * 0.95;

          return !state.isDone;
        },
        dispose: () => {
          ctx.scene.remove(faceRingMesh, wrapMesh, veilMesh, discMesh);
          faceRingGeo.dispose();
          faceRingMat.dispose();
          wrapGeo.dispose();
          wrapMat.dispose();
          veilGeo.dispose();
          veilMat.dispose();
          discGeo.dispose();
          discMat.dispose();
        },
      });
    },
  },

  {
    id: 'doomed-curse',
    name: 'Doomed Curse Aura',
    description: 'Applies dark corrupted shader to card + persistent rising cursed cylinder & sigil',
    accentColor: '#a855f7',
    play: (ctx, target) => {
      // State machine: anticipation (omen sigil) → action (curse surge) → sustain (active aura) → conclusion (dissipate)
      const fsm = new EffectStateMachine(
        { anticipation: 0.25, action: 0.45, sustain: 6.2, conclusion: 1.1 },
        2.6
      );

      target.surfaceField.populate(SurfaceField.borderCreepPattern, Math.random() * 100);
      target.setDoomed(true);

      const vortexId = `vortex-${target.data.id}-${Date.now()}`;
      ctx.particles.addForceField(
        createVortexField(vortexId, target.getCenterWorldPos(), {
          pullStrength: 3.5,
          swirlStrength: 9.0,
          radius: 3.2,
          duration: 8.0,
        })
      );

      // Layer A: Main body aura cylinder
      const auraGeo = DynamicMeshBuilder.createAuraCylinder(1.05, 2.5, 32);
      const auraMat = createAuraCylinderMaterial(0xf0abfc, 0x6b21a8);
      const auraMesh = new THREE.Mesh(auraGeo, auraMat);

      // Layer B: ~50% opacity async decorative fine-smoke veil (trails via uSecondaryLag)
      const veilGeo = DynamicMeshBuilder.createAuraCylinder(1.42, 3.1, 32);
      const veilMat = createDecorativeVeilMaterial({
        colorA: 0xd8b4fe,
        colorB: 0x3b0764,
        scrollSpeed: 0.95,
        detailScale: 5.5,
        cylindrical: true,
      });
      const veilMesh = new THREE.Mesh(veilGeo, veilMat);

      const sigilGeo = DynamicMeshBuilder.createGroundDisc(1.55);
      const sigilMat = createSigilRingMaterial(0xd946ef, 0x4c1d95, false);
      const sigilMesh = new THREE.Mesh(sigilGeo, sigilMat);

      ctx.scene.add(auraMesh, veilMesh, sigilMesh);

      let emitTimer = 0;

      ctx.spawn({
        id: `doomed-${target.data.id}-${Date.now()}`,
        tag: `status-${target.data.id}`,
        update: (dt, elapsed) => {
          const state = fsm.step(dt);
          emitTimer += dt;

          if (state.enteredPhase === 'action') {
            target.triggerHit(0.75, 0.28);
            ctx.audio.playDoom(target.getCenterWorldPos());
            ctx.postProcess.triggerWorldShockwave(target.getCenterWorldPos(), ctx.camera, 0.9, 0.7);
          }

          const center = target.getCenterWorldPos();
          const base = target.getBaseWorldPos();
          auraMesh.position.copy(center);
          auraMesh.rotation.y = elapsed * 0.65;
          veilMesh.position.copy(center);
          veilMesh.rotation.y = -elapsed * 0.28; // async counter-rotation
          sigilMesh.position.copy(base);

          syncShaderToState(auraMat, state, elapsed);
          syncShaderToState(veilMat, state, elapsed);
          syncShaderToState(sigilMat, state, elapsed);

          auraMat.uniforms.uOpacity.value = state.energy * 0.85;
          sigilMat.uniforms.uOpacity.value = Math.max(state.charge, state.secondaryLag) * 0.85;

          // Layer C: Surface-synced cursed wisps driven by state
          if (emitTimer > 0.1 && state.phase !== 'conclusion') {
            emitTimer = 0;
            ctx.particles.emitFromCardFrontier({
              card: target,
              threshold: Math.max(0.15, target.getDoomProgress() * 0.65),
              bandWidth: 0.25,
              count: 4,
              colorA: 0xf0abfc,
              colorB: 0x581c87,
              normalSpeed: 0.45,
              upwardBuoyancy: 1.4,
              size: 0.24,
              life: 1.0,
              gravity: 0.35,
            });
          }

          if (state.isDone || !target.status.doomed) {
            target.setDoomed(false);
            return false;
          }
          return true;
        },
        dispose: () => {
          ctx.particles.removeForceField(vortexId);
          ctx.scene.remove(auraMesh, veilMesh, sigilMesh);
          auraGeo.dispose();
          auraMat.dispose();
          veilGeo.dispose();
          veilMat.dispose();
          sigilGeo.dispose();
          sigilMat.dispose();
        },
      });
    },
  },

  {
    id: 'soul-kill',
    name: 'Soul Kill / Burn Dissolve',
    description: 'Dissolves card with glowing ember edge, pillar burst & shockwave (auto-respawns in 3s)',
    accentColor: '#f97316',
    play: (ctx, target, impact) => {
      const center = target.getCenterWorldPos();
      const base = target.getBaseWorldPos();

      // State machine: anticipation (ignition flash) → action (burn dissolve) → conclusion (smoke/ash linger & respawn)
      const fsm = new EffectStateMachine(
        { anticipation: 0.14, action: 1.45, sustain: 0.35, conclusion: 1.2 },
        2.4
      );

      // Start burning from the EXACT attack impact UV on the card (or organic pattern if cast standalone)
      if (impact) {
        const hitUv = target.worldPosToUv(impact.hitPointWorld);
        target.surfaceField.populate(SurfaceField.radialFromPoint(hitUv.x, hitUv.y), Math.random() * 100);
      } else {
        target.surfaceField.populate(SurfaceField.organicBurnPattern, Math.random() * 100);
      }

      // Layer A: Subtle inner fire aura (lets the burning card frontier stay the hero!)
      const pillarGeo = DynamicMeshBuilder.createAuraCylinder(1.05, 3.2, 32);
      const pillarMat = createAuraCylinderMaterial(0xf97316, 0x7f1d1d);
      const pillarMesh = new THREE.Mesh(pillarGeo, pillarMat);
      pillarMesh.position.set(base.x, 1.7, base.z);

      // Layer B: Dark NormalBlending charcoal smoke veil (adds atmospheric contrast, never muddy beige)
      const smokeGeo = DynamicMeshBuilder.createAuraCylinder(1.45, 3.8, 32);
      const smokeMat = createDecorativeVeilMaterial({
        colorA: 0x3b1f16,
        colorB: 0x0c0a0e,
        scrollSpeed: 0.75,
        detailScale: 4.5,
        cylindrical: true,
        blending: THREE.NormalBlending,
      });
      const smokeMesh = new THREE.Mesh(smokeGeo, smokeMat);
      smokeMesh.position.set(base.x, 2.0, base.z);

      const ringGeo = DynamicMeshBuilder.createGroundDisc(2.8);
      const ringMat = createSigilRingMaterial(0xfb923c, 0xdc2626, true);
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.copy(base);

      ctx.scene.add(pillarMesh, smokeMesh, ringMesh);

      const light = ctx.acquireLight();
      if (light) {
        light.color.set(0xf97316);
        light.position.copy(center);
      }

      ctx.spawn({
        id: `kill-${target.data.id}-${Date.now()}`,
        tag: `kill-${target.data.id}`,
        update: (dt, elapsed) => {
          const state = fsm.step(dt);

          if (state.enteredPhase === 'anticipation') {
            target.triggerHit(0.95, 0.25);
          } else if (state.enteredPhase === 'action') {
            target.triggerKill(0xff5a1f);
            ctx.audio.playBurn(center);
            ctx.arena.addGroundScar(base, 'burn-hole', 1.85, 7.5);
            ctx.particles.addForceField(
              createRadialShockwaveField(`kill-shock-${Date.now()}`, center, { strength: 16, speed: 6, duration: 0.6 })
            );
            ctx.postProcess.triggerWorldShockwave(center, ctx.camera, 1.4, 0.8);
            ctx.engine.addScreenShake(0.6);
            ctx.particles.emitRing({ origin: base, count: 36, colorA: 0xfb923c, colorB: 0x991b1b, speed: 5.0, size: 0.26, life: 0.85 });
          }

          syncShaderToState(pillarMat, state, elapsed);
          syncShaderToState(smokeMat, state, elapsed);
          syncShaderToState(ringMat, state, elapsed);

          pillarMat.uniforms.uOpacity.value = state.energy * 0.8;
          const expand = 1.0 + state.totalProgress * 0.45;
          pillarMesh.scale.set(expand, 1.0 + state.totalProgress * 0.25, expand);
          smokeMesh.rotation.y = -elapsed * 0.25;

          ringMat.uniforms.uProgress.value = state.phase === 'anticipation' ? 0 : Math.min(1, state.elapsed / 0.95);

          if (light) {
            light.intensity = state.energy * 12.0;
          }

          // Layer C: Physically aligned burn frontier embers + billowing dark smoke
          const dissolve = target.getDissolveProgress();
          if (dissolve > 0.02 && dissolve < 0.98) {
            ctx.particles.emitFromCardFrontier({
              card: target,
              threshold: dissolve,
              bandWidth: 0.14,
              count: 8,
              colorA: 0xfef08a,
              colorB: 0xdc2626,
              normalSpeed: 0.95,
              upwardBuoyancy: 2.2,
              size: 0.24,
              life: 0.95,
              gravity: 0.55,
            });
            if (Math.random() < 0.42) {
              ctx.smoke.emitFromCardFrontier(target, dissolve, 0.22, 1, 0x45414a);
            }
          } else if (state.phase === 'conclusion' && Math.random() < 0.32) {
            // Wispy lingering charcoal smoke rising from the scorched ground hole
            ctx.smoke.emit({
              position: new THREE.Vector3(
                base.x + (Math.random() - 0.5) * 1.15,
                0.35,
                base.z + (Math.random() - 0.5) * 1.15
              ),
              color: Math.random() < 0.5 ? 0x1e1c22 : 0x45414a,
              sizeStart: 0.65,
              sizeEnd: 2.25,
              opacity: 0.28,
              life: 1.9,
              buoyancy: 0.82,
            });
          }

          if (state.isDone) {
            target.resetState();
            return false;
          }
          return true;
        },
        dispose: () => {
          ctx.scene.remove(pillarMesh, smokeMesh, ringMesh);
          pillarGeo.dispose();
          pillarMat.dispose();
          smokeGeo.dispose();
          smokeMat.dispose();
          ringGeo.dispose();
          ringMat.dispose();
          ctx.releaseLight(light);
        },
      });
    },
  },

  {
    id: 'arcane-shield',
    name: 'Arcane Hex Shield',
    description: 'Reactive sphere shield: grows from contact point, sends shockwave across dome, blocks incoming attacks',
    accentColor: '#22d3ee',
    play: (ctx, target) => {
      target.status.shielded = true;
      const domeGeo = DynamicMeshBuilder.createShieldDome(1.42);
      const domeMat = createShieldMaterial(0x67e8f9, 0x0284c7);
      domeMat.uniforms.uGrowth.value = 0.0;
      const domeMesh = new THREE.Mesh(domeGeo, domeMat);
      ctx.scene.add(domeMesh);
      ctx.audio.playShield(target.getCenterWorldPos(), false);

      ctx.particles.emitRing({ origin: target.getCenterWorldPos(), count: 28, colorA: 0x67e8f9, colorB: 0x0284c7, speed: 3.6, size: 0.2, life: 0.55 });

      const interceptorId = `shield-int-${target.data.id}-${Date.now()}`;
      let rippleAge = -1;
      let growthProgress = 0;

      // Register effect-to-effect interceptor: shield reacts from exact 3D hit point & reflects attack!
      target.registerInterceptor(interceptorId, (impact) => {
        const localHit = impact.hitPointWorld.clone().sub(domeMesh.position).normalize();
        impact.outcome = 'reflected';
        ctx.audio.playShield(impact.hitPointWorld, true);
        // Compute true 3D reflection direction off the shield sphere normal
        impact.reflectDir = impact.incomingDir.clone().reflect(localHit).normalize();
        domeMat.uniforms.uHitOrigin.value.copy(localHit);
        rippleAge = 0;
        growthProgress = Math.min(growthProgress, 0.3);
      });

      let age = 0;
      const duration = 9.0;

      ctx.spawn({
        id: `shield-${target.data.id}-${Date.now()}`,
        tag: `status-${target.data.id}`,
        update: (dt, elapsed) => {
          age += dt;
          growthProgress = Math.min(1, growthProgress + dt * 2.8);
          domeMat.uniforms.uGrowth.value = growthProgress;

          if (rippleAge >= 0) {
            // Fast, crisp shockwave traveling across the sphere from exact impact center
            rippleAge += dt * 3.2;
            if (rippleAge >= 1) {
              rippleAge = -1;
              domeMat.uniforms.uHitRipple.value = 0;
            } else {
              domeMat.uniforms.uHitRipple.value = rippleAge;
            }
          }

          domeMesh.position.copy(target.getCenterWorldPos());
          const fadeOut = age > duration - 0.8 ? Math.max(0, (duration - age) / 0.8) : 1;
          domeMat.uniforms.uTime.value = elapsed;
          domeMat.uniforms.uOpacity.value = fadeOut;

          if (age >= duration || !target.status.shielded) {
            target.status.shielded = false;
            return false;
          }
          return true;
        },
        dispose: () => {
          target.unregisterInterceptor(interceptorId);
          ctx.scene.remove(domeMesh);
          domeGeo.dispose();
          domeMat.dispose();
        },
      });
    },
  },

  {
    id: 'radiant-heal',
    name: 'Radiant Mend / Buff',
    description: 'Emerald-gold rising aura cylinder & shimmering healing motes',
    accentColor: '#34d399',
    play: (ctx, target) => {
      target.resetState();
      const base = target.getBaseWorldPos();

      const auraGeo = DynamicMeshBuilder.createAuraCylinder(1.12, 2.7, 32);
      const auraMat = createAuraCylinderMaterial(0xa7f3d0, 0x059669);
      const auraMesh = new THREE.Mesh(auraGeo, auraMat);

      const sigilGeo = DynamicMeshBuilder.createGroundDisc(1.4);
      const sigilMat = createSigilRingMaterial(0x6ee7b7, 0x10b981, false);
      const sigilMesh = new THREE.Mesh(sigilGeo, sigilMat);
      sigilMesh.position.copy(base);

      ctx.scene.add(auraMesh, sigilMesh);
      ctx.audio.playHeal(target.getCenterWorldPos());
      ctx.particles.emitRisingMotes({ origin: base, radius: 1.15, count: 44, colorA: 0xfef08a, colorB: 0x10b981, speed: 2.6, size: 0.28 });

      let age = 0;
      const duration = 1.65;

      ctx.spawn({
        id: `heal-${target.data.id}-${Date.now()}`,
        update: (dt, elapsed) => {
          age += dt;
          const p = Math.min(1, age / duration);
          const fade = Math.sin(p * Math.PI);
          auraMesh.position.copy(target.getCenterWorldPos());
          auraMesh.rotation.y = -elapsed * 0.8;
          auraMat.uniforms.uTime.value = elapsed;
          auraMat.uniforms.uOpacity.value = fade * 1.15;
          sigilMat.uniforms.uTime.value = elapsed;
          sigilMat.uniforms.uOpacity.value = fade * 0.9;

          if (p < 0.7 && Math.random() < 0.4) {
            ctx.particles.emitRisingMotes({ origin: base, radius: 1.0, count: 2, colorA: 0xfef08a, colorB: 0x10b981, speed: 2.2, size: 0.2 });
          }
          return age < duration;
        },
        dispose: () => {
          ctx.scene.remove(auraMesh, sigilMesh);
          auraGeo.dispose();
          auraMat.dispose();
          sigilGeo.dispose();
          sigilMat.dispose();
        },
      });
    },
  },
];
