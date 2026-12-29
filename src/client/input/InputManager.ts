import type { Settings } from '../../shared/types';

export type ActionName =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'jump'
  | 'dash'
  | 'slide'
  | 'fire'
  | 'altFire'
  | 'reload'
  | 'magnet'
  | 'magnetMode'
  | 'swing'
  | 'interact'
  | 'ability'
  | 'view'
  | 'map'
  | 'journal'
  | 'scoreboard'
  | 'pause'
  | 'weapon1'
  | 'weapon2'
  | 'ping'
  | 'inventory';

export interface VirtualInput {
  moveX: number;
  moveY: number;
  lookX: number;
  lookY: number;
  actions: Set<ActionName>;
  pressed: Set<ActionName>;
  released: Set<ActionName>;
}

export const emptyVirtualInput = (): VirtualInput => ({
  moveX: 0,
  moveY: 0,
  lookX: 0,
  lookY: 0,
  actions: new Set(),
  pressed: new Set(),
  released: new Set(),
});

export class InputManager {
  private keys = new Set<string>();
  private mouseButtons = new Set<number>();
  private pressedKeys = new Set<string>();
  private pressedMouse = new Set<number>();
  private releasedKeys = new Set<string>();
  private releasedMouse = new Set<number>();
  private wheel = 0;
  mouseDX = 0;
  mouseDY = 0;
  lookDX = 0;
  lookDY = 0;
  settings: Settings;
  virtual: VirtualInput = emptyVirtualInput();
  pointerLocked = false;
  usingGamepad = false;
  gamepadMove = { x: 0, y: 0 };
  gamepadLook = { x: 0, y: 0 };
  private gamepadActions = new Set<ActionName>();
  private gamepadPressed = new Set<ActionName>();
  private gamepadReleased = new Set<ActionName>();
  private canvas: HTMLCanvasElement;
  private enabled = false;
  private bound = false;
  private onLockChange: ((locked: boolean) => void) | null = null;
  private gamepadIndex: number | null = null;
  private lastPadButtons: boolean[] = [];
  private listeners: { target: EventTarget; type: string; fn: EventListener }[] = [];
  gyroActive = false;
  private gyroBase: { alpha: number; beta: number } | null = null;
  private gyroYaw = 0;
  private gyroPitch = 0;
  private frameHooks: (() => void)[] = [];

  constructor(canvas: HTMLCanvasElement, settings: Settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.attach();
  }

  private add(target: EventTarget, type: string, fn: EventListener, opts?: AddEventListenerOptions): void {
    target.addEventListener(type, fn, opts);
    this.listeners.push({ target, type, fn });
  }

