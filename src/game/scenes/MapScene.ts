import Phaser from 'phaser';
import { KM_PER_PIXEL } from '../../services/RouteService';
import { SaveService } from '../../services/SaveService';
import { ProgressionService } from '../../services/ProgressionService';
import { DevService } from '../../services/DevService';
import { EventBus } from '../utils/EventBus';
import { fadeIn, fadeToScene, isLeaving } from '../utils/transitions';
import { notch, onGlass, plateButton } from '../utils/canvasUi';
import { isTouchDevice } from '../utils/device';
import { ensureSharedTextures } from '../entities/aircraft/render/AircraftPainter';
import { SoundEngine } from '../audio/SoundEngine';
import { distance, pixelsToKm } from '../utils/math';
import type { SettlementDefinition } from '../../types';
import { canOperate, fieldSummary } from '../../services/AirfieldService';
import { BIOMES, biomeFor } from '../world/Biomes';
import { maxRouteKm, routeBlock, routeKmBetween, GAMEPLAY_KM_PER_LORE_KM } from '../../services/RouteService';
import { schoolDone } from '../training/lessons';



interface Mote { x: number; y: number; alpha: number; sz: number; vx: number; vy: number; }

/**
 * The wasteland chart: hand-drawn-style terrain, faction territory glows,
 * dashed trade routes with distances, pulsing settlement markers, a compass
 * rose and a live header (funds, world clock, aircraft status).
 */
export class MapScene extends Phaser.Scene {
  private routeGfx!: Phaser.GameObjects.Graphics;
  private animGfx!: Phaser.GameObjects.Graphics;
  private motes: Mote[] = [];
  private t = 0;

  private touch = false;
  /** Canvas units per chart unit: 1 with a mouse, blown up for a thumb. */
  private k = 1;
  /** Where each place is drawn. */
  private spots: Record<string, { x: number; y: number }> = {};
  /** On a phone: the buttons down the right-hand side, and what the edges leave. */
  private thumb = { w: 0, h: 0, gap: 0, left: 0, side: 0, foot: 0 };

  constructor() {
    super({ key: 'MapScene' });
  }

  create(): void {
    const { width, height } = this.cameras.main;
    this.cameras.main.setBackgroundColor('#0e0b06');
    fadeIn(this);
    SoundEngine.startAmbient();
    ensureSharedTextures(this);
    this.motes = [];
    this.t = 0;
    this.tooltip = null;
    this.tooltipFor = null;

    const save = SaveService.get();
    const settlements: SettlementDefinition[] = window.gameData.settlements;
    const unlocked = save.player.unlockedSettlementIds;

    this.touch = isTouchDevice();
    this.placeChart(width, height, settlements);
    this.drawTerrain(width, height);
    this.drawTerritories(settlements, unlocked);

    // Trade routes (animated dashes drawn per frame)
    this.routeGfx = this.add.graphics();
    // Distances live on the destination markers now — see createMarker

    this.drawRangeRing(settlements, save.player.currentLocationId);

    for (const settlement of settlements) {
      this.createMarker(settlement, unlocked.includes(settlement.id));
    }

    if (this.touch) this.drawTouchChrome(width, height, save.world.gameTimestamp);
    else this.drawChrome(width, height, save.world.gameTimestamp);
    this.seedMotes(width, height);
    this.animGfx = this.add.graphics();

    // The chart is built once in create() from the save, so anything that
    // changes the save behind it — buying an aircraft, servicing, the dev
    // unlock — leaves stale markers, a stale header and settlements still
    // showing LOCKED. Rebuild when the hangar hands control back.
    const rebuild = (): void => {
      if (this.scene.isActive()) this.scene.restart();
    };
    const unsubs = [
      EventBus.on('ui:close-hangar', rebuild),
      EventBus.on('player:settlement-unlocked', rebuild),
    ];
    this.events.once('shutdown', () => unsubs.forEach(u => u()));
  }

