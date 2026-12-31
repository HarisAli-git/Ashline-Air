import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TouchInput, type PulseControl } from '../../../game/utils/touchInput';
import { EventBus } from '../../../game/utils/EventBus';
import { ctl, type ControlAction } from '../../../game/utils/controls';
import { COOLANT_HOT } from '../../../game/entities/aircraft/Coolant';
import type { FlightState } from '../../../types';
import {
  useFlightOver, useFlightPaused, useFlightState, useFlightStatus, useLesson, useTutorial,
  type FlightStatus,
} from '../../store/gameStore';
import { useViewport } from '../../viewport';
import { ETCH, INK, touchLayout, type TouchLayout } from './touchLayout';

/**
 * On-screen flight controls.
 *
 * Every button used to live in one column down the right edge, above the
 * thumb that was already busy holding the nose, with a drawer that unrolled
 * seven more on top of it. This gives each hand one job instead:
 *
 *   left thumb    the power lever, and beside it the few systems that matter
 *                 at this moment
 *   right thumb   the nose, and nothing else, ever
 *
 * Three rules keep it from silting up again:
 *
 *   1. A control has ONE home. Buttons come and go but never move, so a thumb
 *      can learn where they are and nothing slides under it.
 *   2. A button is on screen because it can do something useful now. Whatever
 *      is only touched once a flight belongs on the pause screen.
 *   3. A button says its name and its state — GEAR, up. It glows when the
 *      flight is waiting for it.
 *
 * Pointer events throughout, and everything that is held lets go on
 * `pointercancel` and on unmount: a control that loses its finger mid-gesture
 * must not fly the aeroplane on at full deflection.
 */
export function TouchControls(): React.ReactElement | null {
  const vp = useViewport();
  const state = useFlightState();
  const status = useFlightStatus();
  const lesson = useLesson();
  const tip = useTutorial();
  const over = useFlightOver();
  const paused = useFlightPaused();
  // Kept, not rebuilt: this component runs thirty times a second and the
  // controls below only re-render when something about them has changed
  const L = useMemo(() => touchLayout(vp), [vp]);

  useEffect(() => () => TouchInput.reset(), []);

  // Nothing to fly: the crash film, the debrief and the pause screen all get
  // the glass to themselves
  if (!vp.isTouch || !state || !status || over || paused) return null;

  // The lesson or the coach is asking for this one by name
  const asks = (c: ControlAction): boolean =>
    !!lesson?.keys.includes(c) || !!tip?.keys?.includes(ctl(c));
  const on = controlsFor(state, status, asks);

  const w1 = L.n(80, 74);       // GEAR
  const w2 = L.n(98, 92);       // AIRBRAKE
  const x2 = w1 + L.gap;
  const x3 = x2 + w2 + L.gap;
  const row2 = L.key + L.gap;

  return (
    <>
      <PowerLever L={L} throttle={state.throttle} askUp={asks('throttleUp')} askDown={asks('throttleDown')} />
      <NosePad L={L} askUp={asks('noseUp')} askDown={asks('noseDown')} />

      {/*
        * Beside the lever. The bottom row lies over the soil under the runway,
        * so it never covers the strip, the people or the aeroplane; the one
        * above it holds a single thing to do right now.
        */}
      <div style={{
        position: 'absolute',
        left: `calc(${L.rim.left} + ${L.lever + L.gap}px)`,
        bottom: L.rim.bottom,
        width: 0, height: 0,
      }}>
        {on.start && (
          <Key key="start" L={L} x={0} y={on.start.inAir ? row2 : 0} w={x2 + w2} control="engine"
            name={on.start.name} state={on.start.state}
            tone={on.start.busy ? 'plain' : on.start.inAir ? 'alarm' : 'go'}
            beat={!on.start.busy && asks('engine')} disabled={on.start.busy} />
        )}
        {on.gear && (
          <Key key="gear" L={L} x={0} y={0} w={w1} control="gear" name="GEAR"
            state={on.gear.down ? 'down' : 'up'} stateTone={on.gear.down ? INK.green : INK.bone}
            tone={on.gear.tone} />
        )}
        {on.airbrake && (
          <Key key="airbrake" L={L} x={x2} y={0} w={w2} control="airbrake" name="AIRBRAKE"
            state={on.airbrake.out ? 'out' : 'in'} stateTone={on.airbrake.out ? INK.amber : INK.bone}
            tone={on.airbrake.wanted ? 'wanted' : 'plain'} />
        )}
        {on.flap && (
          <FlapKey key="flap" L={L} x={x3} stage={state.flapStage ?? 0} note={on.flap.note}
            alarm={on.flap.alarm} askDown={asks('flaps')} askUp={asks('flapsUp')} />
        )}
        {on.now === 'drop' && (
          <Key key="drop" L={L} x={0} y={row2} w={L.n(122, 112)} control="drop"
            name={on.armed ? 'ARMED' : 'DROP'}
            state={on.armed ? 'goes on the mark' : on.onThem ? 'now' : `${status.cratesLeft} left`}
            tone={on.armed ? 'armed' : 'go'} beat={!on.armed && (on.onThem || asks('drop'))} />
        )}
        {on.now === 'turn' && (
          <Key key="turn" L={L} x={0} y={row2} w={L.n(122, 112)} control="turn" name="TURN" state="go back round" tone="go" beat={asks('turn')} />
        )}
        {on.coolant && (
          <Key key="coolant" L={L} x={L.n(122, 112) + L.gap} y={row2} w={w2} control="coolant" name="COOLANT"
            state={`engine ${Math.round(state.engineTemp * 100)}%`} stateTone={INK.orange} tone="wanted" />
        )}
      </div>

      {/* The corner: nothing here is ever urgent */}
      <div style={{
        position: 'absolute',
        right: L.rim.right,
        top: L.rim.top,
        display: 'flex', flexDirection: 'row-reverse', gap: L.gap,
      }}>
        <PauseKey L={L} />
        {on.time && (
          <Key L={L} w={L.aside - L.corner - L.gap} h={L.corner} control="time" name="TIME"
            state={`×${status.warp}`} stateTone={status.warp > 1 ? INK.amber : INK.bone}
            tone={status.warp > 1 || asks('time') ? 'wanted' : 'plain'} />
        )}
      </div>
    </>
  );
}

