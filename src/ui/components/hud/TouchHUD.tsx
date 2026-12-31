import React, { useMemo } from 'react';
import type { DropZoneStatus } from '../../../game/utils/EventBus';
import type { HudPart } from '../../../game/training/lessons';
import type { LessonView } from '../../../game/training/LessonRunner';
import { COOLANT_HOT } from '../../../game/entities/aircraft/Coolant';
import { SaveService } from '../../../services/SaveService';
import {
  useCargo, useFlightOver, useFlightState, useFlightStatus, useLesson, useLessonHud, useNotifications,
  useRouteInfo, useTutorial, type FlightStatus,
} from '../../store/gameStore';
import { useViewport, type ViewportInfo } from '../../viewport';
import { NoteLine } from '../menus/Notification';
import { DropMeter, VarioRibbon, WEATHER_LABEL } from './hudParts';
import type { HudStyles } from './hudStyles';
import { useTicked } from './LessonCard';
import { LessonDebrief } from './LessonDebrief';
import { ETCH, INK, touchLayout, type TouchLayout } from './touchLayout';
import { TrainingDebrief, type TutorialPayload } from './TrainingPanel';

/**
 * The flight HUD for a phone.
 *
 * It was the desktop HUD at two thirds the size: readouts in the bottom
 * corners, squeezed in beside the thumbs that fly the aeroplane; messages
 * across the runway you were aiming for; the same warning as a chip, a toast
 * and a line of coaching at once.
 *
 * Here the top edge is for reading and nothing below it is. Three places:
 *
 *   left     the numbers you fly by, and the drop you are flying to
 *   middle   one lane for everything that talks — the approach, cautions, the
 *            lesson, messages — so they queue instead of piling up
 *   right    the tank, under the pause button
 *
 * What a button already says is not said again up here. TouchControls has the
 * bottom of the screen, and the sky and the ground between them are clear.
 */
export function TouchHUD(): React.ReactElement {
  const vp = useViewport();
  return (
    <>
      <Glass vp={vp} />
      {/* Here from the start, not from the moment the flight is over: a lesson
          finished in the air is over and debriefed in the same breath, and a
          panel that is only then being put up never hears its own news */}
      <TrainingDebrief scale={vp.uiScale} compact={vp.isCompact} touch />
      <LessonDebrief scale={vp.uiScale} compact={vp.isCompact} touch />
    </>
  );
}