  private attach(): void {
    if (this.bound) return;
    this.bound = true;
    this.add(window, 'keydown', ((e: KeyboardEvent) => {
      if (e.code === 'Tab') e.preventDefault();
      if (e.code === 'Space' && this.enabled) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressedKeys.add(e.code);
    }) as EventListener);
    this.add(window, 'keyup', ((e: KeyboardEvent) => {
      this.keys.delete(e.code);
      this.releasedKeys.add(e.code);
    }) as EventListener);
    this.add(window, 'blur', (() => {
      this.keys.clear();
      this.mouseButtons.clear();
    }) as EventListener);
    this.add(window, 'mousedown', ((e: MouseEvent) => {
      if (!this.enabled) return;
      if (e.target instanceof HTMLElement && e.target.closest('.ui-interactive')) return;
      this.mouseButtons.add(e.button);
      this.pressedMouse.add(e.button);
      if (e.button === 2 || e.button === 1) e.preventDefault();
    }) as EventListener);
    this.add(window, 'mouseup', ((e: MouseEvent) => {
      this.mouseButtons.delete(e.button);
      this.releasedMouse.add(e.button);
    }) as EventListener);
    this.add(window, 'contextmenu', ((e: MouseEvent) => {
      if (this.enabled) e.preventDefault();
    }) as EventListener);
    this.add(window, 'mousemove', ((e: MouseEvent) => {
      if (!this.pointerLocked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    }) as EventListener);
    this.add(window, 'wheel', ((e: WheelEvent) => {
      if (!this.enabled) return;
      this.wheel += Math.sign(e.deltaY);
    }) as EventListener, { passive: true });
    this.add(document, 'pointerlockchange', (() => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      this.onLockChange?.(this.pointerLocked);
    }) as EventListener);
    this.add(window, 'gamepadconnected', ((e: GamepadEvent) => {
      this.gamepadIndex = e.gamepad.index;
    }) as EventListener);
    this.add(window, 'gamepaddisconnected', (() => {
      this.gamepadIndex = null;
    }) as EventListener);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.mouseButtons.clear();
      this.releasedKeys.clear();
      this.releasedMouse.clear();
      this.gamepadActions.clear();
      this.virtual.actions.clear();
      this.virtual.released.clear();
      this.virtual.moveX = 0;
      this.virtual.moveY = 0;
      if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    }
  }

  setLockCallback(fn: (locked: boolean) => void): void {
    this.onLockChange = fn;
  }

  requestLock(): void {
    if (!this.enabled) return;
    if (document.pointerLockElement !== this.canvas) {
      try {
        const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        if (p && typeof p.catch === 'function') p.catch(() => undefined);
      } catch {
        /* ignore */
      }
    }
  }

  private binding(action: ActionName): string {
    return this.settings.bindings[action] ?? '';
  }

  private keyFor(action: ActionName): boolean {
    const code = this.binding(action);
    if (!code || code.startsWith('Mouse')) return false;
    return this.keys.has(code);
  }

  private mouseFor(action: ActionName): boolean {
    const code = this.binding(action);
    if (code === 'Mouse0') return this.mouseButtons.has(0);
    if (code === 'Mouse1') return this.mouseButtons.has(1);
    if (code === 'Mouse2') return this.mouseButtons.has(2);
    return false;
  }

  isDown(action: ActionName): boolean {
    if (this.gamepadActions.has(action)) return true;
    if (this.virtual.actions.has(action)) return true;
    return this.keyFor(action) || this.mouseFor(action);
  }

  wasPressed(action: ActionName): boolean {
    if (this.gamepadPressed.has(action)) return true;
    if (this.virtual.pressed.has(action)) return true;
    const code = this.binding(action);
    if (!code) return false;
    if (code === 'Mouse0') return this.pressedMouse.has(0);
    if (code === 'Mouse1') return this.pressedMouse.has(1);
    if (code === 'Mouse2') return this.pressedMouse.has(2);
    return this.pressedKeys.has(code);
  }

  wasReleased(action: ActionName): boolean {
    if (this.gamepadReleased.has(action)) return true;
    if (this.virtual.released.has(action)) return true;
    const code = this.binding(action);
    if (!code) return false;
    if (code === 'Mouse0') return this.releasedMouse.has(0);
    if (code === 'Mouse1') return this.releasedMouse.has(1);
    if (code === 'Mouse2') return this.releasedMouse.has(2);
    return this.releasedKeys.has(code);
  }

  /** Keyboard-only press check (for menu hotkeys that ignore virtual buttons). */
  wasKeyPressed(code: string): boolean {
    return this.pressedKeys.has(code);
  }

  consumeWheel(): number {
    const w = this.wheel;
    this.wheel = 0;
    return w;
  }

  pollGamepad(dt: number): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad: Gamepad | null = null;
    for (const p of pads) {
      if (p && p.connected) {
        pad = p;
        break;
      }
    }
    this.gamepadPressed.clear();
    this.gamepadReleased.clear();
    if (!pad) {
      if (this.gamepadActions.size) this.gamepadActions.clear();
      this.usingGamepad = false;
      return;
    }
    const dead = 0.18;
    const applyDead = (v: number) => (Math.abs(v) < dead ? 0 : (v - Math.sign(v) * dead) / (1 - dead));
    const lx = applyDead(pad.axes[0] ?? 0);
    const ly = applyDead(pad.axes[1] ?? 0);
    const rx = applyDead(pad.axes[2] ?? 0);
    const ry = applyDead(pad.axes[3] ?? 0);
    this.gamepadMove.x = lx;
    this.gamepadMove.y = -ly;
    this.gamepadLook.x = rx;
    this.gamepadLook.y = ry;
    if (Math.abs(lx) + Math.abs(ly) + Math.abs(rx) + Math.abs(ry) > 0.1) this.usingGamepad = true;

    const actions: { idx: number; action: ActionName }[] = [
      { idx: 0, action: 'jump' },
      { idx: 1, action: 'dash' },
      { idx: 2, action: 'reload' },
      { idx: 3, action: 'magnet' },
      { idx: 4, action: 'ability' },
      { idx: 5, action: 'view' },
      { idx: 6, action: 'altFire' },
      { idx: 7, action: 'fire' },
      { idx: 8, action: 'swing' },
      { idx: 9, action: 'pause' },
      { idx: 10, action: 'magnetMode' },
      { idx: 11, action: 'interact' },
    ];
    for (const a of actions) {
      const btn = pad.buttons[a.idx];
      const down = !!btn && (btn.pressed || btn.value > 0.5);
      const was = this.lastPadButtons[a.idx] ?? false;
      if (down) this.gamepadActions.add(a.action);
      else this.gamepadActions.delete(a.action);
      if (down && !was) this.gamepadPressed.add(a.action);
      else if (!down && was) this.gamepadReleased.add(a.action);
      this.lastPadButtons[a.idx] = down;
    }
    const lt = pad.buttons[6]?.value ?? 0;
    const rt = pad.buttons[7]?.value ?? 0;
    if (rt > 0.4) this.gamepadActions.add('fire');
    else if (!pad.buttons[7]?.pressed) this.gamepadActions.delete('fire');
    if (lt > 0.4) this.gamepadActions.add('altFire');
    else if (!pad.buttons[6]?.pressed) this.gamepadActions.delete('altFire');
    if (Math.abs(rx) + Math.abs(ry) > 0.05) this.usingGamepad = true;
    void dt;
  }

  /** Register a per-frame hook run at the top of update() (e.g. touch aim stick). */
  addFrameHook(fn: () => void): void {
    this.frameHooks.push(fn);
  }

  /** Called once per rendered frame. Returns look delta in pixels-equivalent. */
  update(dt: number): { lookX: number; lookY: number } {
    this.pollGamepad(dt);
    for (const f of this.frameHooks) f();
    const sens = this.settings.mouseSensitivity;
    let lookX = this.mouseDX * sens;
    let lookY = this.mouseDY * sens;
    lookX += this.virtual.lookX * this.settings.touchSensitivity;
    lookY += this.virtual.lookY * this.settings.touchSensitivity;
    lookX += this.gamepadLook.x * dt * 900 * sens;
    lookY += this.gamepadLook.y * dt * 900 * sens;
    if (this.settings.invertY) lookY = -lookY;
    this.lookDX = lookX;
    this.lookDY = lookY;
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.virtual.lookX = 0;
    this.virtual.lookY = 0;
    if (this.gyroActive) {
      this.lookDX += this.gyroYaw * 16;
      this.lookDY += this.gyroPitch * 16;
      this.gyroYaw = 0;
      this.gyroPitch = 0;
    }
    return { lookX: this.lookDX, lookY: this.lookDY };
  }

  moveVector(): { x: number; y: number } {
    let x = 0;
    let y = 0;
    if (this.isDown('forward')) y += 1;
    if (this.isDown('back')) y -= 1;
    if (this.isDown('right')) x += 1;
    if (this.isDown('left')) x -= 1;
    if (this.virtual.moveX !== 0 || this.virtual.moveY !== 0) {
      x += this.virtual.moveX;
      y += this.virtual.moveY;
    }
    if (this.gamepadMove.x !== 0 || this.gamepadMove.y !== 0) {
      x += this.gamepadMove.x;
      y += this.gamepadMove.y;
    }
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }

  enableGyro(): void {
    // idempotent: a second listener would see gyroBase already advanced by the
    // first and zero out every delta — remove any previous handler first.
    if (this.gyroHandler) {
      window.removeEventListener('deviceorientation', this.gyroHandler);
      this.gyroHandler = null;
    }
    const handler = (e: DeviceOrientationEvent) => {
      if (e.alpha == null || e.beta == null) return;
      if (!this.gyroBase) {
        this.gyroBase = { alpha: e.alpha, beta: e.beta };
        return;
      }
      let dA = e.alpha - this.gyroBase.alpha;
      if (dA > 180) dA -= 360;
      if (dA < -180) dA += 360;
      this.gyroBase.alpha = e.alpha;
      const dB = e.beta - this.gyroBase.beta;
      this.gyroBase.beta = e.beta;
      this.gyroYaw = -dA * 0.01 * this.settings.gyroSensitivity;
      this.gyroPitch = dB * 0.01 * this.settings.gyroSensitivity;
    };
    window.addEventListener('deviceorientation', handler);
    this.gyroActive = true;
    this.gyroHandler = handler;
  }

  private gyroHandler: ((e: DeviceOrientationEvent) => void) | null = null;

  /** Re-zero the gyro baseline — call after the player settles into aim position. */
  recalibrateGyro(): void {
    this.gyroBase = null;
    this.gyroYaw = 0;
    this.gyroPitch = 0;
  }

  disableGyro(): void {
    if (this.gyroHandler) window.removeEventListener('deviceorientation', this.gyroHandler);
    this.gyroHandler = null;
    this.gyroActive = false;
    this.gyroBase = null;
  }

  endFrame(): void {
    this.pressedKeys.clear();
    this.pressedMouse.clear();
    this.releasedKeys.clear();
    this.releasedMouse.clear();
    this.virtual.pressed.clear();
    this.virtual.released.clear();
    this.gamepadPressed.clear();
    this.gamepadReleased.clear();
  }

  dispose(): void {
    for (const l of this.listeners) l.target.removeEventListener(l.type, l.fn);
    this.listeners = [];
    this.disableGyro();
  }
}
