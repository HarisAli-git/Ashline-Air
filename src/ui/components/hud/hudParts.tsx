import React from 'react';
import type { DropZoneStatus } from '../../../game/utils/EventBus';
import type { HudStyles } from './hudStyles';

/** The pieces both flight HUDs draw, each in its own sizes. */

/** Plain names for what is standing in the way. Cloud is not one of them: at half a metre a second it is nothing to fly round. */
export const WEATHER_LABEL: Record<string, string> = {
  thunderstorm: '⛈ STORM',
  dust_storm: '🌫 DUST',
  blizzard: '❄ BLIZZARD',
  fog: '🌫 FOG',
  strong_winds: '💨 ROUGH AIR',
};

/** Vertical air movement as a ribbon growing from a centre line. */
export function VarioRibbon({ s, air, inThermal }: {
  s: HudStyles; air: number; inThermal: boolean;
}): React.ReactElement {
  const t = Math.max(-1, Math.min(1, air / 5));
  const tone = inThermal ? '#00ff88' : air > 0.3 ? '#9fe8b0' : air < -1.2 ? '#ff8844' : '#5a5040';
  return (
    <div style={s.varioRail} aria-label="air mass">
      <div style={s.varioZero} />
      <div style={{
        ...s.varioFill,
        background: tone,
        boxShadow: inThermal ? `0 0 8px ${tone}` : 'none',
        height: `${Math.abs(t) * 50}%`,
        top: air >= 0 ? `${50 - Math.abs(t) * 50}%` : '50%',
      }} />
    </div>
  );
}

/**
 * The run-in, as a strip: the fixed line is where a crate would land if it
 * went now, and the marker is the people, sliding in from the right as you
 * close. Release when the marker is inside the green. It is readable from
 * several seconds out — which the world itself is not, because at cruise the
 * site crosses the whole screen in about a second.
 */
export function DropMeter({ s, zone }: { s: HudStyles; zone: DropZoneStatus }): React.ReactElement {
  const BEHIND = 60, AHEAD = 420;          // metres shown either side of the aim point
  const span = BEHIND + AHEAD;
  const at = (m: number): number => Math.max(0, Math.min(100, ((m + BEHIND) / span) * 100));
  const gap = zone.gapM ?? 0;
  const inWindow = Math.abs(gap) <= zone.windowM;
  const passed = gap < -zone.windowM;
  const tone = inWindow ? '#b8ffc8' : passed ? '#6a5a3a' : '#ffd080';
  const secs = zone.releaseIn ?? 0;
  return (
    <div style={s.meterWrap}>
      <div style={s.meterTrack}>
        <div style={{
          ...s.meterWindow,
          left: `${at(-zone.windowM)}%`, width: `${at(zone.windowM) - at(-zone.windowM)}%`,
          opacity: inWindow ? 1 : 0.55,
        }} />
        <div style={{ ...s.meterAim, left: `${at(0)}%` }} />
        <div style={{
          ...s.meterMark, left: `${at(gap)}%`, background: tone, boxShadow: `0 0 6px ${tone}`,
        }} />
      </div>
      <span style={{ ...s.meterRead, color: tone }}>
        {inWindow ? 'NOW' : passed ? 'PAST' : secs > 9.5 ? '···' : `${secs.toFixed(1)}s`}
      </span>
    </div>
  );
}
