import * as THREE from 'three';
import { EffectStateMachine, syncShaderToState } from '../core/EffectState';
import { createRadialShockwaveField, createVortexField } from '../core/PhysicsField';
import { PhysicsTrailRibbon } from '../core/PhysicsTrailRibbon';
import { DynamicMeshBuilder } from '../DynamicMeshBuilder';
import {
  createCometTailMaterial,
  createDecorativeVeilMaterial,
  createEnergyBeamMaterial,
  createLightningMaterial,
  createSigilRingMaterial,
  createSlashMaterial,
  createSonicBoomMaterial,
} from '../ShaderLibrary';
import { BridgeEffectDef } from '../VFXManager';

/** Smooth Hermite ramp 0 -> 1 so no effect mesh ever pops in or disappears abruptly. */
function smoothIn(t: number, edge = 0.22): number {
  const x = Math.min(1, Math.max(0, t / edge));
  return x * x * (3 - 2 * x);
}

/**
 * Built-in generic Attack / Bridge Effects.
 * Every attack shares the same AAA multi-layer weight & smooth fade discipline:
 *   1. Anticipation (ground sigil + gathering particles + spatial charge audio)
 *   2. Substantial 3D Main Body (Mach cone / solar spear / 3-branch fractal bolt / void cone / double blade arc)
 *   3. Physical Secondary Motion (drifting PhysicsTrailRibbons / ionized veil / afterimage wake / wispy smoke)
 *   4. Smooth Fade-In & Fade-Out (never abrupt visibility pops) + Spatial Procedural Audio
 */
