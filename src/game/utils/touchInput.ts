/**
 * On-screen flight controls → the flight model.
 *
 * The controls themselves are React (they need to be crisp, hit-testable DOM
 * with safe-area awareness), but FlightScene must not know that. This module is
 * the seam: React writes, the scene reads, and the scene's input line stays a
 * plain OR against the keyboard so both work at once — a tablet with a
 * Bluetooth keyboard is not an either/or.
 */

export type HeldControl = 'throttleUp' | 'throttleDown';
export type PulseControl = 'engine' | 'gear' | 'flaps' | 'flapsUp' | 'flapsAuto' | 'airbrake' | 'coolant' | 'time' | 'abort' | 'drop' | 'turn';

const held: Record<HeldControl, boolean> = { throttleUp: false, throttleDown: false };

/** Pulses are consumed exactly once, the same contract as `JustDown`. */
const pulses = new Set<PulseControl>();

/**
 * Absolute throttle demand from the slider, or null when the player is not
 * touching it. FlightScene converts this into the same up/down the keyboard
 * produces, so the engine still spools at its own rate rather than snapping —
 * the lever moves instantly, the engine does not.
 */
let throttleTarget: number | null = null;

/**
 * Where the thumb is on the nose pad: −1 full nose down, +1 full nose up, 0
 * when nobody is touching it. A key is all or nothing; a thumb is not, so the
 * pad gives you as much as you ask for — which is what makes holding a height
 * band a lean rather than a string of taps.
 */
let pitch = 0;

export const TouchInput = {
  setHeld(control: HeldControl, down: boolean): void { held[control] = down; },
  isHeld(control: HeldControl): boolean { return held[control]; },

  setPitch(v: number): void { pitch = Math.min(1, Math.max(-1, v)); },
  getPitch(): number { return pitch; },

  pulse(control: PulseControl): void { pulses.add(control); },
  /** True once per pulse, then false until the control is pressed again. */
  consume(control: PulseControl): boolean {
    if (!pulses.has(control)) return false;
    pulses.delete(control);
    return true;
  },

  setThrottleTarget(v: number | null): void {
    throttleTarget = v === null ? null : Math.min(1, Math.max(0, v));
  },
  getThrottleTarget(): number | null { return throttleTarget; },

  /** Called when a flight ends, so a held button cannot leak into the next one. */
  reset(): void {
    (Object.keys(held) as HeldControl[]).forEach(k => { held[k] = false; });
    pulses.clear();
    throttleTarget = null;
    pitch = 0;
  },
};
