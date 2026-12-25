// ---------------------------------------------------------------------------
// MAGNET SHOP — CITYCORE armoury terminal.
//
// Browse all 64 STANDARD arsenal items organised by class, inspect live 3D
// stats + operator preview, and buy unowned items for ARSENAL_PRICE credits.
// Purchases write `arsenal:<id>` ownership keys into the profile and save
// immediately; owned items can be equipped to MAIN / SUB on the spot.
// ---------------------------------------------------------------------------

import type { PanelCtx } from './UIManager';
import { clear, el, hexCss } from './dom';
import {
  ARSENAL,
  ARSENAL_CLASSES,
  ARSENAL_CLASS_ORDER,
  ARSENAL_PRICE,
  arsenalItem,
  grantArsenal,
  ownsArsenal,
  resolveArsenalWeapon,
  type ArsenalClassId,
  type ArsenalItem,
} from '../../shared/arsenal';
import { arsenalProfile } from '../../shared/weaponProfiles';
import { WEAPONS } from '../../shared/gameData';
import { getCharacterPreview } from './CharacterPreview';

const ITEMS_BY_CLASS: Record<ArsenalClassId, ArsenalItem[]> = (() => {
  const m = {} as Record<ArsenalClassId, ArsenalItem[]>;
  for (const it of ARSENAL) (m[it.cls] ??= []).push(it);
  return m;
})();

const fmt = (n: number): string => n.toLocaleString('en-US');

