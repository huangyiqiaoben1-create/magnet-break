import type { AbilityId } from '../../shared/types';
import {
  ABILITIES,
  ABILITY_ORDER,
  COLOR_PRESETS,
  EMBLEMS,
  WEAPONS,
  XP_TABLE,
} from '../../shared/gameData';
import {
  categoryById,
  PARAM_IDS,
  PARAM_INFO,
  paramTotal,
  PARAM_BUDGET,
  RARITIES,
  type SlotKind,
  type WeaponInstance,
} from '../../shared/armory';
import type { PanelCtx } from './UIManager';
import { clear, el, hexCss } from './dom';
import { t as i18n } from './i18n';
import { combatFxBox } from './weaponFx';
import { renderCodexPanel, renderContractPanel, renderMasteryPanel } from './OperatorPanels';
import { getCharacterPreview } from './CharacterPreview';
import { MAX_LOADOUT_PRESETS, type LoadoutPreset } from '../core/SaveSystem';

type LoadoutTab = 'primary' | 'secondary' | 'ability';

const slotOf = (tab: 'primary' | 'secondary'): SlotKind => (tab === 'primary' ? 'assault' : 'tactical');

/** Param bars for a garage weapon (mirrors the armory detail view). */
function paramBars(w: WeaponInstance): HTMLElement {
  const wrap = el('div', { class: 'dp-stats' });
  for (const pid of PARAM_IDS) {
    const v = w.params[pid];
    wrap.appendChild(el('div', { class: 'dp-stat' },
      el('span', { class: 'dps-k' }, PARAM_INFO[pid].label),
      el('div', { class: 'dps-bar' }, el('div', { class: 'dps-fill', style: `width:${v}%` })),
      el('span', { class: 'dps-v' }, String(v)),
    ));
  }
  return wrap;
}

