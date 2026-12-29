import type { Settings } from '../../shared/types';
import type { InputManager, ActionName } from './InputManager';
import { el } from '../ui/dom';

import {
  AIM_ANCHOR,
  BTNS,
  PRESET_IDS,
  STICK_ANCHOR,
  buttonSize,
  clamp,
  hiddenOf,
  layoutUnit,
  presetOf,
  stickTypeOf,
  touchButtonNormPos,
  type NormPos,
  type StickType,
  type TouchPreset,
} from './touchLayout';

type Role =
  | { kind: 'stick'; pointerId: number }
  | { kind: 'aimstick'; pointerId: number }
  | { kind: 'look'; pointerId: number }
  | { kind: 'button'; pointerId: number; action: ActionName };

interface LookSrc {
  x: number;
  y: number;
}

interface StickState {
  pointerId: number;
  baseX: number;
  baseY: number;
  dx: number;
  dy: number;
}

const AIM_LOOK_SPEED = 0.05;
const STICK_RADIUS = 52;

/** Safe-area insets in px (env() values are exposed as CSS vars on :root). */
function safeInsets(): { l: number; t: number; r: number; b: number } {
  const cs = getComputedStyle(document.documentElement);
  const g = (name: string) => {
    const v = parseFloat(cs.getPropertyValue(name));
    return Number.isFinite(v) ? v : 0;
  };
  return { l: g('--sat-l'), t: g('--sat-t'), r: g('--sat-r'), b: g('--sat-b') };
}

export class TouchControls {
  private root: HTMLElement;
  private lookLayer: HTMLElement;
  private stickZone: HTMLElement;
  private stickBase: HTMLElement;
  private stickKnob: HTMLElement;
  private aimZone: HTMLElement;
  private aimBase: HTMLElement;
  private aimKnob: HTMLElement;
  private buttonLayer: HTMLElement;
  private buttons = new Map<ActionName, HTMLElement>();
  private abilityBtn: HTMLElement | null = null;
  private settings: Settings;
  private input: InputManager | null;
  private roles = new Map<number, Role>();
  private lookSources = new Map<number, LookSrc>();
  private moveStick: StickState | null = null;
  private aimStick: StickState | null = null;
  private stickType: StickType = 'fixed';
  private preset: TouchPreset = 'two-thumb';
  private hidden = new Set<string>();
  private ctxHidden = new Set<string>();
  private modeHidden = new Set<string>();
  private layoutToken = 0;
  private editorMode = false;
  private fireStick: { pointerId: number; knob: HTMLElement | null; cx: number; cy: number } | null = null;

  constructor(parent: HTMLElement, input: InputManager | null, settings: Settings) {
    this.settings = settings;
    this.input = input;
    this.applySettings(settings);

    this.root = el('div', { class: `touch-controls${settings.handedness === 'left' ? ' left-handed' : ''}` });
    this.lookLayer = el('div', { class: 'tc-look-layer' });

    this.stickZone = el('div', { class: 'tc-stick-zone' });
    this.stickBase = el('div', { class: 'tc-stick-base' });
    this.stickKnob = el('div', { class: 'tc-stick-knob' });
    this.stickBase.append(this.stickKnob);
    this.stickZone.append(this.stickBase);

    this.aimZone = el('div', { class: 'tc-aim-zone' });
    this.aimBase = el('div', { class: 'tc-stick-base tc-aim-base' });
    this.aimKnob = el('div', { class: 'tc-stick-knob tc-aim-knob' });
    this.aimBase.append(this.aimKnob);
    this.aimZone.append(this.aimBase);

    this.buttonLayer = el('div', { class: 'tc-button-layer' });

    for (const def of BTNS) {
      const label = el('span', { class: 'tc-label' }, def.label);
      const sub = def.sub ? el('span', { class: 'tc-sub' }, def.sub) : null;
      const btn = el('div', { class: `tc-btn tc-${def.action}${def.shape === 'pill' ? ' tc-pill' : ''}${def.cls ? ` ${def.cls}` : ''}` }, label, sub);
      btn.dataset.action = def.action;
      if (def.action === 'fire') {
        const knob = el('div', { class: 'tc-fire-knob' });
        btn.prepend(knob);
      }
      if (def.action === 'ability') {
        const charge = el('span', { class: 'tc-charge', 'data-el': 'charge' }, '');
        btn.append(charge);
      }
      this.buttons.set(def.action, btn);
      this.buttonLayer.append(btn);
    }
    this.abilityBtn = this.buttons.get('ability') ?? null;

    this.root.append(this.lookLayer, this.stickZone, this.aimZone, this.buttonLayer);
    parent.append(this.root);

    this.bindPointer(this.lookLayer, (e) => this.onLookDown(e));
    this.bindPointer(this.stickZone, (e) => this.onStickDown(e));
    this.bindPointer(this.aimZone, (e) => this.onAimDown(e));
    for (const [action, btn] of this.buttons) {
      this.bindButton(btn, action);
    }

    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    this.onResize();
    // Aim stick is rate-based: inject its deflection every input frame.
    this.input?.addFrameHook(() => {
      if (this.editorMode || !this.aimStick || !this.input) return;
      const v = this.input.virtual;
      v.lookX += this.aimStick.dx * AIM_LOOK_SPEED;
      v.lookY += this.aimStick.dy * AIM_LOOK_SPEED;
    });
  }

