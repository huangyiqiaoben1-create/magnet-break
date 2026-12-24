// ---------------------------------------------------------------------------
// MAGNET BREAK — OPERATOR progression panels
//
// CONTRACTS (daily/weekly missions) and WEAPON MASTERY,
// rendered inside the OPERATOR (collection) screen. All data comes from the
// ProgressionStore backed by the versioned 'progression' save slice.
// ---------------------------------------------------------------------------

import { el } from './dom';
import type { PanelCtx } from './UIManager';
import { WEAPONS, WEAPON_ORDER } from '../../shared/gameData';
import type { ContractMetric } from '../../shared/progression';
import type { ContractView } from '../progression/ProgressionStore';
import type { WeaponId } from '../../shared/types';

const METRIC_JA: Record<ContractMetric, string> = {
  matches: '試合に参加',
  wins: '試合に勝利',
  kills: '敵を撃破',
  assists: 'アシストを決める',
  magnetOps: '磁力操作を行う',
  objective: 'オブジェクトを獲得',
  distinctWeapons: '異なる武器を使う',
  distinctModes: '異なるモードで勝利',
};

function rewardText(c: ContractView): string {
  return c.reward.credits ? `${c.reward.credits} CR` : '—';
}

function contractCard(ctx: PanelCtx, c: ContractView, repaint: () => void): HTMLElement {
  const pct = Math.min(100, Math.round((c.progress / c.target) * 100));
  return el('div', { class: `col-contract${c.complete && !c.claimed ? ' ready' : ''}` },
    el('div', { class: 'col-contract-head' },
      el('b', {}, `${METRIC_JA[c.metric]} ×${c.target}`),
      el('span', { class: 'chip' }, `${c.progress}/${c.target}`),
    ),
    el('div', { class: 'xp-bar' }, el('div', { class: 'xp-bar-fill', style: `width:${pct}%` })),
    el('div', { class: 'col-contract-foot' },
      el('span', { class: 'col-contract-reward' }, `報酬: ${rewardText(c)}`),
      c.claimed
        ? el('span', { class: 'chip chip-good' }, 'CLAIMED')
        : el('button', {
            class: `btn btn-sm ui-interactive ${c.complete ? 'btn-primary' : 'btn-ghost'}`,
            type: 'button',
            disabled: !c.complete,
            onclick: () => {
              const r = ctx.actions.progression?.claimContract(c.id);
              if (r?.ok) {
                ctx.toast(`CONTRACT達成: ${r.message}`, 'good');
                ctx.actions.onProfileChanged();
              } else {
                ctx.toast(`受け取り失敗: ${r?.error ?? 'ERROR'}`, 'warn');
              }
              ctx.actions.audio.uiClick();
              repaint();
            },
          }, c.complete ? 'CLAIM' : `${pct}%`),
    ),
  );
}

/** OPERATOR CONTRACTS panel: daily + weekly contract cards with claim buttons. */
export function renderContractPanel(ctx: PanelCtx, repaint: () => void): HTMLElement {
  const wrap = el('div', { class: 'col-panel' });
  const prog = ctx.actions.progression;
  if (!prog) {
    wrap.appendChild(el('div', { class: 'ol-empty' }, 'PROGRESSION UNAVAILABLE'));
    return wrap;
  }
  const { daily, weekly } = prog.contracts();

  wrap.appendChild(el('div', { class: 'section-label' }, 'DAILY CONTRACTS — 毎日更新'));
  const dGrid = el('div', { class: 'col-contract-grid' });
  for (const c of daily) dGrid.appendChild(contractCard(ctx, c, repaint));
  wrap.appendChild(dGrid);

  wrap.appendChild(el('div', { class: 'section-label' }, 'WEEKLY CONTRACTS — 今週の目標'));
  const wGrid = el('div', { class: 'col-contract-grid' });
  for (const c of weekly) wGrid.appendChild(contractCard(ctx, c, repaint));
  wrap.appendChild(wGrid);

  wrap.appendChild(el('p', { class: 'ol-desc' }, '撃破数だけでなく磁力操作・支援・目標達成も評価対象です。SANDBOX / BUILD LAB は対象外。'));
  return wrap;
}

/** WEAPON MASTERY panel: per-chassis usage / shots / kills. */
export function renderMasteryPanel(ctx: PanelCtx): HTMLElement {
  const wrap = el('div', { class: 'col-panel' });
  const prog = ctx.actions.progression;
  if (!prog) {
    wrap.appendChild(el('div', { class: 'ol-empty' }, 'PROGRESSION UNAVAILABLE'));
    return wrap;
  }
  const rows = prog.masteryAll();
  wrap.appendChild(el('div', { class: 'section-label' }, `WEAPON MASTERY — ${rows.length}/${WEAPON_ORDER.length} USED`));
  if (!rows.length) {
    wrap.appendChild(el('div', { class: 'ol-empty' }, 'まだ武器を使用していません。試合で使用すると記録されます。'));
    return wrap;
  }
  const grid = el('div', { class: 'col-mastery-grid' });
  for (const { weaponId, entry } of rows) {
    const def = WEAPONS[weaponId as WeaponId];
    const kd = entry.kills > 0 ? (entry.uses / Math.max(1, entry.kills)).toFixed(1) : '—';
    grid.appendChild(el('div', { class: 'col-mastery-card' },
      el('div', { class: 'col-mastery-head' },
        el('b', {}, def?.name ?? weaponId.toUpperCase()),
        el('span', { class: 'chip' }, def?.role ?? ''),
      ),
      el('div', { class: 'col-mastery-stats' },
        el('span', {}, `SORTIES ${entry.uses}`),
        el('span', {}, `SHOTS ${entry.shots}`),
        el('span', {}, `KILLS ${entry.kills}`),
        el('span', {}, `K/S ${kd}`),
      ),
      el('div', { class: 'xp-bar' }, el('div', { class: 'xp-bar-fill', style: `width:${Math.min(100, Math.round((entry.uses / 50) * 100))}%` })),
      el('div', { class: 'col-mastery-note' }, '熟練度は記録のみ — 性能への影響はありません'),
    ));
  }
  wrap.appendChild(grid);
  return wrap;
}