export function renderLoadout(ctx: PanelCtx): HTMLElement {
  const p = ctx.actions.profile;
  const store = ctx.actions.armory;
  const T = (key: string): string => i18n(key, ctx.actions.settings.data.language);
  const screen = el('div', { class: 'screen screen-arsenal' });
  let tab: LoadoutTab = 'primary';
  let focusId = '';

  const body = el('div', { class: 'arsenal-body' });

  const ownedFor = (slot: SlotKind): WeaponInstance[] =>
    (store?.state.weapons ?? []).filter((w) => w.slot === slot).sort((a, b) => b.createdAt - a.createdAt);

  const equippedId = (slot: SlotKind): string => store?.state.equipped[slot] ?? '';

  const applyPreset = (pre: LoadoutPreset): void => {
    if (!store) return;
    let missing = false;
    for (const [slot, id] of [['assault', pre.assault], ['tactical', pre.tactical]] as const) {
      if (!id) continue;
      const w = store.weapon(id);
      if (w && w.slot === slot) store.equip(w.id, slot);
      else missing = true;
    }
    p.loadout.ability = pre.ability;
    p.loadout.primary = store.equippedWeapon('assault')?.base ?? p.loadout.primary;
    p.loadout.secondary = store.equippedWeapon('tactical')?.base ?? p.loadout.secondary;
    p.save();
    ctx.actions.onProfileChanged();
    ctx.actions.audio.uiClick();
    ctx.toast(missing ? `${T('preset.applied')} — ${T('preset.missing')}` : T('preset.applied'), missing ? 'warn' : 'good');
    paint();
  };

  const savePreset = (): void => {
    if (!store) return;
    const assault = store.state.equipped.assault ?? '';
    const tactical = store.state.equipped.tactical ?? '';
    if (!assault && !tactical) {
      ctx.toast('ASSAULT / TACTICAL の装備がありません', 'warn');
      return;
    }
    if (p.presets.length >= MAX_LOADOUT_PRESETS) {
      ctx.toast(`プリセットは最大 ${MAX_LOADOUT_PRESETS} 件です`, 'warn');
      return;
    }
    const n = p.presets.length + 1;
    p.presets.push({
      id: `preset-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`,
      name: `PRESET ${String(n).padStart(2, '0')}`,
      assault,
      tactical,
      ability: p.loadout.ability,
    });
    p.save();
    ctx.actions.audio.uiClick();
    ctx.toast('プリセットを保存しました', 'good');
    paint();
  };

  const paint = (): void => {
    clear(body);
    const slot = tab === 'ability' ? null : slotOf(tab);
    const owned = slot ? ownedFor(slot) : [];
    const eqId = slot ? equippedId(slot) : '';
    if (slot && !owned.some((w) => w.id === focusId)) focusId = eqId || owned[0]?.id || '';
    if (tab === 'ability' && !(ABILITY_ORDER as string[]).includes(focusId)) focusId = p.loadout.ability;

    // ---- tabs
    const tabs = el('div', { class: 'ars-tabs' });
    const eqAssault = store?.equippedWeapon('assault');
    const eqTactical = store?.equippedWeapon('tactical');
    const tabDefs: [LoadoutTab, string, string][] = [
      ['primary', `SLOT 01 — ${T('loadout.assault').toUpperCase()}`, eqAssault?.name ?? '—'],
      ['secondary', `SLOT 02 — ${T('loadout.tactical').toUpperCase()}`, eqTactical?.name ?? '—'],
      ['ability', T('loadout.ability').toUpperCase(), ABILITIES[p.loadout.ability].name],
    ];
    for (const [id, label, cur] of tabDefs) {
      tabs.appendChild(
        el(
          'button',
          {
            class: `ars-tab ui-interactive${tab === id ? ' active' : ''}`,
            type: 'button',
            onclick: () => {
              ctx.actions.audio.uiClick();
              tab = id;
              focusId = id === 'ability' ? p.loadout.ability : (id === 'primary' ? equippedId('assault') : equippedId('tactical')) || ownedFor(slotOf(id))[0]?.id || '';
              paint();
            },
          },
          el('span', { class: 'ars-tab-k' }, label),
          el('span', { class: 'ars-tab-v' }, cur),
        ),
      );
    }

    // ---- item grid
    const grid = el('div', { class: `item-grid${tab === 'ability' ? ' abilities' : ''}` });
    if (tab === 'ability') {
      for (const id of ABILITY_ORDER) {
        const def = ABILITIES[id as AbilityId];
        const selected = p.loadout.ability === id;
        const focused = focusId === id;
        grid.appendChild(el('button', {
          class: `item-card ui-interactive${selected ? ' selected' : ''}${focused ? ' focused' : ''}`,
          type: 'button',
          style: `--ic:${hexCss(def.color)}`,
          onclick: () => {
            focusId = id;
            p.loadout.ability = id as AbilityId;
            p.save();
            ctx.actions.onProfileChanged();
            ctx.actions.audio.uiClick();
            paint();
          },
        },
          el('div', { class: 'ic-glyph' }, def.icon),
          el('div', { class: 'ic-name' }, def.name),
          el('div', { class: 'ic-sub' }, 'ABILITY'),
          selected ? el('div', { class: 'ic-equipped' }, 'EQUIPPED') : null,
        ));
      }
    } else {
      const s = slotOf(tab);
      if (!owned.length) {
        grid.appendChild(el('div', { class: 'ol-empty' },
          T('armory.empty'),
        ));
        grid.appendChild(el('button', {
          class: 'btn btn-primary btn-sm ui-interactive', type: 'button',
          onclick: () => { ctx.actions.audio.uiClick(); ctx.go('armory'); },
        }, 'OPEN ARMORY →'));
      }
      for (const w of owned) {
        const cat = categoryById(w.categoryId);
        const r = RARITIES[w.rarity];
        const selected = eqId === w.id;
        const focused = focusId === w.id;
        grid.appendChild(el('button', {
          class: `item-card ui-interactive arm-card${selected ? ' selected' : ''}${focused ? ' focused' : ''}`,
          type: 'button',
          style: `--ic:${r.css}`,
          onclick: () => {
            if (!store) return;
            const res = store.equip(selected ? null : w.id, s);
            if (res.ok) {
              ctx.toast(selected ? `${w.name} の装備を解除しました` : `${w.name} を装備しました`, 'good');
              ctx.actions.onProfileChanged();
              ctx.actions.audio.uiClick();
            } else {
              ctx.toast(`装備失敗: ${res.error}`, 'warn');
            }
            paint();
          },
        },
          el('div', { class: 'ic-glyph' }, '⬢'),
          el('div', { class: 'ic-name' }, w.name),
          el('div', { class: 'ic-sub' }, `${cat?.name ?? w.categoryId} · ${r.label} · PERF ${paramTotal(w.params)}/${PARAM_BUDGET[w.slot]}`),
          el('div', { class: 'chip', style: `border-color:${r.css};color:${r.css}` }, r.label),
          w.favorite ? el('div', { class: 'ic-equipped' }, '★') : null,
          selected ? el('div', { class: 'ic-equipped' }, 'EQUIPPED') : null,
        ));
      }
    }

    // ---- detail pane
    const detail = el('div', { class: 'detail-pane' });
    if (tab === 'ability') {
      const def = ABILITIES[focusId as AbilityId];
      detail.style.setProperty('--ic', hexCss(def.color));
      detail.append(
        el('div', { class: 'dp-glyph' }, def.icon),
        el('div', { class: 'dp-role' }, 'ABILITY  ·  アビリティ'),
        el('div', { class: 'dp-name' }, def.name),
        el('div', { class: 'dp-jp' }, def.jp),
        el('p', { class: 'dp-desc' }, def.desc),
        el('div', { class: 'dp-facts' },
          el('span', { class: 'chip' }, def.duration > 0 ? `DURATION ${def.duration}s` : 'INSTANT'),
          el('span', { class: 'chip' }, 'GAUGE 100%'),
          el('span', { class: 'chip' }, '[G] で発動'),
        ),
      );
    } else {
      const w = owned.find((x) => x.id === focusId) ?? owned[0];
      if (w) {
        const cat = categoryById(w.categoryId);
        const r = RARITIES[w.rarity];
        const variant = cat?.variants.find((v) => v.id === w.variantId);
        detail.style.setProperty('--ic', r.css);
        detail.append(
          el('div', { class: 'dp-glyph' }, '⬢'),
          el('div', { class: 'dp-role' }, `${cat?.role ?? ''}  ·  ${cat?.jp ?? ''}  ·  ${r.label}`),
          el('div', { class: 'dp-name' }, w.name),
          el('p', { class: 'dp-desc' }, `${cat?.desc ?? ''} 派生: ${variant?.name ?? w.variantId} — ${variant?.desc ?? ''}`),
          paramBars(w),
          combatFxBox(ctx, w),
          el('div', { class: 'dp-facts' },
            el('span', { class: 'chip' }, `CHASSIS ${WEAPONS[w.base].name}`),
            el('span', { class: 'chip' }, `TOTAL ${paramTotal(w.params)}/${PARAM_BUDGET[w.slot]}`),
          ),
        );
      } else {
        detail.append(el('div', { class: 'ol-empty' }, T('armory.empty')));
      }
    }

    // ---- loadout presets
    const presetBar = el('div', { class: 'preset-bar' },
      el('span', { class: 'preset-label' }, T('preset.title')),
      el('div', { class: 'preset-list' },
        ...p.presets.map((pre) => {
          const nameA = store?.weapon(pre.assault)?.name ?? '—';
          const nameT = store?.weapon(pre.tactical)?.name ?? '—';
          const missing = (!!pre.assault && !store?.weapon(pre.assault)) || (!!pre.tactical && !store?.weapon(pre.tactical));
          const nameEl = el('div', { class: 'preset-name' }, missing ? `${pre.name} ⚠` : pre.name);
          const chip = el('div', { class: `preset-chip ui-interactive${missing ? ' preset-missing' : ''}`, title: T('preset.title') },
            nameEl,
            el('div', { class: 'preset-loadout' }, `${nameA} · ${nameT} · ${ABILITIES[pre.ability].name}`),
          );
          chip.addEventListener('click', () => applyPreset(pre));
          const ren = el('button', {
            class: 'preset-mini ui-interactive', type: 'button',
            onclick: (e) => {
              e.stopPropagation();
              const inp = el('input', { class: 'text-input preset-rename ui-interactive', type: 'text', maxlength: '24', value: pre.name });
              nameEl.replaceWith(inp);
              inp.focus();
              inp.select();
              const commit = (): void => {
                const v = inp.value.trim();
                if (v) pre.name = v.slice(0, 24);
                p.save();
                paint();
              };
              inp.onchange = commit;
              inp.onblur = commit;
              inp.onkeydown = (ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur(); };
            },
          }, '✎');
          const del = el('button', {
            class: 'preset-mini preset-del ui-interactive', type: 'button',
            onclick: (e) => {
              e.stopPropagation();
              p.presets = p.presets.filter((x) => x.id !== pre.id);
              p.save();
              ctx.actions.audio.uiBack();
              paint();
            },
          }, '✕');
          chip.append(ren, del);
          return chip;
        }),
        p.presets.length === 0 ? el('span', { class: 'preset-empty' }, T('preset.empty')) : null,
      ),
      el('button', {
        class: 'btn btn-ghost btn-xs ui-interactive', type: 'button',
        onclick: () => savePreset(),
      }, `＋ ${T('preset.save')}`),
    );

    body.append(presetBar, tabs, el('div', { class: 'ars-grid-wrap' }, grid, detail));
  };

  const header = el(
    'div',
    { class: 'panel-head' },
    el('button', {
      class: 'btn btn-ghost btn-sm ui-interactive',
      type: 'button',
      onclick: () => {
        ctx.actions.audio.uiBack();
        ctx.go('title');
      },
    }, T('nav.back')),
    el('div', { class: 'panel-title' }, el('h2', {}, T('loadout.title')), el('span', {}, T('loadout.subtitle'))),
    el('div', { class: 'panel-head-right' },
      el('span', { class: 'chip chip-cyan' }, `${p.data.name || 'OPERATOR'} · LV ${p.data.level}`),
      el('span', { class: 'chip' }, `CREDITS ${p.data.credits}`),
    ),
  );

  const footer = el('div', { class: 'ars-foot' },
    el('span', {}, ctx.actions.settings.data.language === 'ja'
      ? 'SLOT 02 にはガレージの TACTICAL 装備（移動・防御・支援）の装備が必要です。新しい武器は ARMORY のショップ・合成・カプセルで入手できます。'
      : 'SLOT 02 requires TACTICAL gear (mobility / defense / support) from your garage. New weapons come from the ARMORY shop, forge or capsules.'),
    el('button', {
      class: 'btn btn-primary ui-interactive',
      type: 'button',
      onclick: () => {
        ctx.actions.audio.uiClick();
        ctx.go('mode');
      },
    }, `${T('nav.deploy')} →`),
  );

  paint();
  screen.append(header, body, footer);
  return screen;
}

