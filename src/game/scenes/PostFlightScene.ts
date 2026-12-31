import Phaser from 'phaser';
import { SaveService } from '../../services/SaveService';
import { TimeService } from '../../services/TimeService';
import { EventBus } from '../utils/EventBus';
import { fadeIn, fadeToScene } from '../utils/transitions';
import { onGlass, plateButton } from '../utils/canvasUi';
import { isTouchDevice } from '../utils/device';
import { SoundEngine } from '../audio/SoundEngine';
import { ContractService } from '../../services/ContractService';
import { ProgressionService } from '../../services/ProgressionService';
import type { LandingResult, Contract, FlightState, CargoSlot, SettlementDefinition } from '../../types';
import { clamp } from '../utils/math';

interface PostFlightData {
  result: LandingResult;
  contractId: string;
  finalState: FlightState;
  cargoSlots: CargoSlot[];
  reachedDestination: boolean;
  landedOnRunway: boolean;
  /** Traffic threaded inside 30 m without hitting it. Pays a bonus. */
  closeCalls?: number;
  /**
   * What the world has worked out about how this pilot flies, in words.
   * See game/ai/PilotModel.ts - the model adjusts the next flight, so it has
   * to say so out loud.
   */
  logbook?: string[];
  /** Supply crates this flight: put out, landed on target, and what they paid. */
  drops?: { dropped: number; hits: number; earned: number };
}

type Outcome = 'delivered' | 'cargo_ruined' | 'diverted' | 'crashed' | 'ferry';

/** What the flight came to. */
interface Settlement {
  outcome: Outcome;
  avgCondition: number;
  basePay: number;
  bonus: number;
  airmanship: number;
  /** Taken off for worn cargo, and for landing away from the strip. */
  wear: number;
  recovery: number;
  payout: number;
  penalty: number;
  repGain: number;
  arrivedAt: string | null;
  unlocked: SettlementDefinition[];
}

export class PostFlightScene extends Phaser.Scene {
  private flight!: PostFlightData;
  private settled!: Settlement;

  constructor() {
    super({ key: 'PostFlightScene' });
  }

  create(data: PostFlightData): void {
    this.flight = data;
    // Tell React the flight is over so the FlightHUD overlay unmounts
    EventBus.emit('scene:flight-complete', { result: data.result, contractId: data.contractId });

    this.cameras.main.setBackgroundColor('#100c04');
    fadeIn(this, 400);
    SoundEngine.stopFlightLoop();

    this.settled = this.settle(data);
    const { outcome, unlocked } = this.settled;
    if (outcome === 'delivered') SoundEngine.success();
    else if (outcome === 'crashed' || outcome === 'cargo_ruined') SoundEngine.failure();
    if (unlocked.length > 0) SoundEngine.chime();
    this.draw(true);
  }

  /**
   * The screen changed shape: the same report, laid out again.
   *
   * Without this the scene was restarted instead (see responsive.ts), and
   * restarting it settled the flight a second time — turn the phone on this
   * screen and the aeroplane took the damage again, the clock ran on and a
   * delivery came back as a ferry flight.
   */
  relayout(width: number, height: number): void {
    this.cameras.resize(width, height);
    this.tweens.killAll();
    this.children.removeAll(true);
    this.draw(false);
  }

