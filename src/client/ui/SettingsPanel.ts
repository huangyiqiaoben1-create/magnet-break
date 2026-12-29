import type { QualityLevel, Settings } from '../../shared/types';
import { DEFAULT_BINDINGS } from '../core/Settings';
import { openTouchLayoutEditor } from '../input/TouchControls';
import type { PanelCtx, ReturnTo } from './UIManager';
import { bindingLabel, clear, el, toast } from './dom';

type TabId = 'video' | 'controls' | 'audio' | 'game';

const BINDING_ACTIONS: [string, string, string][] = [
  ['forward', 'Move Forward', '前進'],
  ['back', 'Move Back', '後退'],
  ['left', 'Strafe Left', '左移動'],
  ['right', 'Strafe Right', '右移動'],
  ['jump', 'Jump / Repulse Jump', 'ジャンプ / 斥力ジャンプ'],
  ['dash', 'Dash / Mag Dash', 'ダッシュ / マグダッシュ'],
  ['slide', 'Slide', 'スライド'],
  ['fire', 'Fire', '射撃'],
  ['altFire', 'Alt Fire / Scope / Pulse Vent', '副射撃 / 照準'],
  ['reload', 'Reload', 'リロード'],
  ['magnet', 'Magnet (hold)', '磁力操作（長押し）'],
  ['magnetMode', 'Cycle Magnet Mode', '磁力モード切替'],
  ['swing', 'Mag-Swing Tether', 'マグスイング'],
  ['interact', 'Anchor / Combine', 'アンカー / 接続'],
  ['ability', 'Ability', 'アビリティ'],
  ['view', 'Toggle View', '視点切替'],
  ['scoreboard', 'Scoreboard (hold)', 'スコアボード'],
  ['pause', 'Pause', 'ポーズ'],
  ['weapon1', 'Primary Weapon', '主武器'],
  ['weapon2', 'Secondary Weapon', '副武器'],
];

