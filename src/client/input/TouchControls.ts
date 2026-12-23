import type { ActionName, InputManager } from './InputManager';
import type { Settings } from '../../shared/types';

interface ButtonSpec {
  action: ActionName;
  label: string;
  sub?: string;
  cls: string;
  hold: boolean;
}

export interface TouchButtonPosition {
  x: number;
  y: number;
}

const BUTTONS: ButtonSpec[] = [
  { action: 'fire', label: 'FIRE', sub: '撃つ', cls: 'tc-fire', hold: true },
  { action: 'magnet', label: 'MAG', sub: '磁力', cls: 'tc-mag', hold: true },
  { action: 'jump', label: 'JUMP', sub: '跳', cls: 'tc-jump', hold: false },
  { action: 'dash', label: 'DASH', sub: '加速', cls: 'tc-dash', hold: false },
  { action: 'slide', label: 'SLIDE', sub: '滑走', cls: 'tc-slide', hold: true },
  { action: 'swing', label: 'SWING', sub: '振り', cls: 'tc-swing', hold: false },
  { action: 'ability', label: 'ULT', sub: '特殊', cls: 'tc-ability', hold: false },
  { action: 'altFire', label: 'ALT', sub: '副', cls: 'tc-alt', hold: false },
  { action: 'reload', label: 'R', sub: '換装', cls: 'tc-reload', hold: false },
  { action: 'weapon1', label: '1', sub: '', cls: 'tc-w1', hold: false },
  { action: 'weapon2', label: '2', sub: '', cls: 'tc-w2', hold: false },
  { action: 'view', label: 'VIEW', sub: '視点', cls: 'tc-view', hold: false },
  { action: 'magnetMode', label: 'MODE', sub: '極性', cls: 'tc-mode', hold: false },
  { action: 'interact', label: 'USE', sub: '接続', cls: 'tc-use', hold: false },
  { action: 'pause', label: 'II', sub: '停止', cls: 'tc-pause', hold: false },
];

/** Apply a stored normalised screen position (0..1 of the viewport) to a button element. */
function applyCustomPos(el: HTMLElement, pos: TouchButtonPosition): void {
  el.classList.add('tc-custom');
  el.style.setProperty('--tx', `${(pos.x * 100).toFixed(3)}%`);
  el.style.setProperty('--ty', `${(pos.y * 100).toFixed(3)}%`);
}

function clearCustomPos(el: HTMLElement): void {
  el.classList.remove('tc-custom');
  el.style.removeProperty('--tx');
  el.style.removeProperty('--ty');
}

function validPos(pos: TouchButtonPosition | undefined): pos is TouchButtonPosition {
  return !!pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) && pos.x >= 0 && pos.x <= 1 && pos.y >= 0 && pos.y <= 1;
}

export class TouchControls {
  private root: HTMLDivElement;
  private stickZone: HTMLDivElement;
  private stickBase: HTMLDivElement;
  private stickKnob: HTMLDivElement;
  private lookLayer: HTMLDivElement;
  private input: InputManager;
  private stickPointer: number | null = null;
  private stickCenter = { x: 0, y: 0 };
  // Last client position per pointer that drives the camera: every touch that
  // starts on the look layer OR on a button contributes look deltas, so a drag
  // begun on top of a button still turns the view while the button stays held.
  private lookPoints = new Map<number, { x: number; y: number }>();
  private buttonEls = new Map<ActionName, HTMLDivElement>();
  private actionPointers = new Map<number, ActionName>();
  private abilityBtn: HTMLDivElement | null = null;
  private abilityBadge: HTMLSpanElement | null = null;
  private fireStickKnob: HTMLDivElement | null = null;
  private fireStickPointer: number | null = null;
  private visible = false;
  private settings: Settings;