/** Everything that is up while the aeroplane is flying. */
function Glass({ vp }: { vp: ViewportInfo }): React.ReactElement | null {
  const L = useMemo(() => touchLayout(vp), [vp]);
  const sheet = useMemo(() => touchStyles(L), [L]);
  const state = useFlightState();
  const status = useFlightStatus();
  const lesson = useLesson();
  const lessonHud = useLessonHud();
  const tip = useTutorial();
  const cargo = useCargo();
  const route = useRouteInfo();
  const over = useFlightOver();
  const notes = useNotifications(1);

  const say = notes.map(note => (
    <NoteLine key={`${note.id}-${note.born}`} note={note} n={L.n} size={L.n(12, 11.5)} compact inFlight />
  ));
  // The crash film and the debriefs have the glass to themselves
  if (over) return <div style={sheet.lane}>{say}</div>;
  if (!state || !status) return null;

  // A lesson shows only the readouts it teaches; the cautions always show
  const show = (p: HudPart): boolean => !lessonHud || lessonHud.includes(p);
  const glow = (p: HudPart): React.CSSProperties => (lesson?.focus === p ? GLOW : {});

  const kmh = Math.round(state.speed * 3.6);
  const left = route ? Math.max(0, route.routeKm - state.distanceTravelled) : null;
  const along = route ? Math.min(1, state.distanceTravelled / route.routeKm) : 0;
  const arriving = status.airborne && route && left !== null && left < 1.5 && show('route');

  return (
    <>
      {route && show('route') && (
        <div style={sheet.rail}>
          <div style={{ ...sheet.railFill, width: `${along * 100}%` }} />
          <div style={{ ...sheet.railPip, left: `${along * 100}%` }} />
        </div>
      )}

      {/* ── What you fly by ─────────────────────────────────────────────── */}
      <div style={sheet.left}>
        <div style={{ display: 'flex', gap: L.n(8) }}>
          {!lessonHud && <VarioRibbon s={sheet} air={status.airVertical} inThermal={status.inThermal} />}
          <div>
            <div style={sheet.numbers}>
              {show('speed') && <Reading s={sheet} value={`${kmh}`} width="3ch" unit="km/h" style={glow('speed')} />}
              {show('alt') && (
                <>
                  <Reading s={sheet} value={state.altitude.toFixed(0)} width="4ch" unit="m" style={glow('alt')} />
                  <span style={{
                    ...sheet.climb,
                    color: state.verticalSpeed < -4 ? INK.orange : state.verticalSpeed > 0.5 ? INK.green : INK.ash,
                  }}>
                    {state.verticalSpeed >= 0 ? '▲' : '▼'}{Math.abs(state.verticalSpeed).toFixed(1)}
                  </span>
                </>
              )}
            </div>
            <SpeedNote s={sheet} kmh={kmh} status={status} show={show('speed')}
              low={state.altitude < 60 || state.flapsDeployed} band={lesson?.speedBand} />
          </div>
        </div>
        {status.dropZone && show('drop') && <DropCard s={sheet} zone={status.dropZone} />}
      </div>

      {/* ── Everything that talks, in order of how much it matters ──────── */}
      <div style={sheet.lane}>
        {(status.approach || arriving) && (
          <div style={sheet.call}>
            {arriving && <span>{route.destinationName} {left.toFixed(1)} km</span>}
            {status.approach && <span style={{ color: status.approach.tone }}>{status.approach.text}</span>}
          </div>
        )}
        {cautionsFor(status).map(c => (
          // Three quick beats as it arrives, so it is seen
          <div key={c.id} style={{ ...sheet.caution, color: c.tone, borderColor: c.tone, animation: 'aa-chip 0.4s ease-in-out 3' }}>
            {c.text}
          </div>
        ))}
        {lesson ? <LessonGoal s={sheet} view={lesson} /> : tip && <CoachTip s={sheet} tip={tip} />}
        {say}
      </div>

      {/* ── What she has left ───────────────────────────────────────────── */}
      <div style={sheet.right}>
        {show('fuel') && (
          <Tank s={sheet} litres={state.fuel}
            now={state.fuel / SaveService.getActiveAircraft().def.stats.fuelCapacity}
            // A projection made from a burn that has not started reads empty
            arrive={status.airborne && show('arr') ? status.fuelAtArrival : null} />
        )}
        {/* The COOLANT button carries this reading for as long as there is a charge */}
        {state.engineTemp > COOLANT_HOT && !(status.coolantLeft > 0 && status.engine === 'running') && (
          <Worn s={sheet} name="Engine" pct={state.engineTemp * 100} tone={INK.orange} />
        )}
        {state.integrity < 70 && (
          <Worn s={sheet} name="Hull" pct={state.integrity} tone={state.integrity < 40 ? INK.red : INK.orange} />
        )}
        {cargo && cargo.average < 80 && <Worn s={sheet} name="Cargo" pct={cargo.average} tone={INK.orange} />}
      </div>
    </>
  );
}

const GLOW: React.CSSProperties = {
  color: INK.amber, textShadow: '0 0 12px rgba(255,208,128,0.85), 0 1px 0 #000',
  animation: 'aa-pulse 1.1s ease-in-out infinite',
};

interface Caution { id: string; rank: number; text: string; tone: string }

/**
 * The two most urgent things wrong, and what to do about each.
 *
 * Ranked by how soon it kills you. A fight used to stack six of these down
 * the middle of the screen; nobody acts on the third one.
 */