  /** Pay for it, wear the aeroplane and move the world on. Once per flight. */
  private settle(data: PostFlightData): Settlement {
    const { result, contractId, finalState, cargoSlots, reachedDestination } = data;
    const landedOnRunway = data.landedOnRunway ?? true;
    const closeCalls = data.closeCalls ?? 0;
    const save = SaveService.get();
    const contract = save.world.availableContracts.find(c => c.id === contractId);

    // ── Aircraft wear: the flight consumed fuel and stressed the engine ────
    const { owned: aircraft, def } = SaveService.getActiveAircraft();
    aircraft.integrity  = clamp(aircraft.integrity - result.integrityDamage, 0, 100);
    aircraft.fuel       = clamp(finalState.fuel, 0, def.stats.fuelCapacity);
    aircraft.engineTemp = clamp(finalState.engineTemp, 0, 1);

    // ── Outcome ─────────────────────────────────────────────────────────────
    const avgCondition = cargoSlots.length
      ? cargoSlots.reduce((s, c) => s + c.condition, 0) / cargoSlots.length
      : 100;
    const meetsMinimums = !contract || contract.payload.every(p => {
      const slot = cargoSlots.find(s => s.goodId === p.goodId);
      return !slot || slot.condition >= p.minimumCondition;
    });

    let outcome: Outcome;
    if (!contract) outcome = 'ferry';
    else if (result.quality === 'crash') outcome = 'crashed';
    else if (!reachedDestination) outcome = 'diverted';
    else if (!meetsMinimums) outcome = 'cargo_ruined';
    else outcome = 'delivered';

    let payout = 0;
    let airmanship = 0;
    let bonusEarned = 0;
    let repGain = 0;
    let penalty = 0;
    let wear = 0;
    let recovery = 0;
    let base = 0;

    if (contract) {
      if (outcome === 'delivered') {
        const { basePay, bonusPay, reputationGain } = contract.reward;
        const isPassenger = contract.type === 'passenger';

        payout = basePay;
        repGain = reputationGain;
        if (result.quality === 'perfect') {
          bonusEarned = bonusPay;
        } else if (result.quality === 'good') {
          bonusEarned = Math.round(bonusPay * 0.5);
        } else if (result.quality === 'hard') {
          // Passengers do not tip after a slam-down
          if (isPassenger) { payout = Math.round(payout * 0.5); repGain = 0; }
        }
        base = payout;
        payout += bonusEarned;

        // ── Airmanship ─────────────────────────────────────────────────────
        // Threading traffic instead of blundering through it is the most
        // satisfying thing you can do in the air, so it is worth money. It is
        // the one bonus you cannot earn by flying carefully and slowly.
        if (closeCalls > 0) {
          airmanship = closeCalls * 120;
          payout += airmanship;
        }

        // Condition scaling: half the pay rides on cargo state
        const whole = payout;
        payout = Math.round(payout * (0.5 + 0.5 * (avgCondition / 100)));
        wear = whole - payout;

        // Precision matters: putting it on the asphalt pays, dropping it in
        // the open means somebody hauls it the rest of the way through
        // walker country — and they charge for that.
        if (!landedOnRunway) {
          recovery = payout - Math.round(payout * 0.65);
          payout -= recovery;
          repGain = Math.max(0, Math.round(repGain * 0.5));
        }

        save.player.money += payout;
        save.player.completedContractIds.push(contractId);
        save.player.stats.totalCargoDeliveredKg += cargoSlots.reduce((s, c) => s + c.weightKg, 0);
        save.player.stats.totalEarned += payout;
        save.world.availableContracts = save.world.availableContracts.filter(c => c.id !== contractId);
        save.player.activeContractId = null;

        const repEntry = save.player.reputation.find(r => r.factionId === contract.factionId);
        if (repEntry) repEntry.points = clamp(repEntry.points + repGain, 0, 1000);
        ContractService.completeContract(contractId);
        EventBus.emit('player:money-changed', { amount: save.player.money, delta: payout });
        EventBus.emit('player:reputation-changed', {
          factionId: contract.factionId, delta: repGain,
          total: repEntry?.points ?? 0,
        });
      } else if (outcome === 'crashed' || outcome === 'cargo_ruined') {
        penalty = contract.reward.penaltyForFailure;
        save.player.money = Math.max(0, save.player.money - penalty);
        save.player.failedContractIds.push(contractId);
        save.world.availableContracts = save.world.availableContracts.filter(c => c.id !== contractId);
        save.player.activeContractId = null;
        ContractService.failContract(contractId, outcome === 'crashed' ? 'Crash landing' : 'Cargo ruined');
        EventBus.emit('player:money-changed', { amount: save.player.money, delta: -penalty });
      }
      // 'diverted': the contract stays active — fly the route again to deliver
    }

    save.player.stats.totalFlights++;
    save.player.stats.totalDistanceKm += finalState.distanceTravelled;
    if (result.quality === 'perfect') save.player.stats.perfectLandings++;

    // ── Where the aircraft now is ───────────────────────────────────────────
    // Arriving somewhere has to actually move you, or the map is a level
    // select. You end up at the destination if you got there in one piece;
    // anything else and you are still standing where you took off from.
    let unlocked: SettlementDefinition[] = [];
    let arrivedAt: string | null = null;
    const madeIt = reachedDestination && result.quality !== 'crash';
    if (contract && madeIt) {
      arrivedAt = contract.destinationId;
      unlocked = ProgressionService.arriveAt(contract.destinationId, save);
    } else {
      // Diverted, crashed or ferried — re-check unlocks anyway, since
      // reputation may have moved on an earlier leg.
      unlocked = ProgressionService.evaluateUnlocks(save);
    }
    SaveService.save(save.player, save.world);

    // ── World clock: flight time + turnaround (1 flight second = 1 minute) ─
    TimeService.advance(Math.round(finalState.elapsedSeconds) + 15);

    return {
      outcome, avgCondition, basePay: base, bonus: bonusEarned, airmanship, wear, recovery,
      payout, penalty, repGain, arrivedAt, unlocked,
    };
  }