  private onResize = (): void => {
    // Coalesce rapid resize/orientation events into one layout pass.
    const token = ++this.layoutToken;
    requestAnimationFrame(() => {
      if (token === this.layoutToken) this.layout();
    });
  };

  applySettings(s: Settings): void {
    this.settings = s;
    this.stickType = stickTypeOf(s);
    this.preset = presetOf(s);
    this.hidden = hiddenOf(s);
    if (s.handedness === 'left') this.root?.classList.add('left-handed');
    else this.root?.classList.remove('left-handed');
    if (this.root) this.layout();
  }

  /** Contextual visibility (e.g. USE only while an interact prompt is active). */
  setActionVisible(action: ActionName, visible: boolean): void {
    if (visible) this.ctxHidden.delete(action);
    else this.ctxHidden.add(action);
    this.refreshVisibility();
  }

  /**
   * Mode-scoped visibility: actions a game mode does not support are hidden
   * entirely (e.g. WILDSHIFT has no ability gauge / weapon switching).
   * Pass an empty array to restore the full set.
   */
  setModeButtons(hidden: readonly ActionName[]): void {
    if (hidden.length === this.modeHidden.size && hidden.every((a) => this.modeHidden.has(a))) return;
    this.modeHidden = new Set(hidden);
    this.refreshVisibility();
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('visible', v);
  }

  /** Combat HUD state pushed by the game each frame (ability charge 0-100 / active seconds). */
  updateCombat(ability: number, active: number): void {
    if (!this.abilityBtn) return;
    const ready = ability >= 99.5;
    this.abilityBtn.classList.toggle('ready', ready);
    this.abilityBtn.classList.toggle('ability-active', active > 0.05);
    const charge = this.abilityBtn.querySelector<HTMLElement>('[data-el="charge"]');
    const text = active > 0.05 ? `${active.toFixed(1)}s` : ready ? 'READY' : `${Math.floor(ability)}%`;
    if (charge && charge.textContent !== text) charge.textContent = text;
  }

  // ------------------------------------------------------------------ layout