type Tone = 'plain' | 'wanted' | 'go' | 'armed' | 'alarm';

/**
 * Which controls belong on the glass right now — every rule in one place.
 *
 * Keyed off what the flight is DOING (on the approach, engine out, crates to
 * drop) rather than off a height, because the old 130 m line ran straight
 * through the drop bands and swapped the buttons over mid-run.
 */
function controlsFor(s: FlightState, st: FlightStatus, asks: (c: ControlAction) => boolean) {
  const flying = st.airborne;
  const cue = st.dropZone?.cue;

  const start = st.engine === 'running' ? null : {
    inAir: flying,
    busy: st.loadingS > 0 || st.engine === 'cranking',
    name: st.loadingS > 0 ? 'LOADING' : 'START',
    // Read straight through: START, the engine
    state: st.loadingS > 0 ? `the cargo, ${Math.ceil(st.loadingS)} s`
      : st.engine === 'cranking' ? 'turning over…' : 'the engine',
  };

  /*
   * The wheels are worth a button until they are where they should be: up
   * once you are away, down once you are coming in. Left down in the cruise
   * they drag and tear, so the button stays and says so.
   */
  const tooFast = st.retractableGear && s.speed * 3.6 > st.gearLimitKmh;
  const gear = st.retractableGear && flying
    && (s.gearDown || st.onApproach || s.altitude < 130 || asks('gear')) ? {
      down: s.gearDown,
      // Coming in too fast for them the answer is to slow down, not to touch
      // the wheels, so it is the airbrake that lights up
      tone: (st.gearOverspeed && !st.onApproach ? 'alarm'
        : asks('gear') || (s.gearDown ? !st.onApproach && s.altitude > 25 : st.onApproach && !tooFast) ? 'wanted'
          : 'plain') as Tone,
    } : null;

  const out = (s.airbrake ?? 0) > 0.05;
  const airbrake = flying && (out || st.onApproach || cue === 'descend' || st.overspeed
    || st.gearOverspeed || !!st.flaps?.blownBack || asks('airbrake')) ? {
      out,
      wanted: !out && (st.overspeed || !!st.flaps?.blownBack || (st.onApproach && tooFast)) || asks('airbrake'),
    } : null;

  // Only once the player has taken the flaps off automatic
  const flap = st.flaps && !st.flaps.auto
    && (!flying || s.altitude < 260 || (s.flapStage ?? 0) > 0 || st.onApproach || asks('flaps')) ? {
      alarm: st.flaps.overspeed,
      // The speed this notch, or the first one down, will stand
      note: st.flaps.blownBack ? 'slow down' : `max ${st.flaps.limitKmh ?? st.flaps.nextLimitKmh ?? '—'}`,
    } : null;

  // One thing to do now. Past them or past the strip, going back is that thing
  const back = st.canTurn && (st.overshot || cue === 'behind' || asks('turn'));
  const now: 'drop' | 'turn' | null = start?.inAir ? null
    : back ? 'turn'
      : st.dropReady ? 'drop'
        : st.canTurn && st.dropZone?.covered ? 'turn' : null;

  return {
    start, gear, airbrake, flap, now,
    armed: !!st.dropZone?.armed,
    onThem: cue === 'release',
    coolant: st.engine === 'running' && s.engineTemp > COOLANT_HOT && st.coolantLeft > 0,
    time: st.canWarp || st.warp > 1,
  };
}