  constructor(container: HTMLElement, input: InputManager, settings: Settings) {
    this.input = input;
    this.settings = settings;
    this.root = document.createElement('div');
    this.root.className = 'touch-controls';
    this.root.style.setProperty('--tc-scale', String(settings.touchButtonScale));
    this.root.style.setProperty('--tc-opacity', String(settings.touchButtonOpacity));
    this.root.classList.toggle('left-handed', settings.handedness === 'left');

    this.lookLayer = document.createElement('div');
    this.lookLayer.className = 'tc-look-layer';
    this.root.appendChild(this.lookLayer);

    this.stickZone = document.createElement('div');
    this.stickZone.className = 'tc-stick-zone';
    this.stickBase = document.createElement('div');
    this.stickBase.className = 'tc-stick-base';
    this.stickKnob = document.createElement('div');
    this.stickKnob.className = 'tc-stick-knob';
    this.stickBase.appendChild(this.stickKnob);
    this.stickZone.appendChild(this.stickBase);
    this.root.appendChild(this.stickZone);

    const buttonLayer = document.createElement('div');
    buttonLayer.className = 'tc-button-layer';
    for (const spec of BUTTONS) {
      const el = document.createElement('div');
      el.className = `tc-btn ${spec.cls}`;
      el.innerHTML = `<span class="tc-label">${spec.label}</span>${spec.sub ? `<span class="tc-sub">${spec.sub}</span>` : ''}`;
      el.dataset.action = spec.action;
      if (spec.action === 'ability') {
        const badge = document.createElement('span');
        badge.className = 'tc-charge';
        badge.textContent = '0%';
        el.appendChild(badge);
        this.abilityBtn = el;
        this.abilityBadge = badge;
      }
      if (spec.action === 'fire') {
        const knob = document.createElement('div');
        knob.className = 'tc-fire-knob';
        el.appendChild(knob);
        this.fireStickKnob = knob;
      }
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* some browsers reject capture for synthetic pointers — input still works while over the button */
        }
        this.actionPointers.set(e.pointerId, spec.action);
        this.lookPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (spec.action === 'fire') this.fireStickPointer = e.pointerId;
        this.input.virtual.actions.add(spec.action);
        this.input.virtual.pressed.add(spec.action);
        el.classList.add('active');
      });
      el.addEventListener('pointermove', (e) => {
        const last = this.lookPoints.get(e.pointerId);
        if (!last) return;
        const dx = e.clientX - last.x;
        const dy = e.clientY - last.y;
        last.x = e.clientX;
        last.y = e.clientY;
        this.input.virtual.lookX += dx;
        this.input.virtual.lookY += dy;
        if (spec.action === 'fire' && this.fireStickKnob && e.pointerId === this.fireStickPointer) {
          const r = el.getBoundingClientRect();
          const kx = e.clientX - (r.left + r.width / 2);
          const ky = e.clientY - (r.top + r.height / 2);
          const max = Math.max(24, r.width * 0.26);
          const len = Math.hypot(kx, ky);
          const clamped = Math.min(1, len / max);
          const nx = len > 0.001 ? kx / len : 0;
          const ny = len > 0.001 ? ky / len : 0;
          this.fireStickKnob.style.transform = `translate(${nx * clamped * max}px, ${ny * clamped * max}px)`;
        }
      });
      const release = (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        this.actionPointers.delete(e.pointerId);
        this.lookPoints.delete(e.pointerId);
        if (spec.action === 'fire' && e.pointerId === this.fireStickPointer) {
          this.fireStickPointer = null;
          if (this.fireStickKnob) this.fireStickKnob.style.transform = 'translate(0px, 0px)';
        }
        if (![...this.actionPointers.values()].includes(spec.action)) {
          this.input.virtual.actions.delete(spec.action);
          this.input.virtual.released.add(spec.action);
          el.classList.remove('active');
        }
      };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('pointerleave', (e) => {
        if (this.actionPointers.get(e.pointerId) === spec.action) {
          // keep hold actions active when the finger drifts, but release taps
          if (!spec.hold) {
            this.actionPointers.delete(e.pointerId);
            this.input.virtual.actions.delete(spec.action);
            this.input.virtual.released.add(spec.action);
            el.classList.remove('active');
          }
        }
      });
      buttonLayer.appendChild(el);
      this.buttonEls.set(spec.action, el);
    }
    this.root.appendChild(buttonLayer);
    this.applyLayout();
    this.applyFireStick();

    this.lookLayer.addEventListener('pointerdown', (e) => {
      this.lookPoints.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        this.lookLayer.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    });
    this.lookLayer.addEventListener('pointermove', (e) => {
      // Manual deltas: movementX/Y is unreliable for touch pointers on several mobile browsers.
      const last = this.lookPoints.get(e.pointerId);
      if (!last) return;
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      last.x = e.clientX;
      last.y = e.clientY;
      this.input.virtual.lookX += dx;
      this.input.virtual.lookY += dy;
    });
    const endLook = (e: PointerEvent) => {
      this.lookPoints.delete(e.pointerId);
    };
    this.lookLayer.addEventListener('pointerup', endLook);
    this.lookLayer.addEventListener('pointercancel', endLook);

    // Roblox-style fixed thumbstick: the base stays parked at the lower-left (or lower-right
    // when left-handed); touching anywhere in the stick zone drives the knob relative to it.
    this.stickZone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.stickPointer !== null) return;
      this.stickPointer = e.pointerId;
      try {
        this.stickZone.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      const baseRect = this.stickBase.getBoundingClientRect();
      const zoneRect = this.stickZone.getBoundingClientRect();
      this.stickCenter.x = baseRect.left + baseRect.width / 2 - zoneRect.left;
      this.stickCenter.y = baseRect.top + baseRect.height / 2 - zoneRect.top;
      this.stickBase.classList.add('active');
    });
    this.stickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointer) return;
      const rect = this.stickZone.getBoundingClientRect();
      const x = e.clientX - rect.left - this.stickCenter.x;
      const y = e.clientY - rect.top - this.stickCenter.y;
      const max = 56;
      const len = Math.hypot(x, y);
      const clamped = Math.min(1, len / max);
      const nx = len > 0.001 ? x / len : 0;
      const ny = len > 0.001 ? y / len : 0;
      this.stickKnob.style.transform = `translate(${nx * clamped * max}px, ${ny * clamped * max}px)`;
      this.input.virtual.moveX = nx * clamped;
      this.input.virtual.moveY = -ny * clamped;
    });
    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointer) return;
      this.stickPointer = null;
      this.input.virtual.moveX = 0;
      this.input.virtual.moveY = 0;
      this.stickKnob.style.transform = 'translate(0px, 0px)';
      this.stickBase.classList.remove('active');
    };
    this.stickZone.addEventListener('pointerup', endStick);
    this.stickZone.addEventListener('pointercancel', endStick);

    container.appendChild(this.root);
  }

  private applyLayout(): void {
    const layout = this.settings.touchLayout;
    for (const spec of BUTTONS) {
      const el = this.buttonEls.get(spec.action);
      if (!el) continue;
      const pos = layout?.[spec.action];
      if (validPos(pos)) applyCustomPos(el, pos);
      else clearCustomPos(el);
    }
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.classList.toggle('visible', v);
    if (!v) {
      this.input.virtual.moveX = 0;
      this.input.virtual.moveY = 0;
      this.input.virtual.actions.clear();
      this.stickPointer = null;
      this.lookPoints.clear();
      this.fireStickPointer = null;
      if (this.fireStickKnob) this.fireStickKnob.style.transform = 'translate(0px, 0px)';
      this.actionPointers.clear();
      this.stickBase.classList.remove('active');
      this.buttonEls.forEach((el) => el.classList.remove('active'));
    }
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** Mirror the live ability gauge onto the ULT button. */
  updateCombat(ability: number, active: number): void {
    if (!this.abilityBtn) return;
    const ready = ability >= 99.5;
    this.abilityBtn.classList.toggle('ready', ready);
    this.abilityBtn.classList.toggle('ability-active', active > 0.05);
    if (this.abilityBadge) {
      const text = active > 0.05 ? `${active.toFixed(1)}s` : ready ? 'READY' : `${Math.floor(ability)}%`;
      if (this.abilityBadge.textContent !== text) this.abilityBadge.textContent = text;
    }
  }

  applySettings(s: Settings): void {
    this.settings = s;
    this.root.style.setProperty('--tc-scale', String(s.touchButtonScale));
    this.root.style.setProperty('--tc-opacity', String(s.touchButtonOpacity));
    this.root.classList.toggle('left-handed', s.handedness === 'left');
    this.applyLayout();
    this.applyFireStick();
  }

  private applyFireStick(): void {
    this.buttonEls.get('fire')?.classList.toggle('tc-fire-stick', this.settings.touchFireStick);
  }

  destroy(): void {
    this.root.remove();
  }
}