export function renderSettings(ctx: PanelCtx, returnTo: ReturnTo): HTMLElement {
  const store = ctx.actions.settings;
  const screen = el('div', { class: 'screen screen-settings' });
  let tab: TabId = 'video';
  let capturing: string | null = null;
  const body = el('div', { class: 'settings-body' });

  const changed = (): void => {
    ctx.actions.onSettingsChanged();
  };

  const slider = (
    label: string,
    sub: string,
    get: () => number,
    set: (v: number) => void,
    min: number,
    max: number,
    step: number,
    fmt: (v: number) => string,
  ): HTMLElement => {
    const val = el('span', { class: 'set-val' }, fmt(get()));
    const input = el('input', {
      class: 'ui-interactive set-range',
      type: 'range',
      min: String(min),
      max: String(max),
      step: String(step),
      value: String(get()),
      oninput: (e: Event) => {
        const v = Number((e.target as HTMLInputElement).value);
        set(v);
        val.textContent = fmt(v);
        changed();
      },
    });
    return el(
      'div',
      { class: 'set-row' },
      el('div', { class: 'set-label' }, el('span', {}, label), el('small', {}, sub)),
      el('div', { class: 'set-control' }, input, val),
    );
  };

  const toggle = (label: string, sub: string, get: () => boolean, set: (v: boolean) => void | Promise<void>): HTMLElement => {
    const sync = (): void => {
      btn.classList.toggle('on', get());
      const span = btn.querySelector('span');
      if (span) span.textContent = get() ? 'ON' : 'OFF';
    };
    const btn = el(
      'button',
      {
        class: `set-toggle ui-interactive${get() ? ' on' : ''}`,
        type: 'button',
        onclick: () => {
          const res = set(!get());
          // async setters (e.g. iOS gyro permission) resolve after the value
          // actually changes — re-sync the pill when they settle.
          if (res && typeof (res as Promise<void>).then === 'function') void (res as Promise<void>).then(sync, sync);
          else sync();
          ctx.actions.audio.uiClick();
          changed();
        },
      },
      el('i', {}),
      el('span', {}, get() ? 'ON' : 'OFF'),
    );
    return el('div', { class: 'set-row' }, el('div', { class: 'set-label' }, el('span', {}, label), el('small', {}, sub)), el('div', { class: 'set-control' }, btn));
  };

  const select = <T extends string>(
    label: string,
    sub: string,
    get: () => T,
    set: (v: T) => void,
    options: { value: T; label: string }[],
  ): HTMLElement => {
    const wrap = el('div', { class: 'set-pills' });
    for (const opt of options) {
      const b = el(
        'button',
        {
          class: `set-pill ui-interactive${get() === opt.value ? ' active' : ''}`,
          type: 'button',
          onclick: () => {
            set(opt.value);
            ctx.actions.audio.uiClick();
            changed();
            wrap.querySelectorAll('.set-pill').forEach((n) => n.classList.remove('active'));
            b.classList.add('active');
          },
        },
        opt.label,
      );
      wrap.appendChild(b);
    }
    return el('div', { class: 'set-row' }, el('div', { class: 'set-label' }, el('span', {}, label), el('small', {}, sub)), el('div', { class: 'set-control' }, wrap));
  };

  const percent = (v: number): string => `${Math.round(v * 100)}%`;

  const paint = (): void => {
    clear(body);
    const s = store.data;
    const set = <K extends keyof Settings>(k: K, v: Settings[K]): void => {
      s[k] = v;
    };

    const tabBar = el('div', { class: 'set-tabs' });
    const tabs: [TabId, string, string][] = [
      ['video', 'VIDEO', '映像'],
      ['controls', 'CONTROLS', '操作'],
      ['audio', 'AUDIO', '音声'],
      ['game', 'GAME', 'ゲーム'],
    ];
    for (const [id, label, jp] of tabs) {
      tabBar.appendChild(
        el(
          'button',
          {
            class: `set-tab ui-interactive${tab === id ? ' active' : ''}`,
            type: 'button',
            onclick: () => {
              ctx.actions.audio.uiClick();
              capturing = null;
              tab = id;
              paint();
            },
          },
          el('span', {}, label),
          el('small', {}, jp),
        ),
      );
    }

    const pane = el('div', { class: 'set-pane' });

    if (tab === 'video') {
      pane.append(
        el('div', { class: 'set-group-title' }, 'RENDERING QUALITY'),
        el('p', { class: 'set-hint' }, '画質プリセットは影・パーティクル・解像度スケールをまとめて調整します。ULTRA PERF はスライダーで盛り返しても上限が掛かる、最軽量保証モードです。'),
        select<QualityLevel>('QUALITY PRESET', '品質プリセット', () => s.quality, (v) => {
          s.quality = v;
          if (v === 'low') {
            s.shadows = false;
            s.bloom = false;
            s.particles = 0.5;
            s.resolutionScale = 0.75;
          } else if (v === 'medium') {
            s.shadows = true;
            s.bloom = true;
            s.particles = 0.85;
            s.resolutionScale = 1;
          } else if (v === 'high') {
            s.shadows = true;
            s.bloom = true;
            s.particles = 1;
            s.resolutionScale = 1;
          } else if (v === 'boost') {
            // FPS-first preset: strips every optional GPU cost. Gameplay systems are untouched.
            s.shadows = false;
            s.bloom = false;
            s.particles = 0.4;
            s.resolutionScale = 0.8;
          } else {
            s.shadows = true;
            s.bloom = true;
            s.particles = 1.4;
            s.resolutionScale = 1.1;
          }
          paint();
        }, [
          // ordered by rendering cost, lightest first — ULTRA PERF is the floor
          { value: 'boost', label: 'ULTRA PERF (MIN)' },
          { value: 'low', label: 'LOW' },
          { value: 'medium', label: 'MEDIUM' },
          { value: 'high', label: 'HIGH' },
          { value: 'ultra', label: 'ULTRA (MAX)' },
        ]),
        slider('RESOLUTION SCALE', '解像度スケール', () => s.resolutionScale, (v) => set('resolutionScale', v), 0.5, 1.5, 0.05, (v) => `${Math.round(v * 100)}%`),
        slider('FIELD OF VIEW', '視野角', () => s.fov, (v) => set('fov', v), 60, 110, 1, (v) => `${Math.round(v)}°`),
        slider('DRAW DISTANCE', '描画距離', () => s.drawDistance, (v) => set('drawDistance', v), 140, 420, 10, (v) => `${Math.round(v)}m`),
        slider('PARTICLE DENSITY', 'パーティクル密度', () => s.particles, (v) => set('particles', v), 0.25, 1.5, 0.05, (v) => `${v.toFixed(2)}×`),
        select('FPS LIMIT', 'フレームレート上限', () => String(s.fpsLimit), (v) => set('fpsLimit', Number(v)), [
          { value: '0', label: 'UNCAPPED' },
          { value: '144', label: '144' },
          { value: '120', label: '120' },
          { value: '90', label: '90' },
          { value: '60', label: '60' },
          { value: '30', label: '30' },
        ]),
        toggle('DYNAMIC SHADOWS', 'ダイナミックシャドウ', () => s.shadows, (v) => set('shadows', v)),
        toggle('BLOOM', 'ブルーム発光', () => s.bloom, (v) => set('bloom', v)),
        toggle('MOTION BLUR', 'モーションブラー（画面効果）', () => s.motionBlur, (v) => set('motionBlur', v)),
        toggle('CAMERA SHAKE', 'カメラシェイク', () => s.cameraShake, (v) => set('cameraShake', v)),
        toggle('DEATH CAMS', 'キルカム＆観戦カメラ', () => s.deathCams !== false, (v) => set('deathCams', v)),
        el('p', { class: 'set-hint' }, 'LOW プリセットはスマートフォン向けです。ULTRA PERF は FPS を最優先し、影・ブルーム・パーティクル・解像度を最低限に抑えます（ゲーム内容は変わりません）。解像度スケールを下げるとフレームレートが向上します。'),
      );
    } else if (tab === 'controls') {
      pane.append(
        el('div', { class: 'set-group-title' }, 'AIMING & TOUCH'),
        select('TOUCH CONTROLS · MOBILE MODE', 'タッチ操作モード（AUTO=自動 / ON=常にタッチUI / OFF=常にキーボード）', () => s.touchMode, (v) => set('touchMode', v), [
          { value: 'auto', label: 'AUTO' },
          { value: 'on', label: 'ON (MOBILE MODE)' },
          { value: 'off', label: 'OFF' },
        ]),
        slider('MOUSE SENSITIVITY', 'マウス感度', () => s.mouseSensitivity, (v) => set('mouseSensitivity', v), 0.2, 4, 0.05, (v) => v.toFixed(2)),
        slider('TOUCH SENSITIVITY', 'タッチ視点感度', () => s.touchSensitivity, (v) => set('touchSensitivity', v), 0.2, 4, 0.05, (v) => v.toFixed(2)),
        slider('AIM ASSIST', 'エイムアシスト', () => s.aimAssist, (v) => set('aimAssist', v), 0, 1, 0.05, percent),
        toggle('INVERT Y AXIS', 'Y軸反転', () => s.invertY, (v) => set('invertY', v)),
        select('HANDEDNESS (TOUCH)', 'タッチ操作の利き手', () => s.handedness, (v) => set('handedness', v), [
          { value: 'right', label: 'RIGHT-HANDED' },
          { value: 'left', label: 'LEFT-HANDED' },
        ]),
        slider('TOUCH BUTTON SCALE', 'タッチボタンサイズ', () => s.touchButtonScale, (v) => set('touchButtonScale', v), 0.7, 1.4, 0.05, (v) => `${v.toFixed(2)}×`),
        slider('TOUCH BUTTON OPACITY', 'タッチボタン透明度', () => s.touchButtonOpacity, (v) => set('touchButtonOpacity', v), 0.25, 1, 0.05, percent),
        select('TOUCH LAYOUT PRESET', 'タッチレイアウトプリセット', () => s.touchPreset ?? 'two-thumb', (v) => set('touchPreset', v), [
          { value: 'two-thumb', label: 'TWO THUMB' },
          { value: 'three-finger', label: 'THREE FINGER' },
          { value: 'claw', label: 'CLAW (AIM STICK)' },
        ]),
        select('MOVE STICK', 'ムーブスティック', () => s.stickType ?? 'fixed', (v) => set('stickType', v), [
          { value: 'fixed', label: 'FIXED' },
          { value: 'floating', label: 'FLOATING' },
        ]),
        toggle('FIRE STICK (TOUCH)', '発射スティック：押しながらドラッグで視点も動く', () => s.touchFireStick, (v) => set('touchFireStick', v)),
        toggle('TOUCH HAPTICS', 'タッチ振動フィードバック', () => s.touchHaptics !== false, (v) => set('touchHaptics', v)),
        toggle('GYRO AIM (MOBILE)', 'ジャイロ照準', () => s.gyroEnabled, (v) => {
          // iOS requires a user-gesture permission prompt before deviceorientation works.
          const doe = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
          if (v && typeof doe.requestPermission === 'function') {
            return doe.requestPermission().then((r) => {
              if (r === 'granted') {
                set('gyroEnabled', true);
                changed();
              } else {
                ctx.toast('ジャイロの使用が許可されませんでした', 'warn');
              }
            });
          }
          set('gyroEnabled', v);
        }),
        slider('GYRO SENSITIVITY', 'ジャイロ感度', () => s.gyroSensitivity, (v) => set('gyroSensitivity', v), 0.2, 3, 0.05, (v) => v.toFixed(2)),
        el('div', { class: 'set-row' },
          el('div', { class: 'set-label' }, el('span', {}, 'GYRO CALIBRATION'), el('small', {}, '現在の向きを基準にリセット')),
          el('div', { class: 'set-control' },
            el('button', {
              class: 'btn btn-secondary btn-sm ui-interactive',
              type: 'button',
              onclick: () => {
                ctx.actions.audio.uiClick();
                ctx.actions.calibrateGyro?.();
                ctx.toast('ジャイロを再キャリブレーションしました', 'good');
              },
            }, 'RECALIBRATE'),
          ),
        ),
        el('div', { class: 'set-group-title' }, 'TOUCH BUTTON LAYOUT  ·  ボタン配置'),
        el('p', { class: 'set-hint' }, 'エディタでボタンをドラッグ移動・表示/非表示・プリセット切替・Undo/Redoができます。配置は端末に自動保存され、画面サイズや利き手を変えても安全領域内に自動再配置されます。'),
        el('div', { class: 'set-row' },
          el('div', { class: 'set-label' }, el('span', {}, 'CUSTOMIZE TOUCH LAYOUT'), el('small', {}, 'タッチボタンをドラッグで移動')),
          el('div', { class: 'set-control', style: 'display:flex;gap:8px;flex-wrap:wrap' },
            el('button', {
              class: 'btn btn-secondary btn-sm ui-interactive',
              type: 'button',
              onclick: () => {
                ctx.actions.audio.uiClick();
                openTouchLayoutEditor({
                  settings: s,
                  touch: ctx.actions.touchControls?.() ?? null,
                  onSave: () => {
                    changed();
                    ctx.toast('タッチボタン配置を保存しました', 'good');
                  },
                });
              },
            }, 'EDIT TOUCH LAYOUT'),
            el('button', {
              class: 'btn btn-ghost btn-sm ui-interactive',
              type: 'button',
              onclick: () => {
                delete s.touchLayout;
                changed();
                ctx.toast('タッチボタン配置を初期化しました', 'info');
              },
            }, 'RESET LAYOUT'),
          ),
        ),
        el('div', { class: 'set-group-title' }, 'KEY BINDINGS  ·  キー割り当て'),
        el('p', { class: 'set-hint' }, capturing ? `「${capturing}」に割り当てるキー／マウスボタンを押してください（ESCでキャンセル）` : '変更したい項目をクリックしてから、新しいキーまたはマウスボタンを押します。'),
      );
      const bindGrid = el('div', { class: 'bind-grid' });
      for (const [action, label, jp] of BINDING_ACTIONS) {
        const code = s.bindings[action] ?? '';
        const isCap = capturing === action;
        bindGrid.appendChild(
          el(
            'div',
            { class: `bind-row${isCap ? ' capturing' : ''}` },
            el('div', { class: 'bind-label' }, el('span', {}, label), el('small', {}, jp)),
            el(
              'button',
              {
                class: 'bind-key ui-interactive',
                type: 'button',
                onclick: (e: Event) => {
                  e.stopPropagation();
                  if (capturing === action) return;
                  startCapture(action, paint);
                },
              },
              isCap ? 'PRESS KEY…' : bindingLabel(code),
            ),
          ),
        );
      }
      const resetKeys = el(
        'button',
        {
          class: 'btn btn-ghost btn-sm ui-interactive',
          type: 'button',
          onclick: () => {
            s.bindings = { ...DEFAULT_BINDINGS };
            capturing = null;
            changed();
            ctx.toast('キー割り当てを初期化しました', 'info');
            paint();
          },
        },
        'RESET BINDINGS',
      );
      pane.append(bindGrid, resetKeys);
    } else if (tab === 'audio') {
      pane.append(
        el('div', { class: 'set-group-title' }, 'MIXER'),
        el('p', { class: 'set-hint' }, 'すべての効果音と BGM は WebAudio でリアルタイム合成されています（外部音声ファイルなし）。'),
        slider('MASTER VOLUME', 'マスター音量', () => s.masterVolume, (v) => set('masterVolume', v), 0, 1, 0.02, percent),
        slider('MUSIC VOLUME', 'BGM 音量', () => s.musicVolume, (v) => set('musicVolume', v), 0, 1, 0.02, percent),
        slider('SFX VOLUME', '効果音音量', () => s.sfxVolume, (v) => set('sfxVolume', v), 0, 1, 0.02, percent),
        slider('UI VOLUME', 'UI 音量', () => s.uiVolume, (v) => set('uiVolume', v), 0, 1, 0.02, percent),
        el('p', { class: 'set-hint' }, '音量はスライダー操作と同時に反映されます。'),
      );
    } else {
      pane.append(
        el('div', { class: 'set-group-title' }, 'GAMEPLAY & CAMERA'),
        select('DEFAULT VIEW', 'デフォルト視点', () => s.defaultView, (v) => set('defaultView', v), [
          { value: 'third', label: 'THIRD PERSON' },
          { value: 'first', label: 'FIRST PERSON' },
        ]),
        slider('CAMERA DISTANCE', '三人称カメラ距離', () => s.cameraDistance, (v) => set('cameraDistance', v), 2.4, 7.5, 0.1, (v) => `${v.toFixed(1)}m`),
        slider('CAMERA SHOULDER', '肩越しオフセット', () => s.cameraShoulder, (v) => set('cameraShoulder', v), -1.2, 1.2, 0.05, (v) => v.toFixed(2)),
        toggle('SHOW FPS', 'FPS 表示', () => s.showFps, (v) => set('showFps', v)),
        toggle('DAMAGE NUMBERS', 'ダメージ数値表示', () => s.showDamageNumbers, (v) => set('showDamageNumbers', v)),
        toggle('COLORBLIND ASSIST', 'カラーバリアフリー補助', () => s.colorblind, (v) => set('colorblind', v)),
        toggle('REDUCE MOTION', '演出・アニメーションを簡略化（シネマティック短縮・装飾モーション停止）', () => s.reduceMotion, (v) => set('reduceMotion', v)),
        toggle('ARENA EVENTS', '試合中の定期イベント（サージ/ドロップ等）', () => s.arenaEvents, (v) => set('arenaEvents', v)),
        select('CROSSPLAY (INFO)', 'クロスプレイ', () => String(s.crossPlay), (v) => set('crossPlay', v === 'true'), [
          { value: 'true', label: 'PREFERENCE ON' },
          { value: 'false', label: 'OFF' },
        ]),
        el('p', { class: 'set-hint' }, 'クロスプレイ設定は将来のオンライン実装用の保存値です。このローカルビルドではオンライン対戦自体が利用できません。'),
        el('div', { class: 'set-group-title' }, 'DATA'),
        el('div', { class: 'set-row' },
          el('div', { class: 'set-label' }, el('span', {}, 'RESET SETTINGS'), el('small', {}, '設定を初期値に戻す')),
          el('div', { class: 'set-control' },
            el('button', {
              class: 'btn btn-danger btn-sm ui-interactive',
              type: 'button',
              onclick: () => {
                store.reset();
                changed();
                ctx.toast('設定を初期化しました', 'info');
                paint();
              },
            }, 'RESET'),
          ),
        ),
      );
    }

    body.append(tabBar, pane);
  };

  const startCapture = (action: string, repaint: () => void): void => {
    if (capturing) return;
    capturing = action;
    repaint();
    const row = body.querySelector<HTMLElement>('.bind-row.capturing .bind-key');

    const finish = (code: string | null): void => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onMouse, true);
      capturing = null;
      if (code) {
        const s = ctx.actions.settings.data;
        const old = s.bindings[action];
        for (const k of Object.keys(s.bindings)) {
          if (k !== action && s.bindings[k] === code) s.bindings[k] = old;
        }
        s.bindings[action] = code;
        changed();
        const label = BINDING_ACTIONS.find((b) => b[0] === action)?.[1] ?? action;
        ctx.toast(`${label} → ${bindingLabel(code)}`, 'good');
      }
      repaint();
    };
    const onKey = (e: KeyboardEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        finish(null);
        return;
      }
      finish(e.code);
    };
    const onMouse = (e: MouseEvent): void => {
      e.preventDefault();
      e.stopPropagation();
      if (e.button > 2) return;
      finish(`Mouse${e.button}`);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onMouse, true);
    if (row) row.textContent = 'PRESS KEY…';
  };

  paint();

  const header = el(
    'div',
    { class: 'panel-head' },
    el('button', {
      class: 'btn btn-ghost btn-sm ui-interactive',
      type: 'button',
      onclick: () => {
        ctx.actions.audio.uiBack();
        ctx.actions.settings.save();
        ctx.go(returnTo === 'pause' ? 'pause' : 'title');
      },
    }, '← BACK'),
    el('div', { class: 'panel-title' }, el('h2', {}, 'SETTINGS'), el('span', {}, '設定 — 映像・操作・音声・ゲーム')),
    el('div', { class: 'panel-head-right' }, el('span', { class: 'chip chip-cyan' }, 'AUTO-SAVED')),
  );

  screen.append(header, body);
  return screen;
}
