import {
  COLOR_PRESETS,
  EMBLEMS,
  XP_TABLE,
} from '../../shared/gameData';
import type { PanelCtx } from './UIManager';
import { clear, el, hexCss } from './dom';
import { renderContractPanel, renderMasteryPanel } from './OperatorPanels';
import { getCharacterPreview } from './CharacterPreview';

type OperatorTab = 'profile' | 'contracts' | 'mastery';

export function renderCollection(ctx: PanelCtx): HTMLElement {
  const p = ctx.actions.profile;
  const screen = el('div', { class: 'screen screen-collection' });
  const body = el('div', { class: 'col-body' });
  let tab: OperatorTab = 'profile';
  let charHost: HTMLElement | null = null;

  const paint = (): void => {
    clear(body);
    charHost = null;
    // ---- sub-tabs: PROFILE / CONTRACTS / MASTERY
    const tabs = el('div', { class: 'ars-tabs' });
    for (const t of ['profile', 'contracts', 'mastery'] as const) {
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