function cautionsFor(st: FlightStatus): Caution[] {
  const out: Caution[] = [];
  const add = (id: string, rank: number, tone: string, text: string): void => { out.push({ id, rank, tone, text }); };

  if (st.engineFailed) add('engine', 100, INK.red, 'ENGINE OUT');
  if (st.stall) add('stall', 96, INK.red, 'STALL · NOSE DOWN');
  if (st.obstacleAheadM !== null) {
    add('obstacle', 92, INK.amber, `${st.obstacleLabel ?? 'OBSTACLE'} ${Math.round(st.obstacleAheadM)} m · CLIMB`);
  }
  if (st.trafficDeltaM !== null) add('traffic', 90, INK.red, `TRAFFIC · ${st.trafficAvoid === 1 ? 'CLIMB' : 'DESCEND'}`);
  if (st.overspeed) add('overspeed', 82, INK.red, 'TOO FAST · LESS POWER');
  if (st.gearOverspeed) {
    add('gear', 81, INK.red, `WHEELS TEARING · ${st.onApproach ? `SLOW BELOW ${st.gearLimitKmh}` : 'RAISE THE GEAR'}`);
  }
  if (st.flaps?.overspeed) add('flaps', 80, INK.red, `FLAPS OUT · SLOW BELOW ${st.flaps.limitKmh ?? ''}`);
  if (st.groundThreat) {
    add('guns', 70, st.groundThreat.clearM > 200 ? INK.red : INK.orange,
      `${st.groundThreat.label} · CLIMB ${Math.round(st.groundThreat.clearM)} m`);
  } else if (st.underFire) add('guns', 70, INK.orange, 'TAKING FIRE');
  if (st.weatherCaution) add('weather', 65, st.avionicsOut || st.iceLoad > 0.6 ? INK.red : INK.sky, st.weatherCaution);
  if (st.underFire && st.rangedOn > 0.45) {
    const close = st.rangedOn > 0.75;
    add('ranged', 60, close ? INK.red : INK.orange, close ? 'THEY HAVE YOUR HEIGHT · CHANGE IT' : 'GUNNERS RANGING YOU');
  }
  if (st.overshot) add('overshot', 55, INK.amber, 'PAST THE STRIP');
  if (st.eventCaution) add('event', 50, INK.orange, st.eventCaution);
  const ahead = st.weatherAhead && WEATHER_LABEL[st.weatherAhead.kind];
  if (st.weatherAhead && ahead) {
    add('ahead', 40, st.weatherAhead.kind === 'thunderstorm' ? INK.orange : INK.sky, `${ahead} ${st.weatherAhead.km.toFixed(1)} km`);
  }
  return out.sort((a, b) => b.rank - a.rank).slice(0, 2);
}

function Reading({ s, value, width, unit, style }: {
  s: HudStyles; value: string; width: string; unit: string; style: React.CSSProperties;
}): React.ReactElement {
  return (
    <span style={{ whiteSpace: 'nowrap' }}>
      {/* A fixed width, so the numbers beside it do not shuffle as this one changes */}
      <span style={{ ...s.number, minWidth: width, ...style }}>{value}</span>
      <span style={s.unit}>{unit}</span>
    </span>
  );
}

/** The one speed that matters just now: the lesson's target, or the stall. */
function SpeedNote({ s, kmh, status, show, low, band }: {
  s: HudStyles; kmh: number; status: FlightStatus; show: boolean; low: boolean; band?: { lo: number; hi: number };
}): React.ReactElement | null {
  if (band) {
    return (
      <div style={{ ...s.speedNote, color: kmh >= band.lo && kmh <= band.hi ? INK.green : INK.amber }}>
        target {band.lo}–{band.hi}
      </div>
    );
  }
  const { stallKmh } = status;
  if (!show || stallKmh <= 0 || kmh <= 20 || !(low || kmh < stallKmh * 1.6)) return null;
  return (
    <div style={{ ...s.speedNote, color: kmh < stallKmh * 1.15 ? INK.red : kmh < stallKmh * 1.3 ? INK.amber : INK.ash }}>
      stall {stallKmh}
    </div>
  );
}