const GLASS = 'rgba(16,13,7,0.52)';
const EDGE = 'rgba(178,154,96,0.55)';

const SKIN: Record<Tone, { bg: string; edge: string; ink: string; pulse?: boolean }> = {
  plain: { bg: GLASS, edge: EDGE, ink: INK.bone },
  wanted: { bg: 'rgba(74,54,18,0.72)', edge: INK.amber, ink: INK.amber, pulse: true },
  go: { bg: INK.amber, edge: INK.amber, ink: '#1a1206' },
  armed: { bg: 'rgba(24,58,36,0.82)', edge: INK.green, ink: INK.green, pulse: true },
  alarm: { bg: 'rgba(96,26,16,0.82)', edge: INK.red, ink: '#ffd8cc', pulse: true },
};

/** How long a button that has just appeared ignores the thumb already on its way down. */
const SETTLE_MS = 260;
/** Two touches closer together than this were one touch. */
const BOUNCE_MS = 180;

/**
 * A button: its name, and under it the state it is in.
 *
 * It acts the instant it is touched — a crate cannot wait for the finger to
 * lift — so for a quarter of a second after it appears it does nothing. That
 * stops a tap meant for something else landing on a control that was not
 * there when the thumb set off.
 */
const Key = memo(function Key({ L, x, y, w, h, control, name, state, stateTone, tone, beat, disabled }: {
  L: TouchLayout; x?: number; y?: number; w: number; h?: number;
  control: PulseControl; name: string; state: string; stateTone?: string;
  tone: Tone; beat?: boolean; disabled?: boolean;
}): React.ReactElement {
  const readyAt = useRef(Infinity);
  useEffect(() => { readyAt.current = performance.now() + SETTLE_MS; }, []);
  const [down, setDown] = useState(false);
  const skin = SKIN[tone];
  return (
    <button
      onPointerDown={e => {
        e.preventDefault();
        const now = performance.now();
        if (disabled || now < readyAt.current) return;
        readyAt.current = now + BOUNCE_MS;
        setDown(true);
        TouchInput.pulse(control);
      }}
      onPointerUp={() => setDown(false)}
      onPointerCancel={() => setDown(false)}
      onPointerLeave={() => setDown(false)}
      onContextMenu={e => e.preventDefault()}
      aria-label={`${name}, ${state}`}
      style={{
        ...(x !== undefined && y !== undefined ? { position: 'absolute', left: x, bottom: y } : {}),
        width: w, height: h ?? L.key, padding: 0,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1,
        background: skin.bg,
        border: `${tone === 'plain' ? 1 : 1.5}px solid ${skin.edge}`,
        borderRadius: L.n(10),
        color: skin.ink, fontFamily: 'monospace', lineHeight: 1.15,
        opacity: disabled ? 0.72 : 1,
        animation: beat && !down ? 'aa-beat 0.9s ease-in-out infinite' : 'none',
        transform: down ? 'scale(0.95)' : 'none',
        transition: 'transform 0.08s ease-out',
        boxShadow: skin.pulse ? `0 0 14px ${skin.edge}66` : 'none',
        pointerEvents: 'auto', touchAction: 'none', whiteSpace: 'nowrap',
      }}
    >
      <span style={{ fontSize: L.n(13.5, 13), fontWeight: 'bold', letterSpacing: 0.5 }}>{name}</span>
      <span style={{
        fontSize: L.n(11, 11), color: tone === 'go' || tone === 'alarm' ? skin.ink : stateTone ?? skin.ink,
        opacity: tone === 'go' ? 0.8 : 1,
      }}>{state}</span>
    </button>
  );
});