type OperatorTab = 'profile' | 'contracts' | 'mastery' | 'codex';

export function renderCollection(ctx: PanelCtx): HTMLElement {
  const p = ctx.actions.profile;
  const screen = el('div', { class: 'screen screen-collection' });
  const body = el('div', { class: 'col-body' });
  let tab: OperatorTab = 'profile';
  let charHost: HTMLElement | null = null;

  const paint = (): void => {
    clear(body);
    charHost = null;
    // ---- sub-tabs: PROFILE / CONTRACTS / MASTERY / CODEX
    const tabs = el('div', { class: 'ars-tabs' });
    for (const t of ['profile', 'contracts', 'mastery', 'codex'] as const) {
      tabs.appendChild(el('button', {
        class: `ars-tab ui-interactive${tab === t ? ' active' : ''}`,
        type: 'button',
        onclick: () => { ctx.actions.audio.uiClick(); tab = t; paint(); },
      }, el('span', { class: 'ars-tab-k' }, t.toUpperCase())));
    }
    body.appendChild(tabs);
    if (tab === 'contracts') {
      body.appendChild(renderContractPanel(ctx, paint));
      return;
    }
    if (tab === 'mastery') {
      body.appendChild(renderMasteryPanel(ctx));
      return;
    }
    if (tab === 'codex') {
      body.appendChild(renderCodexPanel(ctx));
      return;
    }
    const d = p.data;
    const xp = p.xpProgress();
    const winRate = d.matches > 0 ? Math.round((d.wins / d.matches) * 100) : 0;
    const kd = d.deaths > 0 ? (d.kills / d.deaths).toFixed(2) : d.kills > 0 ? '∞' : '0.00';

    // ---- name edit
    const nameInput = el('input', {
      class: 'text-input ui-interactive',
      type: 'text',
      maxlength: '14',
      value: d.name || 'OPERATOR',
      placeholder: 'CALLSIGN',
      onchange: (e: Event) => {
        const v = (e.target as HTMLInputElement).value.trim().toUpperCase().slice(0, 14) || 'OPERATOR';
        p.data.name = v;
        p.save();
        ctx.actions.onProfileChanged();
        ctx.toast(`コールサインを ${v} に変更しました`, 'good');
        paint();
      },
    });

    // ---- stats
    const stats: [string, string][] = [
      ['MATCHES', String(d.matches)],
      ['WINS', String(d.wins)],
      ['WIN RATE', `${winRate}%`],
      ['K / D', kd],
      ['KILLS', String(d.kills)],
      ['ASSISTS', String(d.assists)],
      ['DEATHS', String(d.deaths)],
      ['OBJECTIVE', String(d.objectiveScore)],
      ['MAGNET OPS', String(d.magnetOps)],
      ['CREDITS', String(d.credits)],
    ];
    const statGrid = el('div', { class: 'col-stats' });
    for (const [k, v] of stats) statGrid.appendChild(el('div', { class: 'col-stat' }, el('span', {}, k), el('b', {}, v)));

    // ---- colors
    const colorsRow = el('div', { class: 'swatch-row' });
    COLOR_PRESETS.forEach((c) => {
      const active = d.primaryColor === c.primary && d.secondaryColor === c.secondary;
      colorsRow.appendChild(
        el('button', {
          class: `swatch ui-interactive${active ? ' active' : ''}`,
          type: 'button',
          title: c.name,
          style: `--c1:${hexCss(c.primary)};--c2:${hexCss(c.secondary)}`,
          onclick: () => {
            p.data.primaryColor = c.primary;
            p.data.secondaryColor = c.secondary;
            p.save();
            ctx.actions.onProfileChanged();
            ctx.actions.audio.uiClick();
            paint();
          },
        }, el('span', { class: 'swatch-chip' }), el('span', { class: 'swatch-name' }, c.name)),
      );
    });

    // ---- emblems
    const emblemsRow = el('div', { class: 'emblem-row' });
    EMBLEMS.forEach((em, i) => {
      emblemsRow.appendChild(
        el('button', {
          class: `emblem-btn ui-interactive${d.emblem % EMBLEMS.length === i ? ' active' : ''}`,
          type: 'button',
          onclick: () => {
            p.data.emblem = i;
            p.save();
            ctx.actions.onProfileChanged();
            ctx.actions.audio.uiClick();
            paint();
          },
        }, em),
      );
    });

    const resetBtn = el('button', {
      class: 'btn btn-danger btn-sm ui-interactive',
      type: 'button',
      onclick: () => {
        if (resetBtn.dataset.armed === '1') {
          p.reset();
          ctx.actions.onProfileChanged();
          ctx.toast('プロフィールを初期化しました', 'info');
          paint();
        } else {
          resetBtn.dataset.armed = '1';
          resetBtn.textContent = '本当に初期化する？（もう一度クリック）';
          window.setTimeout(() => {
            if (resetBtn.isConnected) {
              resetBtn.dataset.armed = '0';
              resetBtn.textContent = 'RESET PROGRESS';
            }
          }, 4000);
        }
      },
    }, 'RESET PROGRESS');

    // ---- 3D operator preview (profile tab only)
    if (tab === 'profile') {
      charHost = el('div', { class: 'col-char-preview' });
    }

    body.append(
      el('div', { class: 'col-grid' },
        el('div', { class: 'col-card col-profile' },
          el('div', { class: 'section-label' }, 'OPERATOR PROFILE'),
          charHost,
          el('div', { class: 'col-id' },
            el('div', { class: 'col-level' }, el('span', {}, 'LEVEL'), el('b', {}, String(d.level))),
            el('div', { class: 'col-id-main' },
              el('label', { class: 'col-field-label' }, 'CALLSIGN'),
              nameInput,
              el('div', { class: 'xp-bar big' }, el('div', { class: 'xp-bar-fill', style: `width:${Math.round(xp.ratio * 100)}%` })),
              el('div', { class: 'col-xp' }, `${xp.current} / ${XP_TABLE(d.level)} XP — 次のレベルまで ${Math.max(0, XP_TABLE(d.level) - xp.current)}`),
            ),
          ),
          statGrid,
          el('div', { class: 'col-reset-row' }, resetBtn, el('span', { class: 'col-reset-note' }, '実績・解放状況・ロードアウトが初期化されます')),
        ),
        el('div', { class: 'col-card' },
          el('div', { class: 'section-label' }, 'COSMETICS  ·  カスタマイズ'),
          el('div', { class: 'col-sub' }, 'CHASSIS COLOR'),
          colorsRow,
          el('div', { class: 'col-sub' }, 'EMBLEM'),
          emblemsRow,
        ),
      ),
    );

    if (charHost) {
      const preview = getCharacterPreview();
      preview.mount(charHost);
      preview.setOperator(p, ctx.actions.armory);
    }
  };

  const header = el(
    'div',
    { class: 'panel-head' },
    el('button', {
      class: 'btn btn-ghost btn-sm ui-interactive',
      type: 'button',
      onclick: () => {
        ctx.actions.audio.uiBack();
        ctx.go('title');
      },
    }, '← BACK'),
    el('div', { class: 'panel-title' }, el('h2', {}, 'COLLECTION'), el('span', {}, 'カスタマイズ・実績・解放状況')),
    el('div', { class: 'panel-head-right' }, el('span', { class: 'chip chip-cyan' }, 'LOCAL PROFILE')),
  );

  paint();
  screen.append(header, body);
  return screen;
}
