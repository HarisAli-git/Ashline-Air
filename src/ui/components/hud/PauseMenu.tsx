import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EventBus, type GameEvents } from '../../../game/utils/EventBus';
import { TouchInput } from '../../../game/utils/touchInput';
import { SoundEngine } from '../../../game/audio/SoundEngine';
import { useFlightOver, useFlightPaused, useLesson, useRouteInfo } from '../../store/gameStore';
import { useViewport } from '../../viewport';
import { INK, touchLayout, type TouchLayout } from './touchLayout';

/** The last payload of an event, kept without re-rendering: it is only read once the flight has stopped. */
function useLast<K extends keyof GameEvents>(event: K): React.RefObject<GameEvents[K] | null> {
  const last = useRef<GameEvents[K] | null>(null);
  useEffect(() => {
    const keep = (p: GameEvents[K]): void => { last.current = p; };
    return EventBus.on(event, keep as Parameters<typeof EventBus.on<K>>[1]);
  }, [event]);
  return last;
}

/**
 * The pause screen: where the things you touch once a flight live.
 *
 * They used to be a drawer that opened down the edge of the screen while the
 * aeroplane flew on, over the very buttons that were flying it — sound, flaps
 * and "abort" under the thumb that was holding the nose. Here the flight
 * stops, so there is room to read them, time to choose, and one way back.
 *
 * It also catches the ways a phone takes you out of a flight without asking:
 * another app, a locked screen, or turning it upright.
 */