/**
 * The next drop: who, how far, how many they need, and one thing to do.
 *
 * The desktop card also counts the crates aboard and flags the place as under
 * fire; here the DROP button has the count and the lane has the gunfire. And
 * once she is in the band the only thing to do is on that button too, so the
 * line gives way to the meter and the card stays clear of the aeroplane.
 */
function DropCard({ s, zone }: { s: HudStyles; zone: DropZoneStatus }): React.ReactElement {
  const meter = zone.gapM !== null;
  const cue: Record<DropZoneStatus['cue'], { text: string; tone: string; now?: boolean } | null> = {
    hold: zone.covered
      ? { text: 'Guns this side, try the other', tone: INK.orange }
      : { text: `Descend in ${Math.max(0.1, zone.descendInKm).toFixed(1)} km`, tone: INK.bone },
    descend: { text: `▼ Descend to ${zone.lo}–${zone.hi} m`, tone: INK.amber, now: true },
    window: meter ? null : { text: 'In the band, hold it there', tone: INK.green },
    release: null,
    low: { text: `▲ Too low, climb to ${zone.lo} m`, tone: INK.orange, now: true },
    late: { text: 'Past them, drop earlier next time', tone: INK.ash },
    away: { text: zone.need - zone.got > 1 ? 'Crate away, tap DROP for the next' : 'Crate away, watch it down', tone: INK.green },
    behind: { text: 'Behind you, tap TURN', tone: INK.amber, now: true },
  };
  const c = cue[zone.cue];
  return (
    <div style={s.drop}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '1ch', whiteSpace: 'nowrap' }}>
        <span style={s.dropPlace}>{zone.place.charAt(0).toUpperCase() + zone.place.slice(1)}</span>
        <span style={s.dropKm}>{zone.km < 1 ? `${Math.round(zone.km * 1000)} m` : `${zone.km.toFixed(1)} km`}</span>
        <span style={s.dropPips} aria-label={`${zone.got} of ${zone.need} crates delivered`}>
          {Array.from({ length: zone.need }, (_, i) => (
            <span key={i} style={{ ...s.dropPip, background: i < zone.got ? INK.green : 'transparent', borderColor: i < zone.got ? INK.green : INK.amber }} />
          ))}
        </span>
      </div>
      {c && <div style={{ ...s.dropCue, color: c.tone, animation: c.now ? 'aa-pulse 0.9s ease-in-out infinite' : 'none' }}>{c.text}</div>}
      {meter && <DropMeter s={s} zone={zone} />}
    </div>
  );
}

/** The lesson's goal in hand. The control it needs is glowing, so it is not named twice. */
function LessonGoal({ s, view }: { s: HudStyles; view: LessonView }): React.ReactElement {
  const ticked = useTicked(view);
  return (
    <div style={s.card}>
      <CardHead s={s} name={`Lesson ${view.n}, ${view.title.toLowerCase()}`} step={view.step} total={view.total} />
      {ticked && <div style={{ ...s.cardText, color: INK.green, animation: 'aa-step 0.25s ease-out' }}>✓ {ticked}</div>}
      {/* Re-keyed per goal so each one arrives rather than just changing */}
      <div key={view.step} style={{ ...s.cardText, fontWeight: 'bold', animation: 'aa-step 0.35s ease-out' }}>{view.text}</div>
    </div>
  );
}

function CoachTip({ s, tip }: { s: HudStyles; tip: TutorialPayload }): React.ReactElement {
  return (
    <div key={tip.title} style={{ ...s.card, animation: 'aa-step 0.35s ease-out' }}>
      {tip.title && <CardHead s={s} name={tip.title} step={tip.step} total={tip.total} loud />}
      <div style={s.cardText}>{tip.text}</div>
    </div>
  );
}

