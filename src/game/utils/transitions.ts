import Phaser from 'phaser';

/**
 * Camera-fade scene transition. Guards against double-triggering (e.g. a
 * button mashed during the fade) via a per-scene flag, cleared as the scene
 * is left and again as it is next entered.
 */
export function fadeToScene(
  scene: Phaser.Scene,
  key: string,
  data?: object,
  durationMs = 300,
): void {
  const s = scene as Phaser.Scene & { __transitioning?: boolean };
  if (s.__transitioning) return;
  s.__transitioning = true;

  scene.cameras.main.fadeOut(durationMs, 0, 0, 0);
  scene.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
    s.__transitioning = false;
    scene.scene.start(key, data);
  });
}

/** White impact flash, then cut — for crash landings. */
export function flashToScene(
  scene: Phaser.Scene,
  key: string,
  data?: object,
): void {
  const s = scene as Phaser.Scene & { __transitioning?: boolean };
  if (s.__transitioning) return;
  s.__transitioning = true;

  scene.cameras.main.flash(180, 255, 255, 255);
  scene.cameras.main.once(Phaser.Cameras.Scene2D.Events.FLASH_COMPLETE, () => {
    scene.cameras.main.fadeOut(160, 20, 8, 4);
    scene.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => {
      s.__transitioning = false;
      scene.scene.start(key, data);
    });
  });
}

/** Is this scene already fading out to another one? */
export function isLeaving(scene: Phaser.Scene): boolean {
  return !!(scene as Phaser.Scene & { __transitioning?: boolean }).__transitioning;
}

/** Fade in on scene entry — call at the top of create(). */
export function fadeIn(scene: Phaser.Scene, durationMs = 280): void {
  // The scene object outlives a restart, and so would the flag
  (scene as Phaser.Scene & { __transitioning?: boolean }).__transitioning = false;
  scene.cameras.main.fadeIn(durationMs, 0, 0, 0);
}
