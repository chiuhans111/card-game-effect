import * as THREE from 'three';

export type CardRarity = 'common' | 'rare' | 'epic' | 'legendary';
export type CardArchetype = 'arcane' | 'solar' | 'void' | 'storm' | 'crimson' | 'frost';

export interface CardData {
  id: string;
  name: string;
  subtitle: string;
  mana: number;
  attack: number;
  health: number;
  rarity: CardRarity;
  archetype: CardArchetype;
  team: 'player' | 'enemy';
  /** Optional default attack & receive/status VFX IDs used when UI dropdowns are in "auto" mode. */
  attackEffectId?: string;
  onHitEffectId?: string;
  statusEffectId?: string;
}

const ARCHETYPE_PALETTES: Record<
  CardArchetype,
  { bg1: string; bg2: string; accent: string; glow: string; emblem: string }
> = {
  arcane: { bg1: '#111936', bg2: '#2d1b69', accent: '#60efff', glow: '#38bdf8', emblem: '✦' },
  solar: { bg1: '#2a1808', bg2: '#6b330c', accent: '#fde047', glow: '#f59e0b', emblem: '☀' },
  void: { bg1: '#14091f', bg2: '#3b0764', accent: '#e879f9', glow: '#a855f7', emblem: '❖' },
  storm: { bg1: '#0a1f2e', bg2: '#0f4c5c', accent: '#67e8f9', glow: '#22d3ee', emblem: '⚡' },
  crimson: { bg1: '#26080d', bg2: '#69101d', accent: '#fb7185', glow: '#ef4444', emblem: '⚔' },
  frost: { bg1: '#091b2a', bg2: '#1d4e89', accent: '#bae6fd', glow: '#38bdf8', emblem: '❄' },
};

const RARITY_BORDERS: Record<CardRarity, { primary: string; secondary: string }> = {
  common: { primary: '#94a3b8', secondary: '#475569' },
  rare: { primary: '#38bdf8', secondary: '#1d4ed8' },
  epic: { primary: '#c084fc', secondary: '#7e22ce' },
  legendary: { primary: '#fbbf24', secondary: '#b45309' },
};

/**
 * Generates crisp procedural card face & back textures via offscreen HTML5 Canvas.
 * Keeps the framework 100% self-contained while allowing any custom THREE.Texture swap.
 */