export function PauseMenu(): React.ReactElement | null {
  const vp = useViewport();
  const paused = useFlightPaused();
  const over = useFlightOver();
  const lesson = useLesson();
  const route = useRouteInfo();
  const flight = useLast('flight:state-update');
  const status = useLast('flight:status');
  const tip = useLast('flight:tutorial');

  // Out of sight, or held upright: stop the clock rather than fly blind. The
  // route goes out as the flight scene starts, so before it there is nothing
  // listening that could stop
  const live = route !== null && !over;
  useEffect(() => {
    if (!vp.isTouch || !live) return;
    const pause = (): void => EventBus.emit('flight:pause', { paused: true });
    if (vp.isPortrait) { pause(); return; }
    const onHide = (): void => { if (document.hidden) pause(); };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [vp.isTouch, vp.isPortrait, live]);

  if (!vp.isTouch || !paused || over) return null;
  const kmLeft = route ? Math.max(0, route.routeKm - (flight.current?.distanceTravelled ?? 0)) : 0;
  return (
    <PauseSheet
      where={lesson ? `Lesson ${lesson.n}, ${lesson.title.toLowerCase()}`
        : route ? `${kmLeft.toFixed(1)} km to ${route.destinationName}` : ''}
      lesson={!!lesson}
      autoFlaps={status.current?.flaps?.auto ?? true}
      canTurn={!!status.current?.canTurn && !lesson}
      tips={!!tip.current?.text && !tip.current.training}
    />
  );
}

/** Mounted fresh each time the flight stops, so every choice starts from how things stand. */
function PauseSheet({ where, lesson, autoFlaps, canTurn, tips }: {
  where: string; lesson: boolean; autoFlaps: boolean; canTurn: boolean; tips: boolean;
}): React.ReactElement {
  const vp = useViewport();
  const L = useMemo(() => touchLayout(vp), [vp]);
  const [leaving, setLeaving] = useState(false);
  const [muted, setMuted] = useState(SoundEngine.isMuted);
  // The flight is frozen, so a change here waits until it moves again
  const [auto, setAuto] = useState(autoFlaps);
  const [tipsOn, setTipsOn] = useState(tips);

  const resume = (then?: 'turn' | 'abort'): void => {
    if (auto !== autoFlaps) TouchInput.pulse('flapsAuto');
    if (then) TouchInput.pulse(then);
    EventBus.emit('flight:pause', { paused: false });
  };

  return (
    <div style={{
      position: 'absolute', inset: 0, zIndex: 430, pointerEvents: 'auto',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: `0 ${L.rim.right} 0 ${L.rim.left}`,
      background: 'rgba(8,6,3,0.66)', fontFamily: 'monospace', color: INK.bone,
    }}>
      <div style={{
        width: `min(${L.n(470)}px, 100%)`, maxHeight: '100%', padding: L.n(18),
        background: 'linear-gradient(180deg, rgba(24,18,9,0.97) 0%, rgba(14,10,5,0.97) 100%)',
        borderTop: `3px solid ${INK.amber}`, borderRadius: L.n(6),
        boxShadow: '0 14px 44px rgba(0,0,0,0.65)', animation: 'aa-step 0.18s ease-out',
      }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginBottom: L.n(14) }}>
          <span style={{ fontSize: L.n(20), fontWeight: 'bold', color: INK.amber, whiteSpace: 'nowrap' }}>
            {!leaving ? 'Paused' : lesson ? 'Leave the lesson?' : 'Leave this flight?'}
          </span>
          {!leaving && (
            <span style={{ fontSize: L.n(12, 12), color: INK.ash, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{where}</span>
          )}
        </div>

        {leaving ? (
          <>
            <p style={{ fontSize: L.n(13.5, 13), lineHeight: 1.5, marginBottom: L.n(16) }}>
              {lesson
                ? 'You can fly it again from the flight school any time.'
                : 'You go back to the map. This flight will not count, and the job stays on the board.'}
            </p>
            <div style={{ display: 'flex', gap: L.gap }}>
              <Tile L={L} onPress={() => resume('abort')} kind="danger">{lesson ? 'Leave lesson' : 'Leave flight'}</Tile>
              <Tile L={L} onPress={() => setLeaving(false)} kind="main">Stay</Tile>
            </div>
          </>
        ) : (
          <>
            <Tile L={L} onPress={() => resume()} kind="main" tall>Keep flying</Tile>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: L.gap, marginTop: L.gap }}>
              <Tile L={L} onPress={() => setMuted(SoundEngine.toggleMute())} value={muted ? 'off' : 'on'}>Sound</Tile>
              {!lesson && <Tile L={L} onPress={() => setAuto(a => !a)} value={auto ? 'automatic' : 'manual'}>Flaps</Tile>}
              {canTurn && <Tile L={L} onPress={() => resume('turn')}>Turn round</Tile>}
              {tipsOn && (
                <Tile L={L} onPress={() => { EventBus.emit('flight:hide-tips'); setTipsOn(false); }}>Stop the tips</Tile>
              )}
              <Tile L={L} onPress={() => setLeaving(true)}>{lesson ? 'Leave lesson' : 'Leave flight'}</Tile>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * One choice. Acts when the finger lifts, unlike the flight controls: nothing
 * here is urgent, and sliding off is how you change your mind.
 */
function Tile({ L, children, value, onPress, kind = 'plain', tall }: {
  L: TouchLayout; children: React.ReactNode; value?: string;
  onPress: () => void; kind?: 'plain' | 'main' | 'danger'; tall?: boolean;
}): React.ReactElement {
  const main = kind === 'main';
  return (
    <button
      onClick={onPress}
      style={{
        flex: 1, width: '100%', minHeight: tall ? L.n(58, 54) : L.n(52, 48), padding: `0 ${L.n(14)}px`,
        display: 'flex', alignItems: 'center', justifyContent: kind === 'plain' ? 'space-between' : 'center',
        gap: 10, fontFamily: 'monospace', fontSize: main ? L.n(16, 15) : L.n(14, 13), fontWeight: 'bold', whiteSpace: 'nowrap',
        color: main ? '#1a1206' : kind === 'danger' ? '#ffb3a4' : INK.bone,
        background: main ? INK.amber : kind === 'danger' ? 'rgba(110,30,18,0.45)' : 'rgba(255,214,140,0.06)',
        border: `1px solid ${main ? INK.amber : kind === 'danger' ? INK.red : 'rgba(178,154,96,0.4)'}`,
        borderRadius: L.n(8), touchAction: 'none',
      }}
    >
      <span>{children}</span>
      {value !== undefined && <span style={{ color: INK.amber, fontWeight: 'normal' }}>{value}</span>}
    </button>
  );
}