  private layout(): void {
    if (!this.root) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const ins = safeInsets();
    const x0 = ins.l;
    const y0 = ins.t;
    const sw = Math.max(120, w - ins.l - ins.r);
    const sh = Math.max(120, h - ins.t - ins.b);
    const mirror = this.settings.handedness === 'left';
    const unit = layoutUnit(sw, sh, this.settings.touchButtonScale);
    this.root.style.setProperty('--tc-scale', String(unit));
    this.root.style.setProperty('--tc-opacity', String(this.settings.touchButtonOpacity));

    const layout = this.settings.touchLayout as Record<string, NormPos> | undefined;
    for (const def of BTNS) {
      const btn = this.buttons.get(def.action);
      if (!btn) continue;
      const norm = touchButtonNormPos(def.action, this.preset, layout, mirror);
      if (!norm) continue;
      const size = buttonSize(def, unit, !!this.settings.touchFireStick);
      // Convert normalised safe-area coords to px, then clamp so the whole
      // button stays inside the safe rect (no edge clipping, no overlap of edges).
      let cx = x0 + norm.x * sw;
      let cy = y0 + norm.y * sh;
      cx = clamp(cx, x0 + size.w / 2 + 3, x0 + sw - size.w / 2 - 3);
      cy = clamp(cy, y0 + size.h / 2 + 3, y0 + sh - size.h / 2 - 3);
      btn.style.left = `${cx}px`;
      btn.style.top = `${cy}px`;
      btn.style.width = `${size.w}px`;
      btn.style.height = `${size.h}px`;
      btn.style.fontSize = `${Math.max(10, (def.shape === 'circle' ? 12 : 10.5) * unit)}px`;
      btn.classList.add('tc-placed');
      btn.classList.toggle('tc-fire-stick', def.action === 'fire' && !!this.settings.touchFireStick);
    }
    this.layoutStick(w, h, x0, y0, sw, sh, unit);
    this.layoutAimStick(x0, y0, sw, sh, unit);
    this.refreshVisibility();
  }

  private layoutStick(vw: number, vh: number, x0: number, y0: number, sw: number, sh: number, unit: number): void {
    const mirror = this.settings.handedness === 'left';
    const anchor = STICK_ANCHOR[mirror ? 'left' : 'right'];
    let cx = x0 + anchor.x * sw;
    let cy = y0 + anchor.y * sh;
    const d = clamp(150 * unit, 116, 190);
    const r = d / 2;
    cx = clamp(cx, x0 + r + 4, x0 + sw - r - 4);
    cy = clamp(cy, y0 + r + 4, y0 + sh - r - 4);
    this.root.style.setProperty('--stick-d', `${d}px`);
    // .tc-stick-base is positioned inside .tc-stick-zone (38%×78% of the
    // viewport, bottom-anchored; mirrored to the right side when left-handed),
    // so convert the viewport-space anchor into zone-relative coordinates.
    const zoneLeft = mirror ? vw * 0.62 : 0;
    const zoneTop = vh * 0.22;
    const bx = cx - zoneLeft;
    const by = cy - zoneTop;
    if (this.stickType === 'fixed' || this.moveStick) {
      this.stickBase.style.left = `${bx}px`;
      this.stickBase.style.top = `${by}px`;
    }
    this.stickBase.style.display = this.stickType === 'floating' && !this.moveStick ? 'none' : '';
  }

  private layoutAimStick(x0: number, y0: number, sw: number, sh: number, unit: number): void {
    const show = this.preset === 'claw';
    this.aimZone.style.display = show ? '' : 'none';
    if (!show) return;
    const mirror = this.settings.handedness === 'left';
    const ax = mirror ? 1 - AIM_ANCHOR.x : AIM_ANCHOR.x;
    const d = clamp(120 * unit, 100, 160);
    const r = d / 2;
    // The aim stick is floating: the base appears under the finger, but the
    // *zone* (where touches are accepted) sits around the anchor.
    const zx = x0 + ax * sw;
    const zy = y0 + AIM_ANCHOR.y * sh;
    const zw = d * 2.4;
    const zh = d * 2.4;
    const zoneX = clamp(zx - zw / 2, x0, x0 + sw - zw);
    const zoneY = clamp(zy - zh / 2, y0, y0 + sh - zh);
    this.aimZone.style.left = `${zoneX}px`;
    this.aimZone.style.top = `${zoneY}px`;
    this.aimZone.style.width = `${zw}px`;
    this.aimZone.style.height = `${zh}px`;
    // .tc-aim-base is positioned inside .tc-aim-zone → zone-relative coords.
    const bx = this.aimStick ? this.aimStick.baseX : zx;
    const by = this.aimStick ? this.aimStick.baseY : zy;
    this.aimBase.style.left = `${bx - zoneX}px`;
    this.aimBase.style.top = `${by - zoneY}px`;
    if (!this.aimStick) this.aimBase.style.display = 'none';
    this.root.style.setProperty('--aim-d', `${d}px`);
  }

