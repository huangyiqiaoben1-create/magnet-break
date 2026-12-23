import { ABILITIES, ABILITY_ORDER, MAPS, MAP_ORDER, MODES, MODE_ORDER, WEAPONS, WEAPON_ORDER } from '../../shared/gameData';
import type { PanelCtx, ReturnTo } from './UIManager';
import { bindingLabel, el, hexCss } from './dom';

export function renderHelp(ctx: PanelCtx, returnTo: ReturnTo): HTMLElement {
  const b = ctx.actions.settings.data.bindings;
  const key = (action: string): string => bindingLabel(b[action] ?? '');
  const screen = el('div', { class: 'screen screen-help' });

  const header = el(
    'div',
    { class: 'panel-head' },
    el('button', {
      class: 'btn btn-ghost btn-sm ui-interactive',
      type: 'button',
      onclick: () => {
        ctx.actions.audio.uiBack();
        ctx.go(returnTo === 'pause' ? 'pause' : 'title');
      },
    }, '← BACK'),
    el('div', { class: 'panel-title' }, el('h2', {}, 'HOW TO PLAY'), el('span', {}, '遊び方 — 操作・磁力システム・ルール')),
    el('div', { class: 'panel-head-right' }, el('span', { class: 'chip chip-cyan' }, ctx.actions.isMobile ? 'TOUCH CONTROLS ACTIVE' : 'KEYBOARD + MOUSE / GAMEPAD')),
  );

  const kbd = (k: string): HTMLElement => el('kbd', {}, k);

  // ---------------- Controls column ----------------
  const pcRows: [string, string][] = [
    [`${key('forward')} ${key('left')} ${key('back')} ${key('right')}`, '移動 / Move'],
    [`${key('jump')}`, 'ジャンプ。空中では REPULSE JUMP（磁力 12 消費）／磁力が足りなければ軽い AIR HOP。空中ジャンプは1回まで'],
    [`${key('jump')} (空中・磁力ターゲットあり)`, '磁力ターゲットへ向かって MAG DASH（Shift でも可）'],
    [`${key('dash')}`, '地上ダッシュ。空中では MAG DASH（ターゲットの物体へ高速移動）'],
    [`${key('slide')}`, 'スライド（地上で押している間）。滑っている間にジャンプするとスライドホップ（速度を保って高く跳ぶ）'],
    ['WALL RUN', '壁沿いを高速移動中に自動でウォールラン。空中でジャンプするとウォールジャンプ'],
    [`${key('fire')}`, '射撃 / 攻撃'],
    [`${key('altFire')}`, '副射撃：COIL は3連バースト、RAIL はスコープ、PULSE はオーバーヒート排熱、ARC はディスク回収、TETHER は引き寄せ など'],
    [`${key('reload')}`, 'リロード / 特殊リロード'],
    [`${key('magnet')} (長押し)`, '照準先の金属オブジェクトに磁力を作用させる'],
    [`${key('magnetMode')}`, '磁力モード切替：ATTRACT（引き寄せ）→ REPEL（反発・押し出し）→ ROTATE（回転）'],
    [`${key('swing')}`, 'MAG-SWING：近くのスイングアンカーにテザー接続。惰性で振り子移動、チェインで連続接続。ジャンプ/ダッシュで解除'],
    [`${key('interact')}`, 'アンカー固定／解除。近くにアンカーポイントがあれば物体と接続（COMBINE）'],
    [`Mouse Wheel`, '回転方向の切替（ROTATE モード）'],
    [`${key('ability')}`, 'アビリティ発動（ゲージ 100% で使用可能）'],
    [`${key('weapon1')} / ${key('weapon2')}`, '主武器 / 副武器の切替'],
    [`${key('view')}`, '三人称 ↔ 一人称の切替（一人称では自分の体を表示しない）'],
    [`${key('scoreboard')} (長押し)`, 'スコアボード表示'],
    [`${key('pause')}`, 'ポーズメニュー'],
  ];
  const pcList = el('div', { class: 'help-bind-list' });
  for (const [k, d] of pcRows) {
    pcList.appendChild(el('div', { class: 'help-bind' }, el('span', { class: 'hb-key' }, kbd(k)), el('span', { class: 'hb-desc' }, d)));
  }

  const touchList = el('div', { class: 'help-bind-list' });
  const touchRows: [string, string][] = [
    ['左スティック', '固定スティック（左下）。どこを触っても、固定の台から倒した方向へ移動（ロブロックス式）'],
    ['右ドラッグ', '視点操作（マルチタッチ対応）'],
    ['FIRE', '射撃（押している間）'],
    ['MAG', '磁力操作（長押し）'],
    ['JUMP', 'ジャンプ / 空中で REPULSE JUMP・AIR HOP'],
    ['DASH', 'ダッシュ / MAG DASH'],
    ['ULT', 'アビリティ発動'],
    ['MODE', '磁力モード切替（ATTRACT / REPEL / ROTATE）'],
    ['USE', 'アンカー固定 / 接続（COMBINE）'],
    ['1 / 2', '武器切替'],
    ['R', 'リロード'],
    ['VIEW', '視点切替'],
  ];
  for (const [k, d] of touchRows) touchList.appendChild(el('div', { class: 'help-bind' }, el('span', { class: 'hb-key' }, kbd(k)), el('span', { class: 'hb-desc' }, d)));

  const controlsCard = el('div', { class: 'help-card' },
    el('h3', {}, 'CONTROLS  ·  操作'),
    el('div', { class: 'help-sub' }, 'KEYBOARD + MOUSE / GAMEPAD'),
    pcList,
    el('div', { class: 'help-sub' }, 'TOUCH  ·  スマートフォン（横向き）'),
    touchList,
    el('p', { class: 'help-note' }, 'ゲームパッド：左スティック移動 / 右スティック視点 / RT 射撃 / LT 副射撃 / A ジャンプ / B ダッシュ / X リロード / Y 磁力 / RB アビリティ / LB モード / 十字キー上 接続。'),
  );

  // ---------------- Magnet column ----------------
  const magnetCard = el('div', { class: 'help-card' },
    el('h3', {}, 'MAGNET SYSTEM  ·  磁力システム'),
    el('p', { class: 'help-p' }, 'このゲームの中心は「磁力」です。武器だけでは勝てません。フィールドの金属物体を操り、足場を作り、壁を崩し、敵の攻撃を防ぎ、コアをゴールへ運びます。'),
    el('div', { class: 'help-feature' },
      el('h4', {}, '3つのモード'),
      el('ul', {},
        el('li', {}, el('b', {}, 'ATTRACT — '), '物体を引き寄せ、照準先の保持位置で安定させます。'),
        el('li', {}, el('b', {}, 'REPEL — '), '物体を押し出す。地面の物体を押し下げて高く跳ぶ REPULSE JUMP にも使えます。'),
        el('li', {}, el('b', {}, 'ROTATE — '), '物体を回転させる。ホイールで方向反転。'),
      ),
    ),
    el('div', { class: 'help-feature' },
      el('h4', {}, 'アンカー & コンバイン'),
      el('ul', {},
        el('li', {}, `${key('interact')} で対象を 6 秒間その場に固定（ANCHOR）。足場や盾として使えます。`),
        el('li', {}, 'アンカーポイントの近くで対象を接続すると、強固に固定されフィールドの一部になります。'),
        el('li', {}, '固定中にもう一度押すと解除できます。'),
      ),
    ),
    el('div', { class: 'help-feature' },
      el('h4', {}, '重量クラス'),
      el('div', { class: 'help-weights' },
        el('span', { class: 'hw light' }, 'LIGHT — 速く動く・消費小'),
        el('span', { class: 'hw medium' }, 'MEDIUM — 標準'),
        el('span', { class: 'hw heavy' }, 'HEAVY — 重い・消費大・強力'),
      ),
      el('p', { class: 'help-p' }, 'エネルギーは磁力を使うと減少し、0.55 秒使わないと自動回復します（毎秒 21）。'),
    ),
    el('div', { class: 'help-feature' },
      el('h4', {}, 'MOBILITY'),
      el('ul', {},
        el('li', {}, '空中で磁力ターゲットがある状態で Shift / ジャンプ → ターゲットへ MAG DASH。'),
        el('li', {}, '壁の近くで磁力を押していると WALL CLING（エネルギー消費）。'),
        el('li', {}, 'レールの近くを空中で通過すると自動で RAIL RIDE。'),
        el('li', {}, 'REPEL JUMP は磁力 12 を消費し、高所への移動に使えます。'),
      ),
    ),
    el('p', { class: 'help-note' }, 'ヒント：HEAVY オブジェクトは味方と同時に引くと +45% の力が出ます（ANCHOR NETWORK 展開中など）。'),
  );

  // ---------------- Modes & maps column ----------------
  const modesCard = el('div', { class: 'help-card' },
    el('h3', {}, 'MODES  ·  ルール'),
    el('div', { class: 'help-modes' },
      ...MODE_ORDER.map((id) => {
        const m = MODES[id];
        return el('div', { class: 'help-mode' },
          el('div', { class: 'hm-head' }, el('b', {}, m.name), el('span', { class: 'chip' }, m.label)),
          el('p', {}, m.desc),
        );
      }),
    ),
    el('div', { class: 'help-sub' }, 'SCORING'),
    el('ul', { class: 'help-ul' },
      el('li', {}, 'キル +1（FREE MAGNET の勝利点 + スコア）。チームモードではスコア +100。'),
      el('li', {}, 'アシスト +50、オブジェクティブはモードごとの得点。'),
      el('li', {}, 'FLUX RELAY / DUAL BREAK / MEGA OVERLOAD：コアを相手ゴールへ運ぶと 1 点。先に規定点到達で勝利。'),
      el('li', {}, 'CIRCUIT CONTROL：端子を確保し、導電プレートを当ててポイントを獲得。300 点到達で勝利。'),
      el('li', {}, 'FREE MAGNET：8 人全員が敵。先に 25 キルで勝利。'),
      el('li', {}, 'TRAINING / SANDBOX：時間制限なしの練習モード。'),
    ),
  );

  const mapsCard = el('div', { class: 'help-card' },
    el('h3', {}, 'ARENAS  ·  マップ'),
    ...MAP_ORDER.map((id) => {
      const m = MAPS[id];
      return el('div', { class: 'help-map' },
        el('div', { class: 'hm-preview', style: `background:${m.gradient}` }),
        el('div', { class: 'hm-body' }, el('b', {}, m.name), el('span', { class: 'chip' }, m.tag), el('p', {}, m.desc)),
      );
    }),
  );

  // ---------------- Arsenal reference ----------------
  const weaponsCard = el('div', { class: 'help-card' },
    el('h3', {}, 'ARSENAL  ·  武器'),
    el('div', { class: 'help-arsenal' },
      ...WEAPON_ORDER.map((id) => {
        const w = WEAPONS[id];
        return el('div', { class: 'help-w', style: `--ic:${hexCss(w.color)}` },
          el('div', { class: 'hw-top' }, el('b', {}, w.name), el('span', {}, w.role)),
          el('p', {}, w.desc),
          el('small', {}, 'ALT: ', w.alt),
        );
      }),
    ),
    el('div', { class: 'help-sub' }, 'ABILITIES  ·  アビリティ（ゲージ 100% で発動）'),
    el('div', { class: 'help-arsenal' },
      ...ABILITY_ORDER.map((id) => {
        const a = ABILITIES[id];
        return el('div', { class: 'help-w', style: `--ic:${hexCss(a.color)}` },
          el('div', { class: 'hw-top' }, el('b', {}, `${a.icon} ${a.name}`), el('span', {}, a.duration > 0 ? `${a.duration}s` : 'INSTANT')),
          el('p', {}, a.desc),
        );
      }),
    ),
    el('p', { class: 'help-note' }, 'アビリティゲージは与ダメージ、被ダメージ吸収、磁力操作、オブジェクティブ貢献、時間経過で自然に溜まります。'),
  );

  // ---------------- current mode spotlight ----------------
  const now = ctx.actions.currentModeInfo?.() ?? null;
  const nowCard = now
    ? el('div', { class: 'help-card help-now' },
        el('h3', {}, `NOW PLAYING  ·  ${now.name}`),
        el('div', { class: 'hm-head' },
          el('b', {}, now.name),
          el('span', {}, now.jp),
          now.tag ? el('span', { class: 'chip chip-cyan' }, now.tag) : null,
        ),
        el('p', { class: 'help-p' }, now.desc),
      )
    : null;

  const body = el('div', { class: 'help-body' },
    nowCard,
    el('div', { class: 'help-grid' },
      el('div', { class: 'help-col' }, controlsCard, magnetCard),
      el('div', { class: 'help-col' }, modesCard, mapsCard),
      el('div', { class: 'help-col' }, weaponsCard),
    ),
  );

  screen.append(header, body);
  return screen;
}