/** A name, and how far through — one tick per step, so there is an end in sight. */
function CardHead({ s, name, step, total, loud }: {
  s: HudStyles; name: string; step?: number; total?: number; loud?: boolean;
}): React.ReactElement {
  return (
    <div style={s.cardHead}>
      <span style={{ color: loud ? INK.amber : INK.ash, fontWeight: loud ? 'bold' : 'normal' }}>{name}</span>
      {step !== undefined && total !== undefined && (
        <span style={s.cardTicks} aria-label={`step ${step} of ${total}`}>
          {Array.from({ length: total }, (_, i) => (
            <span key={i} style={{
              flex: 1, height: 3, borderRadius: 1,
              background: i < step - 1 ? INK.green : i === step - 1 ? INK.amber : 'rgba(178,154,96,0.35)',
            }} />
          ))}
        </span>
      )}
    </div>
  );
}

/**
 * The tank, as one bar instead of two.
 *
 * All of the fill is what you have; the bright part is what will still be
 * there when you land, flying as you are now. Ease the throttle or find the
 * wind and it grows — which is the whole of the cruise, in one glance.
 */
function Tank({ s, litres, now, arrive }: {
  s: HudStyles; litres: number; now: number; arrive: number | null;
}): React.ReactElement {
  const short = arrive !== null && arrive < 0.08;
  const tone = arrive === null ? (now < 0.28 ? INK.red : INK.bone)
    : short ? INK.red : arrive < 0.2 ? INK.orange : INK.green;
  const pct = (f: number): string => `${Math.max(0, Math.min(1, f)) * 100}%`;
  return (
    <div>
      <div style={s.gaugeText}>
        <span style={{ color: short ? INK.red : INK.ash }}>{short ? 'fuel short' : 'fuel'}</span>
        <span style={{ color: tone, fontWeight: 'bold' }}>{litres.toFixed(0)} L</span>
      </div>
      <div style={s.tank}>
        <div style={{ ...s.tankFill, width: pct(now), background: tone, opacity: arrive === null ? 1 : 0.4 }} />
        {arrive !== null && <div style={{ ...s.tankFill, width: pct(Math.min(arrive, now)), background: tone }} />}
      </div>
    </div>
  );
}

/** Something wearing out. On screen only because it is. */
function Worn({ s, name, pct, tone }: { s: HudStyles; name: string; pct: number; tone: string }): React.ReactElement {
  return (
    <div style={{ ...s.gaugeText, color: tone }}>
      <span>{name}</span><span style={{ fontWeight: 'bold' }}>{Math.round(pct)}%</span>
    </div>
  );
}

