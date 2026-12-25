// ---------------------------------------------------------------------------
// MAGNET BREAK — BATTLE EVOLUTION weapon select (ARSENAL)
//
// 3-column loadout screen: left = 16 weapon classes, centre = the 4 individual
// weapons of the focused class, right = live 3D operator preview holding the
// focused weapon plus MAIN / SUB / SPECIAL equip slots and class skins.
// All 64 STANDARD weapons are owned from the start.
// ---------------------------------------------------------------------------

import type { AbilityId } from '../../shared/types';
import { ABILITIES, ABILITY_ORDER, WEAPONS } from '../../shared/gameData';
import {
  ARSENAL,
  ARSENAL_CLASSES,
  ARSENAL_CLASS_ORDER,
  ARSENAL_SKINS,
  arsenalItem,
  ownsArsenal,
  resolveArsenalWeapon,
  ARSENAL_PRICE,
  type ArsenalClassId,
  type ArsenalItem,
} from '../../shared/arsenal';
import { arsenalProfile } from '../../shared/weaponProfiles';
import type { PanelCtx } from './UIManager';
import { clear, el, hexCss } from './dom';
import { t as i18n } from './i18n';
import { getCharacterPreview } from './CharacterPreview';

export function renderArsenal(ctx: PanelCtx): HTMLElement {
  const p = ctx.actions.profile;
  const T = (key: string): string => i18n(key, ctx.actions.settings.data.language);
  const screen = el('div', { class: 'screen screen-arsenal' });

  let clsId: ArsenalClassId = 'assault';
  let itemId = p.loadout.mainItem ?? 'assault_vandal';
  let skinPick = '';
  let previewHost: HTMLElement | null = null;

  const item = (): ArsenalItem => arsenalItem(itemId) ?? arsenalItem('assault_vandal')!;

  /** Currently equipped skin that belongs to a class (main first, then sub). */
  const equippedSkinFor = (cls: ArsenalClassId): string => {
    const ids = ARSENAL_SKINS[cls].map((s) => s.id);
    if (p.loadout.mainSkin && ids.includes(p.loadout.mainSkin)) return p.loadout.mainSkin;
    if (p.loadout.subSkin && ids.includes(p.loadout.subSkin)) return p.loadout.subSkin;
    return '';
  };
  /** Re-inherit the equipped skin when focus moves (instead of resetting to default). */
  const inheritSkin = (cls: ArsenalClassId): void => {
    skinPick = equippedSkinFor(cls);
  };
  skinPick = equippedSkinFor(item().cls);

  const equip = (slot: 'main' | 'sub'): void => {
    const it = item();
    // CITYCORE: unowned arsenal items must be bought at the MAGNET SHOP first.
    if (!ownsArsenal(p.data.unlocked, it.id)) {
      ctx.actions.audio.uiBack();
      ctx.toast(`${it.name} — LOCKED · ${ARSENAL_PRICE.toLocaleString()} CR AT MAGNET SHOP`, 'warn');
      return;
    }
    const skin = skinPick || undefined;
    if (slot === 'main') {
      p.loadout.mainItem = it.id;
      p.loadout.mainSkin = skin;
      p.loadout.primary = it.chassis;
    } else {
      p.loadout.subItem = it.id;
      p.loadout.subSkin = skin;
      p.loadout.secondary = it.chassis;
      p.loadout.subGear = undefined;
    }
    p.save();
    ctx.actions.onProfileChanged();
    ctx.actions.audio.uiClick();
    ctx.toast(`${it.name} → ${slot === 'main' ? 'MAIN' : 'SUB'}`, 'good');
    paint();
  };

  const paintPreview = (): void => {
    if (!previewHost) return;
    const it = item();
    const r = resolveArsenalWeapon(it.id, skinPick || null);
    const preview = getCharacterPreview();
    preview.mount(previewHost);
    preview.setOperator(p, ctx.actions.armory);
    if (r) preview.setPreviewWeapon(r.item.chassis, r.color, r.model);
  };

  const statRow = (label: string, value: string): HTMLElement =>
    el('div', { class: 'ars-stat-row' }, el('span', {}, label), el('b', {}, value));

  const paint = (): void => {
    clear(screen);
    const it = item();
    clsId = it.cls;

    const header = el('div', { class: 'panel-head' },
      el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button', onclick: () => { ctx.actions.audio.uiBack(); ctx.go('mode'); } }, T('nav.back')),
      el('div', { class: 'panel-title' }, el('h2', {}, 'ARSENAL'), el('span', {}, 'BATTLE EVOLUTION — 64 WEAPONS')),
      el('div', { class: 'panel-head-right' },
        el('span', { class: 'chip chip-cyan' }, `${p.data.name || 'OPERATOR'} · LV ${p.data.level}`),
      ),
    );

    // ---- 3 columns
    const cols = el('div', { class: 'arsenal-cols' });

    // LEFT: classes
    const left = el('div', { class: 'ars-col ars-classes' });
    for (const role of ['RANGED', 'MELEE'] as const) {
      left.appendChild(el('div', { class: 'ars-group-label' }, role));
      for (const cid of ARSENAL_CLASS_ORDER) {
        const c = ARSENAL_CLASSES[cid];
        if (c.role !== role) continue;
        left.appendChild(el('button', {
          class: `ars-class ui-interactive${clsId === cid ? ' active' : ''}`,
          type: 'button',
          style: `--ic:${hexCss(c.color)}`,
          onclick: () => {
            ctx.actions.audio.uiClick();
            const list = itemsOfClass(cid);
            if (list[0]) itemId = list[0].id;
            inheritSkin(cid);
            paint();
          },
        },
          el('span', { class: 'ars-class-name' }, c.name),
          el('span', { class: 'ars-class-jp' }, c.jp),
        ));
      }
    }

    // CENTRE: items of focused class
    const centre = el('div', { class: 'ars-col ars-items' });
    const clsItems = itemsOfClass(clsId);
    for (const cand of clsItems) {
      const r = resolveArsenalWeapon(cand.id);
      const d = r?.def;
      const prof = arsenalProfile(cand.id);
      const isMain = p.loadout.mainItem === cand.id;
      const isSub = p.loadout.subItem === cand.id;
      const owned = ownsArsenal(p.data.unlocked, cand.id);
      centre.appendChild(el('button', {
        class: `ars-item ui-interactive${itemId === cand.id ? ' focused' : ''}${owned ? '' : ' locked'}`,
        type: 'button',
        style: `--ic:${hexCss(cand.color)}`,
        onclick: () => { ctx.actions.audio.uiClick(); itemId = cand.id; inheritSkin(cand.cls); paint(); },
      },
        el('div', { class: 'ars-item-name' }, cand.name),
        el('div', { class: 'ars-item-jp' }, cand.jp),
        el('div', { class: 'ars-item-desc' }, cand.desc),
        prof ? el('div', { class: 'ars-item-desc', style: 'opacity:.75' },
          `${prof.role} · ${prof.gimmick} · ${prof.rangeLabel}${'★'.repeat(prof.difficulty)}`) : null,
        el('div', { class: 'ars-item-stats' },
          statRow('DMG', String(d?.damage ?? '—')),
          statRow('ROF', d ? `${(1 / d.fireRate).toFixed(1)}/s` : '—'),
          statRow('RNG', String(Math.round(d?.range ?? 0))),
          statRow('MAG', String(d?.magSize ?? '—')),
        ),
        isMain ? el('div', { class: 'ic-equipped' }, 'MAIN') : null,
        isSub ? el('div', { class: 'ic-equipped' }, 'SUB') : null,
        owned ? null : el('div', { class: 'ars-item-locked' }, `LOCKED · ${ARSENAL_PRICE.toLocaleString()} CR — MAGNET SHOP`),
      ));
    }

    // RIGHT: 3D preview + equip + skins + special
    const right = el('div', { class: 'ars-col ars-preview-col' });
    previewHost = el('div', { class: 'ars-preview-host' });
    right.appendChild(previewHost);

    const r = resolveArsenalWeapon(it.id, skinPick || null);
    right.appendChild(el('div', { class: 'ars-preview-name' }, it.name));
    right.appendChild(el('div', { class: 'ars-preview-jp' }, `${it.jp} · ${ARSENAL_CLASSES[it.cls].name}`));

    // skins (3 per class)
    const skins = ARSENAL_SKINS[it.cls];
    if (skins?.length) {
      const skinRow = el('div', { class: 'ars-skin-row' }, el('span', { class: 'ars-group-label' }, 'SKIN'));
      skinRow.appendChild(el('button', {
        class: `ars-skin ui-interactive${!skinPick ? ' active' : ''}`, type: 'button',
        onclick: () => { ctx.actions.audio.uiClick(); skinPick = ''; paint(); },
      }, 'DEFAULT'));
      for (const s of skins) {
        skinRow.appendChild(el('button', {
          class: `ars-skin ui-interactive${skinPick === s.id ? ' active' : ''}`, type: 'button',
          style: `--ic:${hexCss(s.color)}`,
          title: s.name,
          onclick: () => {
            ctx.actions.audio.uiClick();
            skinPick = s.id;
            paint();
          },
        }, s.name));
      }
      right.appendChild(skinRow);
    }

    // SUB is a second normal weapon — pick any arsenal item and EQUIP → SUB.
    // In-game, MAIN/SUB swap with keys 1 and 2.
    right.appendChild(el('div', { class: 'ars-spec-row' },
      el('span', { class: 'ars-group-label' }, 'SUB WEAPON'),
      el('span', { class: 'ars-group-label', style: 'opacity:.6;font-weight:400' }, 'any item above · swap with 1/2'),
    ));

    // equip buttons
    const eqRow = el('div', { class: 'ars-equip-row' },
      el('button', { class: 'btn btn-primary ui-interactive', type: 'button', onclick: () => equip('main') }, 'EQUIP → MAIN'),
      el('button', { class: 'btn btn-ghost ui-interactive', type: 'button', onclick: () => equip('sub') }, 'EQUIP → SUB'),
    );
    right.appendChild(eqRow);

    // SPECIAL (ability)
    const specRow = el('div', { class: 'ars-spec-row' }, el('span', { class: 'ars-group-label' }, 'SPECIAL'));
    for (const aid of ABILITY_ORDER) {
      const def = ABILITIES[aid as AbilityId];
      specRow.appendChild(el('button', {
        class: `ars-skin ui-interactive${p.loadout.ability === aid ? ' active' : ''}`, type: 'button',
        style: `--ic:${hexCss(def.color)}`,
        title: def.name,
        onclick: () => {
          p.loadout.ability = aid as AbilityId;
          p.save();
          ctx.actions.onProfileChanged();
          ctx.actions.audio.uiClick();
          paint();
        },
      }, def.icon));
    }
    right.appendChild(specRow);

    cols.append(left, centre, right);

    // footer: current loadout summary + deploy
    const l = p.loadout;
    const footer = el('div', { class: 'ars-foot' },
      el('span', {},
        `MAIN ${arsenalItem(l.mainItem ?? '')?.name ?? WEAPONS[l.primary]?.name ?? '—'} · SUB ${arsenalItem(l.subItem ?? '')?.name ?? WEAPONS[l.secondary]?.name ?? '—'} · SPECIAL ${ABILITIES[l.ability].name}`,
      ),
      el('button', {
        class: 'btn btn-primary ui-interactive', type: 'button',
        onclick: () => { ctx.actions.audio.uiClick(); ctx.go('mode'); },
      }, `${T('nav.deploy')} →`),
    );

    screen.append(header, cols, footer);
    // mount preview after layout
    requestAnimationFrame(paintPreview);
  };

  paint();
  return screen;
}

// helpers kept tiny to avoid circular imports
function itemsOfClass(cls: ArsenalClassId): ArsenalItem[] {
  return ARSENAL_ITEMS_BY_CLASS[cls] ?? [];
}

const ARSENAL_ITEMS_BY_CLASS: Record<ArsenalClassId, ArsenalItem[]> = (() => {
  const m = {} as Record<ArsenalClassId, ArsenalItem[]>;
  for (const it of ARSENAL) (m[it.cls] ??= []).push(it);
  return m;
})();
