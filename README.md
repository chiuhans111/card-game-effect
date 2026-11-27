# Card VFX Forge — WebGL / Three.js 3D Card VFX Demo

A mobile-first, real-time **3D Card-Game VFX & Procedural Spatial Audio** testbed built with **Three.js + TypeScript + Custom GLSL + Web Audio API** (zero external textures or audio assets).

## Visual Previews (3×3 Multi-Angle & Frame-by-Frame)

| Arcane Comet (Sonic Boom) | Solar Flare Lance & Burn | Soul Kill (3D Burn Curl & Smoke) |
| :---: | :---: | :---: |
| ![Arcane Comet](docs/previews/arcane-beam_sheet.png) | ![Solar Flare Lance](docs/previews/solar-lance_sheet.png) | ![Soul Kill](docs/previews/soul-kill_sheet.png) |

## Key Highlights

- **Linear HDR + ACES Filmic Pipeline** (`src/engine/PostProcessPipeline.ts`): `HalfFloatType` linear scene buffer, half-resolution separable bloom, dedicated offscreen 3D distortion pass, radial shockwave, and ACES Filmic tone mapping so incandescent cores naturally roll off to white without clipping.
- **State-Driven Multi-Layer VFX Architecture** (`src/vfx/core/EffectState.ts`): Pure state machine (`anticipation → action → sustain → conclusion`) drives meshes, shaders, cards, particles, smoke, and hitstop. Every attack shares balanced 3D volume, physical drifting secondary motion (`PhysicsTrailRibbon`), and silky smooth fade-in / fade-out.
- **Tactile Card-Surface Physics & Effect-to-Effect Interaction** (`src/cards/CardEntity.ts`):
  - Synchronized 64×64 CPU+GPU `SurfaceField` drives organic burn dissolve, **3D vertex edge curling**, frontier ember sparks, and wispy gray-black smoke.
  - **Diagonal Card Split** with curled seared cut edges, upright rooted swinging flames, shatter debris, and smoke.
  - **Reactive Hex Shield** intercepts incoming attacks via `CardImpactInterceptor`, ripples from the exact 3D hit point, and physically reflects projectiles.
  - **2-Layer Target Impact**: every hit renders direct elemental illumination + `NormalBlending` smoke layer + multi-shape particles + interactive ground scars (cracks / volcanic magma craters).
- **Procedural Spatial Web Audio Foley Engine** (`src/audio/SoundEngine.ts`): Zero external audio files. Uses stereo-decorrelated brown/pink/crackle noise + cascaded resonant filters across **Low / Mid / High** bands (throw pan-glide → impact → arena reverb tail), mastered through a clean EQ + compressor + `-2dB` brickwall limiter.
- **Studio-Grade 3×3 Multi-Angle Frame-by-Frame Inspector** (`scripts/inspect-vfx.mjs`): Deterministic `?inspect=...&frame=N&cam=hero|side|closeup|top|low&isolate=1` mode for automated multi-angle contact sheets via headless Chrome.

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:5173/` in your browser.

### Production Build (GitHub Pages ready)

```bash
npm run build
npm run preview
```

### Automated 3×3 Multi-Angle VFX Inspection (macOS Chrome)

```bash
# With `npm run dev` running in another terminal:
npm run inspect -- sheet arcane-beam
npm run inspect -- sheet solar-lance
npm run inspect -- sheet crimson-slash
npm run inspect -- sheet chain-lightning
npm run inspect -- sheet soul-kill
npm run inspect -- all
```

## Controls & Shortcuts

- **Tap a card → Tap another card**: Cast attack + target reaction
- **Tap a card twice**: Apply status effect to that card
- **Bottom bar**: Pick Attack / Target effect, switch `3v3` / `1v1` / `1 Card` layout, `Cast`, or `Reset`
- **Frame-stepping shortcuts**:
  - `Space`: Pause / Resume simulation
  - `.` or `→`: Step +1 frame (1/60s)
  - `Shift + →`: Step +5 frames
  - `R`: Replay last cast

## Project Structure

```text
src/
├── arena/           # Obsidian arena floor, 3-point lighting, ground cracks & magma craters
├── audio/           # Procedural spatial Web Audio foley & reverb mastering engine
├── cards/           # 3D beveled cards, procedural canvas art, burn-curl & split shaders
├── engine/          # Mobile-first WebGL engine (hitstop, deterministic clock) & HDR post-fx
├── ui/              # Minimal HUD & keyboard frame-step controls
└── vfx/
    ├── core/        # EffectState, SurfaceField, PhysicsField, PhysicsTrailRibbon, SmokeSystem
    ├── presets/     # BridgeEffects (5 attacks) & TargetEffects (5 impacts/statuses)
    ├── DynamicMeshBuilder.ts
    ├── ParticleSystem.ts
    ├── ShaderLibrary.ts
    └── VFXManager.ts
scripts/
└── inspect-vfx.mjs  # Isolated 3×3 multi-angle frame-by-frame contact sheet generator
```

## License

MIT — see [LICENSE](LICENSE).
