import React, { useState } from 'react';
import { DispatchBoard } from './DispatchBoard';
import { EconomyScreen } from './EconomyScreen';
import { EventBus } from '../../../game/utils/EventBus';
import { SoundEngine } from '../../../game/audio/SoundEngine';
import { useViewport } from '../../viewport';

type Tab = 'contracts' | 'economy';

interface Props {
  settlementId: string;
}

export function PreFlightOverlay({ settlementId }: Props): React.ReactElement {
  const [tab, setTab] = useState<Tab>('contracts');
  const [, setContractAccepted] = useState(false);
  const touch = useViewport().isTouch;

  return (
    <div style={touch ? { ...styles.overlay, ...styles.overlayTouch } : styles.overlay}>
      {/* Notifications are rendered by the always-mounted GlobalNotification */}

      {/* Tab bar */}
      <div style={styles.tabs}>
        {touch && (
          <button
            style={styles.back}
            onClick={() => { SoundEngine.click(); EventBus.emit('ui:leave-preflight'); }}
          >
            ‹ Map
          </button>
        )}
        <button
          style={{ ...styles.tab, ...(tab === 'contracts' ? styles.activeTab : {}) }}
          onClick={() => setTab('contracts')}
        >
          CONTRACTS
        </button>
        <button
          style={{ ...styles.tab, ...(tab === 'economy' ? styles.activeTab : {}) }}
          onClick={() => setTab('economy')}
        >
          SERVICES
        </button>
      </div>

      {/* Content */}
      {/*
        * NOT scrollable. The board manages its own scrolling internally so
        * that its dispatch bar can stay pinned; a scroll container here would
        * carry the bar off the bottom with the list, which is the whole bug
        * this screen had.
        */}
      <div style={styles.content}>
        {tab === 'contracts' && (
          <DispatchBoard
            settlementId={settlementId}
            onContractAccepted={() => setContractAccepted(true)}
          />
        )}
        {tab === 'economy' && <EconomyScreen settlementId={settlementId} />}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    // absolute so it belongs to the canvas rect, and sized against the screen:
    // a fixed 560 px box at top:80 overhung a phone and pushed its own FLY
    // button below the fold.
    position: 'absolute',
    top: 'calc(56px + env(safe-area-inset-top, 0px))',
    left: '50%',
    transform: 'translateX(-50%)',
    width: 'min(560px, calc(100% - 24px))',
    height: 'calc(100% - 88px)',
    maxHeight: 'calc(100% - 88px)',
    pointerEvents: 'auto',
    background: 'rgba(10,8,4,0.96)',
    border: '1px solid #3a2a10',
    borderRadius: 4,
    display: 'flex',
    flexDirection: 'column',
    fontFamily: 'monospace',
    zIndex: 100,
    overflow: 'hidden',
  },
  // A phone has no height to spare for a margin above and below the panel, and
  // the way out has moved up into it
  overlayTouch: {
    top: 'max(8px, env(safe-area-inset-top, 0px))',
    height: 'calc(100% - 8px - max(8px, env(safe-area-inset-top, 0px)))',
    maxHeight: 'none',
    width: 'min(660px, calc(100% - 24px))',
  },
  back: {
    minWidth: 92,
    minHeight: 46,
    background: 'rgba(255,208,128,0.07)',
    border: 'none',
    borderRight: '1px solid #3a2a10',
    color: '#e8d5b7',
    fontFamily: 'monospace',
    fontSize: 14,
    fontWeight: 'bold',
    cursor: 'pointer',
  },
  tabs: {
    display: 'flex',
    flexShrink: 0,
    borderBottom: '1px solid #3a2a10',
  },
  tab: {
    flex: 1,
    minHeight: 44,   // tappable
    background: 'transparent',
    border: 'none',
    borderBottom: '2px solid transparent',
    color: '#6a5a3a',
    fontFamily: 'monospace',
    fontSize: 13,
    padding: '10px 0',
    cursor: 'pointer',
    letterSpacing: 2,
  },
  activeTab: {
    color: '#ffd080',
    borderBottom: '2px solid #ffd080',
  },
  content: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  toast: {
    background: 'rgba(10,8,4,0.95)',
    border: '1px solid',
    padding: '8px 16px',
    fontSize: 13,
    color: '#e8d5b7',
    margin: 12,
    borderRadius: 3,
  },
};