/** Nothing here is set below 11 px: it is read at arm's length, outdoors. */
function touchStyles(L: TouchLayout): HudStyles {
  const { n, rim } = L;
  const type = (size: number, min: number): React.CSSProperties => ({
    fontFamily: 'monospace', fontSize: n(size, min), textShadow: ETCH,
  });
  return {
    rail: {
      position: 'absolute', top: `calc(${rim.top} - ${n(9)}px)`, left: '6%', right: '6%', height: 2,
      background: 'rgba(120,100,60,0.35)', borderRadius: 2, pointerEvents: 'none',
    },
    railFill: { position: 'absolute', left: 0, top: 0, height: '100%', background: '#a07c34', borderRadius: 2 },
    railPip: {
      position: 'absolute', top: -2, width: 6, height: 6, marginLeft: -3, borderRadius: '50%',
      background: INK.amber, boxShadow: `0 0 6px ${INK.amber}`, transition: 'left 0.4s linear',
    },

    left: {
      position: 'absolute', top: rim.top, left: rim.left, width: L.numbers,
      display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: n(7), pointerEvents: 'none',
    },
    varioRail: {
      position: 'relative', width: n(4), minHeight: n(38), background: 'rgba(20,16,9,0.55)', borderRadius: 2, overflow: 'hidden',
    },
    varioZero: { position: 'absolute', left: 0, right: 0, top: '50%', height: 1, background: 'rgba(200,184,136,0.45)' },
    varioFill: { position: 'absolute', left: 0, right: 0, borderRadius: 2, transition: 'height 0.12s linear, top 0.12s linear' },
    numbers: { display: 'flex', alignItems: 'baseline', gap: n(9) },
    number: {
      ...type(24, 22), display: 'inline-block', textAlign: 'right', fontWeight: 'bold', lineHeight: 1, letterSpacing: -0.5, color: INK.bone,
    },
    unit: { ...type(11, 11), marginLeft: n(3), color: INK.ash },
    climb: { ...type(13, 12), minWidth: '5ch', whiteSpace: 'nowrap' },
    speedNote: { ...type(12, 11), marginTop: n(2), fontWeight: 'bold' },

    drop: {
      ...type(12, 11.5), padding: `${n(5)}px ${n(10)}px ${n(6)}px ${n(8)}px`, maxWidth: '100%', lineHeight: 1.3,
      background: 'rgba(10,14,8,0.58)', borderLeft: `2px solid ${INK.green}`, borderRadius: n(3),
    },
    dropPlace: { color: INK.green, fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis' },
    dropKm: { ...type(14, 13), color: INK.bone, fontWeight: 'bold' },
    dropPips: { display: 'flex', gap: n(3), alignSelf: 'center' },
    dropPip: { width: n(8), height: n(8), borderRadius: 1, border: '1px solid' },
    dropCue: { fontWeight: 'bold' },
    meterWrap: { display: 'flex', alignItems: 'center', gap: n(7), marginTop: n(5) },
    meterTrack: {
      position: 'relative', flex: 1, minWidth: n(140), height: n(9),
      background: 'rgba(20,16,9,0.7)', border: '1px solid rgba(159,232,176,0.4)', borderRadius: n(3),
    },
    meterWindow: { position: 'absolute', top: 0, bottom: 0, background: 'rgba(159,232,176,0.4)' },
    meterAim: { position: 'absolute', top: -3, bottom: -3, width: 2, marginLeft: -1, background: INK.bone },
    meterMark: {
      position: 'absolute', top: '50%', width: n(10), height: n(10), marginLeft: -n(5), marginTop: -n(5),
      borderRadius: '50%', transition: 'left 0.08s linear',
    },
    meterRead: { ...type(12, 11.5), fontWeight: 'bold', minWidth: '4ch' },

    lane: {
      position: 'absolute', top: rim.top,
      left: `calc(${rim.left} + ${L.numbers + n(10)}px)`, right: `calc(${rim.right} + ${L.aside + n(10)}px)`,
      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: n(5), pointerEvents: 'none', zIndex: 260,
    },
    call: {
      ...type(13, 12.5), display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: n(12),
      padding: `${n(3)}px ${n(10)}px`, background: 'rgba(8,6,3,0.5)', borderRadius: n(4), color: INK.bone, fontWeight: 'bold',
    },
    caution: {
      ...type(12, 11.5), padding: `${n(3)}px ${n(9)}px`, background: 'rgba(8,6,3,0.62)', border: '1px solid',
      borderRadius: n(4), fontWeight: 'bold', textAlign: 'center',
    },
    card: {
      ...type(13, 12.5), width: `min(100%, ${n(430)}px)`, padding: `${n(6)}px ${n(12)}px ${n(8)}px`, lineHeight: 1.35,
      background: 'rgba(12,9,4,0.8)', borderLeft: `3px solid ${INK.amber}`, borderRadius: n(4), color: INK.bone,
    },
    cardHead: { ...type(12, 11.5), display: 'flex', alignItems: 'center', gap: n(12), whiteSpace: 'nowrap' },
    cardTicks: { display: 'flex', gap: 2, flex: 1, minWidth: 0 },
    cardText: { marginTop: n(2) },

    right: {
      position: 'absolute', top: `calc(${rim.top} + ${L.corner + L.gap}px)`, right: rim.right,
      width: L.aside, display: 'flex', flexDirection: 'column', gap: n(3), pointerEvents: 'none',
    },
    gaugeText: { ...type(12, 11.5), display: 'flex', justifyContent: 'space-between', whiteSpace: 'nowrap' },
    tank: {
      position: 'relative', height: n(6), marginTop: n(2), borderRadius: n(3), overflow: 'hidden',
      background: 'rgba(20,16,9,0.65)', boxShadow: '0 0 0 1px rgba(0,0,0,0.35)',
    },
    tankFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: n(3), transition: 'width 0.15s linear' },
  };
}
