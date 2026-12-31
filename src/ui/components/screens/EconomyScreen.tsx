import React, { useState, useEffect } from 'react';
import { SaveService } from '../../../services/SaveService';
import { EconomyService } from '../../../services/EconomyService';
import { TimeService } from '../../../services/TimeService';
import { EventBus } from '../../../game/utils/EventBus';
import type { GoodDefinition } from '../../../types';
import { useViewport } from '../../viewport';

interface Props {
  settlementId: string;
}

export function EconomyScreen({ settlementId }: Props): React.ReactElement {
  const [, setTick] = useState(0);
  const touch = useViewport().isTouch;
  const btn = (off: boolean): React.CSSProperties => ({
    ...styles.btn, ...(touch ? styles.btnTouch : {}), ...(off ? styles.btnOff : {}),
  });

  // Prices drift with game time — re-render on economy ticks
  useEffect(() => EventBus.on('economy:tick', () => setTick(t => t + 1)), []);

  const save = SaveService.get();
  const settlement = window.gameData.settlements.find(s => s.id === settlementId)!;
  const settlementState = save.world.settlements.find(s => s.definitionId === settlementId)!;
  const { owned, def } = SaveService.getActiveAircraft();

  const fuelNeeded = def.stats.fuelCapacity - owned.fuel;
  const fuelCost = EconomyService.fuelCost(settlementState, fuelNeeded);
  const repairNeeded = 100 - owned.integrity;
  const repairCost = EconomyService.repairCost(settlementState, repairNeeded);

  function refuel(): void {
    if (save.player.money < fuelCost) {
      EventBus.emit('ui:show-notification', { message: 'Not enough money to refuel.', type: 'warning' });
      return;
    }
    save.player.money -= fuelCost;
    owned.fuel = def.stats.fuelCapacity;
    SaveService.save(save.player, save.world);
    TimeService.advance(10); // refuelling takes ground time
    EventBus.emit('player:money-changed', { amount: save.player.money, delta: -fuelCost });
    EventBus.emit('ui:show-notification', { message: 'Aircraft refueled.', type: 'success' });
    setTick(t => t + 1);
  }

  function repair(): void {
    if (repairNeeded === 0) return;
    if (save.player.money < repairCost) {
      EventBus.emit('ui:show-notification', { message: 'Not enough money to repair.', type: 'warning' });
      return;
    }
    save.player.money -= repairCost;
    owned.integrity = 100;
    SaveService.save(save.player, save.world);
    TimeService.advance(30); // repairs take ground time
    EventBus.emit('player:money-changed', { amount: save.player.money, delta: -repairCost });
    EventBus.emit('ui:show-notification', { message: 'Aircraft repaired.', type: 'success' });
    setTick(t => t + 1);
  }

  const availableGoods: GoodDefinition[] = settlement.goods
    .map(g => window.gameData.goods.find(gd => gd.id === g.goodId))
    .filter((g): g is GoodDefinition => g !== undefined);

  return (
    // `aa-scroll` is what lets a finger scroll it: the page itself takes no drags
    <div className="aa-scroll" style={styles.screen}>
      {!touch && <h3 style={styles.heading}>SERVICES & MARKET</h3>}

      {/* Aircraft services */}
      <div style={styles.section}>
        <div style={styles.sectionTitle}>Aircraft: {def.name}</div>
        <div style={styles.row}>
          <span>Fuel: {owned.fuel.toFixed(1)} / {def.stats.fuelCapacity} L</span>
          <button style={btn(fuelNeeded === 0)} onClick={refuel} disabled={fuelNeeded === 0}>
            Refuel — ₢{fuelCost.toLocaleString()}
          </button>
        </div>
        <div style={styles.row}>
          <span>Integrity: {owned.integrity.toFixed(0)}%</span>
          <button style={btn(repairNeeded === 0)} onClick={repair} disabled={repairNeeded === 0}>
            Repair — ₢{repairCost.toLocaleString()}
          </button>
        </div>
        <div style={touch ? { ...styles.fuelPrice, fontSize: 12, color: '#9a8a64' } : styles.fuelPrice}>
          Fuel price: ₢{settlementState.fuelPrice.toFixed(2)}/L
        </div>
      </div>

      {/* Market prices */}
      <div style={styles.section}>
        <div style={styles.sectionTitle}>Market Prices</div>
        <table style={styles.table}>
          <thead>
            <tr>
              <th style={styles.th}>Good</th>
              <th style={styles.th}>Price</th>
              <th style={styles.th}>Supply</th>
              <th style={styles.th}>Demand</th>
            </tr>
          </thead>
          <tbody>
            {availableGoods.map(good => {
              const gs = settlementState.goodStates[good.id];
              if (!gs) return null;
              return (
                <tr key={good.id}>
                  <td style={styles.td}>{good.name}</td>
                  <td style={{ ...styles.td, color: '#ffd080' }}>₢{gs.currentPrice}</td>
                  <td style={styles.td}>
                    <BarIndicator value={gs.supplyLevel} color="#88ccff" />
                  </td>
                  <td style={styles.td}>
                    <BarIndicator value={gs.demandLevel} color="#ff8844" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div style={styles.wallet}>
        Wallet: <span style={{ color: '#ffd080' }}>₢{save.player.money.toLocaleString()}</span>
      </div>
    </div>
  );
}

function BarIndicator({ value, color }: { value: number; color: string }): React.ReactElement {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <div style={{ width: 60, height: 8, background: '#2a2010', borderRadius: 2, overflow: 'hidden' }}>
        <div style={{ width: `${value}%`, height: '100%', background: color, borderRadius: 2 }} />
      </div>
      <span style={{ fontSize: 11, color: '#8a7a5a' }}>{Math.round(value)}</span>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  screen: { flex: 1, minHeight: 0, padding: 16, fontFamily: 'monospace', color: '#e8d5b7', overflowY: 'auto' },
  heading: { fontSize: 16, color: '#ffd080', letterSpacing: 3, marginBottom: 16 },
  section: { marginBottom: 24 },
  sectionTitle: { fontSize: 13, color: '#8a7a5a', letterSpacing: 2, marginBottom: 10 },
  row: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  btn: {
    background: 'transparent',
    border: '1px solid #5a4a20',
    color: '#e8d5b7',
    fontFamily: 'monospace',
    fontSize: 12,
    padding: '4px 12px',
    cursor: 'pointer',
    borderRadius: 2,
  },
  btnTouch: { minHeight: 46, minWidth: 180, fontSize: 14, padding: '4px 16px', borderColor: '#8a6a2a', background: 'rgba(255,208,128,0.07)' },
  btnOff: { opacity: 0.4, cursor: 'default' },
  fuelPrice: { fontSize: 11, color: '#6a5a3a', marginTop: 4 },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { color: '#6a5a3a', textAlign: 'left', paddingBottom: 6, fontWeight: 'normal', letterSpacing: 1 },
  td: { color: '#c8b888', paddingBottom: 8, paddingRight: 12 },
  wallet: { fontSize: 14, marginTop: 8 },
};