export function renderMagnetShop(ctx: PanelCtx): HTMLElement {
  const p = ctx.actions.profile;
  const screen = el('div', { class: 'screen screen-arsenal' });

  let clsFilter: ArsenalClassId | 'all' = 'all';
  let itemId = p.loadout.mainItem ?? 'assault_vandal';
  let previewHost: HTMLElement | null = null;

  const back = (): void => {
    ctx.actions.audio.uiBack();
    if (ctx.actions.onCityReturn) ctx.actions.onCityReturn();
    else ctx.go('title');
  };

  const item = (): ArsenalItem => arsenalItem(itemId) ?? arsenalItem('assault_vandal')!;
  const owned = (id: string): boolean => ownsArsenal(p.data.unlocked, id);

  const buy = (id: string): void => {
    const it = arsenalItem(id);
    if (!it || owned(id)) return;
    if (p.data.credits < ARSENAL_PRICE) {
      ctx.actions.audio.uiBack();
      ctx.toast(`INSUFFICIENT CREDITS — NEED ${fmt(ARSENAL_PRICE)} CR`, 'warn');
      return;
    }
    p.data.credits -= ARSENAL_PRICE;
    grantArsenal(p.data.unlocked, id);
    p.save();
    ctx.actions.onProfileChanged();
    ctx.actions.audio.uiClick();
    ctx.toast(`${it.name} PURCHASED — ${fmt(ARSENAL_PRICE)} CR`, 'good');
    paint();
  };

  const equip = (slot: 'main' | 'sub'): void => {
    const it = item();
    if (!owned(it.id)) {
      ctx.actions.audio.uiBack();
      ctx.toast(`${it.name} — NOT OWNED · ${fmt(ARSENAL_PRICE)} CR`, 'warn');
      return;
    }
    if (slot === 'main') {
      p.loadout.mainItem = it.id;
      p.loadout.mainSkin = undefined;
      p.loadout.primary = it.chassis;
    } else {
      p.loadout.subItem = it.id;
      p.loadout.subSkin = undefined;
      p.loadout.secondary = it.chassis;
      p.loadout.subGear = undefined;
    }
    p.save();
    ctx.actions.onProfileChanged();
    ctx.actions.audio.uiClick();
    ctx.toast(`${it.name} → ${slot === 'main' ? 'MAIN' : 'SUB'}`, 'good');
    paint();
  };

  const statRow = (label: string, value: string): HTMLElement =>
    el('div', { class: 'ars-stat-row' }, el('span', {}, label), el('b', {}, value));

  const paintPreview = (): void => {
    if (!previewHost) return;
    const it = item();
    const r = resolveArsenalWeapon(it.id);
    const preview = getCharacterPreview();
    preview.mount(previewHost);
    preview.setOperator(p, ctx.actions.armory);
    if (r) preview.setPreviewWeapon(r.item.chassis, r.color, r.model);
  };

  const paint = (): void => {
    clear(screen);
    const it = item();
    const r = resolveArsenalWeapon(it.id);
    const d = r?.def;
    const prof = arsenalProfile(it.id);
    const isOwned = owned(it.id);
    const afford = p.data.credits >= ARSENAL_PRICE;

    const header = el('div', { class: 'panel-head' },
      el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button', onclick: back }, '← CITY'),
      el('div', { class: 'panel-title' }, el('h2', {}, 'MAGNET SHOP'), el('span', {}, 'CITYCORE ARMOURY — 64 STANDARD WEAPONS')),
      el('div', { class: 'panel-head-right' },
        el('span', { class: 'chip chip-cyan' }, `${p.data.name || 'OPERATOR'} · LV ${p.data.level}`),
        el('span', { class: 'chip', style: 'color:#ffd27a' }, `${fmt(p.data.credits)} CR`),
      ),
    );

    // class filter chips
    const filters = el('div', { class: 'ars-skin-row', style: 'flex-wrap:wrap;margin:8px 0' });
    const chip = (id: ArsenalClassId | 'all', label: string): void => {
      filters.appendChild(el('button', {
        class: `ars-skin ui-interactive${clsFilter === id ? ' active' : ''}`, type: 'button',
        onclick: () => { ctx.actions.audio.uiClick(); clsFilter = id; paint(); },
      }, label));
    };
    chip('all', `ALL ${ARSENAL.length}`);
    for (const cid of ARSENAL_CLASS_ORDER) chip(cid, ARSENAL_CLASSES[cid].name);

    // grid
    const grid = el('div', { class: 'shop-grid', style: 'max-height:46vh;overflow-y:auto;padding:4px' });
    const list = clsFilter === 'all' ? ARSENAL : ITEMS_BY_CLASS[clsFilter];
    for (const cand of list) {
      const isOwnedC = owned(cand.id);
      grid.appendChild(el('button', {
        class: `shop-card ui-interactive${itemId === cand.id ? ' focused' : ''}${isOwnedC ? ' owned' : ''}`,
        type: 'button',
        style: `--ic:${hexCss(cand.color)}`,
        onclick: () => { ctx.actions.audio.uiClick(); itemId = cand.id; paint(); },
      },
        el('div', { class: 'shop-card-name' }, cand.name),
        el('div', { class: 'shop-card-jp' }, `${cand.jp} · ${ARSENAL_CLASSES[cand.cls].name}`),
        el('div', { class: isOwnedC ? 'shop-card-owned' : 'shop-card-price' },
          isOwnedC ? '✓ OWNED' : `${fmt(ARSENAL_PRICE)} CR`),
      ));
    }

    // detail + preview column
    const right = el('div', { class: 'ars-col ars-preview-col' });
    previewHost = el('div', { class: 'ars-preview-host' });
    right.appendChild(previewHost);
    right.appendChild(el('div', { class: 'ars-preview-name' }, it.name));
    right.appendChild(el('div', { class: 'ars-preview-jp' }, `${it.jp} · ${ARSENAL_CLASSES[it.cls].name} · ${it.desc}`));
    if (prof) {
      right.appendChild(el('div', { class: 'ars-item-desc', style: 'opacity:.75' },
        `${prof.role} · ${prof.gimmick} · ${prof.rangeLabel}${'★'.repeat(prof.difficulty)}`));
    }
    right.appendChild(el('div', { class: 'ars-item-stats' },
      statRow('DMG', String(d?.damage ?? '—')),
      statRow('ROF', d ? `${(1 / d.fireRate).toFixed(1)}/s` : '—'),
      statRow('RNG', String(Math.round(d?.range ?? 0))),
      statRow('MAG', String(d?.magSize ?? '—')),
    ));
    right.appendChild(el('div', { class: 'ars-spec-row' },
      el('span', { class: 'ars-group-label' }, isOwned ? 'OWNED' : `PRICE ${fmt(ARSENAL_PRICE)} CR`),
      el('span', { class: 'ars-group-label', style: 'opacity:.6;font-weight:400' },
        `chassis ${WEAPONS[it.chassis]?.name ?? it.chassis}`),
    ));
    const eqRow = el('div', { class: 'ars-equip-row' });
    if (isOwned) {
      eqRow.appendChild(el('button', { class: 'btn btn-primary ui-interactive', type: 'button', onclick: () => equip('main') }, 'EQUIP → MAIN'));
      eqRow.appendChild(el('button', { class: 'btn btn-ghost ui-interactive', type: 'button', onclick: () => equip('sub') }, 'EQUIP → SUB'));
      eqRow.appendChild(el('button', {
        class: 'btn btn-ghost ui-interactive', type: 'button',
        title: 'Equip to MAIN and step back into the shop — the test range is inside.',
        onclick: () => {
          equip('main');
          ctx.toast('TEST RANGE — step inside the shop and fire [LMB]', 'good');
          back();
        },
      }, 'TEST FIRE'));
    } else {
      eqRow.appendChild(el('button', {
        class: `btn btn-primary ui-interactive${afford ? '' : ' disabled'}`, type: 'button',
        onclick: () => buy(it.id),
      }, `BUY — ${fmt(ARSENAL_PRICE)} CR`));
      eqRow.appendChild(el('button', { class: 'btn btn-ghost ui-interactive', type: 'button', onclick: () => equip('main') }, 'EQUIP → MAIN'));
      eqRow.appendChild(el('button', { class: 'btn btn-ghost ui-interactive', type: 'button', onclick: () => equip('sub') }, 'EQUIP → SUB'));
    }
    right.appendChild(eqRow);

    const cols = el('div', { class: 'arsenal-cols' },
      el('div', { class: 'ars-col', style: 'flex:1.4' }, filters, grid),
      right,
    );

    const l = p.loadout;
    const footer = el('div', { class: 'ars-foot' },
      el('span', {},
        `MAIN ${arsenalItem(l.mainItem ?? '')?.name ?? WEAPONS[l.primary]?.name ?? '—'} · SUB ${arsenalItem(l.subItem ?? '')?.name ?? WEAPONS[l.secondary]?.name ?? '—'} · ${fmt(p.data.credits)} CR`),
      el('button', { class: 'btn btn-ghost ui-interactive', type: 'button', onclick: back }, '← BACK TO CITY'),
    );

    screen.append(header, cols, footer);
    requestAnimationFrame(paintPreview);
  };

  paint();
  return screen;
}
