#!/usr/bin/env node
/**
 * Studio-grade isolated frame-by-frame & multi-angle VFX inspection CLI.
 *
 * Captures isolated effects across:
 *   - Start (anticipation / ignition)
 *   - Middle (peak action / impact)
 *   - Multiple Secondary Motion frames (drifting tails, curling burn, rising smoke, shattering shards)
 *   - End (conclusion / dissolve)
 *   - Multiple 3D camera angles (hero 3/4, side profile, tight closeup, top overhead)
 *
 * And composites them into a crisp labeled 3x3 contact sheet PNG so every detail is visible.
 *
 * Usage:
 *   npm run inspect -- sheet arcane-beam:impact-burst
 *   npm run inspect -- sheet status:soul-kill
 *   npm run inspect -- sheet crimson-slash:impact-burst
 *   npm run inspect -- all
 *   npm run inspect -- status:soul-kill 12,24,36,52 --cam=closeup --layout=single
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const BASE_URL = process.env.VFX_URL || 'http://localhost:5173';
const OUT_DIR = path.resolve(process.cwd(), '.vfx-captures');
mkdirSync(OUT_DIR, { recursive: true });

const args = process.argv.slice(2);
const cmd = args[0] || 'all';
const extraFlags = args.filter((a) => a.startsWith('--'));

const parseFlag = (name, fallback) => {
  const found = extraFlags.find((f) => f.startsWith(`--${name}=`));
  return found ? found.split('=')[1] : fallback;
};

function runChromeScreenshot(url, outPath, width, height, budgetMs = 1300) {
  execFileSync(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu-sandbox',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      `--window-size=${width},${height}`,
      `--virtual-time-budget=${budgetMs}`,
      `--screenshot=${outPath}`,
      url,
    ],
    { stdio: 'pipe' }
  );
}

function capturePanel({ effect, frame, layout, src, tgt, cam, isolate = '1', width = 720, height = 540, outPath }) {
  const url =
    `${BASE_URL}/?inspect=${encodeURIComponent(effect)}` +
    `&frame=${frame}&layout=${layout}&src=${src}&tgt=${tgt}&cam=${cam}&isolate=${isolate}&hud=0`;
  runChromeScreenshot(url, outPath, width, height);
  return outPath;
}

/**
 * Composites 9 labeled panels (3x3) into one high-res contact sheet PNG using headless Chrome.
 */