// ---------------------------------------------------------------------------
// Touch layout editor — drag buttons around to reposition them persistently
// ---------------------------------------------------------------------------

export interface TouchLayoutEditorOptions {
  settings: Settings;
  /** Called after SAVE has written `settings.touchLayout` (persist + apply). */
  onSave: () => void;
  onClose?: () => void;
}

/**
 * Fullscreen drag-and-drop editor for the mobile touch buttons.
 * Positions are stored as fractions of the viewport so the layout stays usable
 * across different phone resolutions and orientations.
 */
export function openTouchLayoutEditor(opts: TouchLayoutEditorOptions): () => void {
  const { settings } = opts;
  const draft: Record<string, TouchButtonPosition> = {};
  const initial = settings.touchLayout;
  if (initial) {
    for (const spec of BUTTONS) {
      const p = initial[spec.action];
      if (validPos(p)) draft[spec.action] = { x: p.x, y: p.y };
    }
  }

  const root = document.createElement('div');
  root.className = 'touch-controls tc-layout-editor visible';
  root.style.setProperty('--tc-scale', String(settings.touchButtonScale));
  root.style.setProperty('--tc-opacity', String(settings.touchButtonOpacity));
  root.classList.toggle('left-handed', settings.handedness === 'left');

  const bar = document.createElement('div');
  bar.className = 'tc-layout-bar';
  const title = document.createElement('div');
  title.className = 'tc-layout-title';
  title.innerHTML = '<b>TOUCH LAYOUT</b><small>ボタンをドラッグして好きな位置へ · 位置は自動保存されます</small>';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary btn-sm ui-interactive';
  saveBtn.textContent = 'SAVE';
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'btn btn-ghost btn-sm ui-interactive';
  resetBtn.textContent = 'RESET DEFAULT';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-secondary btn-sm ui-interactive';
  cancelBtn.textContent = 'CANCEL';
  bar.append(title, resetBtn, cancelBtn, saveBtn);
  root.appendChild(bar);

  // ghost thumbstick so players keep the movement area clear
  const stick = document.createElement('div');
  stick.className = `tc-stick-zone tc-layout-stick${settings.handedness === 'left' ? ' right-side' : ''}`;
  const stickBase = document.createElement('div');
  stickBase.className = 'tc-stick-base';
  stick.appendChild(stickBase);
  root.appendChild(stick);

  const layer = document.createElement('div');
  layer.className = 'tc-button-layer';
  root.appendChild(layer);

  const clones = new Map<ActionName, HTMLDivElement>();
  for (const spec of BUTTONS) {
    const el = document.createElement('div');
    el.className = `tc-btn ${spec.cls}${spec.action === 'fire' && settings.touchFireStick ? ' tc-fire-stick' : ''}`;
    el.innerHTML = `<span class="tc-label">${spec.label}</span>${spec.sub ? `<span class="tc-sub">${spec.sub}</span>` : ''}`;
    el.dataset.action = spec.action;
    layer.appendChild(el);
    clones.set(spec.action, el);
  }

  document.body.appendChild(root);

  // Measure the CSS default layout (including left-handed mirroring) and then
  // switch every clone to physical custom coordinates so dragging is exact.
  const rootRect = root.getBoundingClientRect();
  const defaults: Record<string, TouchButtonPosition> = {};
  for (const spec of BUTTONS) {
    const el = clones.get(spec.action)!;
    const r = el.getBoundingClientRect();
    defaults[spec.action] = {
      x: (r.left + r.width / 2 - rootRect.left) / Math.max(1, rootRect.width),
      y: (r.top + r.height / 2 - rootRect.top) / Math.max(1, rootRect.height),
    };
  }
  root.classList.remove('left-handed');
  for (const spec of BUTTONS) {
    const el = clones.get(spec.action)!;
    applyCustomPos(el, draft[spec.action] ?? defaults[spec.action]);
  }

  const setDraft = (action: ActionName, pos: TouchButtonPosition): void => {
    draft[action] = pos;
    const el = clones.get(action);
    if (el) applyCustomPos(el, pos);
  };

  for (const spec of BUTTONS) {
    const el = clones.get(spec.action)!;
    let drag: { pointerId: number; dx: number; dy: number } | null = null;
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      const er = el.getBoundingClientRect();
      drag = {
        pointerId: e.pointerId,
        dx: e.clientX - (er.left + er.width / 2),
        dy: e.clientY - (er.top + er.height / 2),
      };
      el.classList.add('dragging');
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      e.preventDefault();
      const rr = root.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      const w = Math.max(1, rr.width);
      const h = Math.max(1, rr.height);
      const marginX = Math.min(er.width / 2, w * 0.2);
      const marginY = Math.min(er.height / 2, h * 0.2);
      const cx = Math.min(w - marginX, Math.max(marginX, e.clientX - rr.left - drag.dx));
      const cy = Math.min(h - marginY, Math.max(marginY, e.clientY - rr.top - drag.dy));
      setDraft(spec.action, { x: Math.round((cx / w) * 10000) / 10000, y: Math.round((cy / h) * 10000) / 10000 });
    });
    const end = (e: PointerEvent): void => {
      if (drag && e.pointerId === drag.pointerId) {
        drag = null;
        el.classList.remove('dragging');
      }
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  const close = (): void => {
    window.removeEventListener('keydown', onKey, true);
    root.remove();
    opts.onClose?.();
  };
  window.addEventListener('keydown', onKey, true);

  cancelBtn.addEventListener('click', (e) => {
    e.preventDefault();
    close();
  });
  resetBtn.addEventListener('click', (e) => {
    e.preventDefault();
    for (const key of Object.keys(draft)) delete draft[key];
    for (const spec of BUTTONS) {
      const el = clones.get(spec.action);
      if (el) applyCustomPos(el, defaults[spec.action]);
    }
  });
  saveBtn.addEventListener('click', (e) => {
    e.preventDefault();
    const clean: Record<string, TouchButtonPosition> = {};
    for (const spec of BUTTONS) {
      const p = draft[spec.action];
      if (validPos(p)) clean[spec.action] = { x: p.x, y: p.y };
    }
    if (Object.keys(clean).length) settings.touchLayout = clean;
    else delete settings.touchLayout;
    opts.onSave();
    close();
  });

  return close;
}