  /**
   * Where everything is drawn.
   *
   * The places sit in the left half of the sheet. With a mouse that is fine; on
   * a phone it put six of them and all their writing under one thumb, with the
   * right of the screen empty. There the chart is blown up to fill whatever the
   * buttons leave — by the same amount both ways, so it is still a map.
   */
  private placeChart(width: number, height: number, settlements: SettlementDefinition[]): void {
    this.k = 1;
    let ox = 0, oy = 0;
    if (this.touch) {
      const inset = notch(this), edge = onGlass(this, 12);
      const t = this.thumb = {
        w: onGlass(this, 190), h: onGlass(this, 46), gap: onGlass(this, 9),
        left: Math.max(edge, inset.left), side: Math.max(edge, inset.right), foot: Math.max(edge, inset.bottom),
      };
      const xs = settlements.map(s => s.position.x), ys = settlements.map(s => s.position.y);
      const x0 = Math.min(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const half = onGlass(this, 54);   // half of the longest name
      const left = t.left + half, top = onGlass(this, 66), bottom = height - t.foot - onGlass(this, 56);
      let k = (bottom - top) / (y1 - y0);
      for (const s of settlements) {
        if (s.position.x === x0) continue;
        // The buttons stand at the foot of the right-hand side
        const right = width - t.side - (s.position.y > (y0 + y1) / 2 ? t.w + t.gap : 0);
        k = Math.min(k, (right - half - left) / (s.position.x - x0));
      }
      this.k = Phaser.Math.Clamp(k, 1, 1.5);
      ox = left - x0 * this.k;
      oy = (top + bottom - (y0 + y1) * this.k) / 2;
    }
    this.spots = Object.fromEntries(settlements.map(s => [
      s.id, { x: ox + s.position.x * this.k, y: oy + s.position.y * this.k },
    ]));
  }

  private at(s: SettlementDefinition): { x: number; y: number } { return this.spots[s.id]; }

  update(_time: number, delta: number): void {
    this.t += delta / 1000;
    const { width, height } = this.cameras.main;
    const save = SaveService.get();
    const settlements: SettlementDefinition[] = window.gameData.settlements;
    const unlocked = save.player.unlockedSettlementIds;

    // Animated dashed routes. The legs you can actually fly right now — the
    // ones leaving your current field — are drawn live; the rest are faint,
    // so the chart reads as "here is where you can go from here".
    this.routeGfx.clear();
    const offset = (this.t * 14) % 16;
    const hereId = save.player.currentLocationId;
    const pairs = this.routePairs(settlements, unlocked);
    const active = SaveService.getActiveAircraft().def;
    for (const [a, b] of pairs) {
      // Live only if it leaves from here AND this aircraft can actually do it
      const flyable = (a.id === hereId || b.id === hereId) && routeBlock(active, a, b) === null;
      const from = this.at(a), to = this.at(b);
      this.dashedLine(this.routeGfx, from.x, from.y, to.x, to.y, 7, 9, offset, flyable);
    }

    // Drifting dust motes
    this.animGfx.clear();
    for (const m of this.motes) {
      m.x += m.vx; m.y += m.vy;
      if (m.x < 0) m.x += width; else if (m.x > width) m.x -= width;
      if (m.y < 40) m.y = height - 20; else if (m.y > height) m.y = 40;
      this.animGfx.fillStyle(0xdd9944, m.alpha);
      this.animGfx.fillRect(m.x, m.y, m.sz, m.sz);
    }
  }

  // ── Terrain & decoration ───────────────────────────────────────────────────

  /**
   * The chart as a physical object: a survey sheet lying on a hangar table
   * under one lamp.
   *
   * It used to be a flat wash plus a grid plus a handful of chevrons at
   * hardcoded coordinates — which, now that the canvas is device-shaped, also
   * meant the "mountains" bunched into a corner on a wide screen and fell off
   * the edge on a narrow one. Everything here is derived from width/height and
   * from one seeded RNG, so the same chart is drawn at any size.
   *
   * The direction is a single warm light source. A lamp pool sits off-centre,
   * everything falls into shadow toward the corners, and — the part that makes
   * it read as PAPER rather than a dark rectangle — the grid, the ink and the
   * grain all fade with distance from that lamp. Flat lighting is what made it
   * look like a screen; one light makes it look like a thing on a table.
   */
  private drawTerrain(width: number, height: number): void {
    const g = this.add.graphics();
    const rnd = mulberry32(0x5eed); // one seed: the wasteland is always the same

    // The lamp: off-centre, high and left, the way a task lamp actually sits.
    const lampX = width * 0.34, lampY = height * 0.30;
    const lampR = Math.hypot(width, height) * 0.62;
    /** 1 in the middle of the pool, 0 out in the corners. */
    const lit = (x: number, y: number): number =>
      Phaser.Math.Clamp(1 - Math.hypot(x - lampX, y - lampY) / lampR, 0, 1);

    // ── Paper ────────────────────────────────────────────────────────────
    g.fillStyle(0x151009, 1);
    g.fillRect(0, 0, width, height);
    // Lamp pool, built from concentric ellipses so it is a real gradient
    for (let i = 26; i >= 1; i--) {
      const t = i / 26;
      g.fillStyle(0x8a7038, 0.052 * (1 - t) + 0.005);
      g.fillEllipse(lampX, lampY, lampR * 2.05 * t, lampR * 1.62 * t);
    }
    // A hot core right under the bulb, or the pool reads as a flat wash
    for (let i = 8; i >= 1; i--) {
      g.fillStyle(0xc9a45a, 0.020);
      g.fillEllipse(lampX, lampY, lampR * 0.30 * (i / 8), lampR * 0.23 * (i / 8));
    }

    // Paper grain — coarse in the light, lost in the shadow
    for (let i = 0; i < 1500; i++) {
      const x = rnd() * width, y = rnd() * height;
      const l = lit(x, y);
      if (l < 0.06) continue;
      g.fillStyle(rnd() < 0.5 ? 0x6f5f3c : 0x0d0a05, 0.05 + l * 0.09);
      g.fillRect(x, y, 1.3, 1.3);
    }

    // ── Fold creases: the signature. A crease is a dark valley with a lit
    // ridge beside it, which is the whole reason it reads as folded paper.
    const crease = (x1: number, y1: number, x2: number, y2: number): void => {
      const steps = 34;
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps, t1 = (i + 1) / steps;
        const ax = x1 + (x2 - x1) * t0, ay = y1 + (y2 - y1) * t0;
        const bx = x1 + (x2 - x1) * t1, by = y1 + (y2 - y1) * t1;
        const l = lit((ax + bx) / 2, (ay + by) / 2);
        g.lineStyle(2.2, 0x080603, 0.16 + l * 0.20);
        g.lineBetween(ax, ay, bx, by);
        g.lineStyle(1.1, 0xa08f63, 0.05 + l * 0.16);
        g.lineBetween(ax + 1.6, ay + 1.2, bx + 1.6, by + 1.2);
      }
    };
    crease(width * 0.335, 0, width * 0.352, height);
    crease(width * 0.678, 0, width * 0.661, height);
    crease(0, height * 0.507, width, height * 0.492);

    // ── Survey grid, lit ─────────────────────────────────────────────────
    const step = 54;
    for (let x = step; x < width; x += step) {
      for (let y = 0; y < height; y += 18) {
        const l = lit(x, y + 9);
        if (l < 0.04) continue;
        g.lineStyle(1, 0x544323, 0.08 + l * 0.50);
        g.lineBetween(x, y, x, y + 18);
      }
    }
    for (let y = step; y < height; y += step) {
      for (let x = 0; x < width; x += 18) {
        const l = lit(x + 9, y);
        if (l < 0.04) continue;
        g.lineStyle(1, 0x544323, 0.08 + l * 0.50);
        g.lineBetween(x, y, x + 18, y);
      }
    }

    /*
     * ── Relief: shaded peaks and contours, the way a survey sheet shows ──
     *
     * The ranges were rows of bare chevrons — "^ ^ ^", which read as typing
     * rather than terrain. Each peak is now a little solid: a flank catching
     * the lamp, a flank in shadow with hachures down it, an inked ridge line
     * — and each range sits inside a couple of loose contour lines, which is
     * what makes a sheet of paper read as a MAP of something. Same seeded
     * positions as before, so the chart's geography has not moved.
     */
    const ranges = 7;
    for (let r = 0; r < ranges; r++) {
      const rx = width * (0.06 + rnd() * 0.88);
      const ry = height * (0.10 + rnd() * 0.78);
      const len = 5 + Math.floor(rnd() * 5);
      const slope = (rnd() - 0.5) * 0.7;
      const spacing = width * 0.026;
      // Contours round the whole range, drawn first so the peaks sit on them
      {
        const mx = rx + (len - 1) * spacing * 0.5, my = ry + (len - 1) * slope * spacing * 0.5 - 4;
        const ex = (len - 1) * spacing * 0.5 + 26, ey = 22 + Math.abs(slope) * spacing * len * 0.4;
        const ang = Math.atan(slope);
        for (const [k, a0] of [[1, 0.2], [1.45, 0.13], [1.9, 0.08]] as const) {
          const l = lit(mx, my);
          g.lineStyle(1, 0x6a5228, a0 + l * a0 * 1.6);
          g.beginPath();
          const steps = 40;
          for (let i = 0; i <= steps; i++) {
            const t = (i / steps) * Math.PI * 2;
            const wob = 1 + (Math.sin(t * 3 + r * 1.7 + k) * 0.08 + Math.sin(t * 5 + r) * 0.05);
            const px = Math.cos(t) * ex * k * wob, py = Math.sin(t) * ey * k * wob;
            const x = mx + px * Math.cos(ang) - py * Math.sin(ang);
            const y = my + px * Math.sin(ang) + py * Math.cos(ang);
            if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
          }
          g.strokePath();
        }
      }
      // Peaks, back to front so the nearer ones overlap the further. Their
      // jitter has its own seed: drawing from `rnd` would move every range
      // after this one.
      const jit = mulberry32(0xbeef + r * 977);
      const peaks: Array<[number, number, number, number]> = [];
      for (let i = 0; i < len; i++) {
        const cx = rx + i * spacing + (jit() - 0.5) * spacing * 0.4;
        const cy = ry + i * slope * spacing + (jit() - 0.5) * 8;
        const h = 9 + jit() * 9 + (i > 0 && i < len - 1 ? 4 : 0);
        const w = 8 + h * 0.45;
        if (cx < 10 || cx > width - 10) continue;
        peaks.push([cx, cy, h, w]);
      }
      peaks.sort((a, b) => a[1] - b[1]);
      for (const [cx, cy, h, w] of peaks) {
        const l = lit(cx, cy);
        const tipX = cx - w * 0.12;
        // The flank toward the lamp (up and to the left) catches the light…
        g.fillStyle(0x9a7c44, 0.18 + l * 0.34);
        g.fillTriangle(cx - w, cy, tipX, cy - h, cx - w * 0.05, cy);
        // …the far flank is in its own shadow
        g.fillStyle(0x1e160a, 0.4 + l * 0.3);
        g.fillTriangle(cx - w * 0.05, cy, tipX, cy - h, cx + w, cy);
        // Hachures down the shaded flank
        g.lineStyle(1, 0x3a2c12, 0.22 + l * 0.4);
        for (let k = 1; k < 4; k++) {
          const f = k / 4;
          g.lineBetween(tipX + (w * 1.12) * f * 0.55, cy - h + h * f, tipX + (w * 1.12) * f * 0.55 + 3, cy - 1);
        }
        // The ridge line in ink
        g.lineStyle(1.3, 0x7a5f28, 0.35 + l * 0.6);
        g.lineBetween(cx - w, cy, tipX, cy - h);
        g.lineBetween(tipX, cy - h, cx + w, cy);
      }
    }

    // ── Dry riverbed, drawn across whatever width the chart happens to be ──
    const riverY = height * 0.70;
    const amp = height * 0.075;
    for (const [off, w, a] of [[0, 2, 0.85], [7, 1, 0.45]] as const) {
      g.beginPath();
      g.moveTo(-10, riverY + off);
      for (let x = -10; x <= width + 10; x += 22) {
        const y = riverY + off + Math.sin(x * 0.011) * amp + Math.sin(x * 0.031) * amp * 0.3;
        g.lineTo(x, y);
      }
      g.lineStyle(w, 0x33280f, a * (0.4 + lit(width / 2, riverY) * 0.6));
      g.strokePath();
    }

    // Salt flat
    g.fillStyle(0x2b2212, 0.45);
    g.fillEllipse(width * 0.63, height * 0.88, width * 0.26, height * 0.11);

    // ── Irradiated zone: hatched and ringed, pinned to the top-right ──────
    /*
     * Placed in the emptiest part of the chart, not at a fixed corner.
     *
     * Pinned top-right it sat under the HANGAR button; moved down-left by
     * hand it landed squarely on Cinder Flats. Both were guesses about a
     * canvas whose width follows the device. Searching a coarse grid for the
     * point furthest from every settlement and every piece of chrome puts it
     * somewhere genuinely empty at any size.
     */
    let zx = width * 0.5, zy = height * 0.5, bestD = -1;
    const places = window.gameData.settlements.map(p2 => this.at(p2));
    for (let gx = 0.12; gx <= 0.88; gx += 0.04) {
      for (let gy2 = 0.2; gy2 <= 0.82; gy2 += 0.04) {
        const x = width * gx, y = height * gy2;
        let d = Infinity;
        for (const q of places) d = Math.min(d, Math.hypot(q.x - x, q.y - y));
        // Keep off the chrome: the header, the hangar corner, the compass
        if (y < 120 || (x > width - 260 && y < 190) || (x > width - 150 && y > height - 150)) continue;
        if (this.touch && x > width - this.thumb.side - this.thumb.w - 70) continue;
        if (d > bestD) { bestD = d; zx = x; zy = y; }
      }
    }
    const zr = Math.min(56, height * 0.11);
    g.lineStyle(1, 0x6a3a14, 0.42);
    for (let i = -6; i <= 6; i++) {
      const o = i * 13;
      g.lineBetween(zx - zr + o, zy - zr, zx + zr + o, zy + zr);
    }
    g.lineStyle(1.4, 0x7a4a1c, 0.7);
    g.strokeCircle(zx, zy, zr);

    // ── Edges: the lamp cannot reach the corners ─────────────────────────
    for (let i = 0; i < 40; i++) {
      const t = i / 40;
      g.lineStyle(3, 0x000000, 0.055 * (1 - t));
      g.strokeRect(t * 26, t * 26, width - t * 52, height - t * 52);
    }
  }