/** The flap lever, for a pilot who has taken it: a notch up, a notch down, and where it is. */
const FlapKey = memo(function FlapKey({ L, x, stage, note, alarm, askUp, askDown }: {
  L: TouchLayout; x: number; stage: number; note: string; alarm: boolean; askUp: boolean; askDown: boolean;
}): React.ReactElement {
  const at = Math.max(0, Math.min(3, stage));
  const half = (control: PulseControl, glyph: string, live: boolean, ask: boolean): React.ReactElement => (
    <button
      onPointerDown={e => { e.preventDefault(); if (live) TouchInput.pulse(control); }}
      onContextMenu={e => e.preventDefault()}
      aria-label={control === 'flaps' ? 'Flap down a notch' : 'Flap up a notch'}
      style={{
        width: L.key, height: '100%', border: 'none', padding: 0,
        background: ask && live ? 'rgba(255,208,128,0.24)' : 'transparent',
        color: !live ? '#6a5f49' : ask ? INK.amber : INK.bone,
        fontSize: L.n(17, 16), pointerEvents: 'auto', touchAction: 'none',
      }}
    >{glyph}</button>
  );
  const glow = alarm || askUp || askDown;
  const edge = alarm ? INK.red : glow ? INK.amber : EDGE;
  return (
    <div style={{
      position: 'absolute', left: x, bottom: 0, height: L.key, display: 'flex', alignItems: 'center',
      background: alarm ? SKIN.alarm.bg : GLASS, border: `${glow ? 1.5 : 1}px solid ${edge}`, borderRadius: L.n(10),
      boxShadow: glow ? `0 0 14px ${edge}66` : 'none', overflow: 'hidden', fontFamily: 'monospace', whiteSpace: 'nowrap',
    }}>
      {half('flapsUp', '▲', at > 0, askUp)}
      <span style={{ minWidth: L.n(58, 54), textAlign: 'center', lineHeight: 1.15, color: alarm ? '#ffd8cc' : INK.bone }}>
        <span style={{ display: 'block', fontSize: L.n(13.5, 13), fontWeight: 'bold' }}>FLAP {['up', '1', '2', 'full'][at]}</span>
        <span style={{ fontSize: L.n(11, 11), color: alarm ? '#ffd8cc' : INK.ash }}>{note}</span>
      </span>
      {half('flaps', '▼', at < 3, askDown)}
    </div>
  );
});

/**
 * Power: a lever you drag, that stays where you leave it.
 *
 * It reports an ABSOLUTE demand, which FlightScene turns back into up and
 * down, so the handle follows the thumb while the engine still spools at its
 * own rate — the fill behind it is what the engine is really giving. The ends
 * catch, so full power and idle need no aiming.
 */