  /**
   * How it went on the left, what it paid on the right, and where that leaves
   * you underneath.
   *
   * It was one centred column, and there is not room for one: with a bonus, a
   * reputation gain and somewhere new to go the lines ran into each other and
   * the last of them printed through the button. Side by side they fit, and at
   * a size a phone can show.
   */
  private draw(arriving: boolean): void {
    const { result, finalState, cargoSlots } = this.flight;
    const landedOnRunway = this.flight.landedOnRunway ?? true;
    const closeCalls = this.flight.closeCalls ?? 0;
    const r = this.settled;
    const { width, height } = this.cameras.main;
    const cx = width / 2;
    const touch = isTouchDevice();
    // Never below what can be read at arm's length
    const least = touch ? onGlass(this, 11) : 0;
    const text = (x: number, y: number, t: string, size: number, color: string, bold = false): Phaser.GameObjects.Text =>
      this.add.text(x, y, t, {
        fontSize: `${Math.max(least, size)}px`, color, fontFamily: 'monospace', fontStyle: bold ? 'bold' : 'normal',
      });
    const money = (v: number): string => `₢ ${v.toLocaleString()}`;

    const qualityColor: Record<string, string> = {
      perfect: '#00ff88', good: '#ffd080', hard: '#ff8844', crash: '#ff4444',
    };
    const outcomeLabel: Record<Outcome, [string, string]> = {
      delivered:    landedOnRunway ? ['Cargo delivered, on the strip', '#00ff88'] : ['Delivered, off the strip', '#ffd080'],
      cargo_ruined: ['Cargo ruined, delivery refused', '#ff4444'],
      diverted:     ['Diverted. Take off again and fly the full route to deliver', '#ffd080'],
      crashed:      ['Contract failed', '#ff4444'],
      ferry:        ['Ferry flight', '#8a7a5a'],
    };
    text(cx, 34, 'LANDING REPORT', 18, '#8a7a5a', true).setOrigin(0.5);
    text(cx, 78, result.quality.toUpperCase(), 48, qualityColor[result.quality], true).setOrigin(0.5);
    text(cx, 122, outcomeLabel[r.outcome][0], 19, outcomeLabel[r.outcome][1]).setOrigin(0.5);

    // ── The two columns ─────────────────────────────────────────────────────
    interface Line { label: string; value: string; color?: string; big?: boolean }
    const flown: Line[] = [
      { label: 'Touchdown', value: `${result.verticalSpeed.toFixed(1)} m/s` },
      { label: 'Speed', value: `${(result.horizontalSpeed * 3.6).toFixed(0)} km/h` },
      { label: 'Gear', value: result.gearDown ? 'down' : 'up', color: result.gearDown ? undefined : '#ff8844' },
      { label: 'Airframe damage', value: result.integrityDamage > 0 ? `${result.integrityDamage}%` : 'none', color: result.integrityDamage > 0 ? '#ff8844' : undefined },
      { label: 'Flight time', value: `${Math.round(finalState.elapsedSeconds)} min` },
    ];
    if (cargoSlots.length > 0) flown.push({ label: 'Cargo condition', value: `${r.avgCondition.toFixed(0)}%` });

    const paid: Line[] = [];
    if (r.outcome === 'delivered') {
      paid.push({ label: 'Pay', value: money(r.basePay) });
      if (r.bonus > 0) paid.push({ label: 'Landing bonus', value: money(r.bonus), color: '#00ff88' });
      if (r.airmanship > 0) paid.push({ label: `${closeCalls} close call${closeCalls > 1 ? 's' : ''}`, value: money(r.airmanship), color: '#88ccff' });
      if (r.wear > 0) paid.push({ label: 'Worn cargo', value: `−${money(r.wear)}`, color: '#ff8844' });
      if (r.recovery > 0) paid.push({ label: 'Recovery fee', value: `−${money(r.recovery)}`, color: '#ff8844' });
      paid.push({ label: 'Total', value: money(r.payout), color: '#ffd080', big: true });
      if (r.repGain > 0) paid.push({ label: 'Reputation', value: `+${r.repGain}`, color: '#88ccff' });
    } else if (r.penalty > 0) {
      paid.push({ label: 'Penalty', value: `−${money(r.penalty)}`, color: '#ff4444', big: true });
    }

    const rowH = 27, colW = 340, gap = 64, top = 168;
    const column = (x: number, lines: Line[]): void => lines.forEach((l, i) => {
      const y = top + i * rowH, size = l.big ? 23 : 18;
      text(x, y, l.label, l.big ? 20 : 18, l.big ? '#e8d5b7' : '#a8956a', l.big).setOrigin(0, 0.5);
      text(x + colW, y, l.value, size, l.color ?? '#e8d5b7', l.big).setOrigin(1, 0.5);
    });
    if (paid.length > 0) {
      column(cx - gap / 2 - colW, flown);
      column(cx + gap / 2, paid);
    } else column(cx - colW / 2, flown);

    // ── Where that leaves you ───────────────────────────────────────────────
    // "You landed" is not a result. Say the place, so the map that comes next
    // is showing you something you already know. In order of what matters, so
    // whatever will not fit above the button is the least of it.
    interface InfoLine { text: string; size: number; color: string; bold?: boolean; star?: boolean }
    const save = SaveService.get();
    const info: InfoLine[] = [];
    const here = ProgressionService.currentLocation(save);
    if (here) {
      info.push({
        text: `${r.arrivedAt ? '✈  Arrived at' : '⌂  Still at'} ${here.name}`,
        size: 19, color: r.arrivedAt ? '#88ccff' : '#a8956a',
      });
    }
    for (const s of r.unlocked) {
      info.push({ text: `★  New destination: ${s.name}`, size: 19, color: '#ffd080', bold: true, star: true });
      const blurb = ProgressionService.blurbFor(s.id);
      if (blurb) info.push({ text: blurb, size: 16, color: '#c8b888' });
    }
    if (r.unlocked.length === 0) {
      const hint = ProgressionService.nextUnlockHint(save);
      if (hint) info.push({ text: `Next destination: ${hint}`, size: 16, color: '#a8956a' });
    }
    // Supply drops — already paid as they landed, so this is a record, not a payout
    const dr = this.flight.drops;
    if (dr && dr.dropped > 0) {
      info.push({
        text: dr.hits > 0
          ? `📦  ${dr.hits} of ${dr.dropped} crates reached survivors  (+₢${dr.earned.toLocaleString()})`
          : `📦  ${dr.dropped} crate${dr.dropped > 1 ? 's' : ''} dropped, none reached anyone`,
        size: 17, color: dr.hits > 0 ? '#9fe8b0' : '#a8956a',
      });
    }
    /*
     * The logbook. The pilot model changes how hard the NEXT flight is, so it
     * owes the player an account of itself. Capped at two lines: this is a note
     * in the margin, not the subject of the screen.
     */
    for (const line of (this.flight.logbook ?? []).slice(0, 2)) {
      info.push({ text: `Logbook: ${line}`, size: 16, color: '#8a7a5a' });
    }

    const btnH = touch ? Math.min(76, onGlass(this, 46)) : 46;
    const btnY = height - btnH / 2 - 18;
    let y = top + Math.max(flown.length, paid.length) * rowH + 18;
    for (const line of info) {
      const t = text(cx, y, line.text, line.size, line.color, line.bold)
        .setOrigin(0.5, 0).setAlign('center').setWordWrapWidth(width - 160);
      if (y + t.height > btnY - btnH / 2 - 8) { t.destroy(); break; }
      if (line.star && arriving) {
        t.setAlpha(0);
        this.tweens.add({ targets: t, alpha: 1, duration: 500, delay: 700 });
        this.tweens.add({ targets: t, scale: 1.04, duration: 900, yoyo: true, repeat: 2, delay: 700 });
      }
      y += t.height + 5;
    }

    plateButton(this, cx, btnY, 'Back to the map', () => {
      EventBus.emit('scene:return-to-map');
      fadeToScene(this, 'MapScene');
    }, { w: touch ? onGlass(this, 260) : 300, h: btnH, size: touch ? onGlass(this, 15) : 20, kind: 'main' });
  }
}
