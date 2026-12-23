// ---------------------------------------------------------------------------
// Combat-effect summary: shows the real in-match multipliers a garage weapon's
// params produce (damage / fire rate / range / spread / pellets / proj speed /
// reload), plus the movement-speed bonus TACTICAL gear grants.
// ---------------------------------------------------------------------------

import {
  combatModsFromParams,
  gearSpeedMult,
  type WeaponInstance,
} from '../../shared/armory';
import { el } from './dom';
import { t as i18n } from './i18n';
import type { PanelCtx } from './UIManager';

const pct = (v: number): string =>
  `${v >= 1 ? '+' : ''}${Math.round((v - 1) * 100)}%`;

const row = (k: string, v: string, good = true): HTMLElement =>
  el('div', { class: 'cf-row' },
    el('span', { class: 'cf-k' }, k),
    el('span', { class: `cf-v ${good ? '' : 'cf-dim'}` }, v),
  );

/** Detail-pane box listing effective combat multipliers for a weapon. */
export function combatFxBox(ctx: PanelCtx, w: WeaponInstance): HTMLElement {
  const m = combatModsFromParams(w.params);
  const isTactical = w.slot === 'tactical';
  const speed = isTactical ? gearSpeedMult(w.params) : 1;
  const box = el('div', { class: 'cf-box' },
    el('div', { class: 'section-label' }, i18n('combatfx.title', ctx.actions.settings.data.language)),
    row('DMG', `×${m.damage.toFixed(2)}`),
    row('INT', `×${m.interval.toFixed(2)}`),
    row('RNG', `×${m.range.toFixed(2)}`),
    row('ACC', `×${m.spread.toFixed(2)}`, m.spread <= 1),
    row('VEL', `×${m.projSpeed.toFixed(2)}`),
    row('REL', `×${m.reload.toFixed(2)}`),
    ...(isTactical ? [row('MOVE', `×${speed.toFixed(2)}`, speed >= 1)] : []),
  );
  return box;
}