const PowerLever = memo(function PowerLever({ L, throttle, askUp, askDown }: {
  L: TouchLayout; throttle: number; askUp: boolean; askDown: boolean;
}): React.ReactElement {
  const track = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const finger = useRef<number | null>(null);
  const knob = L.n(22, 20);

  const set = useCallback((clientY: number) => {
    const el = track.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // Measured between the handle's own end stops, so it sits under the thumb
    const raw = 1 - (clientY - r.top - knob / 2) / (r.height - knob);
    const t = raw < 0.05 ? 0 : raw > 0.95 ? 1 : raw;
    TouchInput.setThrottleTarget(t);
    // Under the thumb at once, rather than when the panel next refreshes
    if (handle.current) handle.current.style.bottom = `calc((100% - ${knob}px) * ${t})`;
  }, [knob]);

  const at = TouchInput.getThrottleTarget() ?? throttle;
  const ask = askUp || askDown;
  const release = (e: React.PointerEvent): void => { if (e.pointerId === finger.current) finger.current = null; };
  return (
    <div
      // The target runs out to the edge of the glass; the drawn lever is
      // inside it, clear of a notch
      onPointerDown={e => {
        if (finger.current !== null) return;
        finger.current = e.pointerId;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        set(e.clientY);
      }}
      onPointerMove={e => { if (e.pointerId === finger.current) set(e.clientY); }}
      onPointerUp={release}
      onPointerCancel={release}
      onContextMenu={e => e.preventDefault()}
      role="slider" aria-label="Power" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(at * 100)}
      style={{
        position: 'absolute', left: 0, bottom: 0,
        padding: `${L.gap}px ${Math.floor(L.gap / 2)}px ${L.rim.bottom} ${L.rim.left}`,
        touchAction: 'none', pointerEvents: 'auto',
      }}
    >
      <div ref={track} style={{
        position: 'relative', width: L.lever, height: L.tall, overflow: 'hidden',
        background: GLASS, border: `${ask ? 1.5 : 1}px solid ${ask ? INK.amber : EDGE}`, borderRadius: L.n(12),
        boxShadow: ask ? `0 0 16px ${INK.amber}66` : 'none',
        fontFamily: 'monospace', textAlign: 'center', textShadow: ETCH,
      }}>
        <div style={{
          position: 'absolute', left: 0, right: 0, bottom: 0, height: `${throttle * 100}%`,
          background: 'linear-gradient(180deg, #ffd080 0%, #8a6a20 100%)', opacity: 0.34,
        }} />
        {ask && (
          <span style={{
            position: 'absolute', left: 0, right: 0, [askUp ? 'top' : 'bottom']: L.n(30),
            color: INK.amber, fontSize: L.n(20), lineHeight: 1, animation: 'aa-pulse 1s ease-in-out infinite',
          }}>{askUp ? '▲' : '▼'}</span>
        )}
        <span style={{
          position: 'absolute', left: 0, right: 0, top: L.n(7), color: INK.bone,
          fontSize: L.n(14, 13), fontWeight: 'bold',
        }}>{Math.round(throttle * 100)}%</span>
        <span style={{
          position: 'absolute', left: 0, right: 0, bottom: L.n(6), color: INK.ash, fontSize: L.n(11, 11),
        }}>POWER</span>
        <div ref={handle} style={{
          position: 'absolute', left: 4, right: 4, height: knob,
          bottom: `calc((100% - ${knob}px) * ${at})`,
          background: INK.bone, borderRadius: L.n(6), boxShadow: '0 1px 4px rgba(0,0,0,0.7)',
        }}>
          <div style={{
            position: 'absolute', left: '22%', right: '22%', top: '50%', height: 2, marginTop: -1,
            background: 'rgba(26,18,6,0.45)', borderRadius: 1,
          }} />
        </div>
      </div>
    </div>
  );
});

/** Pad travel that does nothing, and the travel that already gives full nose. */
const DEAD = 0.12;
const FULL = 0.62;

/**
 * The nose: one pad, up at the top and down at the bottom.
 *
 * It was two buttons that each caught the finger, so sliding from one to the
 * other kept the first one held — holding a height meant lifting and stabbing
 * all the way in. Now the thumb stays down and rocks, and how far it leans is
 * how much nose you get: full at the arrows, gentle near the middle.
 */
