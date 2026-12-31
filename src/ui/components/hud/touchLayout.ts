import type { ViewportInfo } from '../../viewport';

/**
 * Where things go on a touch screen, in one place.
 *
 * The rule the whole layout hangs on: the top edge is for reading, the bottom
 * corners are for thumbs, and everything between belongs to the world. The
 * controls, the readouts and the message lane all take their sizes from here,
 * so none of them has to guess where another one ends.
 */
export interface TouchLayout {
  /** Scale a design length, never below `min` — a thumb does not shrink with the phone. */
  n: (v: number, min?: number) => number;
  /** Gap between neighbouring controls. */
  gap: number;
  /**
   * Where the glass can first be used on each side, as CSS: a small margin, or
   * the notch and home bar where there is one. Whichever is larger, not both —
   * adding them up pushed the bottom row onto the wheels.
   */
  rim: { left: string; right: string; top: string; bottom: string };
  /** The power lever and the nose pad: their widths, and the height they share. */
  lever: number;
  pad: number;
  tall: number;
  /** A button in the rows beside the lever. */
  key: number;
  /** A button in the top-right corner. */
  corner: number;
  /** The top edge in three, measured from the rim: numbers, messages in what is left, the corner. */
  numbers: number;
  aside: number;
}

/** The game's own palette, with the ash lifted until 11 px of it can be read outdoors. */
export const INK = {
  bone: '#e8d5b7',
  amber: '#ffd080',
  ash: '#b3a27c',
  green: '#9fe8b0',
  red: '#ff6a52',
  orange: '#ff9a5c',
  sky: '#9fd4ff',
} as const;

/** What holds a letter against a bright sky now that nothing has a box behind it. */
export const ETCH = '0 1px 0 rgba(0,0,0,0.95), 0 0 6px rgba(0,0,0,0.85)';

export function touchLayout(vp: ViewportInfo): TouchLayout {
  const u = vp.uiScale;
  const n = (v: number, min = 0): number => Math.max(min, Math.round(v * u));
  const corner = n(48, 46);
  const gap = n(8, 7);
  const inside = (side: string, px: number): string => `max(${px}px, env(safe-area-inset-${side}, 0px))`;
  const edge = n(9, 8);
  return {
    n, gap, corner,
    rim: {
      left: inside('left', edge), right: inside('right', edge), bottom: inside('bottom', edge),
      // Clear of the route hairline
      top: inside('top', n(12)),
    },
    lever: n(56, 52),
    pad: n(82, 74),
    // A share of the screen, so a short phone keeps its sky
    tall: Math.max(130, Math.min(Math.round(vp.canvas.height * 0.43), n(214))),
    key: n(54, 50),
    numbers: n(244),
    aside: corner + gap + n(68, 62),
  };
}
