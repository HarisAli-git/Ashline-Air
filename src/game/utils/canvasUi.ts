import Phaser from 'phaser';
import { SoundEngine } from '../audio/SoundEngine';
import { isLeaving } from './transitions';

/**
 * Buttons and type drawn on the canvas, sized for whoever is using them.
 *
 * The canvas is authored 600 units tall and then fitted to the screen, so on a
 * phone everything drawn on it arrives at two thirds the size: 12 px labels at
 * 8, and buttons that were a comfortable click 16 px tall under a thumb. The
 * menu, map and landing report take their sizes from here instead.
 */

/** CSS pixels to one canvas unit. */
function scaleOf(scene: Phaser.Scene): number {
  return scene.scale.displaySize.height / scene.scale.gameSize.height || 1;
}

/**
 * Canvas units that come out at least `px` tall on the glass.
 *
 * On a tablet they come out bigger than that. The sheet is larger there and so
 * is everything drawn on it, and buttons kept at phone size look lost.
 */
export function onGlass(scene: Phaser.Scene, px: number): number {
  return Math.ceil(px / Phaser.Math.Clamp(scaleOf(scene), 0.45, 0.85));
}

/** How far a notch or a home bar reaches into the canvas on each side, in canvas units. */
export function notch(scene: Phaser.Scene): { left: number; right: number; bottom: number } {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;'
    + 'padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px);'
    + 'padding-bottom:env(safe-area-inset-bottom,0px)';
  document.body.appendChild(probe);
  const css = getComputedStyle(probe);
  const left = parseFloat(css.paddingLeft) || 0, right = parseFloat(css.paddingRight) || 0;
  const bottom = parseFloat(css.paddingBottom) || 0;
  probe.remove();
  // Where the canvas is letterboxed, the bars have already cleared some of it
  const b = scene.scale.canvasBounds;
  const units = (inset: number, bar: number): number => Math.ceil(Math.max(0, inset - Math.max(0, bar)) / scaleOf(scene));
  return {
    left: units(left, b.left),
    right: units(right, window.innerWidth - b.right),
    bottom: units(bottom, window.innerHeight - b.bottom),
  };
}

export interface PlateOptions {
  w?: number;
  h?: number;
  size?: number;
  /** `main` is the one to press: filled, where the others are outlined. */
  kind?: 'plain' | 'main' | 'danger';
}

const KIND = {
  plain: { fill: 0x070504, alpha: 0.62, edge: 0x7a6230, ink: '#c8b888' },
  main: { fill: 0xffd080, alpha: 1, edge: 0xffd080, ink: '#1a1206' },
  danger: { fill: 0x5a1a10, alpha: 0.85, edge: 0xff6a52, ink: '#ffb3a4' },
} as const;

/**
 * A button: a dark plate with a fine amber edge, so it reads over the sky, the
 * glow or the mountains alike. The whole plate is the target, not just the
 * letters.
 *
 * It acts when the press is let go ON the plate, so sliding off is a way out —
 * and a tap that closes one screen cannot also press whatever the next one has
 * drawn under the same finger.
 */
export function plateButton(
  scene: Phaser.Scene, x: number, y: number, label: string, onClick: () => void, o: PlateOptions = {},
): Phaser.GameObjects.Container {
  const { size = 22, h = 40, kind = 'plain' } = o;
  const skin = KIND[kind];
  const text = scene.add.text(0, 0, label, {
    fontSize: `${size}px`, color: skin.ink, fontFamily: 'monospace', fontStyle: 'bold',
  }).setOrigin(0.5);
  const w = o.w ?? Math.max(210, text.width + 40);
  // A long pilot name shrinks to fit rather than running over the edge
  const fit = Math.min(1, (w - 20) / text.width);
  text.setScale(fit);

  const box = scene.add.graphics();
  const draw = (hover: boolean): void => {
    box.clear();
    box.fillStyle(skin.fill, skin.alpha);
    box.fillRect(-w / 2, -h / 2, w, h);
    if (hover) {
      box.fillStyle(kind === 'main' ? 0xffffff : 0xffd080, kind === 'main' ? 0.25 : 0.08);
      box.fillRect(-w / 2, -h / 2, w, h);
    }
    box.lineStyle(1, hover ? 0xffd080 : skin.edge, hover ? 0.8 : 0.6);
    box.strokeRect(-w / 2, -h / 2, w, h);
    if (kind !== 'plain') return;
    // Corner ticks — the instrument-panel look the rest of the UI has
    box.lineStyle(1.5, hover ? 0xffd080 : 0xa88848, hover ? 1 : 0.7);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        box.lineBetween(sx * w / 2, sy * h / 2, sx * (w / 2 - 7), sy * h / 2);
        box.lineBetween(sx * w / 2, sy * h / 2, sx * w / 2, sy * (h / 2 - 7));
      }
    }
  };
  draw(false);

  let pressed = false;
  const lift = (on: boolean): void => {
    draw(on);
    if (kind === 'plain') text.setStyle({ color: on ? '#ffd080' : skin.ink });
    scene.tweens.add({ targets: text, scale: on ? fit * 1.04 : fit, duration: on ? 120 : 160, ease: 'Sine.easeOut' });
  };
  const hit = scene.add.zone(0, 0, w, h).setInteractive({ useHandCursor: true });
  hit.on('pointerover', () => lift(true));
  hit.on('pointerout', () => { pressed = false; lift(false); });
  hit.on('pointerdown', () => { pressed = true; });
  hit.on('pointerup', () => {
    if (!pressed) return;
    pressed = false;
    // On the way out already: a second press must not open something on top
    if (isLeaving(scene)) return;
    SoundEngine.click();
    onClick();
  });
  return scene.add.container(x, y, [box, text, hit]);
}