export class CardTextureGenerator {
  public static createCardFrontTexture(data: CardData): THREE.CanvasTexture {
    const w = 512;
    const h = 720;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    const pal = ARCHETYPE_PALETTES[data.archetype];
    const border = RARITY_BORDERS[data.rarity];

    // Base dark metallic card body
    const bodyGrad = ctx.createLinearGradient(0, 0, w, h);
    bodyGrad.addColorStop(0, '#141824');
    bodyGrad.addColorStop(0.5, '#0c0f18');
    bodyGrad.addColorStop(1, '#191f2e');
    // Concentric rounded radii matching 3D metric corner radius r = 0.12 (36.6px on 512px width):
    // R_inner = R_outer - inset
    ctx.fillStyle = bodyGrad;
    this.roundRect(ctx, 0, 0, w, h, 37);
    ctx.fill();

    // Outer rarity border (inset 12 -> r = 37 - 12 = 25)
    const borderGrad = ctx.createLinearGradient(0, 0, w, h);
    borderGrad.addColorStop(0, border.primary);
    borderGrad.addColorStop(0.5, border.secondary);
    borderGrad.addColorStop(1, border.primary);
    ctx.lineWidth = 14;
    ctx.strokeStyle = borderGrad;
    this.roundRect(ctx, 12, 12, w - 24, h - 24, 25);
    ctx.stroke();

    // Inner bevel line (inset 24 -> r = 37 - 24 = 13)
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    this.roundRect(ctx, 24, 24, w - 48, h - 48, 13);
    ctx.stroke();

    // Art window
    const artX = 36;
    const artY = 38;
    const artW = w - 72;
    const artH = 380;

    ctx.save();
    this.roundRect(ctx, artX, artY, artW, artH, 18);
    ctx.clip();

    const artGrad = ctx.createRadialGradient(
      w * 0.5,
      artY + artH * 0.45,
      20,
      w * 0.5,
      artY + artH * 0.5,
      artW * 0.85
    );
    artGrad.addColorStop(0, pal.bg2);
    artGrad.addColorStop(1, pal.bg1);
    ctx.fillStyle = artGrad;
    ctx.fillRect(artX, artY, artW, artH);

    // Procedural geometric energy illustration in art box
    const cx = w * 0.5;
    const cy = artY + artH * 0.48;

    // Glowing halo
    const halo = ctx.createRadialGradient(cx, cy, 8, cx, cy, 165);
    halo.addColorStop(0, pal.accent + 'cc');
    halo.addColorStop(0.45, pal.glow + '55');
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(artX, artY, artW, artH);

    // Concentric arcane rings
    ctx.strokeStyle = pal.accent + '88';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 118, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = pal.accent + '44';
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.arc(cx, cy, 142, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Rotating star polygon
    ctx.strokeStyle = pal.accent + 'aa';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    const spikes = 8;
    for (let i = 0; i <= spikes * 2; i++) {
      const r = i % 2 === 0 ? 105 : 52;
      const a = (i * Math.PI) / spikes - Math.PI / 2;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = pal.glow + '2a';
    ctx.fill();
    ctx.stroke();

    // Central emblem glyph
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = pal.accent;
    ctx.shadowBlur = 24;
    ctx.font = 'bold 96px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pal.emblem, cx, cy + 4);
    ctx.shadowBlur = 0;
    ctx.restore();

    // Art frame border
    ctx.lineWidth = 3;
    ctx.strokeStyle = border.primary + 'bb';
    this.roundRect(ctx, artX, artY, artW, artH, 18);
    ctx.stroke();

    // Nameplate banner
    const plateY = 434;
    const plateGrad = ctx.createLinearGradient(36, plateY, w - 36, plateY);
    plateGrad.addColorStop(0, '#1e2436');
    plateGrad.addColorStop(0.5, '#2b334c');
    plateGrad.addColorStop(1, '#1e2436');
    ctx.fillStyle = plateGrad;
    this.roundRect(ctx, 36, plateY, w - 72, 62, 12);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = border.primary + 'aa';
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 32px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.name.toUpperCase(), w * 0.5, plateY + 32);

    // Description / subtitle box
    const descY = 510;
    ctx.fillStyle = 'rgba(15, 20, 32, 0.88)';
    this.roundRect(ctx, 42, descY, w - 84, 124, 14);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.stroke();

    ctx.fillStyle = pal.accent;
    ctx.font = '600 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(data.archetype.toUpperCase() + ' • ' + data.rarity.toUpperCase(), w * 0.5, descY + 34);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '400 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(data.subtitle, w * 0.5, descY + 78);

    // Mana Gem (Top-Left)
    this.drawStatOrb(ctx, 64, 68, 42, '#0284c7', '#38bdf8', String(data.mana));

    // Attack Orb (Bottom-Left)
    this.drawStatOrb(ctx, 68, h - 68, 44, '#b45309', '#fbbf24', String(data.attack));

    // Health Orb (Bottom-Right)
    this.drawStatOrb(ctx, w - 68, h - 68, 44, '#991b1b', '#f87171', String(data.health));

    // Team indicator pill (Bottom-Center)
    ctx.fillStyle = data.team === 'player' ? 'rgba(56, 189, 248, 0.22)' : 'rgba(248, 113, 113, 0.22)';
    this.roundRect(ctx, w * 0.5 - 66, h - 66, 132, 30, 15);
    ctx.fill();
    ctx.fillStyle = data.team === 'player' ? '#7dd3fc' : '#fca5a5';
    ctx.font = '700 15px system-ui, -apple-system, sans-serif';
    ctx.fillText(data.team === 'player' ? 'ALLY' : 'ENEMY', w * 0.5, h - 50);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  public static createCardBackTexture(): THREE.CanvasTexture {
    const w = 256;
    const h = 360;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#0d1324';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#6366f1';
    ctx.lineWidth = 8;
    this.roundRect(ctx, 12, 12, w - 24, h - 24, 18);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(129, 140, 248, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, 68, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#818cf8';
    ctx.font = 'bold 54px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('❖', w * 0.5, h * 0.5);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private static drawStatOrb(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    colorDark: string,
    colorLight: string,
    label: string
  ): void {
    const grad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 4, x, y, r);
    grad.addColorStop(0, colorLight);
    grad.addColorStop(1, colorDark);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = 4;
    ctx.strokeStyle = '#f8fafc';
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 38px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y + 2);
  }

  private static roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