  private drawTerritories(settlements: SettlementDefinition[], unlocked: string[]): void {
    /*
     * ── Regions ─────────────────────────────────────────────────────────
     *
     * Every place now has its own country in flight — rust mesas, drowned
     * coast, black ash, alpine — and the chart showed none of it: one murky
     * brown sheet with six dots on it. A wide wash of each biome's own land
     * colour under each settlement makes the map read as six different
     * places, and it is the same colour you will see out of the window.
     */
    // Strong enough to change what the chart reads as, not just tint it.
    // One smooth wash each: seven stacked circles showed as seven rings.
    // Laid first, so the water and snow marks below sit on top of it.
    const smooth = this.textures.exists('px_soft');
    if (smooth) {
      for (const s of settlements) {
        this.add.image(this.at(s).x, this.at(s).y, 'px_soft')
          .setDisplaySize(330 * this.k, 330 * this.k).setTint(BIOMES[biomeFor(s.id)].palette.hillLight)
          .setAlpha(unlocked.includes(s.id) ? 0.68 : 0.4);
      }
    }
    const rg = this.add.graphics();
    for (const s of settlements) {
      const biome = BIOMES[biomeFor(s.id)];
      const land = biome.palette.hillLight;
      const open = unlocked.includes(s.id);
      const { x: px, y: py } = this.at(s);
      if (!smooth) {
        for (let k = 7; k >= 1; k--) {
          rg.fillStyle(land, (open ? 0.085 : 0.05) * (8 - k) / 7 * 1.6);
          rg.fillCircle(px, py, 18 + k * 17);
        }
      }
      // The drowned coast gets water on the chart too — it is the whole point
      if (biome.shape.water > 0.2) {
        rg.lineStyle(2, 0x3a7d92, open ? 0.45 : 0.22);
        for (let i = 0; i < 5; i++) {
          const a0 = i * 1.25 + 0.4;
          rg.beginPath();
          rg.moveTo(px + Math.cos(a0) * 34, py + Math.sin(a0) * 22);
          rg.lineTo(px + Math.cos(a0) * 92, py + Math.sin(a0) * 58);
          rg.strokePath();
        }
      }
      // High country: snow marks
      if (biome.shape.caps > 0.8) {
        rg.fillStyle(0xe8f0ff, open ? 0.35 : 0.16);
        for (let i = 0; i < 6; i++) {
          const a0 = i * 1.05 + 0.2;
          rg.fillTriangle(
            px + Math.cos(a0) * 58 - 6, py + Math.sin(a0) * 40 + 4,
            px + Math.cos(a0) * 58 + 6, py + Math.sin(a0) * 40 + 4,
            px + Math.cos(a0) * 58, py + Math.sin(a0) * 40 - 6,
          );
        }
      }
    }

    for (const s of settlements) {
      const faction = window.gameData.factions.find(f => f.id === s.factionId);
      const color = faction ? parseInt(faction.color.replace('#', ''), 16) : 0x888888;
      const img = this.add.image(this.at(s).x, this.at(s).y, 'px_soft')
        .setScale(unlocked.includes(s.id) ? 11 : 7)
        .setTint(color)
        .setAlpha(unlocked.includes(s.id) ? 0.10 : 0.05);
      // Slow territorial "breathing"
      this.tweens.add({
        targets: img,
        alpha: img.alpha * 0.6,
        duration: 2600 + Math.random() * 1200,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut',
      });
    }
  }