function buildContactSheet(title, panels, sheetOutPath) {
  const htmlPath = path.join(OUT_DIR, '_sheet_tmp.html');
  const tilesHtml = panels
    .map(
      (p) => `
      <div class="tile">
        <img src="file://${p.path}" />
        <div class="badge"><span class="phase">${p.label}</span><span class="meta">f${String(p.frame).padStart(3, '0')} · ${p.cam}</span></div>
      </div>`
    )
    .join('\n');

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #05070c; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", monospace; width: 2160px; height: 1680px; overflow: hidden; }
  .header { height: 60px; padding: 0 24px; display: flex; align-items: center; justify-content: space-between; background: #0b1020; border-bottom: 1px solid #1e293b; font-size: 20px; font-weight: 700; letter-spacing: 0.04em; }
  .sub { color: #94a3b8; font-size: 15px; font-weight: 500; }
  .grid { display: grid; grid-template-columns: repeat(3, 720px); grid-template-rows: repeat(3, 540px); width: 2160px; height: 1620px; }
  .tile { position: relative; width: 720px; height: 540px; border: 1px solid #1e293b; overflow: hidden; background: #07090f; }
  .tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .badge { position: absolute; top: 10px; left: 10px; background: rgba(7, 9, 15, 0.84); border: 1px solid rgba(148, 163, 184, 0.35); border-radius: 6px; padding: 5px 10px; display: flex; gap: 10px; align-items: center; font-size: 14px; }
  .phase { color: #38bdf8; font-weight: 700; }
  .meta { color: #cbd5e1; }
</style>
</head>
<body>
  <div class="header">
    <div>VFX DEBUG SHEET — ${title}</div>
    <div class="sub">Isolated 3×3: Start → Mid → Secondary Motion → End + Multi-Angle (Hero / Side / Closeup / Top)</div>
  </div>
  <div class="grid">${tilesHtml}</div>
</body>
</html>`;

  writeFileSync(htmlPath, html, 'utf8');
  runChromeScreenshot(`file://${htmlPath}`, sheetOutPath, 2160, 1680, 600);
  try {
    unlinkSync(htmlPath);
  } catch {
    // ignore
  }
  console.log(`Built contact sheet: ${sheetOutPath}`);
}

/**
 * Curated multi-frame + multi-angle specs for every effect in the testbed.
 * Covers Start, Mid/Peak, Multiple Secondary Motion frames, End, plus Side/Closeup/Top angles.
 */
const EFFECT_SHEETS = {
  'arcane-beam': {
    effect: 'arcane-beam:impact-burst',
    layout: 'hero',
    src: 0,
    tgt: 1,
    shots: [
      { label: '1. Start (Charge)', frame: 10, cam: 'hero' },
      { label: '2. Mid (Sonic Boom)', frame: 24, cam: 'hero' },
      { label: '3. Secondary 1 (Impact+Tails)', frame: 40, cam: 'hero' },
      { label: '4. Secondary 2 (Drift)', frame: 54, cam: 'hero' },
      { label: '5. Secondary 3 (Fade)', frame: 70, cam: 'hero' },
      { label: '6. End (Dissipate)', frame: 88, cam: 'hero' },
      { label: 'Angle: Side Profile', frame: 26, cam: 'side' },
      { label: 'Angle: Target Closeup', frame: 42, cam: 'closeup' },
      { label: 'Angle: Top Overhead', frame: 42, cam: 'top' },
    ],
  },
  'solar-lance': {
    effect: 'solar-lance:soul-kill',
    layout: 'hero',
    src: 0,
    tgt: 1,
    shots: [
      { label: '1. Start (Charge)', frame: 10, cam: 'hero' },
      { label: '2. Mid (Solar Spear)', frame: 22, cam: 'hero' },
      { label: '3. Impact + Ignition', frame: 36, cam: 'hero' },
      { label: '4. Secondary 1 (Burn+Smoke)', frame: 54, cam: 'hero' },
      { label: '5. Secondary 2 (Curl+Plume)', frame: 74, cam: 'hero' },
      { label: '6. End (Crater Smoke)', frame: 102, cam: 'hero' },
      { label: 'Angle: Side Profile', frame: 22, cam: 'side' },
      { label: 'Angle: Burn Closeup', frame: 62, cam: 'closeup' },
      { label: 'Angle: Top Crater', frame: 82, cam: 'top' },
    ],
  },
  'chain-lightning': {
    effect: 'chain-lightning:impact-burst',
    layout: 'hero',
    src: 0,
    tgt: 1,
    shots: [
      { label: '1. Start (Charge)', frame: 8, cam: 'hero' },
      { label: '2. Peak (BAMMM Bolt)', frame: 14, cam: 'hero' },
      { label: '3. Secondary 1 (Hitstop/Sparks)', frame: 20, cam: 'hero' },
      { label: '4. Secondary 2 (Crackling Warp)', frame: 30, cam: 'hero' },
      { label: '5. Secondary 3 (Ion Decay)', frame: 42, cam: 'hero' },
      { label: '6. End (Afterglow)', frame: 56, cam: 'hero' },
      { label: 'Angle: Side Profile', frame: 15, cam: 'side' },
      { label: 'Angle: Impact Closeup', frame: 18, cam: 'closeup' },
      { label: 'Angle: Top Overhead', frame: 18, cam: 'top' },
    ],
  },
  'void-tendril': {
    effect: 'void-tendril:doomed-curse',
    layout: 'hero',
    src: 0,
    tgt: 1,
    shots: [
      { label: '1. Start (Gather)', frame: 10, cam: 'hero' },
      { label: '2. Mid (Tendrils)', frame: 26, cam: 'hero' },
      { label: '3. Impact (Vortex)', frame: 40, cam: 'hero' },
      { label: '4. Secondary 1 (Curse Surge)', frame: 54, cam: 'hero' },
      { label: '5. Secondary 2 (Aura+Wisps)', frame: 72, cam: 'hero' },
      { label: '6. End (Sustain Doom)', frame: 96, cam: 'hero' },
      { label: 'Angle: Side Profile', frame: 28, cam: 'side' },
      { label: 'Angle: Target Closeup', frame: 62, cam: 'closeup' },
      { label: 'Angle: Top Overhead', frame: 42, cam: 'top' },
    ],
  },
  'crimson-slash': {
    effect: 'crimson-slash:impact-burst',
    layout: 'hero',
    src: 0,
    tgt: 1,
    shots: [
      { label: '1. Start (Windup)', frame: 8, cam: 'hero' },
      { label: '2. Peak (Blade Whip)', frame: 14, cam: 'hero' },
      { label: '3. Impact (Shatter+Split)', frame: 20, cam: 'hero' },
      { label: '4. Secondary 1 (Flames+Smoke)', frame: 32, cam: 'hero' },
      { label: '5. Secondary 2 (Drift Apart)', frame: 48, cam: 'hero' },
      { label: '6. End (Ember Fade)', frame: 72, cam: 'hero' },
      { label: 'Angle: Side Profile', frame: 32, cam: 'side' },
      { label: 'Angle: Split Closeup', frame: 30, cam: 'closeup' },
      { label: 'Angle: Low Angle', frame: 36, cam: 'low' },
    ],
  },
  'soul-kill': {
    effect: 'status:soul-kill',
    layout: 'single',
    src: 0,
    tgt: 0,
    shots: [
      { label: '1. Start (Ignition)', frame: 10, cam: 'hero' },
      { label: '2. Early Burn + Curl', frame: 26, cam: 'hero' },
      { label: '3. Mid Burn + Smoke', frame: 44, cam: 'hero' },
      { label: '4. Late Burn + Plume', frame: 66, cam: 'hero' },
      { label: '5. Secondary (Crater Smoke)', frame: 90, cam: 'hero' },
      { label: '6. End (Lingering Ash)', frame: 118, cam: 'hero' },
      { label: 'Angle: Side (Curl Check)', frame: 44, cam: 'side' },
      { label: 'Angle: Macro Closeup', frame: 44, cam: 'closeup' },
      { label: 'Angle: Low Smoke Plume', frame: 66, cam: 'low' },
    ],
  },
  'arcane-shield': {
    effect: 'status:arcane-shield',
    layout: 'single',
    src: 0,
    tgt: 0,
    shots: [
      { label: '1. Start (Grow 25%)', frame: 6, cam: 'hero' },
      { label: '2. Mid (Grow 65%)', frame: 14, cam: 'hero' },
      { label: '3. Full Dome', frame: 26, cam: 'hero' },
      { label: '4. Sustain Caustics', frame: 48, cam: 'hero' },
      { label: '5. Secondary Flow', frame: 75, cam: 'hero' },
      { label: '6. Sustain Late', frame: 110, cam: 'hero' },
      { label: 'Angle: Side Profile', frame: 26, cam: 'side' },
      { label: 'Angle: Macro Closeup', frame: 26, cam: 'closeup' },
      { label: 'Angle: Top Overhead', frame: 26, cam: 'top' },
    ],
  },
  'radiant-heal': {
    effect: 'status:radiant-heal',
    layout: 'single',
    src: 0,
    tgt: 0,
    shots: [
      { label: '1. Start (Rise)', frame: 8, cam: 'hero' },
      { label: '2. Mid (Peak Aura)', frame: 24, cam: 'hero' },
      { label: '3. Secondary 1 (Motes)', frame: 42, cam: 'hero' },
      { label: '4. Secondary 2 (Float)', frame: 60, cam: 'hero' },
      { label: '5. Late Fade', frame: 78, cam: 'hero' },
      { label: '6. End (Clear)', frame: 94, cam: 'hero' },
      { label: 'Angle: Side Profile', frame: 32, cam: 'side' },
      { label: 'Angle: Macro Closeup', frame: 32, cam: 'closeup' },
      { label: 'Angle: Low Angle', frame: 42, cam: 'low' },
    ],
  },
};

function generateSheet(key) {
  const cfg = EFFECT_SHEETS[key];
  if (!cfg) {
    console.error(`Unknown sheet key "${key}". Available: ${Object.keys(EFFECT_SHEETS).join(', ')}`);
    process.exit(1);
  }
  const tmpPaths = [];
  const panels = cfg.shots.map((shot, idx) => {
    const tmpPath = path.join(OUT_DIR, `_tmp_${key}_${idx}.png`);
    tmpPaths.push(tmpPath);
    capturePanel({
      effect: cfg.effect,
      frame: shot.frame,
      layout: cfg.layout,
      src: String(cfg.src),
      tgt: String(cfg.tgt),
      cam: shot.cam,
      outPath: tmpPath,
    });
    return { path: tmpPath, label: shot.label, frame: shot.frame, cam: shot.cam };
  });

  const sheetOut = path.join(OUT_DIR, `${key}_sheet.png`);
  buildContactSheet(`${key} (${cfg.effect})`, panels, sheetOut);
  for (const p of tmpPaths) {
    try {
      unlinkSync(p);
    } catch {
      // ignore
    }
  }
  return sheetOut;
}

if (cmd === 'sheet') {
  const targetKey = args[1] || 'soul-kill';
  generateSheet(targetKey);
} else if (cmd === 'all') {
  for (const key of Object.keys(EFFECT_SHEETS)) {
    generateSheet(key);
  }
} else {
  // Single or multi-frame ad-hoc capture
  const spec = cmd;
  const framesArg = args[1] && !args[1].startsWith('--') ? args[1] : '12,26,42';
  const layout = parseFlag('layout', spec.startsWith('status:') || spec === 'split' ? 'single' : 'hero');
  const src = parseFlag('src', '0');
  const tgt = parseFlag('tgt', layout === 'single' ? '0' : layout === 'hero' ? '1' : '3');
  const cam = parseFlag('cam', 'hero');
  const isolate = parseFlag('isolate', '1');
  const [w, h] = parseFlag('size', '900,720').split(',').map((n) => parseInt(n, 10));

  const frames = framesArg.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => !Number.isNaN(n));
  const safeName = spec.replace(/[^a-zA-Z0-9_-]/g, '_');
  for (const f of frames) {
    const outPath = path.join(OUT_DIR, `${safeName}_${cam}_f${String(f).padStart(3, '0')}.png`);
    capturePanel({ effect: spec, frame: f, layout, src, tgt, cam, isolate, width: w, height: h, outPath });
    console.log(`Captured ${outPath}`);
  }
}