  private refreshVisibility(): void {
    for (const [action, btn] of this.buttons) {
      const hidden = this.hidden.has(action) || this.ctxHidden.has(action) || this.modeHidden.has(action);
      btn.style.display = hidden ? 'none' : '';
    }
  }

  // -------------------------------------------------------------- pointer io

  private windowListeners: { type: string; fn: EventListener }[] = [];

  private bindPointer(elm: HTMLElement, onDown: (e: PointerEvent) => void): void {
    elm.addEventListener('pointerdown', (e) => {
      if (this.editorMode) return;
      e.preventDefault();
      try {
        elm.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      onDown(e);
    });
    const move = (e: PointerEvent) => {
      const role = this.roles.get(e.pointerId);
      if (!role) return;
      if (role.kind === 'look') this.lookMove(e);
      else if (role.kind === 'stick') this.stickMove(e);
      else if (role.kind === 'aimstick') this.aimStickMove(e);
      else if (role.kind === 'button' && role.action === 'fire' && this.settings.touchFireStick) {
        this.fireStickMove(e);
      }
    };
    const up = (e: PointerEvent) => {
      const role = this.roles.get(e.pointerId);
      if (!role) return;
      if (role.kind === 'look') {
        this.lookSources.delete(e.pointerId);
      } else if (role.kind === 'stick') {
        this.moveStick = null;
        const v = this.input?.virtual;
        if (v) {
          v.moveX = 0;
          v.moveY = 0;
        }
        this.stickKnob.style.transform = 'translate(0px, 0px)';
        this.stickBase.classList.remove('active');
        if (this.stickType === 'floating') this.stickBase.style.display = 'none';
      } else if (role.kind === 'aimstick') {
        this.aimStick = null;
        this.aimKnob.style.transform = 'translate(0px, 0px)';
        this.aimBase.classList.remove('active');
        this.aimBase.style.display = 'none';
      } else {
        // Release only when the last finger holding this action lifts.
        let stillHeld = false;
        for (const r of this.roles.values()) {
          if (r.kind === 'button' && r.action === role.action && r.pointerId !== e.pointerId) stillHeld = true;
        }
        if (!stillHeld) {
          const v = this.input?.virtual;
          if (v) {
            v.actions.delete(role.action);
            v.released.add(role.action);
          }
          this.buttons.get(role.action)?.classList.remove('active');
        }
        if (this.fireStick?.pointerId === e.pointerId) {
          this.fireStick = null;
          this.lookSources.delete(e.pointerId);
        }
      }
      this.roles.delete(e.pointerId);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    this.windowListeners.push(
      { type: 'pointermove', fn: move as EventListener },
      { type: 'pointerup', fn: up as EventListener },
      { type: 'pointercancel', fn: up as EventListener },
    );
  }

  private btnDown(action: ActionName): void {
    const v = this.input?.virtual;
    if (!v) return;
    v.actions.add(action);
    v.pressed.add(action);
    this.haptic(10);
  }

  private haptic(ms: number): void {
    const s = this.settings as unknown as { touchHaptics?: boolean };
    if (s.touchHaptics === false) return;
    try {
      navigator.vibrate?.(ms);
    } catch {
      /* unsupported */
    }
  }

  private bindButton(btn: HTMLElement, action: ActionName): void {
    btn.addEventListener('pointerdown', (e) => {
      if (this.editorMode) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      this.roles.set(e.pointerId, { kind: 'button', pointerId: e.pointerId, action });
      btn.classList.add('active');
      this.btnDown(action);
      // HOLD+DRAG TO AIM: in fire-stick mode the FIRE pad also steers the camera.
      if (action === 'fire' && this.settings.touchFireStick) {
        const r = btn.getBoundingClientRect();
        this.fireStick = {
          pointerId: e.pointerId,
          knob: btn.querySelector<HTMLElement>('.tc-fire-knob'),
          cx: r.left + r.width / 2,
          cy: r.top + r.height / 2,
        };
        this.lookSources.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
    });
    const up = (e: PointerEvent) => {
      // Visual release is handled by the shared window pointerup handler.
      void e;
    };
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
  }

  /** Fire-stick drag: knob follows the finger (clamped) and deltas steer the camera. */
  private fireStickMove(e: PointerEvent): void {
    const fs = this.fireStick;
    if (!fs || e.pointerId !== fs.pointerId) return;
    const dx = e.clientX - fs.cx;
    const dy = e.clientY - fs.cy;
    const max = STICK_RADIUS * 1.6;
    const len = Math.hypot(dx, dy);
    const cl = len > max ? max / len : 1;
    if (fs.knob) fs.knob.style.transform = `translate(${dx * cl}px, ${dy * cl}px)`;
    // Camera steer uses per-event deltas (same units as the look layer).
    const src = this.lookSources.get(e.pointerId);
    const v = this.input?.virtual;
    if (src && v) {
      const ddx = e.clientX - src.x;
      const ddy = e.clientY - src.y;
      src.x = e.clientX;
      src.y = e.clientY;
      v.lookX += ddx;
      v.lookY += ddy;
    }
  }

  private onLookDown(e: PointerEvent): void {
    // Only touches that start on the look layer itself steer the camera.
    // Buttons and sticks are separate elements and never reach this handler,
    // so pressing FIRE/JUMP no longer rotates the view.
    if (e.target !== this.lookLayer) return;
    this.roles.set(e.pointerId, { kind: 'look', pointerId: e.pointerId });
    this.lookSources.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  private onStickDown(e: PointerEvent): void {
    if (e.target !== this.stickZone && e.target !== this.stickBase && e.target !== this.stickKnob) return;
    const rect = this.stickZone.getBoundingClientRect();
    let bx: number;
    let by: number;
    if (this.stickType === 'floating') {
      // Floating stick: the base appears under the thumb, clamped inside the zone.
      // baseX/baseY stay in viewport coords for the move math; style.left/top
      // are zone-relative because .tc-stick-base lives inside .tc-stick-zone.
      const d = parseFloat(getComputedStyle(this.root).getPropertyValue('--stick-d')) || 150;
      bx = clamp(e.clientX, rect.left + d / 2, rect.right - d / 2);
      by = clamp(e.clientY, rect.top + d / 2, rect.bottom - d / 2);
      this.stickBase.style.left = `${bx - rect.left}px`;
      this.stickBase.style.top = `${by - rect.top}px`;
      this.stickBase.style.display = '';
    } else {
      const br = this.stickBase.getBoundingClientRect();
      bx = br.left + br.width / 2;
      by = br.top + br.height / 2;
    }
    this.moveStick = { pointerId: e.pointerId, baseX: bx, baseY: by, dx: 0, dy: 0 };
    this.roles.set(e.pointerId, { kind: 'stick', pointerId: e.pointerId });
    this.stickBase.classList.add('active');
    this.stickMove(e);
  }

  private stickMove(e: PointerEvent): void {
    const s = this.moveStick;
    if (!s || e.pointerId !== s.pointerId) return;
    const dx = e.clientX - s.baseX;
    const dy = e.clientY - s.baseY;
    const len = Math.hypot(dx, dy);
    const max = STICK_RADIUS;
    const cl = len > max ? max / len : 1;
    s.dx = (dx * cl) / max;
    s.dy = (dy * cl) / max;
    this.stickKnob.style.transform = `translate(${dx * cl}px, ${dy * cl}px)`;
    const v = this.input?.virtual;
    if (v) {
      v.moveX = s.dx;
      v.moveY = -s.dy;
    }
  }

  private onAimDown(e: PointerEvent): void {
    if (e.target !== this.aimZone && e.target !== this.aimBase && e.target !== this.aimKnob) return;
    const d = parseFloat(getComputedStyle(this.root).getPropertyValue('--aim-d')) || 120;
    const r = this.aimZone.getBoundingClientRect();
    const bx = clamp(e.clientX, r.left + d / 2, r.right - d / 2);
    const by = clamp(e.clientY, r.top + d / 2, r.bottom - d / 2);
    this.aimStick = { pointerId: e.pointerId, baseX: bx, baseY: by, dx: 0, dy: 0 };
    this.roles.set(e.pointerId, { kind: 'aimstick', pointerId: e.pointerId });
    // .tc-aim-base lives inside .tc-aim-zone → zone-relative coordinates.
    this.aimBase.style.left = `${bx - r.left}px`;
    this.aimBase.style.top = `${by - r.top}px`;
    this.aimBase.style.display = '';
    this.aimBase.classList.add('active');
    this.aimStickMove(e);
  }

  private aimStickMove(e: PointerEvent): void {
    const s = this.aimStick;
    if (!s || e.pointerId !== s.pointerId) return;
    const dx = e.clientX - s.baseX;
    const dy = e.clientY - s.baseY;
    const len = Math.hypot(dx, dy);
    const max = STICK_RADIUS;
    const cl = len > max ? max / len : 1;
    s.dx = (dx * cl) / max;
    s.dy = (dy * cl) / max;
    this.aimKnob.style.transform = `translate(${dx * cl}px, ${dy * cl}px)`;
  }

  private lookMove(e: PointerEvent): void {
    const src = this.lookSources.get(e.pointerId);
    if (!src) return;
    const dx = e.clientX - src.x;
    const dy = e.clientY - src.y;
    src.x = e.clientX;
    src.y = e.clientY;
    const v = this.input?.virtual;
    if (v) {
      v.lookX += dx;
      v.lookY += dy;
    }
  }

  // ------------------------------------------------------------- editor mode

  /**
   * Full-screen layout editor: drag buttons on a live clone of the controls,
   * switch presets, hide/show buttons, undo/redo, save or cancel.
   * Returns a cleanup function.
   */
  openEditor(opts: { onSave: () => void; onClose?: () => void }): () => void {
    this.editorMode = true;
    const draft = {
      preset: this.preset,
      layout: { ...(this.settings.touchLayout ?? {}) } as Record<string, NormPos>,
      hidden: [...this.hidden],
    };
    type Snap = typeof draft;
    const history: Snap[] = [];
    const future: Snap[] = [];
    const snap = (): Snap => JSON.parse(JSON.stringify(draft)) as Snap;
    const push = (): void => {
      history.push(snap());
      if (history.length > 60) history.shift();
      future.length = 0;
      refreshEditorButtons();
    };
    const undo = (): void => {
      const s = history.pop();
      if (!s) return;
      future.push(snap());
      Object.assign(draft, s);
      applyDraft();
      refreshEditorButtons();
    };
    const redo = (): void => {
      const s = future.pop();
      if (!s) return;
      history.push(snap());
      Object.assign(draft, s);
      applyDraft();
      refreshEditorButtons();
    };

    // Clone the live controls so the editor shows exactly what the player sees.
    const clone = this.root.cloneNode(true) as HTMLElement;
    clone.classList.add('tc-editor-clone');
    clone.style.display = 'block';
    for (const btn of Array.from(clone.querySelectorAll<HTMLElement>('.tc-btn'))) {
      btn.classList.add('tc-editable');
    }

    const overlay = el('div', { class: 'tc-editor' });
    const presetBar = el('div', { class: 'tc-editor-presets' });
    const undoBtn = el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button' }, 'UNDO');
    const redoBtn = el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button' }, 'REDO');
    const resetBtn = el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button' }, 'RESET ALL');
    const saveBtn = el('button', { class: 'btn btn-primary btn-sm ui-interactive', type: 'button' }, 'SAVE');
    const cancelBtn = el('button', { class: 'btn btn-secondary btn-sm ui-interactive', type: 'button' }, 'CANCEL');
    undoBtn.onclick = () => {
      undo();
    };
    redoBtn.onclick = () => {
      redo();
    };
    resetBtn.onclick = () => {
      push();
      draft.preset = 'two-thumb';
      draft.layout = {};
      draft.hidden = [];
      applyDraft();
    };
    const hiddenList = el('div', { class: 'tc-editor-hidden' });
    const hint = el('p', { class: 'set-hint' }, 'ドラッグでボタンを移動 · 目のアイコンで表示/非表示 · プリセットを切替できます');

    overlay.append(
      el(
        'div',
        { class: 'tc-editor-panel' },
        el('div', { class: 'tc-editor-title' }, 'TOUCH LAYOUT'),
        presetBar,
        hiddenList,
        hint,
        el('div', { class: 'tc-editor-actions' }, undoBtn, redoBtn, resetBtn, cancelBtn, saveBtn),
      ),
      clone,
    );
    document.body.append(overlay);

    const ins = safeInsets();
    const mirror = this.settings.handedness === 'left';

    const normToPx = (norm: NormPos): { x: number; y: number } => ({
      x: ins.l + norm.x * (window.innerWidth - ins.l - ins.r),
      y: ins.t + norm.y * (window.innerHeight - ins.t - ins.b),
    });

    const applyDraft = (): void => {
      for (const def of BTNS) {
        const btn = clone.querySelector<HTMLElement>(`.tc-${def.action}`);
        if (!btn) continue;
        const norm = touchButtonNormPos(def.action, draft.preset, draft.layout, mirror);
        if (!norm) continue;
        const px = normToPx(norm);
        btn.style.left = `${px.x}px`;
        btn.style.top = `${px.y}px`;
        btn.style.display = draft.hidden.includes(def.action) ? 'none' : '';
      }
      // stick base preview
      const stickBase = clone.querySelector<HTMLElement>('.tc-stick-base:not(.tc-aim-base)');
      if (stickBase) {
        const anchor = STICK_ANCHOR[mirror ? 'left' : 'right'];
        const px = normToPx(anchor);
        stickBase.style.left = `${px.x}px`;
        stickBase.style.top = `${px.y}px`;
        stickBase.style.display = '';
      }
      const aimZone = clone.querySelector<HTMLElement>('.tc-aim-zone');
      if (aimZone) aimZone.style.display = draft.preset === 'claw' ? '' : 'none';
      // rebuild preset buttons active state + hidden toggles
      for (const b of presetBar.children) b.classList.toggle('on', (b as HTMLElement).dataset.preset === draft.preset);
      hiddenList.textContent = '';
      for (const def of BTNS) {
        const row = el('button', {
          class: `tc-eye ui-interactive${draft.hidden.includes(def.action) ? ' off' : ''}`,
          type: 'button',
          title: def.action,
        }, draft.hidden.includes(def.action) ? '✕' : '●', def.label);
        row.onclick = () => {
          push();
          const i = draft.hidden.indexOf(def.action);
          if (i >= 0) draft.hidden.splice(i, 1);
          else draft.hidden.push(def.action);
          applyDraft();
        };
        hiddenList.append(row);
      }
    };

    const refreshEditorButtons = (): void => {
      undoBtn.disabled = history.length === 0;
      redoBtn.disabled = future.length === 0;
    };

    for (const p of PRESET_IDS) {
      const b = el('button', { class: 'tc-preset-btn ui-interactive', type: 'button', 'data-preset': p }, p === 'two-thumb' ? 'TWO THUMB' : p === 'three-finger' ? 'THREE FINGER' : 'CLAW');
      b.onclick = () => {
        push();
        draft.preset = p;
        applyDraft();
      };
      presetBar.append(b);
    }

    // Drag-to-move on the clone.
    let drag: { action: string; dx: number; dy: number; pushed: boolean } | null = null;
    const onCloneDown = (e: PointerEvent): void => {
      const btn = (e.target as HTMLElement).closest('.tc-btn') as HTMLElement | null;
      if (!btn) return;
      const action = [...clone.querySelectorAll('.tc-btn')].findIndex((b) => b === btn);
      const def = BTNS[action];
      if (!def) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = btn.getBoundingClientRect();
      drag = { action: def.action, dx: e.clientX - (rect.left + rect.width / 2), dy: e.clientY - (rect.top + rect.height / 2), pushed: false };
      btn.classList.add('dragging');
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    const onCloneMove = (e: PointerEvent): void => {
      if (!drag) return;
      if (!drag.pushed) {
        push();
        drag.pushed = true;
      }
      const cx = e.clientX - drag.dx;
      const cy = e.clientY - drag.dy;
      // Clamp so the dragged button stays fully inside the safe area.
      const btnEl = clone.querySelector<HTMLElement>(`.tc-${drag.action}`);
      const br = btnEl?.getBoundingClientRect();
      const sw = window.innerWidth - ins.l - ins.r;
      const sh = window.innerHeight - ins.t - ins.b;
      const hw = (br?.width ?? 48) / 2;
      const hh = (br?.height ?? 48) / 2;
      const ccx = clamp(cx, ins.l + hw, ins.l + sw - hw);
      const ccy = clamp(cy, ins.t + hh, ins.t + sh - hh);
      const norm = {
        x: clamp((ccx - ins.l) / sw, 0.02, 0.98),
        y: clamp((ccy - ins.t) / sh, 0.04, 0.96),
      };
      draft.layout[drag.action] = norm;
      const btn = clone.querySelector<HTMLElement>(`.tc-${drag.action}`);
      if (btn) {
        btn.style.left = `${normToPx(norm).x}px`;
        btn.style.top = `${normToPx(norm).y}px`;
      }
    };
    const onCloneUp = (): void => {
      if (!drag) return;
      drag = null;
      clone.querySelectorAll('.tc-btn.dragging').forEach((b) => b.classList.remove('dragging'));
    };
    clone.addEventListener('pointerdown', onCloneDown);
    window.addEventListener('pointermove', onCloneMove);
    window.addEventListener('pointerup', onCloneUp);
    window.addEventListener('pointercancel', onCloneUp);

    saveBtn.onclick = () => {
      const s = this.settings as unknown as Record<string, unknown>;
      s.touchPreset = draft.preset;
      s.touchLayout = Object.keys(draft.layout).length ? { ...draft.layout } : undefined;
      if (s.touchLayout === undefined) delete s.touchLayout;
      s.touchHidden = draft.hidden.length ? [...draft.hidden] : undefined;
      if (s.touchHidden === undefined) delete s.touchHidden;
      cleanup();
      opts.onSave();
    };
    const cleanup = (): void => {
      this.editorMode = false;
      overlay.remove();
      window.removeEventListener('pointermove', onCloneMove);
      window.removeEventListener('pointerup', onCloneUp);
      window.removeEventListener('pointercancel', onCloneUp);
      clone.removeEventListener('pointerdown', onCloneDown);
      opts.onClose?.();
    };
    cancelBtn.onclick = () => cleanup();

    applyDraft();
    refreshEditorButtons();
    return cleanup;
  }

  destroy(): void {
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
    for (const l of this.windowListeners) window.removeEventListener(l.type, l.fn);
    this.windowListeners = [];
    this.root.remove();
  }
}

/**
 * Settings-panel entry point: opens the editor on the live TouchControls
 * instance when one exists, otherwise on a detached preview is not possible —
 * the caller passes the game so we can find the instance.
 */
export function openTouchLayoutEditor(opts: {
  settings: Settings;
  onSave: () => void;
  touch?: TouchControls | null;
}): void {
  if (opts.touch) {
    opts.touch.openEditor({ onSave: opts.onSave });
    return;
  }
  // No live instance yet (e.g. settings opened from the title screen): spin up
  // a headless preview instance — its root stays invisible and is only used
  // as the clone source for the editor — then dispose it on close.
  const tmp = new TouchControls(document.body, null, opts.settings);
  tmp.openEditor({
    onSave: () => {
      tmp.destroy();
      opts.onSave();
    },
    onClose: () => tmp.destroy(),
  });
}