export const BUILTIN_BRIDGE_EFFECTS: BridgeEffectDef[] = [
  {
    id: 'arcane-beam',
    name: 'Arcane Comet (Sonic Boom)',
    description: 'Multi-strip physically drifting comet tails + 音爆 sonic-boom cone + reactive reflection',
    accentColor: '#38bdf8',
    play: (ctx, source, target, onImpact) => {
      const start = source.getCenterWorldPos();
      const end = target.getCenterWorldPos();
      const arcHeight = 2.1;
      const lateralBend = Math.abs(start.x - end.x) < 1.0 ? (start.x <= 0 ? 1.35 : -1.35) : 0;

      const fsm = new EffectStateMachine(
        { anticipation: 0.24, action: 0.42, sustain: 0.08, conclusion: 0.88 },
        3.2
      );

      // Layer 1 (Main Body): Sleek comet core strip
      const coreMat = createCometTailMaterial({
        colorA: 0xe0f2fe,
        colorB: 0x0284c7,
        speed: 3.6,
        intensity: 1.55,
        blending: THREE.AdditiveBlending,
      });
      const coreStrip = new PhysicsTrailRibbon(coreMat, {
        segments: 22,
        width: 0.38,
        headTaper: 0.2,
        tailExpand: 0.3,
        sampleInterval: 0.014,
        driftUp: 0.25,
        driftScatter: 0.4,
        turbulence: 1.1,
        drag: 1.8,
      });

      // Layer 2 (Decorative Secondary Strips, NormalBlending so never over-exposed)
      const tailMatA = createCometTailMaterial({
        colorA: 0x7dd3fc,
        colorB: 0x1e1b4b,
        speed: 1.8,
        intensity: 1.0,
        blending: THREE.NormalBlending,
      });
      const tailStripA = new PhysicsTrailRibbon(tailMatA, {
        segments: 26,
        width: 0.42,
        headTaper: 0.3,
        tailExpand: 2.15,
        sampleInterval: 0.018,
        driftUp: 1.25,
        driftScatter: 1.55,
        turbulence: 2.8,
        drag: 1.3,
      });

      const tailMatB = createCometTailMaterial({
        colorA: 0xa5b4fc,
        colorB: 0x0f172a,
        speed: 1.4,
        intensity: 0.9,
        blending: THREE.NormalBlending,
      });
      const tailStripB = new PhysicsTrailRibbon(tailMatB, {
        segments: 26,
        width: 0.36,
        headTaper: 0.25,
        tailExpand: 1.9,
        sampleInterval: 0.02,
        driftUp: 0.95,
        driftScatter: 1.85,
        turbulence: 3.2,
        drag: 1.2,
      });

      // Layer 3 (Sonic Boom / 音爆): Aerodynamic swept-back Mach spear cone
      const boomGeo = DynamicMeshBuilder.createSonicBoomCone(0.58, 2.25, 32);
      const boomVisualMat = createSonicBoomMaterial(0xe0f2fe, 0x0284c7);
      const boomVisualMesh = new THREE.Mesh(boomGeo, boomVisualMat);
      boomVisualMesh.visible = false;

      // Anticipation ground sigil at source
      const sigilGeo = DynamicMeshBuilder.createGroundDisc(1.25);
      const sigilMat = createSigilRingMaterial(0x7dd3fc, 0x4f46e5, false);
      const sigilMesh = new THREE.Mesh(sigilGeo, sigilMat);
      sigilMesh.position.copy(source.getBaseWorldPos());

      coreStrip.mesh.visible = false;
      tailStripA.mesh.visible = false;
      tailStripB.mesh.visible = false;

      ctx.scene.add(coreStrip.mesh, tailStripA.mesh, tailStripB.mesh, boomVisualMesh, sigilMesh);

      const light = ctx.acquireLight();
      if (light) light.color.set(0x38bdf8);

      const gatherId = `gather-${Date.now()}`;
      const headPos = new THREE.Vector3().copy(start);
      const lookAhead = new THREE.Vector3();
      const offsetPosA = new THREE.Vector3();
      const offsetPosB = new THREE.Vector3();
      let reflected = false;
      const reflectVel = new THREE.Vector3();

      ctx.spawn({
        id: `arcane-comet-${Date.now()}`,
        update: (dt, elapsed) => {
          const state = fsm.step(dt);
          source.setAnticipationCharge(state.charge, end);

          if (state.enteredPhase === 'anticipation') {
            ctx.audio.playCharge('arcane', start);
            ctx.particles.addForceField(
              createVortexField(gatherId, start, { pullStrength: 7.5, swirlStrength: 10.0, radius: 2.2, duration: 0.28 })
            );
            ctx.particles.emitRing({ origin: start, count: 16, colorA: 0xbae6fd, colorB: 0x4f46e5, speed: 2.0, size: 0.14, life: 0.42 });
          } else if (state.enteredPhase === 'action') {
            source.triggerAttackLunge(end);
            ctx.audio.playThrow('arcane', start, end, 0.42);
            ctx.audio.playSonicBoom(start);
            coreStrip.mesh.visible = true;
            tailStripA.mesh.visible = true;
            tailStripB.mesh.visible = true;
            boomVisualMesh.visible = true;
            ctx.particles.emitBurst({ origin: start, count: 18, colorA: 0xe0f2fe, colorB: 0x38bdf8, speed: 3.4, size: 0.16, life: 0.48, gravity: -0.3 });
          } else if (state.enteredPhase === 'sustain') {
            const incomingDir = new THREE.Vector3().subVectors(end, start).normalize();
            const impact = target.receiveImpact({
              source,
              target,
              hitPointWorld: end.clone().addScaledVector(incomingDir, -1.2),
              incomingDir,
              element: 'arcane',
              power: 1.0,
              outcome: 'hit',
            });

            if (impact.outcome === 'blocked' || impact.outcome === 'reflected') {
              reflected = true;
              const bounceDir = (impact.reflectDir ?? incomingDir.clone().negate()).clone().normalize();
              reflectVel.copy(bounceDir).multiplyScalar(11.5);
              reflectVel.y = Math.max(2.5, reflectVel.y + 2.5);
              ctx.particles.emitBurst({
                origin: impact.hitPointWorld,
                count: 26,
                colorA: 0xbae6fd,
                colorB: 0x0284c7,
                speed: 5.8,
                size: 0.14,
                life: 0.55,
                gravity: -1.4,
              });
              ctx.engine.addScreenShake(0.16);
              fsm.transitionTo('conclusion');
            } else {
              coreStrip.releaseHead();
              tailStripA.releaseHead();
              tailStripB.releaseHead();
              ctx.particles.addForceField(
                createRadialShockwaveField(`shock-${Date.now()}`, end, { strength: 20, speed: 7.5, duration: 0.55 })
              );
              ctx.engine.addScreenShake(0.24);
              onImpact?.(impact);
            }
          }

          syncShaderToState(coreMat, state, elapsed);
          syncShaderToState(tailMatA, state, elapsed);
          syncShaderToState(tailMatB, state, elapsed);
          syncShaderToState(boomVisualMat, state, elapsed);
          syncShaderToState(sigilMat, state, elapsed);

          if (state.phase === 'action') {
            DynamicMeshBuilder.sampleBridgeCurve(start, end, state.phaseProgress, arcHeight, lateralBend, headPos);
            DynamicMeshBuilder.sampleBridgeCurve(start, end, Math.min(1, state.phaseProgress + 0.04), arcHeight, lateralBend, lookAhead);
          } else if (reflected && state.phase === 'conclusion') {
            headPos.addScaledVector(reflectVel, dt);
            reflectVel.multiplyScalar(Math.max(0, 1 - dt * 2.2));
            lookAhead.copy(headPos).add(reflectVel);
          }

          if (state.phase !== 'anticipation') {
            const swirl = elapsed * 12.0;
            offsetPosA.set(headPos.x + Math.cos(swirl) * 0.16, headPos.y + Math.sin(swirl) * 0.16, headPos.z);
            offsetPosB.set(headPos.x - Math.cos(swirl) * 0.16, headPos.y - Math.sin(swirl) * 0.16, headPos.z);

            coreStrip.update(headPos, dt, elapsed);
            tailStripA.update(offsetPosA, dt, elapsed);
            tailStripB.update(offsetPosB, dt, elapsed);

            // Smoothly expand & dissolve Mach cone on conclusion (never pops invisible!)
            boomVisualMesh.position.copy(headPos);
            boomVisualMesh.lookAt(lookAhead);
            const coneExpand = state.phase === 'conclusion' ? 1.0 + state.phaseProgress * 0.65 : 1.0;
            boomVisualMesh.scale.setScalar(coneExpand);

            if (state.phase === 'action' || (reflected && state.phaseProgress < 0.45)) {
              ctx.particles.emit({
                position: headPos,
                velocity: new THREE.Vector3((Math.random() - 0.5) * 1.4, 0.3 + Math.random() * 0.9, (Math.random() - 0.5) * 1.4),
                colorStart: new THREE.Color(0xe0f2fe),
                colorEnd: new THREE.Color(0x38bdf8),
                size: 0.14,
                life: 0.55,
                gravity: -0.2,
                turbulenceWeight: 1.0,
              });
            }
          }

          const fadeInEnv = state.phase === 'action' ? smoothIn(state.phaseProgress, 0.18) : 1.0;
          const fadeOutEnv = state.phase === 'conclusion' ? Math.pow(1 - state.phaseProgress, 2.2) : 1.0;
          const bodyOpacity = fadeInEnv * fadeOutEnv;
          const coneFadeOut = state.phase === 'conclusion' ? Math.pow(1 - state.phaseProgress, 3.2) : 1.0;

          coreMat.uniforms.uOpacity.value = bodyOpacity * 0.9;
          tailMatA.uniforms.uOpacity.value = state.secondaryLag * 0.52;
          tailMatB.uniforms.uOpacity.value = state.secondaryLag * 0.44;
          boomVisualMat.uniforms.uOpacity.value = fadeInEnv * coneFadeOut * 0.72;
          sigilMat.uniforms.uOpacity.value = state.phase === 'anticipation' ? state.charge * 0.85 : state.secondaryLag * 0.45;

          if (light) {
            light.position.copy(state.phase === 'anticipation' ? start : headPos);
            light.intensity = state.energy * 6.5;
          }

          return !state.isDone;
        },
        dispose: () => {
          source.setAnticipationCharge(0);
          ctx.particles.removeForceField(gatherId);
          ctx.scene.remove(coreStrip.mesh, tailStripA.mesh, tailStripB.mesh, boomVisualMesh, sigilMesh);
          coreStrip.dispose();
          coreMat.dispose();
          tailStripA.dispose();
          tailMatA.dispose();
          tailStripB.dispose();
          tailMatB.dispose();
          boomGeo.dispose();
          boomVisualMat.dispose();
          sigilGeo.dispose();
          sigilMat.dispose();
          ctx.releaseLight(light);
        },
      });
    },
  },

  {
    id: 'solar-lance',
    name: 'Solar Flare Lance',
    description: 'Blazing aerodynamic solar spear cone + 3 physically drifting fire/smoke strips + smooth dissipation & burn impact',
    accentColor: '#fbbf24',
    play: (ctx, source, target, onImpact) => {
      const start = source.getCenterWorldPos();
      const end = target.getCenterWorldPos();
      const arcHeight = 2.05;
      const solarBend = Math.abs(start.x - end.x) < 1.0 ? (start.x <= 0 ? 1.3 : -1.3) : 0;

      const fsm = new EffectStateMachine(
        { anticipation: 0.22, action: 0.40, sustain: 0.08, conclusion: 0.88 },
        3.2
      );

      // Layer 1 (Main Body): Incandescent solar spear core strip
      const coreMat = createCometTailMaterial({
        colorA: 0xfef08a,
        colorB: 0xea580c,
        speed: 4.2,
        intensity: 1.65,
        blending: THREE.AdditiveBlending,
      });
      const coreStrip = new PhysicsTrailRibbon(coreMat, {
        segments: 22,
        width: 0.42,
        headTaper: 0.22,
        tailExpand: 0.35,
        sampleInterval: 0.014,
        driftUp: 0.35,
        driftScatter: 0.45,
        turbulence: 1.25,
        drag: 1.75,
      });

      // Layer 2 (Bespoke Solar Secondary Wings): Broad flaring phoenix flame-wing + buoyant rising thermal smoke-wing
      const flameMat = createCometTailMaterial({
        colorA: 0xfb923c,
        colorB: 0x7c2d12,
        speed: 2.4,
        intensity: 1.12,
        blending: THREE.NormalBlending,
      });
      const flameStrip = new PhysicsTrailRibbon(flameMat, {
        segments: 28,
        width: 0.56,
        headTaper: 0.25,
        tailExpand: 2.65,
        sampleInterval: 0.017,
        driftUp: 2.15,
        driftScatter: 1.85,
        turbulence: 2.4,
        drag: 1.15,
      });

      const smokeMat = createCometTailMaterial({
        colorA: 0x45414a,
        colorB: 0x100e14,
        speed: 1.6,
        intensity: 0.82,
        blending: THREE.NormalBlending,
      });
      const smokeStrip = new PhysicsTrailRibbon(smokeMat, {
        segments: 28,
        width: 0.5,
        headTaper: 0.24,
        tailExpand: 2.55,
        sampleInterval: 0.019,
        driftUp: 2.35,
        driftScatter: 1.95,
        turbulence: 2.8,
        drag: 1.1,
      });

      // Layer 3 (3D Volume Head): Broad blazing Solar Flare Spear Cone
      const spearGeo = DynamicMeshBuilder.createSonicBoomCone(0.68, 2.15, 32);
      const spearMat = createSonicBoomMaterial(0xfef08a, 0xea580c);
      const spearMesh = new THREE.Mesh(spearGeo, spearMat);
      spearMesh.visible = false;

      // Anticipation solar sigil at caster
      const sigilGeo = DynamicMeshBuilder.createGroundDisc(1.3);
      const sigilMat = createSigilRingMaterial(0xfef08a, 0xea580c, false);
      const sigilMesh = new THREE.Mesh(sigilGeo, sigilMat);
      sigilMesh.position.copy(source.getBaseWorldPos());

      coreStrip.mesh.visible = false;
      flameStrip.mesh.visible = false;
      smokeStrip.mesh.visible = false;

      ctx.scene.add(coreStrip.mesh, flameStrip.mesh, smokeStrip.mesh, spearMesh, sigilMesh);

      const light = ctx.acquireLight();
      if (light) light.color.set(0xf59e0b);
      const headPos = new THREE.Vector3().copy(start);
      const lookAhead = new THREE.Vector3();
      const offA = new THREE.Vector3();
      const offB = new THREE.Vector3();
      const gatherId = `solar-gather-${Date.now()}`;

      ctx.spawn({
        id: `solar-lance-${Date.now()}`,
        update: (dt, elapsed) => {
          const state = fsm.step(dt);
          source.setAnticipationCharge(state.charge, end);

          if (state.enteredPhase === 'anticipation') {
            ctx.audio.playCharge('solar', start);
            ctx.particles.addForceField(
              createVortexField(gatherId, start, { pullStrength: 7.5, swirlStrength: 10.0, radius: 2.2, duration: 0.26 })
            );
            ctx.particles.emitRing({ origin: start, count: 18, colorA: 0xfef08a, colorB: 0xea580c, speed: 2.1, size: 0.16, life: 0.4 });
          } else if (state.enteredPhase === 'action') {
            source.triggerAttackLunge(end);
            ctx.audio.playThrow('solar', start, end, 0.4);
            ctx.audio.playSolarLance(start);
            coreStrip.mesh.visible = true;
            flameStrip.mesh.visible = true;
            smokeStrip.mesh.visible = true;
            spearMesh.visible = true;
            ctx.particles.emitBurst({ origin: start, count: 24, colorA: 0xfef08a, colorB: 0xea580c, speed: 3.8, size: 0.19, life: 0.48, gravity: -0.8 });
          } else if (state.enteredPhase === 'sustain') {
            const incomingDir = new THREE.Vector3().subVectors(end, start).normalize();
            const impact = target.receiveImpact({
              source,
              target,
              hitPointWorld: end.clone().addScaledVector(incomingDir, -1.15),
              incomingDir,
              element: 'solar',
              power: 1.15,
              outcome: 'hit',
            });

            coreStrip.releaseHead();
            flameStrip.releaseHead();
            smokeStrip.releaseHead();

            for (let s = 0; s < 4; s++) {
              ctx.smoke.emit({
                position: new THREE.Vector3(
                  end.x + (Math.random() - 0.5) * 1.1,
                  end.y + (Math.random() - 0.5) * 0.7,
                  end.z + (Math.random() - 0.5) * 0.5
                ),
                color: s % 2 === 0 ? 0x45414a : 0x1e1c22,
                sizeStart: 0.62,
                sizeEnd: 2.1,
                opacity: 0.30,
                life: 1.7 + Math.random() * 0.4,
                buoyancy: 0.8,
              });
            }
            ctx.engine.triggerHitstop(0.05);
            ctx.postProcess.triggerWorldShockwave(impact.hitPointWorld, ctx.camera, 0.9, 0.52);
            ctx.engine.addScreenShake(impact.outcome === 'hit' ? 0.38 : 0.22);

            if (impact.outcome === 'hit') {
              onImpact?.(impact);
            } else {
              ctx.particles.emitBurst({ origin: impact.hitPointWorld, count: 30, colorA: 0xfef08a, colorB: 0xf97316, speed: 5.8, size: 0.18, life: 0.55, gravity: -1.4 });
              fsm.transitionTo('conclusion');
            }
          }

          syncShaderToState(coreMat, state, elapsed);
          syncShaderToState(flameMat, state, elapsed);
          syncShaderToState(smokeMat, state, elapsed);
          syncShaderToState(spearMat, state, elapsed);
          syncShaderToState(sigilMat, state, elapsed);

          if (state.phase === 'action') {
            DynamicMeshBuilder.sampleBridgeCurve(start, end, state.phaseProgress, arcHeight, solarBend, headPos);
            DynamicMeshBuilder.sampleBridgeCurve(start, end, Math.min(1, state.phaseProgress + 0.04), arcHeight, solarBend, lookAhead);
          }

          if (state.phase !== 'anticipation') {
            // Swept-back phoenix flame-wings that flare wide mid-flight and lift thermally
            const wingFlare = state.phase === 'action' ? Math.sin(state.phaseProgress * Math.PI) : 0.35;
            const wingSpan = 0.2 + wingFlare * 0.48;
            const flutter = Math.sin(elapsed * 9.0) * 0.08;
            offA.set(headPos.x + wingSpan, headPos.y + 0.14 + flutter, headPos.z);
            offB.set(headPos.x - wingSpan, headPos.y + 0.2 - flutter, headPos.z);
            coreStrip.update(headPos, dt, elapsed);
            flameStrip.update(offA, dt, elapsed);
            smokeStrip.update(offB, dt, elapsed);

            spearMesh.position.copy(headPos);
            spearMesh.lookAt(lookAhead);
            const coneExpand = state.phase === 'conclusion' ? 1.0 + state.phaseProgress * 0.65 : 1.0;
            spearMesh.scale.setScalar(coneExpand);

            if (state.phase === 'action') {
              ctx.particles.emit({
                position: headPos,
                velocity: new THREE.Vector3((Math.random() - 0.5) * 1.6, 0.6 + Math.random() * 1.1, (Math.random() - 0.5) * 1.6),
                colorStart: new THREE.Color(0xfef08a),
                colorEnd: new THREE.Color(0xdc2626),
                size: 0.17,
                life: 0.55,
                gravity: -0.9,
                turbulenceWeight: 1.0,
              });
              if (Math.random() < 0.28) {
                ctx.smoke.emit({
                  position: headPos,
                  color: 0x3b3840,
                  sizeStart: 0.45,
                  sizeEnd: 1.6,
                  opacity: 0.24,
                  life: 1.25,
                  buoyancy: 0.85,
                });
              }
            }
          }

          const fadeInEnv = state.phase === 'action' ? smoothIn(state.phaseProgress, 0.18) : 1.0;
          const fadeOutEnv = state.phase === 'conclusion' ? Math.pow(1 - state.phaseProgress, 2.2) : 1.0;
          const coneFadeOut = state.phase === 'conclusion' ? Math.pow(1 - state.phaseProgress, 3.2) : 1.0;

          coreMat.uniforms.uOpacity.value = fadeInEnv * fadeOutEnv * 0.94;
          flameMat.uniforms.uOpacity.value = state.secondaryLag * 0.56;
          smokeMat.uniforms.uOpacity.value = state.secondaryLag * 0.42;
          spearMat.uniforms.uOpacity.value = fadeInEnv * coneFadeOut * 0.80;
          sigilMat.uniforms.uOpacity.value = state.phase === 'anticipation' ? state.charge * 0.9 : state.secondaryLag * 0.45;

          if (light) {
            light.position.copy(state.phase === 'anticipation' ? start : headPos);
            light.intensity = state.energy * 8.5;
          }

          return !state.isDone;
        },
        dispose: () => {
          source.setAnticipationCharge(0);
          ctx.particles.removeForceField(gatherId);
          ctx.scene.remove(coreStrip.mesh, flameStrip.mesh, smokeStrip.mesh, spearMesh, sigilMesh);
          coreStrip.dispose();
          coreMat.dispose();
          flameStrip.dispose();
          flameMat.dispose();
          smokeStrip.dispose();
          smokeMat.dispose();
          spearGeo.dispose();
          spearMat.dispose();
          sigilGeo.dispose();
          sigilMat.dispose();
          ctx.releaseLight(light);
        },
      });
    },
  },

  {
    id: 'chain-lightning',
    name: 'Storm Chain Lightning',
    description: 'Anticipation sigil → 3-branch fractal BAMMM bolt + plasma impact cone + ozone smoke & crackling dissolve',
    accentColor: '#22d3ee',
    play: (ctx, source, target, onImpact) => {
      const start = source.getCenterWorldPos();
      const end = target.getCenterWorldPos();

      const fsm = new EffectStateMachine(
        { anticipation: 0.2, action: 0.09, sustain: 0.22, conclusion: 0.58 },
        3.0
      );

      // Layer 1 (Main Body): High-impact 3-branch recursive midpoint-subdivision fractal lightning
      const seed = Math.random() * 100;
      const boltGeo = DynamicMeshBuilder.createLightningRibbon(start, end, {
        width: 0.44,
        jitter: 0.65,
        arcHeight: 0.35,
        seed,
      });
      const branchEndA = end.clone().add(new THREE.Vector3(0.95, 0.55, 0.35));
      const branchGeoA = DynamicMeshBuilder.createLightningRibbon(
        start.clone().lerp(end, 0.32),
        branchEndA,
        { width: 0.2, jitter: 0.48, arcHeight: 0.42, seed: seed + 19.7 }
      );
      const branchEndB = end.clone().add(new THREE.Vector3(-0.95, 0.25, -0.25));
      const branchGeoB = DynamicMeshBuilder.createLightningRibbon(
        start.clone().lerp(end, 0.52),
        branchEndB,
        { width: 0.18, jitter: 0.42, arcHeight: 0.25, seed: seed + 47.3 }
      );
      const boltMat = createLightningMaterial(0xe0f2fe, 0x0284c7);
      boltMat.uniforms.uVertexDisplaceFreq.value = 1.65;
      boltMat.uniforms.uVertexDisplaceSpeed.value = 1.4;
      const boltMesh = new THREE.Mesh(boltGeo, boltMat);
      const branchMeshA = new THREE.Mesh(branchGeoA, boltMat);
      const branchMeshB = new THREE.Mesh(branchGeoB, boltMat);
      boltMesh.visible = false;
      branchMeshA.visible = false;
      branchMeshB.visible = false;

      // Layer 2 (Volume + Secondary Motion): Electric plasma impact cone + ionized mist ribbon
      const strikeConeGeo = DynamicMeshBuilder.createSonicBoomCone(0.54, 1.85, 28);
      const strikeConeMat = createSonicBoomMaterial(0xe0f2fe, 0x06b6d4);
      const strikeConeMesh = new THREE.Mesh(strikeConeGeo, strikeConeMat);
      strikeConeMesh.position.copy(end);
      strikeConeMesh.lookAt(start);
      strikeConeMesh.visible = false;

      const ionGeo = DynamicMeshBuilder.createBridgeRibbon(start, end, {
        segments: 28,
        width: 1.05,
        arcHeight: 0.35,
        crossPlanes: true,
      });
      const ionMat = createDecorativeVeilMaterial({
        colorA: 0x38bdf8,
        colorB: 0x0c4a6e,
        scrollSpeed: 1.6,
        detailScale: 5.5,
      });
      const ionMesh = new THREE.Mesh(ionGeo, ionMat);
      ionMesh.visible = false;

      // Anticipation ground sigil at caster
      const sigilGeo = DynamicMeshBuilder.createGroundDisc(1.25);
      const sigilMat = createSigilRingMaterial(0x67e8f9, 0x0284c7, false);
      const sigilMesh = new THREE.Mesh(sigilGeo, sigilMat);
      sigilMesh.position.copy(source.getBaseWorldPos());

      ctx.scene.add(boltMesh, branchMeshA, branchMeshB, strikeConeMesh, ionMesh, sigilMesh);

      const light = ctx.acquireLight();
      if (light) {
        light.color.set(0x22d3ee);
        light.position.copy(start).lerp(end, 0.5);
      }

      ctx.spawn({
        id: `lightning-${Date.now()}`,
        update: (dt, elapsed) => {
          const state = fsm.step(dt);
          source.setAnticipationCharge(state.charge, end);

          if (state.enteredPhase === 'anticipation') {
            ctx.audio.playCharge('storm', start);
            ctx.particles.emitRing({ origin: start, count: 16, colorA: 0xe0f2fe, colorB: 0x06b6d4, speed: 2.0, size: 0.15, life: 0.32 });
          } else if (state.enteredPhase === 'action') {
            source.triggerAttackLunge(end);
            ctx.audio.playLightning(end);
            boltMesh.visible = true;
            branchMeshA.visible = true;
            branchMeshB.visible = true;
            strikeConeMesh.visible = true;
            ionMesh.visible = true;
            const incomingDir = new THREE.Vector3().subVectors(end, start).normalize();
            const impact = target.receiveImpact({
              source,
              target,
              hitPointWorld: end.clone().addScaledVector(incomingDir, -1.1),
              incomingDir,
              element: 'storm',
              power: 1.1,
              outcome: 'hit',
            });
            ctx.engine.triggerHitstop(0.055);
            ctx.particles.emitBurst({ origin: end, count: 48, colorA: 0xe0f2fe, colorB: 0x0284c7, speed: 6.6, size: 0.19, life: 0.62, gravity: -1.8 });
            for (let s = 0; s < 4; s++) {
              ctx.smoke.emit({
                position: new THREE.Vector3(end.x + (Math.random() - 0.5) * 0.9, end.y + (Math.random() - 0.5) * 0.7, end.z),
                color: s % 2 === 0 ? 0x475569 : 0x1e222a,
                sizeStart: 0.58,
                sizeEnd: 2.0,
                opacity: 0.28,
                life: 1.55,
                buoyancy: 0.72,
              });
            }
            ctx.engine.addScreenShake(0.44);
            if (impact.outcome === 'hit') onImpact?.(impact);
          }

          syncShaderToState(boltMat, state, elapsed);
          syncShaderToState(strikeConeMat, state, elapsed);
          syncShaderToState(ionMat, state, elapsed);
          syncShaderToState(sigilMat, state, elapsed);

          const fadeOut = state.phase === 'conclusion' ? Math.pow(1 - state.phaseProgress, 2.3) : 1.0;
          const activeMask = state.phase === 'anticipation' ? 0 : fadeOut;
          boltMat.uniforms.uOpacity.value = activeMask * state.energy;
          strikeConeMat.uniforms.uOpacity.value = activeMask * state.energy * 0.76;
          strikeConeMesh.scale.setScalar(1.0 + (state.phase === 'conclusion' ? state.phaseProgress * 0.55 : 0));
          ionMat.uniforms.uOpacity.value = state.phase === 'anticipation' ? 0 : state.secondaryLag * 0.52;
          sigilMat.uniforms.uOpacity.value = state.phase === 'anticipation' ? state.charge * 0.88 : state.secondaryLag * 0.45;
          boltMat.uniforms.uVertexDisplaceAmp.value = 0.01 + state.decayDistort * 0.38;

          if (light) {
            light.intensity = state.phase === 'anticipation' ? state.charge * 5.0 : state.energy * 10.0;
          }

          return !state.isDone;
        },
        dispose: () => {
          source.setAnticipationCharge(0);
          ctx.scene.remove(boltMesh, branchMeshA, branchMeshB, strikeConeMesh, ionMesh, sigilMesh);
          boltGeo.dispose();
          branchGeoA.dispose();
          branchGeoB.dispose();
          boltMat.dispose();
          strikeConeGeo.dispose();
          strikeConeMat.dispose();
          ionGeo.dispose();
          ionMat.dispose();
          sigilGeo.dispose();
          sigilMat.dispose();
          ctx.releaseLight(light);
        },
      });
    },
  },

  {
    id: 'void-tendril',
    name: 'Void Tendril Siphon',
    description: 'Gravitational void spear cone + 3 physically drifting shadow-violet tendril ribbons + wispy dark smoke & vortex',
    accentColor: '#c084fc',
    play: (ctx, source, target, onImpact) => {
      const start = source.getCenterWorldPos();
      const end = target.getCenterWorldPos();
      const arcHeight = 1.85;
      const voidBend = Math.abs(start.x - end.x) < 1.0 ? (start.x <= 0 ? -1.3 : 1.3) : 0;

      const fsm = new EffectStateMachine(
        { anticipation: 0.24, action: 0.42, sustain: 0.1, conclusion: 0.86 },
        3.0
      );

      // Layer 1 (Main Body): Luminous amethyst core tendril
      const coreMat = createCometTailMaterial({
        colorA: 0xf0abfc,
        colorB: 0x581c87,
        speed: 3.4,
        intensity: 1.5,
        blending: THREE.AdditiveBlending,
      });
      const coreStrip = new PhysicsTrailRibbon(coreMat, {
        segments: 22,
        width: 0.4,
        headTaper: 0.22,
        tailExpand: 0.35,
        sampleInterval: 0.014,
        driftUp: 0.3,
        driftScatter: 0.45,
        turbulence: 1.4,
        drag: 1.7,
      });

      // Layer 2 (Bespoke Void Secondary Wings): Writhing Lissajous shadow-tentacle ribbons
      const tendrilMatA = createCometTailMaterial({
        colorA: 0x9333ea,
        colorB: 0x090412,
        speed: 2.1,
        intensity: 1.05,
        blending: THREE.NormalBlending,
      });
      const tendrilStripA = new PhysicsTrailRibbon(tendrilMatA, {
        segments: 28,
        width: 0.38,
        headTaper: 0.2,
        tailExpand: 2.55,
        sampleInterval: 0.017,
        driftUp: 0.45,
        driftScatter: 2.35,
        turbulence: 4.2,
        drag: 1.1,
      });

      const tendrilMatB = createCometTailMaterial({
        colorA: 0x6b21a8,
        colorB: 0x05020a,
        speed: 1.7,
        intensity: 0.95,
        blending: THREE.NormalBlending,
      });
      const tendrilStripB = new PhysicsTrailRibbon(tendrilMatB, {
        segments: 28,
        width: 0.36,
        headTaper: 0.18,
        tailExpand: 2.45,
        sampleInterval: 0.019,
        driftUp: 0.35,
        driftScatter: 2.45,
        turbulence: 4.5,
        drag: 1.05,
      });

      // Layer 3 (3D Volume Head): Sleek needle-like Void Singularity Cone
      const voidConeGeo = DynamicMeshBuilder.createSonicBoomCone(0.48, 2.45, 32);
      const voidConeMat = createSonicBoomMaterial(0xf0abfc, 0x581c87);
      const voidConeMesh = new THREE.Mesh(voidConeGeo, voidConeMat);
      voidConeMesh.visible = false;

      // Anticipation ground sigil
      const sigilGeo = DynamicMeshBuilder.createGroundDisc(1.3);
      const sigilMat = createSigilRingMaterial(0xd946ef, 0x4c1d95, false);
      const sigilMesh = new THREE.Mesh(sigilGeo, sigilMat);
      sigilMesh.position.copy(source.getBaseWorldPos());

      coreStrip.mesh.visible = false;
      tendrilStripA.mesh.visible = false;
      tendrilStripB.mesh.visible = false;

      ctx.scene.add(coreStrip.mesh, tendrilStripA.mesh, tendrilStripB.mesh, voidConeMesh, sigilMesh);

      const light = ctx.acquireLight();
      if (light) light.color.set(0xa855f7);
      const headPos = new THREE.Vector3().copy(start);
      const lookAhead = new THREE.Vector3();
      const offA = new THREE.Vector3();
      const offB = new THREE.Vector3();
      const gatherId = `void-gather-${Date.now()}`;

      ctx.spawn({
        id: `void-tendril-${Date.now()}`,
        update: (dt, elapsed) => {
          const state = fsm.step(dt);
          source.setAnticipationCharge(state.charge, end);

          if (state.enteredPhase === 'anticipation') {
            ctx.audio.playCharge('void', start);
            ctx.particles.addForceField(
              createVortexField(gatherId, start, { pullStrength: 8.0, swirlStrength: 11.0, radius: 2.3, duration: 0.28 })
            );
            ctx.particles.emitRing({ origin: start, count: 18, colorA: 0xf0abfc, colorB: 0x581c87, speed: 2.0, size: 0.16, life: 0.42 });
          } else if (state.enteredPhase === 'action') {
            source.triggerAttackLunge(end);
            ctx.audio.playThrow('void', start, end, 0.42);
            ctx.audio.playVoidTendril(start);
            coreStrip.mesh.visible = true;
            tendrilStripA.mesh.visible = true;
            tendrilStripB.mesh.visible = true;
            voidConeMesh.visible = true;
            ctx.particles.emitBurst({ origin: start, count: 20, colorA: 0xf0abfc, colorB: 0x6b21a8, speed: 3.4, size: 0.17, life: 0.48, gravity: -0.2 });
          } else if (state.enteredPhase === 'sustain') {
            const incomingDir = new THREE.Vector3().subVectors(end, start).normalize();
            const impact = target.receiveImpact({
              source,
              target,
              hitPointWorld: end.clone().addScaledVector(incomingDir, -1.15),
              incomingDir,
              element: 'void',
              power: 1.05,
              outcome: 'hit',
            });
            coreStrip.releaseHead();
            tendrilStripA.releaseHead();
            tendrilStripB.releaseHead();

            ctx.engine.triggerHitstop(0.05);
            ctx.particles.emitRing({ origin: end, count: 34, colorA: 0xf0abfc, colorB: 0x581c87, speed: 4.8, size: 0.22, life: 0.72 });
            for (let s = 0; s < 4; s++) {
              ctx.smoke.emit({
                position: new THREE.Vector3(end.x + (Math.random() - 0.5) * 1.1, end.y + (Math.random() - 0.5) * 0.7, end.z),
                color: s % 2 === 0 ? 0x3b2f4a : 0x161020,
                sizeStart: 0.62,
                sizeEnd: 2.1,
                opacity: 0.30,
                life: 1.75,
                buoyancy: 0.65,
              });
            }
            ctx.engine.addScreenShake(impact.outcome === 'hit' ? 0.34 : 0.2);
            if (impact.outcome === 'hit') onImpact?.(impact);
            else fsm.transitionTo('conclusion');
          }

          syncShaderToState(coreMat, state, elapsed);
          syncShaderToState(tendrilMatA, state, elapsed);
          syncShaderToState(tendrilMatB, state, elapsed);
          syncShaderToState(voidConeMat, state, elapsed);
          syncShaderToState(sigilMat, state, elapsed);

          if (state.phase === 'action') {
            DynamicMeshBuilder.sampleBridgeCurve(start, end, state.phaseProgress, arcHeight, voidBend, headPos);
            DynamicMeshBuilder.sampleBridgeCurve(start, end, Math.min(1, state.phaseProgress + 0.04), arcHeight, voidBend, lookAhead);
          }

          if (state.phase !== 'anticipation') {
            // Asymmetric Lissajous figure-8 whipping shadow tentacles
            const whipT = elapsed * 10.5;
            offA.set(
              headPos.x + Math.sin(whipT) * 0.56,
              headPos.y + Math.sin(whipT * 2.0) * 0.34,
              headPos.z + Math.cos(whipT * 1.5) * 0.22
            );
            offB.set(
              headPos.x - Math.sin(whipT + 0.9) * 0.56,
              headPos.y - Math.sin(whipT * 2.0 + 1.2) * 0.32,
              headPos.z - Math.cos(whipT * 1.5) * 0.22
            );
            coreStrip.update(headPos, dt, elapsed);
            tendrilStripA.update(offA, dt, elapsed);
            tendrilStripB.update(offB, dt, elapsed);

            voidConeMesh.position.copy(headPos);
            voidConeMesh.lookAt(lookAhead);
            const coneExpand = state.phase === 'conclusion' ? 1.0 + state.phaseProgress * 0.6 : 1.0;
            voidConeMesh.scale.setScalar(coneExpand);

            if (state.phase === 'action') {
              ctx.particles.emit({
                position: headPos,
                velocity: new THREE.Vector3((Math.random() - 0.5) * 1.5, 0.35 + Math.random() * 0.9, (Math.random() - 0.5) * 1.5),
                colorStart: new THREE.Color(0xf0abfc),
                colorEnd: new THREE.Color(0x581c87),
                size: 0.16,
                life: 0.58,
                gravity: -0.1,
                turbulenceWeight: 1.0,
              });
            }
          }

          const fadeInEnv = state.phase === 'action' ? smoothIn(state.phaseProgress, 0.18) : 1.0;
          const fadeOutEnv = state.phase === 'conclusion' ? Math.pow(1 - state.phaseProgress, 2.2) : 1.0;
          const coneFadeOut = state.phase === 'conclusion' ? Math.pow(1 - state.phaseProgress, 3.2) : 1.0;

          coreMat.uniforms.uOpacity.value = fadeInEnv * fadeOutEnv * 0.92;
          tendrilMatA.uniforms.uOpacity.value = state.secondaryLag * 0.56;
          tendrilMatB.uniforms.uOpacity.value = state.secondaryLag * 0.48;
          voidConeMat.uniforms.uOpacity.value = fadeInEnv * coneFadeOut * 0.78;
          sigilMat.uniforms.uOpacity.value = state.phase === 'anticipation' ? state.charge * 0.9 : state.secondaryLag * 0.45;

          if (light) {
            light.position.copy(state.phase === 'anticipation' ? start : headPos);
            light.intensity = state.energy * 8.5;
          }

          return !state.isDone;
        },
        dispose: () => {
          source.setAnticipationCharge(0);
          ctx.particles.removeForceField(gatherId);
          ctx.scene.remove(coreStrip.mesh, tendrilStripA.mesh, tendrilStripB.mesh, voidConeMesh, sigilMesh);
          coreStrip.dispose();
          coreMat.dispose();
          tendrilStripA.dispose();
          tendrilMatA.dispose();
          tendrilStripB.dispose();
          tendrilMatB.dispose();
          voidConeGeo.dispose();
          voidConeMat.dispose();
          sigilGeo.dispose();
          sigilMat.dispose();
          ctx.releaseLight(light);
        },
      });
    },
  },

  {
    id: 'crimson-slash',
    name: 'Crimson Blade Slash',
    description: 'Anime fast crimson blade whip + shatter impact debris + wispy smoke + curled burning card split',
    accentColor: '#fb7185',
    play: (ctx, source, target, onImpact) => {
      const start = source.getCenterWorldPos();
      const end = target.getCenterWorldPos();
      const splitAngle = 0.55;

      const fsm = new EffectStateMachine(
        { anticipation: 0.16, action: 0.14, sustain: 0.08, conclusion: 0.98 },
        3.2
      );

      // Layer 1 (Main Body): Razor double-layered crimson crescent blade arc
      const slashGeo = DynamicMeshBuilder.createSlashArc({
        radius: 1.88,
        arcAngle: Math.PI * 1.18,
        width: 0.68,
        segments: 40,
      });
      const slashMat = createSlashMaterial(0xf43f5e, 0x881337);
      const slashMesh = new THREE.Mesh(slashGeo, slashMat);
      slashMesh.position.copy(end);
      slashMesh.rotation.order = 'ZYX';
      slashMesh.rotation.set(Math.PI * 0.48, 0, splitAngle - Math.PI * 0.5);
      slashMesh.visible = false;

      // Layer 2 (Bespoke Crimson Counter-Wing): Wider tilted double-wing dark-blood wake arc
      const wakeMat = createSlashMaterial(0xbe123c, 0x2a0612);
      const wakeMesh = new THREE.Mesh(slashGeo, wakeMat);
      wakeMesh.position.copy(end);
      wakeMesh.rotation.order = 'ZYX';
      wakeMesh.rotation.set(Math.PI * 0.48 + 0.16, 0, splitAngle - Math.PI * 0.5 + 0.22);
      wakeMesh.scale.set(1.24, 1.08, 1.24);
      wakeMesh.visible = false;

      // Layer 3 (3D Impact Wind-Shear Cone + Sweeping Asymmetric Dash Ribbon)
      const cutConeGeo = DynamicMeshBuilder.createSonicBoomCone(0.55, 2.0, 28);
      const cutConeMat = createSonicBoomMaterial(0xfecdd3, 0xe11d48);
      const cutConeMesh = new THREE.Mesh(cutConeGeo, cutConeMat);
      cutConeMesh.position.copy(end);
      cutConeMesh.lookAt(end.clone().add(new THREE.Vector3(Math.cos(splitAngle), Math.sin(splitAngle), 0.2)));
      cutConeMesh.visible = false;

      const trailGeo = DynamicMeshBuilder.createBridgeRibbon(start, end, {
        segments: 24,
        width: 0.38,
        arcHeight: 0.65,
        lateralBend: 0.85,
        crossPlanes: true,
      });
      const trailMat = createEnergyBeamMaterial({
        colorA: 0xfda4af,
        colorB: 0x881337,
        speed: 7.5,
        intensity: 1.35,
      });
      const trailMesh = new THREE.Mesh(trailGeo, trailMat);
      trailMesh.visible = false;

      // Anticipation ground sigil at caster
      const sigilGeo = DynamicMeshBuilder.createGroundDisc(1.25);
      const sigilMat = createSigilRingMaterial(0xfb7185, 0x881337, false);
      const sigilMesh = new THREE.Mesh(sigilGeo, sigilMat);
      sigilMesh.position.copy(source.getBaseWorldPos());

      ctx.scene.add(slashMesh, wakeMesh, cutConeMesh, trailMesh, sigilMesh);

      const light = ctx.acquireLight();
      if (light) {
        light.color.set(0xf43f5e);
        light.position.copy(end);
      }

      let wasSplit = false;
      const cutDir = new THREE.Vector3(-Math.sin(splitAngle), Math.cos(splitAngle), 0).normalize();
      const cutNormal = new THREE.Vector3(Math.cos(splitAngle), Math.sin(splitAngle), 0).normalize();

      ctx.spawn({
        id: `crimson-slash-${Date.now()}`,
        update: (dt, elapsed) => {
          const state = fsm.step(dt);
          source.setAnticipationCharge(state.charge, end);

          if (state.enteredPhase === 'anticipation') {
            ctx.audio.playCharge('crimson', start);
            ctx.particles.emitRing({ origin: start, count: 14, colorA: 0xfecdd3, colorB: 0xe11d48, speed: 2.2, size: 0.15, life: 0.32 });
          } else if (state.enteredPhase === 'action') {
            source.triggerAttackLunge(end);
            ctx.audio.playThrow('crimson', start, end, 0.16);
            ctx.audio.playCrimsonSlash(end);
            slashMesh.visible = true;
            wakeMesh.visible = true;
            cutConeMesh.visible = true;
            trailMesh.visible = true;
          } else if (state.enteredPhase === 'sustain') {
            const incomingDir = new THREE.Vector3().subVectors(end, start).normalize();
            const impact = target.receiveImpact({
              source,
              target,
              hitPointWorld: end.clone().addScaledVector(incomingDir, -1.0),
              incomingDir,
              element: 'crimson',
              power: 1.25,
              outcome: 'hit',
            });
            ctx.engine.triggerHitstop(0.06);
            // High-velocity SHATTER DEBRIS burst + burning embers exploding off the cut!
            ctx.particles.emitBurst({ origin: end, count: 52, colorA: 0xfef08a, colorB: 0xe11d48, speed: 7.4, size: 0.24, life: 0.72, gravity: -3.2 });
            ctx.particles.emitBurst({ origin: end, count: 26, colorA: 0xffffff, colorB: 0xf43f5e, speed: 9.2, size: 0.16, life: 0.48, gravity: -2.0 });
            ctx.postProcess.triggerWorldShockwave(end, ctx.camera, 1.05, 0.55);
            ctx.engine.addScreenShake(0.48);

            if (impact.outcome === 'hit') {
              wasSplit = true;
              target.triggerSplit(splitAngle);
              // Airy wispy shatter & sear smoke along the diagonal cut
              for (let s = 0; s < 5; s++) {
                const along = (s / 4 - 0.5) * 1.65;
                ctx.smoke.emit({
                  position: new THREE.Vector3(
                    end.x + cutDir.x * along + (Math.random() - 0.5) * 0.25,
                    end.y + cutDir.y * along + (Math.random() - 0.5) * 0.25,
                    end.z + 0.18
                  ),
                  velocity: new THREE.Vector3(
                    cutNormal.x * (Math.random() - 0.5) * 1.8,
                    1.15 + Math.random() * 0.85,
                    (Math.random() - 0.5) * 0.8
                  ),
                  color: s % 2 === 0 ? 0x45414a : 0x1e1a20,
                  sizeStart: 0.58,
                  sizeEnd: 2.0,
                  opacity: 0.30,
                  life: 1.7 + Math.random() * 0.45,
                  buoyancy: 0.82,
                });
              }
              onImpact?.(impact);
            } else {
              fsm.transitionTo('conclusion');
            }
          }

          // Continuous secondary burning embers & wispy smoke rising off the seared split cut
          if (wasSplit && state.phase === 'conclusion' && state.phaseProgress < 0.82) {
            if (Math.random() < 0.58) {
              const along = (Math.random() - 0.5) * 1.6;
              ctx.particles.emit({
                position: new THREE.Vector3(end.x + cutDir.x * along, end.y + cutDir.y * along, end.z + 0.15),
                velocity: new THREE.Vector3((Math.random() - 0.5) * 1.1, 1.5 + Math.random() * 1.3, 0.25 + Math.random() * 0.6),
                colorStart: new THREE.Color(0xfef08a),
                colorEnd: new THREE.Color(0xea580c),
                size: 0.19,
                life: 0.75,
                gravity: 0.4,
                turbulenceWeight: 1.0,
              });
            }
            if (Math.random() < 0.24) {
              const along = (Math.random() - 0.5) * 1.5;
              ctx.smoke.emit({
                position: new THREE.Vector3(end.x + cutDir.x * along, end.y + cutDir.y * along, end.z + 0.16),
                color: Math.random() < 0.5 ? 0x1e1a20 : 0x45414a,
                sizeStart: 0.52,
                sizeEnd: 1.85,
                opacity: 0.26,
                life: 1.55,
                buoyancy: 0.82,
              });
            }
          }

          syncShaderToState(slashMat, state, elapsed);
          syncShaderToState(wakeMat, state, elapsed);
          syncShaderToState(cutConeMat, state, elapsed);
          syncShaderToState(trailMat, state, elapsed);
          syncShaderToState(sigilMat, state, elapsed);

          // Fast exponential anime blade whip with silky smooth fade-out
          const actionEase = state.phase === 'action' ? 1 - Math.pow(1 - state.phaseProgress, 4) : 1;
          const sweepProg = state.phase === 'action' ? actionEase * 0.65 : 0.65 + state.phaseProgress * 0.35;
          const fadeOut = state.phase === 'conclusion' ? Math.pow(1 - state.phaseProgress, 2.4) : 1.0;
          const activeMask = state.phase === 'anticipation' ? 0 : fadeOut;

          slashMat.uniforms.uProgress.value = sweepProg;
          slashMat.uniforms.uOpacity.value = activeMask * state.energy * 1.18;
          wakeMat.uniforms.uProgress.value = Math.max(0, sweepProg - 0.12);
          wakeMat.uniforms.uOpacity.value = state.phase === 'anticipation' ? 0 : state.secondaryLag * 0.62;
          cutConeMat.uniforms.uOpacity.value = activeMask * state.energy * 0.72;
          cutConeMesh.scale.setScalar(1.0 + (state.phase === 'conclusion' ? state.phaseProgress * 0.6 : 0));
          trailMat.uniforms.uOpacity.value = activeMask * state.energy * 0.72;
          sigilMat.uniforms.uOpacity.value = state.phase === 'anticipation' ? state.charge * 0.88 : state.secondaryLag * 0.45;

          slashMesh.rotation.y = -0.95 + actionEase * 1.95;
          wakeMesh.rotation.y = -1.15 + actionEase * 1.85;

          if (light) {
            light.intensity = state.energy * 10.5;
          }

          return !state.isDone;
        },
        dispose: () => {
          source.setAnticipationCharge(0);
          ctx.scene.remove(slashMesh, wakeMesh, cutConeMesh, trailMesh, sigilMesh);
          slashGeo.dispose();
          slashMat.dispose();
          wakeMat.dispose();
          cutConeGeo.dispose();
          cutConeMat.dispose();
          trailGeo.dispose();
          trailMat.dispose();
          sigilGeo.dispose();
          sigilMat.dispose();
          ctx.releaseLight(light);
        },
      });
    },
  },
];