  /**
   * How far the aircraft you are flying can go from here, drawn on the chart.
   *
   * The whole range system — the reason a bigger aircraft is worth buying —
   * was invisible on the one screen where you plan: you found out a place was
   * out of reach by clicking it. A ring around YOU ARE HERE answers it at a
   * glance, and when you buy something with longer legs the ring visibly
   * grows, which is the upgrade you paid for.
   */
  private drawRangeRing(settlements: SettlementDefinition[], hereId: string): void {
    const here = settlements.find(x => x.id === hereId);
    if (!here) return;
    const def = SaveService.getActiveAircraft().def;
    // gameplay km -> lore km -> chart px
    const r = (maxRouteKm(def) / GAMEPLAY_KM_PER_LORE_KM) / KM_PER_PIXEL * this.k;
    const { x: hx, y: hy } = this.at(here);
    const g = this.add.graphics();
    g.fillStyle(0xffd080, 0.035);
    g.fillCircle(hx, hy, r);
    // Dashed edge, so it reads as a limit rather than another territory
    const segs = Math.max(24, Math.round(r / 7));
    g.lineStyle(1.5, 0xffd080, 0.45);
    for (let i = 0; i < segs; i += 2) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      g.beginPath();
      g.moveTo(hx + Math.cos(a0) * r, hy + Math.sin(a0) * r);
      g.lineTo(hx + Math.cos(a1) * r, hy + Math.sin(a1) * r);
      g.strokePath();
    }
    // Labelled on its top edge, clear of the reticle
    const label = this.add.text(hx, hy - r - 4, `${def.name} range`, {
      fontSize: this.touch ? `${onGlass(this, 11)}px` : '10px', color: '#c8a868', fontFamily: 'monospace',
    }).setOrigin(0.5, 1).setAlpha(0.8);
    // A long-legged aeroplane's ring runs off the top of a phone's sheet, and
    // near an edge the name would be cut in half
    if (this.touch) {
      label.setX(Math.max(this.thumb.left + label.width / 2, hx));
      if (label.y - label.height < onGlass(this, 58)) label.destroy();
    }
  }

  private routePairs(
    settlements: SettlementDefinition[],
    unlocked: string[],
  ): Array<[SettlementDefinition, SettlementDefinition]> {
    const open = settlements.filter(s => unlocked.includes(s.id));
    const pairs: Array<[SettlementDefinition, SettlementDefinition]> = [];
    for (let i = 0; i < open.length; i++) {
      for (let j = i + 1; j < open.length; j++) pairs.push([open[i], open[j]]);
    }
    return pairs;
  }

  private dashedLine(
    g: Phaser.GameObjects.Graphics,
    x1: number, y1: number, x2: number, y2: number,
    dash: number, gap: number, offset: number,
    active = false,
  ): void {
    const len = Phaser.Math.Distance.Between(x1, y1, x2, y2);
    const nx = (x2 - x1) / len, ny = (y2 - y1) / len;
    g.lineStyle(active ? 2 : 1.2, active ? 0xffd080 : 0x8a6a3a, active ? 0.8 : 0.3);
    for (let d = -offset; d < len; d += dash + gap) {
      const a = Math.max(0, d), b = Math.min(len, d + dash);
      if (b <= a) continue;
      g.lineBetween(x1 + nx * a, y1 + ny * a, x1 + nx * b, y1 + ny * b);
    }
  }

  // ── Markers ────────────────────────────────────────────────────────────────

  private createMarker(settlement: SettlementDefinition, unlocked: boolean): void {
    const { x, y } = this.at(settlement);
    const container = this.add.container(x, y);
    const m = this.touch ? 1.25 : 1;

    const faction = window.gameData.factions.find(f => f.id === settlement.factionId);
    const colorHex = faction ? parseInt(faction.color.replace('#', ''), 16) : 0x888888;
    const isHere = ProgressionService.canDepartFrom(settlement.id);

    // ── "You are here": the aircraft's actual position on the chart ────────
    if (isHere) {
      const halo = this.add.graphics();
      halo.lineStyle(2, 0xffd080, 0.9);
      halo.strokeCircle(0, 0, 26);
      halo.lineStyle(1, 0xffd080, 0.35);
      halo.strokeCircle(0, 0, 33);
      // Bracket ticks, like a targeting reticle
      halo.lineStyle(2, 0xffd080, 0.9);
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as Array<[number, number]>) {
        halo.lineBetween(dx * 26, dy * 26, dx * 34, dy * 26);
        halo.lineBetween(dx * 26, dy * 26, dx * 26, dy * 34);
      }
      container.add(halo.setScale(m));
      this.tweens.add({
        targets: halo, alpha: 0.45, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.easeInOut',
      });

      if (!this.touch) {
        const youAreHere = this.add.text(0, -42, '✈  YOU ARE HERE', {
          fontSize: '11px', color: '#ffd080', fontFamily: 'monospace',
          fontStyle: 'bold', letterSpacing: 1,
          backgroundColor: '#0a0804', padding: { x: 6, y: 3 },
        }).setOrigin(0.5);
        container.add(youAreHere);
      }
    }

    // Pulse ring (unlocked only)
    if (unlocked) {
      const ring = this.add.circle(0, 0, 11).setStrokeStyle(1.5, colorHex, 0.8).setScale(m);
      container.add(ring);
      this.tweens.add({
        targets: ring,
        scale: 2.1 * m,
        alpha: 0,
        duration: 1800,
        repeat: -1,
        ease: 'Sine.easeOut',
      });
    }

    // Marker: fortified-town glyph — dot + wall ticks
    const dot = this.add.graphics().setScale(m);
    const drawDot = (hover: boolean): void => {
      dot.clear();
      dot.fillStyle(hover ? 0xffd080 : unlocked ? colorHex : 0x3a3a34, 1);
      dot.fillCircle(0, 0, hover ? 12 : 10);
      dot.lineStyle(2, 0xffffff, unlocked ? 0.6 : 0.15);
      dot.strokeCircle(0, 0, hover ? 12 : 10);
      // Wall ticks around the town
      dot.lineStyle(1.5, hover ? 0xffd080 : unlocked ? colorHex : 0x3a3a34, 0.8);
      for (let a = 0; a < 8; a++) {
        const rad = (a / 8) * Math.PI * 2;
        dot.lineBetween(
          Math.cos(rad) * 15, Math.sin(rad) * 15,
          Math.cos(rad) * 18, Math.sin(rad) * 18,
        );
      }
    };
    drawDot(false);
    if (this.touch) {
      container.add(dot);
      this.labelForThumb(container, settlement, unlocked, isHere, drawDot);
      return;
    }

    // The position reticle reaches ±34, so the name has to clear it
    // Locked names were #4a4030 on a brown chart — genuinely unreadable.
    const label = this.add.text(0, isHere ? 38 : 22, settlement.name, {
      fontSize: '12px',
      color: unlocked ? '#e8d5b7' : '#8a7a5a',
      fontFamily: 'monospace',
    }).setOrigin(0.5, 0);

    // The runway is the thing that decides whether you can go, so it belongs
    // on the chart next to the name — not buried in a refusal message.
    const active = SaveService.getActiveAircraft().def;
    const verdict = canOperate(active, settlement);
    // The strip length decides whether you can land there; it was #7a6a48
    // at 9 px on a brown chart, which is to say unreadable
    const strip = this.add.text(0, (isHere ? 38 : 22) + 14,
      `▭ ${settlement.field.runwayM} m${verdict.ok ? '' : '  ✕'}`, {
      fontSize: '10px',
      color: !unlocked ? '#5a5040' : verdict.ok ? '#b09a6a' : '#c8704a',
      fontFamily: 'monospace',
    }).setOrigin(0.5, 0);

    container.add([dot, label, strip]);

    /*
     * How far it is from here, on the place itself. The distances used to
     * float in boxes halfway along every route — fifteen of them, most about
     * legs that do not start where you are, and the short ones sat on top of
     * the markers. Each destination now says its own distance from you,
     * amber if this aircraft can make it and rust with a cross if it cannot.
     */
    const here = window.gameData.settlements.find(s => s.id === SaveService.get().player.currentLocationId);
    if (unlocked && here && !isHere) {
      const km = Math.round(pixelsToKm(
        distance(here.position.x, here.position.y, settlement.position.x, settlement.position.y), KM_PER_PIXEL,
      ));
      const block = routeBlock(active, here, settlement);
      const tooFar = block?.reason === 'range';
      const dist = this.add.text(0, (isHere ? 38 : 22) + 27, tooFar ? `${km} km · out of range` : `${km} km from here`, {
        fontSize: '10px', color: tooFar ? '#c47452' : '#d8b878', fontFamily: 'monospace',
      }).setOrigin(0.5, 0);
      container.add(dist);
    }

    if (!unlocked) {
      // Say what it takes, at the place itself — not just "LOCKED"
      const need = ProgressionService.requirementFor(settlement.id) ?? '';
      const lock = this.add.text(0, (isHere ? 38 : 22) + 27, `🔒 ${need}`, {
        fontSize: '10px', color: '#c8a868', fontFamily: 'monospace',
      }).setOrigin(0.5, 0);
      container.add(lock);
      return;
    }

    container.setInteractive(new Phaser.Geom.Circle(0, 0, 20), Phaser.Geom.Circle.Contains);
    container.on('pointerover', () => { drawDot(true); this.showTooltip(settlement); });
    container.on('pointerout', () => { drawDot(false); this.hideTooltip(); });
    container.on('pointerdown', () => {
      // Contracts leave from where the aircraft actually is. Clicking a
      // settlement you are not standing at used to silently teleport you
      // there and fly its board, which made the whole chart meaningless.
      if (!ProgressionService.canDepartFrom(settlement.id)) {
        SoundEngine.warn();
        const here = ProgressionService.currentLocation();
        EventBus.emit('ui:show-notification', {
          message: `Your aircraft is at ${here?.name ?? 'another field'} — fly a contract to ${settlement.name} to move it.`,
          type: 'warning',
        });
        return;
      }
      SoundEngine.click();
      this.openBoard(settlement.id);
    });
  }

  /** The contracts and services at the place you are standing in. */
  private openBoard(settlementId: string): void {
    if (isLeaving(this)) return;
    EventBus.emit('scene:open-preflight', { settlementId });
    fadeToScene(this, 'PreFlightScene', { settlementId });
  }

  /**
   * A place on a phone's chart: its name, and the one thing that decides
   * whether you go. The strip, the faction and what opens it are a tap away —
   * four lines of six-point type under every marker told nobody anything.
   */
  private labelForThumb(
    container: Phaser.GameObjects.Container, settlement: SettlementDefinition,
    unlocked: boolean, isHere: boolean, drawDot: (lit: boolean) => void,
  ): void {
    const here = ProgressionService.currentLocation();
    const block = unlocked && here && !isHere ? routeBlock(SaveService.getActiveAircraft().def, here, settlement) : null;
    // The distance you will fly, the one the contracts quote
    const km = here ? Math.round(routeKmBetween(here, settlement)) : 0;
    const [note, ink] = isHere ? ['You are here', '#ffd080']
      : !unlocked ? ['Locked', '#a8956a']
        : block?.reason === 'range' ? [`${km} km, too far`, '#f09a70']
          : block ? ['Strip too short', '#f09a70'] : [`${km} km`, '#e0c088'];
    const size = onGlass(this, 11), pitch = size * 1.15, clear = isHere ? 47 : 27;
    // Under the marker, unless a neighbour just below would be written across
    const p = this.at(settlement);
    const crowded = window.gameData.settlements.some(o => {
      const q = this.at(o);
      return q.y > p.y && q.y - p.y < 100 && Math.abs(q.x - p.x) < 140;
    });
    const top = crowded ? -clear - pitch * 2 : clear;
    const line = (y: number, t: string, color: string, bold: boolean): Phaser.GameObjects.Text =>
      this.add.text(0, y, t, {
        fontSize: `${size}px`, color, fontFamily: 'monospace', fontStyle: bold ? 'bold' : 'normal',
        stroke: '#0e0b06', strokeThickness: 4,
      }).setOrigin(0.5, 0);
    const name = line(top, settlement.name, unlocked ? '#f0e0c4' : '#a8956a', true);
    const under = line(top + pitch, note, ink, false);
    container.add([name, under]);

    // The writing counts as the place: a thumb goes for the name as often as the dot
    const reach = onGlass(this, 26), half = Math.max(reach, name.width / 2);
    const y0 = Math.min(-reach, top), y1 = Math.max(reach, under.y + under.height);
    container.setInteractive(new Phaser.Geom.Rectangle(-half, y0, half * 2, y1 - y0), Phaser.Geom.Rectangle.Contains);
    let pressed = false, wasOpen = false;
    container.on('pointerdown', () => { pressed = true; wasOpen = this.tooltipFor === settlement.id; drawDot(true); });
    container.on('pointerout', () => { pressed = false; drawDot(false); });
    container.on('pointerup', () => {
      drawDot(false);
      if (!pressed || isLeaving(this)) return;
      pressed = false;
      SoundEngine.click();
      if (isHere) this.openBoard(settlement.id);
      else if (!wasOpen) this.showTooltip(settlement);
    });
  }

  /**
   * A phone's chart furniture: where you are and what is next along the top,
   * the three places to go stacked where the right thumb already is.
   *
   * The desktop chart also has a title, a compass and a scale bar. They are
   * dressing, and there is no room here for dressing.
   */
  private drawTouchChrome(width: number, height: number, gameTimestamp: number): void {
    const save = SaveService.get();
    const { owned, def } = SaveService.getActiveAircraft();
    const t = this.thumb;
    const bar = onGlass(this, 34), mid = bar / 2, gap = onGlass(this, 16);
    const g = this.add.graphics();
    g.fillStyle(0x0a0804, 0.85);
    g.fillRect(0, 0, width, bar);
    g.lineStyle(1, 0x3a2a10, 1);
    g.lineBetween(0, bar, width, bar);
    const text = (x: number, y: number, s: string, px: number, color: string, bold = false): Phaser.GameObjects.Text =>
      this.add.text(x, y, s, {
        fontSize: `${onGlass(this, px)}px`, color, fontFamily: 'monospace', fontStyle: bold ? 'bold' : 'normal',
      }).setOrigin(0, 0.5);

    const here = ProgressionService.currentLocation(save);
    const title = text(t.left, mid, `At ${here?.name ?? 'an unknown field'}`, 13, '#ffd080', true);
    // Right to left: the money, then what the aeroplane needs
    let x = width - t.side;
    const fromRight = (o: Phaser.GameObjects.Text): Phaser.GameObjects.Text => {
      o.setOrigin(1, 0.5).setX(x);
      x -= o.width + gap;
      return o;
    };
    const money = fromRight(text(0, mid, `₢ ${save.player.money.toLocaleString()}`, 14, '#ffd080', true));
    this.events.once('shutdown', EventBus.on('player:money-changed', ({ amount }) => {
      money.setText(`₢ ${amount.toLocaleString()}`);
    }));
    const hull = Math.round(owned.integrity), fuel = Math.round((owned.fuel / def.stats.fuelCapacity) * 100);
    const tone = (v: number): string => (v < 25 ? '#ff7a5a' : v < 60 ? '#ffd080' : '#b0a07c');
    fromRight(text(0, mid, `Hull ${hull}%`, 11.5, tone(hull)));
    fromRight(text(0, mid, `Fuel ${fuel}%`, 11.5, tone(fuel)));
    // The date goes in whatever is left between them, or not at all
    const day = Math.floor(gameTimestamp / 1440) + 1;
    const two = (v: number): string => String(v).padStart(2, '0');
    const clock = text(0, mid, `Day ${day}, ${two(Math.floor((gameTimestamp % 1440) / 60))}:${two(gameTimestamp % 60)}`, 11.5, '#8a7a5a');
    const from = title.x + title.width + gap;
    if (x - from < clock.width) clock.destroy();
    else clock.setOrigin(0.5).setX((from + x) / 2);

    const hint = ProgressionService.nextUnlockHint(save);
    text(t.left, bar + onGlass(this, 7),
      hint ? `Next: ${hint}` : 'Every destination is open.', 11.5, '#d8b878')
      .setOrigin(0, 0).setWordWrapWidth(width * 0.55);

    // ── Where to go ─────────────────────────────────────────────────────────
    const contracts: [string, () => void] = ['Contracts', () => { if (here) this.openBoard(here.id); }];
    const hangar: [string, () => void] = ['Hangar', () => EventBus.emit('ui:open-hangar')];
    const school: [string, () => void] = ['Flight school', () => EventBus.emit('ui:open-flight-school')];
    // Whichever comes next for this pilot is the lit one
    const order = schoolDone(save.player.stats) ? [contracts, hangar, school] : [school, contracts, hangar];
    order.forEach(([label, go], i) => plateButton(
      this, width - t.side - t.w / 2, height - t.foot - t.h / 2 - (order.length - 1 - i) * (t.h + t.gap), label, go,
      { w: t.w, h: t.h, size: onGlass(this, i === 0 ? 15 : 13.5), kind: i === 0 ? 'main' : 'plain' },
    ));
    if (DevService.enabled) {
      text(width - t.side, bar + onGlass(this, 16), 'DEV: unlock all', 11, '#88ccff').setOrigin(1, 0.5)
        .setInteractive({ useHandCursor: true })
        .on('pointerup', () => {
          EventBus.emit('ui:show-notification', { message: DevService.unlockEverything(), type: 'success' });
          this.scene.restart();
        });
    }

    // A place's details stay up until the next touch, wherever it lands
    this.input.on('pointerdown', () => this.hideTooltip());
  }

  // ── Chrome: header, compass, scale bar ─────────────────────────────────────

  private drawChrome(width: number, height: number, gameTimestamp: number): void {
    const save = SaveService.get();
    const { owned, def } = SaveService.getActiveAircraft();

    // Header bar
    const bar = this.add.graphics();
    bar.fillStyle(0x0a0804, 0.85);
    bar.fillRect(0, 0, width, 34);
    bar.lineStyle(1, 0x3a2a10, 1);
    bar.lineBetween(0, 34, width, 34);

    this.add.text(14, 17, 'WASTELAND CHART', {
      fontSize: '13px', color: '#ffd080', fontFamily: 'monospace', fontStyle: 'bold', letterSpacing: 3,
    }).setOrigin(0, 0.5);

    const day = Math.floor(gameTimestamp / 1440) + 1;
    const hh = String(Math.floor((gameTimestamp % 1440) / 60)).padStart(2, '0');
    const mm = String(gameTimestamp % 60).padStart(2, '0');
    this.add.text(width / 2, 17, `DAY ${day} · ${hh}:${mm}`, {
      fontSize: '12px', color: '#8a7a5a', fontFamily: 'monospace',
    }).setOrigin(0.5);

    const status = `${def.name}  ⛽${Math.round((owned.fuel / def.stats.fuelCapacity) * 100)}%  ⚙${Math.round(owned.integrity)}%`;
    this.add.text(width - 170, 17, status, {
      fontSize: '11px', color: '#8a7a5a', fontFamily: 'monospace',
    }).setOrigin(1, 0.5);

    const moneyText = this.add.text(width - 16, 17, `₢ ${save.player.money.toLocaleString()}`, {
      fontSize: '15px', color: '#ffd080', fontFamily: 'monospace', fontStyle: 'bold',
    }).setOrigin(1, 0.5);
    const unsubMoney = EventBus.on('player:money-changed', ({ amount }) => {
      moneyText.setText(`₢ ${amount.toLocaleString()}`);
    });
    this.events.once('shutdown', unsubMoney);

    // Compass rose
    const cg = this.add.graphics();
    const cx = width - 60, cy = height - 70;
    cg.lineStyle(1, 0x5a4a20, 0.8);
    cg.strokeCircle(cx, cy, 26);
    cg.strokeCircle(cx, cy, 20);
    cg.lineStyle(1.5, 0x8a6a3a, 0.9);
    cg.lineBetween(cx, cy + 22, cx, cy - 22);
    cg.lineBetween(cx - 22, cy, cx + 22, cy);
    cg.fillStyle(0xffd080, 0.9);
    cg.fillTriangle(cx - 4, cy - 14, cx + 4, cy - 14, cx, cy - 26);
    this.add.text(cx, cy - 38, 'N', {
      fontSize: '11px', color: '#ffd080', fontFamily: 'monospace',
    }).setOrigin(0.5);

    // ── Hangar: the only place the money you earn has to go ────────────────
    const hangarBtn = this.add.text(width - 16, 52, '⌂  HANGAR', {
      fontSize: '13px', color: '#ffd080', fontFamily: 'monospace',
      backgroundColor: '#1a1409', padding: { x: 10, y: 5 },
    }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true });
    hangarBtn.on('pointerover', () => hangarBtn.setStyle({ color: '#fff0c0' }));
    hangarBtn.on('pointerout',  () => hangarBtn.setStyle({ color: '#ffd080' }));
    hangarBtn.on('pointerdown', () => {
      SoundEngine.click();
      EventBus.emit('ui:open-hangar');
    });

    // ── Flight school: the lessons, and the way to the contract board ──────
    const schoolBtn = this.add.text(width - 16, 82, '✈  FLIGHT SCHOOL', {
      fontSize: '13px', color: '#ffd080', fontFamily: 'monospace',
      backgroundColor: '#1a1409', padding: { x: 10, y: 5 },
    }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true });
    schoolBtn.on('pointerover', () => schoolBtn.setStyle({ color: '#fff0c0' }));
    schoolBtn.on('pointerout',  () => schoolBtn.setStyle({ color: '#ffd080' }));
    schoolBtn.on('pointerdown', () => {
      SoundEngine.click();
      EventBus.emit('ui:open-flight-school');
    });

    // DEV: grant everything, so the later content can be inspected without
    // playing thirty contracts to reach it.
    if (DevService.enabled) {
      const devBtn = this.add.text(width - 16, 112, 'DEV: UNLOCK ALL', {
        fontSize: '11px', color: '#88ccff', fontFamily: 'monospace',
        backgroundColor: '#0d1420', padding: { x: 8, y: 4 },
      }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true });
      devBtn.on('pointerdown', () => {
        SoundEngine.click();
        EventBus.emit('ui:show-notification', {
          message: DevService.unlockEverything(), type: 'success',
        });
        this.scene.restart();
      });
      this.input.keyboard?.on('keydown-U', () => {
        EventBus.emit('ui:show-notification', {
          message: DevService.unlockEverything(), type: 'success',
        });
        this.scene.restart();
      });
    }

    // Standing orders: where you are, and what the next destination wants
    const here = ProgressionService.currentLocation(save);
    this.add.text(20, 52, `POSITION:  ${(here?.name ?? 'UNKNOWN').toUpperCase()}`, {
      fontSize: '12px', color: '#ffd080', fontFamily: 'monospace', letterSpacing: 1,
    }).setOrigin(0, 0.5);
    const hint = ProgressionService.nextUnlockHint(save);
    // The next goal, readable. It was #6a5a3a at 11 px and routinely
    // truncated — the most important progression line on the chart was the
    // least visible thing on it.
    this.add.text(20, 72, hint ? `Next: ${hint}` : 'Every destination is open.', {
      fontSize: '12px', color: '#c8a868', fontFamily: 'monospace',
      wordWrap: { width: Math.max(260, this.cameras.main.width * 0.5) },
    }).setOrigin(0, 0.5);

    // Scale bar
    const sg = this.add.graphics();
    const sx = 20, sy = height - 28;
    const barPx = 100 / KM_PER_PIXEL / 2; // 100 km at map scale, halved to fit
    sg.lineStyle(2, 0x8a6a3a, 0.9);
    sg.lineBetween(sx, sy, sx + barPx, sy);
    sg.lineBetween(sx, sy - 4, sx, sy + 4);
    sg.lineBetween(sx + barPx, sy - 4, sx + barPx, sy + 4);
    this.add.text(sx + barPx / 2, sy - 8, '50 km', {
      fontSize: '10px', color: '#6a5a3a', fontFamily: 'monospace',
    }).setOrigin(0.5, 1);

    // Border frame
    const fg = this.add.graphics();
    fg.lineStyle(1, 0x3a2a10, 0.9);
    fg.strokeRect(6, 40, width - 12, height - 46);
  }

  private seedMotes(width: number, height: number): void {
    for (let i = 0; i < 26; i++) {
      this.motes.push({
        x: Phaser.Math.FloatBetween(0, width),
        y: Phaser.Math.FloatBetween(40, height),
        alpha: Phaser.Math.FloatBetween(0.03, 0.1),
        sz: Phaser.Math.FloatBetween(1, 2.5),
        vx: Phaser.Math.FloatBetween(0.05, 0.25),
        vy: Phaser.Math.FloatBetween(-0.08, 0.08),
      });
    }
  }

  // ── Tooltip ────────────────────────────────────────────────────────────────

  private tooltip: Phaser.GameObjects.Container | null = null;
  private tooltipFor: string | null = null;

  private showTooltip(settlement: SettlementDefinition): void {
    this.hideTooltip();
    const save = SaveService.get();
    const faction = window.gameData.factions.find(f => f.id === settlement.factionId);
    const rep = save.player.reputation.find(r => r.factionId === settlement.factionId)?.points ?? 0;
    const contracts = save.world.availableContracts.filter(
      c => c.originId === settlement.id && c.status === 'available',
    ).length;
    if (this.touch) {
      const need = ProgressionService.requirementFor(settlement.id, save);
      this.thumbTooltip(settlement, [
        need ? `Opens after ${need.replace(' · ', ' and ')}` : 'Take a contract there to go',
        `${faction?.name ?? 'Unknown'}, reputation ${rep}`,
        `${settlement.field.runwayM} m strip, ${settlement.field.approach}`,
        settlement.field.note,
      ]);
      return;
    }
    const lines = [
      settlement.name.toUpperCase(),
      `${faction?.name ?? 'Unknown'} · rep ${rep}`,
      `Population: ${settlement.population.toLocaleString()}`,
      `Security: ${settlement.securityLevel}/10`,
      `Field: ${fieldSummary(settlement)}`,
      settlement.field.note,
      `Contracts: ${contracts}`,
      ProgressionService.canDepartFrom(settlement.id)
        ? '▸ YOUR AIRCRAFT IS HERE'
        : '· fly a contract here to move',
    ];

    const { width, height } = this.cameras.main;
    // (With a mouse only: the chart is never blown up here, so the raw position is the drawn one)
    const tx = Math.min(settlement.position.x + 26, width - 190);
    const ty = Math.min(Math.max(settlement.position.y - 24, 44), height - 120);

    const bg = this.add.graphics();
    bg.fillStyle(0x0a0804, 0.92);
    bg.fillRect(0, 0, 178, lines.length * 17 + 12);
    bg.lineStyle(1, 0x5a4a20, 0.8);
    bg.strokeRect(0, 0, 178, lines.length * 17 + 12);

    const texts = lines.map((line, i) =>
      this.add.text(8, 6 + i * 17, line, {
        fontSize: '11px',
        color: i === 0 ? '#ffd080' : '#c8b888',
        fontFamily: 'monospace',
      })
    );

    this.tooltip = this.add.container(tx, ty, [bg, ...texts]);
  }

  /** The same card for a finger: type that can be read, beside the place rather than under the thumb. */
  private thumbTooltip(settlement: SettlementDefinition, lines: string[]): void {
    const { width, height } = this.cameras.main;
    const pad = onGlass(this, 10), wrap = onGlass(this, 240);
    const texts: Phaser.GameObjects.Text[] = [];
    let y = pad, w = 0;
    [settlement.name, ...lines].forEach((s, i) => {
      const o = this.add.text(pad, y, s, {
        fontSize: `${onGlass(this, i === 0 ? 14 : 12)}px`, color: i === 0 ? '#ffd080' : i === 1 ? '#f0e0c4' : '#c8b888',
        fontFamily: 'monospace', fontStyle: i === 0 ? 'bold' : 'normal', wordWrap: { width: wrap },
      });
      texts.push(o);
      y += o.height + onGlass(this, 3);
      w = Math.max(w, o.width);
    });
    w += pad * 2;
    const h = y + pad - onGlass(this, 3);
    const bg = this.add.graphics();
    bg.fillStyle(0x0a0804, 0.96);
    bg.fillRect(0, 0, w, h);
    bg.lineStyle(1.5, 0xa88848, 0.9);
    bg.strokeRect(0, 0, w, h);
    const p = this.at(settlement), off = onGlass(this, 30), t = this.thumb;
    const top = Phaser.Math.Clamp(p.y - h / 2, onGlass(this, 40), height - t.foot - h);
    // Never over the buttons: they would go on taking taps through the card
    const beside = top + h > height - t.foot - 3 * t.h - 2 * t.gap ? t.w + t.gap : 0;
    const fits = p.x + off + w <= width - t.side - beside;
    this.tooltip = this.add.container(fits ? p.x + off : Math.max(t.left, p.x - off - w), top, [bg, ...texts]);
    this.tooltipFor = settlement.id;
  }

  private hideTooltip(): void {
    this.tooltip?.destroy();
    this.tooltip = null;
    this.tooltipFor = null;
  }
}

/** Deterministic RNG: the wasteland is drawn the same way every time. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
