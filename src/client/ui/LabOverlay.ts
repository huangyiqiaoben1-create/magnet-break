// ---------------------------------------------------------------------------
// MAGNET BREAK — BUILD LAB in-match overlay
//
// Live telemetry readout for sandbox weapon tests. All numbers come from the
// real match simulation (Match.labStats / ProjectileSystem), never estimated.
// ---------------------------------------------------------------------------

import { el } from './dom';
import { WEAPONS, type WeaponDef } from '../../shared/gameData';
import type { Match } from '../match/Match';
import type { LabTestId, MatchConfig, WeaponId } from '../../shared/types';

const TEST_TITLES: Record<LabTestId, string> = {
  free: 'FREE TEST',
  damage: 'DAMAGE TEST',
  trajectory: 'TRAJECTORY TEST',
  magnet: 'MAGNET TEST',
  tuning: 'TUNING TEST',
  compare: 'COMPARISON TEST',
};

function specRows(def: WeaponDef): [string, string][] {
  const rows: [string, string][] = [
    ['DMG / HIT', String(Math.round(def.damage * 10) / 10)],
    ['FIRE RATE', `${def.fireRate.toFixed(2)}s (${Math.round(60 / Math.max(0.01, def.fireRate))}/min)`],
    ['MAG', String(def.magSize)],
    ['RELOAD', `${def.reloadTime.toFixed(1)}s`],
    ['RANGE', String(Math.round(def.range))],
    ['PROJ SPEED', String(Math.round(def.projectileSpeed))],
    ['SPREAD', def.spread === 0 ? '0 (precise)' : def.spread.toFixed(3)],
    ['PELLETS', String(def.pellets)],
    ['MODE', def.automatic ? 'AUTO' : 'SEMI'],
  ];
  if (def.charge) rows.push(['CHARGE', `${def.charge.time.toFixed(1)}s → ${def.charge.damage} dmg @ ${def.charge.speed}`]);
  if (def.heat) rows.push(['HEAT', `max ${def.heat.max} / +${def.heat.perShot} per shot`]);
  return rows;
}

export class LabOverlay {
  private root: HTMLElement;
  private match: Match;
  private lab: NonNullable<MatchConfig['lab']>;
  private cells = new Map<string, HTMLElement>();
  private specA: HTMLElement;
  private specB: HTMLElement | null = null;
  private timeEl: HTMLElement;
  private accum = 0;
  private startedAt = performance.now();
  private disposed = false;