const NosePad = memo(function NosePad({ L, askUp, askDown }: {
  L: TouchLayout; askUp: boolean; askDown: boolean;
}): React.ReactElement {
  const pad = useRef<HTMLDivElement>(null);
  const bead = useRef<HTMLDivElement>(null);
  const finger = useRef<number | null>(null);
  const [lean, setLean] = useState<-1 | 0 | 1>(0);

  // Straight to the DOM: the thumb moves far more often than React needs to know
  const follow = useCallback((clientY: number | null) => {
    const el = pad.current;
    if (!el || !bead.current) return;
    if (clientY === null) {
      TouchInput.setPitch(0);
      setLean(0);
      bead.current.style.opacity = '0';
      return;
    }
    const r = el.getBoundingClientRect();
    const d = Math.max(-1, Math.min(1, (r.top + r.height / 2 - clientY) / (r.height / 2)));
    const v = Math.sign(d) * Math.max(0, Math.min(1, (Math.abs(d) - DEAD) / (FULL - DEAD)));
    TouchInput.setPitch(v);
    setLean(v > 0 ? 1 : v < 0 ? -1 : 0);
    bead.current.style.opacity = '1';
    bead.current.style.transform = `translate(-50%, -50%) translateY(${-d * r.height * 0.4}px)`;
  }, []);

  // Taken off the screen with a thumb still on it — pausing, crashing
  useEffect(() => () => TouchInput.setPitch(0), []);

  const letGo = (e: React.PointerEvent): void => {
    if (e.pointerId !== finger.current) return;
    finger.current = null;
    follow(null);
  };
  const half = (up: boolean): React.ReactElement => {
    const ask = up ? askUp : askDown;
    const lit = lean === (up ? 1 : -1);
    return (
      <div style={{
        flex: 1, display: 'flex', flexDirection: up ? 'column' : 'column-reverse',
        alignItems: 'center', justifyContent: 'center', gap: L.n(4),
        background: lit ? 'rgba(255,208,128,0.24)' : ask ? 'rgba(255,208,128,0.14)' : 'transparent',
      }}>
        <span style={{
          fontSize: L.n(28), lineHeight: 0.9, color: lit || ask ? INK.amber : INK.bone,
          animation: ask && !lit ? 'aa-pulse 1s ease-in-out infinite' : 'none',
        }}>{up ? '▲' : '▼'}</span>
        <span style={{ fontSize: L.n(11, 11), color: lit || ask ? INK.amber : INK.ash }}>{up ? 'NOSE UP' : 'NOSE DOWN'}</span>
      </div>
    );
  };
  const ask = askUp || askDown;
  return (
    <div
      onPointerDown={e => {
        if (finger.current !== null) return;
        finger.current = e.pointerId;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        follow(e.clientY);
      }}
      onPointerMove={e => { if (e.pointerId === finger.current) follow(e.clientY); }}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
      onContextMenu={e => e.preventDefault()}
      aria-label="Nose up and down"
      style={{
        position: 'absolute', right: 0, bottom: 0,
        padding: `${L.gap}px ${L.rim.right} ${L.rim.bottom} ${L.n(16)}px`,
        touchAction: 'none', pointerEvents: 'auto',
      }}
    >
      <div ref={pad} style={{
        position: 'relative', width: L.pad, height: L.tall, display: 'flex', flexDirection: 'column',
        background: GLASS, border: `${ask ? 1.5 : 1}px solid ${ask ? INK.amber : EDGE}`, borderRadius: L.n(14),
        boxShadow: ask ? `0 0 16px ${INK.amber}66` : 'none',
        overflow: 'hidden', fontFamily: 'monospace', textShadow: ETCH,
      }}>
        {half(true)}
        <div style={{ height: 1, margin: `0 ${L.n(14)}px`, background: EDGE }} />
        {half(false)}
        <div ref={bead} style={{
          position: 'absolute', left: '50%', top: '50%', width: L.pad * 0.62, height: L.n(8),
          borderRadius: L.n(4), background: INK.bone, opacity: 0, transform: 'translate(-50%, -50%)',
          boxShadow: '0 1px 5px rgba(0,0,0,0.7)', pointerEvents: 'none',
        }} />
      </div>
    </div>
  );
});

function PauseKey({ L }: { L: TouchLayout }): React.ReactElement {
  const bar: React.CSSProperties = { width: L.n(5), height: L.n(18), borderRadius: 1, background: INK.bone };
  return (
    <button
      onClick={() => EventBus.emit('flight:pause', { paused: true })}
      onContextMenu={e => e.preventDefault()}
      aria-label="Pause"
      style={{
        width: L.corner, height: L.corner, padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        gap: L.n(5), background: GLASS, border: `1px solid ${EDGE}`, borderRadius: L.n(10),
        pointerEvents: 'auto', touchAction: 'none',
      }}
    >
      <span style={bar} /><span style={bar} />
    </button>
  );
}