  constructor(host: HTMLElement, match: Match, lab: NonNullable<MatchConfig['lab']>, onExit: () => void) {
    this.match = match;
    this.lab = lab;
    const cfg = match.config;
    const nameA = lab.weaponLabel ?? WEAPONS[cfg.weapon as WeaponId]?.name ?? String(cfg.weapon).toUpperCase();
    const nameB =
      lab.test === 'compare'
        ? (lab.compareLabel ?? (cfg.secondary ? WEAPONS[cfg.secondary as WeaponId]?.name ?? String(cfg.secondary).toUpperCase() : '—'))
        : null;

    const statRow = (key: string, label: string): HTMLElement => {
      const v = el('span', { class: 'lab-v' }, '—');
      this.cells.set(key, v);
      return el('div', { class: 'lab-stat' }, el('span', { class: 'lab-k' }, label), v);
    };

    const statsGrid = el('div', { class: 'lab-stats' },
      statRow('shots', 'TRIGGERS'),
      statRow('hits', 'OBJECT HITS'),
      statRow('phits', 'PLAYER HITS'),
      statRow('dmg', 'DMG DEALT'),
      statRow('avg', 'AVG / HIT'),
      statRow('broken', 'TARGETS DOWN'),
      statRow('crits', 'CRITS'),
      statRow('proj', 'PROJ LIVE'),
      statRow('dps', 'DPS'),
    );

    this.timeEl = el('span', { class: 'lab-time' }, '00:00');

    const specTable = (title: string, defId: WeaponId | undefined): HTMLElement => {
      const box = el('div', { class: 'lab-spec' });
      box.appendChild(el('div', { class: 'lab-spec-title' }, title));
      if (!defId || !WEAPONS[defId]) {
        box.appendChild(el('div', { class: 'lab-spec-empty' }, '—'));
        return box;
      }
      const grid = el('div', { class: 'lab-spec-grid' });
      for (const [k, v] of specRows(WEAPONS[defId])) {
        grid.appendChild(el('span', { class: 'lab-spec-k' }, k));
        grid.appendChild(el('span', { class: 'lab-spec-v' }, v));
      }
      box.appendChild(grid);
      return box;
    };

    this.specA = specTable(`A — ${nameA}`, cfg.weapon as WeaponId);
    const specWrap = el('div', { class: 'lab-spec-wrap' });
    specWrap.appendChild(this.specA);
    if (nameB) {
      this.specB = specTable(`B — ${nameB}`, cfg.secondary as WeaponId);
      specWrap.appendChild(this.specB);
    }

    const hints: Partial<Record<LabTestId, string>> = {
      free: 'LMB fire · RMB alt · 1/2 weapon slots · B/N/M/X/C sandbox spawn keys',
      damage: 'Destroy the target row — watch AVG / HIT and TARGETS DOWN',
      trajectory: 'Watch PROJ LIVE and arc/spread — switch slots to compare weapons',
      magnet: 'ATTRACT / REPEL / ROTATE the LAB objects — watch them move',
      tuning: 'Tune in GARAGE, re-enter the lab, compare AVG / HIT',
      compare: 'Slot 1 = A, Slot 2 = B — switch with 1/2 and compare live',
    };

    this.root = el('div', { class: 'lab-overlay' },
      el('div', { class: 'lab-panel' },
        el('div', { class: 'lab-head' },
          el('span', { class: 'lab-title' }, `BUILD LAB · ${TEST_TITLES[lab.test]}`),
          el('span', { class: 'lab-weapon' }, nameA + (nameB ? `  vs  ${nameB}` : '')),
          this.timeEl,
        ),
        statsGrid,
        specWrap,
        el('div', { class: 'lab-hint' }, hints[lab.test] ?? ''),
        el('div', { class: 'lab-actions' },
          el('button', {
            class: 'btn btn-ghost btn-sm ui-interactive', type: 'button',
            onclick: () => { match.resetLabStats(); this.startedAt = performance.now(); },
          }, 'RESET'),
          el('button', {
            class: 'btn btn-secondary btn-sm ui-interactive', type: 'button',
            onclick: () => onExit(),
          }, 'EXIT LAB'),
        ),
      ),
    );
    host.appendChild(this.root);
  }

  /** Called every rendered frame; DOM writes are throttled to ~8 Hz. */
  update(dt: number): void {
    if (this.disposed) return;
    this.accum += dt;
    if (this.accum < 0.12) return;
    this.accum = 0;
    const s = this.match.labStats;
    const hits = s.hits + s.playerHits;
    const elapsed = Math.max(0.001, (performance.now() - this.startedAt) / 1000);
    const set = (key: string, text: string): void => {
      const cell = this.cells.get(key);
      if (cell && cell.textContent !== text) cell.textContent = text;
    };
    set('shots', String(s.shots));
    set('hits', String(s.hits));
    set('phits', String(s.playerHits));
    set('dmg', String(Math.round(s.damage)));
    set('avg', hits ? (s.damage / hits).toFixed(1) : '—');
    set('broken', String(s.broken));
    set('crits', String(s.crits));
    set('proj', String(this.match.projectiles.countActive(this.match.local.id)));
    set('dps', (s.damage / elapsed).toFixed(0));
    const t = Math.floor(elapsed);
    const ts = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    if (this.timeEl.textContent !== ts) this.timeEl.textContent = ts;
  }

  dispose(): void {
    this.disposed = true;
    this.root.remove();
  }
}
