// ---------------------------------------------------------------------------
// MAGNET BREAK — Armory panel (forge / garage / shop / capsule / character)
//
// One long-lived screen with internal tabs. All mutations go through
// ArmoryStore which validates + commits atomically.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { PanelCtx } from './UIManager';
import { el, clear, hexCss } from './dom';
import { buildWeaponModel } from '../weapons/WeaponModels';
import {
  APPEARANCE_PALETTES,
  categoriesOf,
  CAPSULE_EVENT,
  categoryById,
  forgeCost,
  forgePrediction,
  GEMS,
  GEM_ORDER,
  MATERIALS,
  MAT_KINDS,
  PARAM_IDS,
  PARAM_INFO,
  paramTotal,
  PARAM_BUDGET,
  RARITIES,
  RARITY_ORDER,
  salvageYield,
  skinById,
  tuningCost,
  combatModsFromParams,
  weaponGlowColor,
  type ForgeInput,
  type ForgeMode,
  type GemKind,
  type MatKind,
  type ParamId,
  type RarityId,
  type SlotKind,
  type WeaponInstance,
} from '../../shared/armory';
import { ARSENAL_CAPSULE_POOL, arsenalSkinById } from '../../shared/arsenal';
import { MAP_ORDER, MAPS, WEAPONS, type WeaponDef } from '../../shared/gameData';
import type { LabTestId, MapId, MatchConfig, WeaponCombatMods, WeaponId } from '../../shared/types';
import { combatFxBox } from './weaponFx';
import { cinematics } from '../cinematic/CinematicManager';
import { t as i18n } from './i18n';
import type { ArmoryStore } from '../armory/ArmoryStore';

/** Localized string lookup bound to the panel context. */
const T = (ctx: PanelCtx, key: string): string => i18n(key, ctx.actions.settings.data.language);

// ---- singleton 3D preview stage (one WebGL context for the whole app) --------

class PreviewStage {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private group: THREE.Group | null = null;
  private raf = 0;
  private host: HTMLElement | null = null;
  private weaponId = '';
  private accent = 0x2fe6ff;
  private rotY = 0.6;
  private rotX = 0.15;
  private zoom = 1;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private demoUntil = 0;
  private demoTimer = 0;
  private demoDef: WeaponDef | null = null;
  private fx: { m: THREE.Mesh; v: THREE.Vector3; life: number; maxLife: number; size: number }[] = [];

  mount(host: HTMLElement): void {
    this.host = host;
    host.innerHTML = '';
    if (!this.renderer) {
      try {
        this.initRenderer();
      } catch {
        host.appendChild(el('div', { class: 'ol-empty' }, '3D PREVIEW UNAVAILABLE'));
        return;
      }
    }
    const dom = this.renderer?.domElement;
    if (dom && !host.contains(dom)) host.appendChild(dom);
    this.resize();
    if (!this.raf) this.loop();
  }

  private initRenderer(): void {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 20);
    this.camera.position.set(0, 0.22, 2.4);
    this.camera.lookAt(0, -0.05, -0.4);
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(2, 3, 2);
    this.scene.add(key, new THREE.AmbientLight(0x8899bb, 0.9), new THREE.HemisphereLight(0x334455, 0x0a0c12, 0.7));
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(0.9, 32),
      new THREE.MeshBasicMaterial({ color: 0x0a1420, transparent: true, opacity: 0.55 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.42;
    this.scene.add(floor);
    this.bindInput();
  }

  private bindInput(): void {
    const cv = this.renderer!.domElement;
    cv.style.cssText = 'width:100%;height:100%;display:block;cursor:grab;touch-action:none';
    cv.addEventListener('pointerdown', (e) => { this.dragging = true; this.lastX = e.clientX; this.lastY = e.clientY; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointerup', () => { this.dragging = false; });
    cv.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.rotY += (e.clientX - this.lastX) * 0.012;
      this.rotX = Math.max(-0.6, Math.min(0.9, this.rotX + (e.clientY - this.lastY) * 0.008));
      this.lastX = e.clientX; this.lastY = e.clientY;
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = Math.max(0.6, Math.min(2.2, this.zoom + (e.deltaY < 0 ? 0.08 : -0.08)));
    }, { passive: false });
  }

  setWeapon(weaponId: string, accent: number): void {
    if (!this.scene || !this.renderer) return;
    if (weaponId === this.weaponId && accent === this.accent && this.group) return;
    this.weaponId = weaponId;
    this.accent = accent;
    if (this.group) {
      this.scene!.remove(this.group);
      this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    }
    const g = buildWeaponModel(weaponId as never, accent);
    g.scale.setScalar(1.6);
    this.group = g;
    this.scene!.add(g);
    this.clearFx();
  }

  /** Fire a short tracer demo from the weapon (visual only, ~2.6s). */
  demo(): void {
    if (!this.scene) return;
    this.clearFx();
    this.demoDef = WEAPONS[this.weaponId as WeaponId] ?? null;
    this.demoUntil = performance.now() + 2600;
    this.demoTimer = 0;
  }

  private clearFx(): void {
    for (const f of this.fx) {
      this.scene?.remove(f.m);
      f.m.geometry.dispose();
      (f.m.material as THREE.Material).dispose();
    }
    this.fx.length = 0;
  }

  /** One muzzle flash + a volley of tracers shaped by the weapon's real stats. */
  private spawnDemoFx(flash: boolean): void {
    if (!this.scene || this.fx.length > 60) return;
    const def = this.demoDef;
    const isCharge = !!def?.charge;
    const pellets = isCharge ? 1 : Math.min(6, def?.pellets ?? 1);
    const spread = (def?.spread ?? 0.02) * 30;
    const speed = isCharge
      ? (def!.charge!.speed * 0.09)
      : Math.min(14, Math.max(5, (def?.projectileSpeed ?? 60) * 0.11));
    const dmgScale = Math.min(1, (def?.damage ?? 10) / 40);

    if (flash) {
      const mat = new THREE.MeshBasicMaterial({ color: this.accent, transparent: true, opacity: 0.9, toneMapped: false });
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), mat);
      m.position.set(0, 0.02, -0.6);
      const v = new THREE.Vector3((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.4, -(1.2 + Math.random()));
      this.scene.add(m);
      this.fx.push({ m, v, life: 0.13, maxLife: 0.13, size: 0.14 });
    }
    for (let i = 0; i < pellets; i++) {
      const size = isCharge ? 0.1 : 0.028 + dmgScale * 0.045;
      const life = 0.55;
      const mat = new THREE.MeshBasicMaterial({
        color: this.accent,
        transparent: true,
        opacity: 0.95,
        toneMapped: false,
      });
      const m = new THREE.Mesh(new THREE.SphereGeometry(size, 8, 6), mat);
      m.position.set((Math.random() - 0.5) * 0.14, (Math.random() - 0.5) * 0.1, -0.6);
      const v = new THREE.Vector3(
        (Math.random() - 0.5) * 2 * spread * 0.4,
        (Math.random() - 0.5) * 2 * spread * 0.3,
        -speed * (0.9 + Math.random() * 0.25),
      );
      this.scene.add(m);
      this.fx.push({ m, v, life, maxLife: life, size });
    }
  }

  private resize(): void {
    if (!this.host || !this.renderer) return;
    const w = this.host.clientWidth || 320;
    const h = this.host.clientHeight || 240;
    this.renderer.setSize(w, h, false);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    if (!this.host || !this.host.isConnected) return;
    const dt = 1 / 60;
    const now = performance.now();
    if (now < this.demoUntil) {
      this.demoTimer -= dt;
      if (this.demoTimer <= 0) {
        const def = this.demoDef;
        const interval = def?.charge
          ? Math.min(0.5, Math.max(0.22, def.charge.time * 0.5))
          : def?.automatic
            ? Math.min(0.13, Math.max(0.06, def.fireRate * 0.8))
            : Math.min(0.3, Math.max(0.12, def?.fireRate ?? 0.12));
        this.demoTimer = interval;
        this.spawnDemoFx(true);
        this.spawnDemoFx(false);
      }
    } else if (this.fx.length) {
      this.clearFx();
    }
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.life -= dt;
      f.m.position.addScaledVector(f.v, dt);
      const k = Math.max(0.01, f.life / f.maxLife);
      f.m.scale.setScalar(k);
      (f.m.material as THREE.MeshBasicMaterial).opacity = k * 0.95;
      if (f.life <= 0) {
        this.scene?.remove(f.m);
        f.m.geometry.dispose();
        (f.m.material as THREE.Material).dispose();
        this.fx.splice(i, 1);
      }
    }
    if (this.group) {
      this.rotY += 0.0035;
      this.group.rotation.set(this.rotX, this.rotY, 0);
      const s = 1.15 * this.zoom;
      this.group.scale.setScalar(s);
    }
    if (this.camera && this.renderer) this.renderer.render(this.scene!, this.camera);
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    if (this.group) this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.group = null;
    this.host = null;
  }
}

let previewStage: PreviewStage | null = null;
const getStage = (): PreviewStage => (previewStage ??= new PreviewStage());

// ---- small helpers -----------------------------------------------------------------

const TABS = ['GARAGE', 'FORGE', 'SHOP', 'CAPSULE', 'CHARACTER', 'LAB'] as const;
type Tab = (typeof TABS)[number];
const TAB_I18N: Record<Tab, string> = {
  GARAGE: 'armory.tab.garage',
  FORGE: 'armory.tab.forge',
  SHOP: 'armory.tab.shop',
  CAPSULE: 'armory.tab.capsule',
  CHARACTER: 'armory.tab.character',
  LAB: 'armory.tab.lab',
};

function paramBar(label: string, value: number): HTMLElement {
  return el('div', { class: 'dp-stat' },
    el('span', { class: 'dps-k' }, label),
    el('div', { class: 'dps-bar' }, el('div', { class: 'dps-fill', style: `width:${value}%` })),
    el('span', { class: 'dps-v' }, String(value)),
  );
}

function weaponParams(w: WeaponInstance): HTMLElement {
  const wrap = el('div', { class: 'dp-stats' });
  for (const p of PARAM_IDS) wrap.appendChild(paramBar(PARAM_INFO[p].label, w.params[p]));
  return wrap;
}

function weaponCard(w: WeaponInstance, selected: boolean, onPick: () => void): HTMLElement {
  const cat = categoryById(w.categoryId);
  const r = RARITIES[w.rarity];
  return el('button', {
    class: `item-card ui-interactive arm-card${selected ? ' selected' : ''}`,
    type: 'button',
    style: `--ic:${r.css}`,
    onclick: onPick,
  },
    el('div', { class: 'ic-glyph' }, '⬢'),
    el('div', { class: 'ic-name' }, w.name),
    el('div', { class: 'ic-sub' }, `${cat?.name ?? w.categoryId} · ${w.variantId.toUpperCase()}`),
    el('div', { class: 'chip', style: `border-color:${r.css};color:${r.css}` }, r.label),
    w.favorite ? el('div', { class: 'ic-equipped' }, '★') : null,
  );
}

// ---- in-game rename dialog (replaces window.prompt; supports IME/Japanese) ------------

function openRenameDialog(ctx: PanelCtx, store: ArmoryStore, w: WeaponInstance, onDone: () => void): void {
  const overlay = el('div', { class: 'arm-dialog-overlay' });
  const input = el('input', {
    class: 'arm-dialog-input ui-interactive',
    type: 'text',
    maxlength: '40',
    value: w.name,
    placeholder: '武器名',
  }) as HTMLInputElement;
  const close = (): void => { overlay.remove(); };
  const submit = (): void => {
    const name = input.value.trim();
    if (!name) { ctx.toast('名前を入力してください', 'warn'); return; }
    const r = store.rename(w.id, name);
    ctx.toast(r.ok ? '名前を変更しました' : `変更失敗: ${r.error}`, r.ok ? 'good' : 'warn');
    if (r.ok) { close(); onDone(); }
  };
  overlay.appendChild(el('div', { class: 'arm-dialog' },
    el('div', { class: 'section-label' }, 'RENAME WEAPON'),
    el('div', { class: 'dp-name' }, w.name),
    input,
    el('div', { class: 'ol-toggles' },
      el('button', { class: 'btn btn-primary btn-sm ui-interactive', type: 'button', onclick: () => { ctx.actions.audio.uiClick(); submit(); } }, 'OK'),
      el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button', onclick: () => { ctx.actions.audio.uiClick(); close(); } }, 'CANCEL'),
    ),
  ));
  overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) close(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
    if (e.key === 'Escape') close();
    e.stopPropagation();
  });
  document.body.appendChild(overlay);
  setTimeout(() => input.focus(), 0);
}

// ---- weapon comparison (side-by-side param table + dual 3D preview) --------------------

function compareTable(a: WeaponInstance, b: WeaponInstance): HTMLElement {
  const wrap = el('div', { class: 'arm-compare' });
  wrap.appendChild(el('div', { class: 'arm-compare-head' },
    el('span', {}, `A — ${a.name}`),
    el('span', {}, `B — ${b.name}`),
  ));
  for (const p of PARAM_IDS) {
    const av = a.params[p];
    const bv = b.params[p];
    const d = bv - av;
    const max = Math.max(av, bv, 1);
    wrap.appendChild(el('div', { class: 'arm-compare-row' },
      el('span', { class: 'dps-k' }, PARAM_INFO[p].label),
      el('div', { class: 'dps-bar' }, el('div', { class: 'dps-fill', style: `width:${(av / max) * 100}%` })),
      el('span', { class: 'dps-v' }, String(av)),
      el('div', { class: 'dps-bar' }, el('div', { class: 'dps-fill arm-compare-b', style: `width:${(bv / max) * 100}%` })),
      el('span', { class: 'dps-v' }, String(bv)),
      el('span', { class: `arm-compare-d${d > 0 ? ' up' : d < 0 ? ' down' : ''}` }, d === 0 ? '±0' : `${d > 0 ? '+' : ''}${d}`),
    ));
  }
  wrap.appendChild(el('div', { class: 'chip' },
    `TOTAL ${paramTotal(a.params)} vs ${paramTotal(b.params)} · DIFF ${paramTotal(b.params) - paramTotal(a.params) > 0 ? '+' : ''}${paramTotal(b.params) - paramTotal(a.params)}`,
  ));
  return wrap;
}

// ---- main render ---------------------------------------------------------------------

export function renderArmory(ctx: PanelCtx): HTMLElement {
  const store = ctx.actions.armory!;
  const screen = el('div', { class: 'screen screen-armory' });
  let tab: Tab = 'GARAGE';
  let focusWeaponId = store.state.equipped.assault || store.state.weapons[0]?.id || '';
  const body = el('div', { class: 'arm-body' });

  const paint = (): void => {
    clear(body);
    const tabs = el('div', { class: 'ars-tabs' });
    for (const t of TABS) {
      tabs.appendChild(el('button', {
        class: `ars-tab ui-interactive${tab === t ? ' active' : ''}`,
        type: 'button',
        onclick: () => { ctx.actions.audio.uiClick(); tab = t; paint(); },
      }, el('span', { class: 'ars-tab-k' }, T(ctx, TAB_I18N[t]))));
    }
    body.append(tabs);
    if (tab === 'GARAGE') body.appendChild(renderGarage(ctx, store, () => focusWeaponId, (id) => { focusWeaponId = id; paint(); }));
    else if (tab === 'FORGE') body.appendChild(renderForge(ctx, store, () => paint()));
    else if (tab === 'SHOP') body.appendChild(renderShop(ctx, store, () => paint()));
    else if (tab === 'CAPSULE') body.appendChild(renderCapsule(ctx, store, () => paint()));
    else if (tab === 'LAB') body.appendChild(renderLab(ctx, store));
    else body.appendChild(renderCharacter(ctx, store, () => paint()));
  };

  const header = el('div', { class: 'panel-head' },
    el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button', onclick: () => { ctx.actions.audio.uiBack(); ctx.go('title'); } }, '← BACK'),
    el('div', { class: 'panel-title' }, el('h2', {}, 'ARMORY'), el('span', {}, '武器工房 — 合成 / ショップ / スキン / カスタマイズ')),
    el('div', { class: 'panel-head-right' },
      el('span', { class: 'chip chip-cyan' }, `CREDITS ${ctx.actions.profile.data.credits}`),
      el('span', { class: 'chip' }, `CHIPS ×${store.state.tuningChips ?? 0}`),
    ),
  );

  paint();
  screen.append(header, body);
  return screen;
}

// ---- GARAGE (storage + equip + 3D preview + tune + skin) -----------------------------

function renderGarage(ctx: PanelCtx, store: ArmoryStore, getFocus: () => string, setFocus: (id: string) => void): HTMLElement {
  const wrap = el('div', { class: 'arm-grid' });
  const weapons = [...store.state.weapons].sort((a, b) => b.createdAt - a.createdAt);
  let slotFilter: SlotKind | 'all' | 'fav' = 'all';
  let sortMode: 'new' | 'rarity' | 'power' | 'recent' = 'new';
  let rarityFilter: RarityId | 'all' = 'all';
  let query = '';
  let compareId = '';
  let compareStage: PreviewStage | null = null;

  const listCol = el('div', { class: 'arm-col arm-list' });
  const detailCol = el('div', { class: 'arm-col arm-detail' });
  const previewCol = el('div', { class: 'arm-col arm-preview-col' });

  const filtered = (): WeaponInstance[] => {
    let ws = weapons;
    if (slotFilter === 'fav') ws = ws.filter((w) => w.favorite);
    else if (slotFilter !== 'all') ws = ws.filter((w) => w.slot === slotFilter);
    if (rarityFilter !== 'all') ws = ws.filter((w) => w.rarity === rarityFilter);
    const q = query.trim().toLowerCase();
    if (q) {
      ws = ws.filter((w) => {
        const cat = categoryById(w.categoryId);
        const variant = cat?.variants.find((v) => v.id === w.variantId);
        const base = WEAPONS[w.base];
        return [w.name, cat?.name, cat?.jp, variant?.name, variant?.jp, base?.name, base?.jp, w.variantId]
          .some((s) => s && String(s).toLowerCase().includes(q));
      });
    }
    if (sortMode === 'rarity') ws = [...ws].sort((a, b) => RARITY_ORDER.indexOf(b.rarity) - RARITY_ORDER.indexOf(a.rarity));
    else if (sortMode === 'power') ws = [...ws].sort((a, b) => paramTotal(b.params) - paramTotal(a.params));
    else if (sortMode === 'recent') {
      const prog = ctx.actions.progression;
      ws = [...ws].sort(
        (a, b) => (prog?.masteryOf(b.base).lastAt ?? 0) - (prog?.masteryOf(a.base).lastAt ?? 0),
      );
    }
    return ws;
  };

  const paintList = (): void => {
    clear(listCol);
    const filters = el('div', { class: 'arm-filters' },
      ...(['all', 'assault', 'tactical', 'fav'] as const).map((f) =>
        el('button', {
          class: `chip ui-interactive${slotFilter === f ? ' active' : ''}`,
          type: 'button',
          onclick: () => { slotFilter = f; paintList(); paintDetail(); },
        }, f === 'all' ? T(ctx, 'armory.filters.all') : f === 'fav' ? T(ctx, 'armory.filters.fav') : f.toUpperCase()),
      ),
      el('select', {
        class: 'arm-select ui-interactive',
        onchange: (e: Event) => { rarityFilter = (e.target as HTMLSelectElement).value as typeof rarityFilter; paintList(); },
      },
        el('option', { value: 'all' }, 'RARITY: ALL'),
        ...RARITY_ORDER.map((r) => el('option', { value: r }, RARITIES[r].label)),
      ),
      el('input', {
        class: 'arm-search ui-interactive',
        type: 'search',
        placeholder: '🔍 SEARCH',
        value: query,
        oninput: (e: Event) => { query = (e.target as HTMLInputElement).value; paintList(); },
      }),
      el('select', {
        class: 'arm-select ui-interactive',
        onchange: (e: Event) => { sortMode = (e.target as HTMLSelectElement).value as typeof sortMode; paintList(); },
      },
        el('option', { value: 'new' }, T(ctx, 'armory.sort.new')),
        el('option', { value: 'rarity' }, T(ctx, 'armory.sort.rarity')),
        el('option', { value: 'power' }, T(ctx, 'armory.sort.power')),
        el('option', { value: 'recent' }, T(ctx, 'armory.sort.recent')),
      ),
    );
    listCol.appendChild(filters);
    const ws = filtered();
    if (!ws.length) {
      listCol.appendChild(el('div', { class: 'ol-empty' }, T(ctx, 'armory.empty')));
      return;
    }
    for (const w of ws) {
      listCol.appendChild(weaponCard(w, getFocus() === w.id, () => { setFocus(w.id); paintList(); paintDetail(); }));
    }
  };

  const syncPreview = (): void => {
    const w = store.weapon(getFocus());
    if (w) stage.setWeapon(w.base, weaponGlowColor(w));
  };

  const paintDetail = (): void => {
    clear(detailCol);
    const id = getFocus();
    const w = store.weapon(id) ?? filtered()[0];
    if (!w) { detailCol.appendChild(el('div', { class: 'ol-empty' }, '武器を選択してください。')); return; }
    if (getFocus() !== w.id) setFocus(w.id);
    const cat = categoryById(w.categoryId);
    const r = RARITIES[w.rarity];
    const pal = APPEARANCE_PALETTES[w.appearance.palette];
    const skin = skinById(w.appearance.skin);

    detailCol.append(
      el('div', { class: 'section-label' }, `${w.slot === 'assault' ? 'SLOT 01 — ASSAULT' : 'SLOT 02 — TACTICAL'} · ${cat?.name ?? ''}`),
      el('div', { class: 'dp-name' }, w.name),
      el('div', { class: 'dp-role' }, `${r.label} · ${cat?.role ?? ''} · ${WEAPONS[w.base].name}`),
      el('div', { class: 'dp-jp' }, `${cat?.jp ?? ''} / ${w.appearance.skin ? `${skin?.name ?? w.appearance.skin}` : pal.name}`),
      el('p', { class: 'dp-desc' }, `${cat?.desc ?? ''} 派生: ${cat?.variants.find((v) => v.id === w.variantId)?.name ?? w.variantId}`),
    );

    // param bars + total
    detailCol.appendChild(weaponParams(w));
    detailCol.appendChild(el('div', { class: 'chip' }, `TOTAL ${paramTotal(w.params)} / ${PARAM_BUDGET[w.slot]}`));
    detailCol.appendChild(combatFxBox(ctx, w));

    // action row
    const equipped = store.state.equipped[w.slot] === w.id;
    const actions = el('div', { class: 'ol-toggles' });
    actions.append(
      el('button', {
        class: `btn ui-interactive btn-sm ${equipped ? 'btn-secondary' : 'btn-primary'}`,
        type: 'button',
        onclick: () => {
          const r2 = store.equip(equipped ? null : w.id, w.slot);
          ctx.toast(r2.ok ? (equipped ? '装備を解除しました' : `${w.name} を装備しました`) : `装備失敗: ${r2.error}`, r2.ok ? 'good' : 'warn');
          ctx.actions.onProfileChanged();
          paintDetail();
        },
      }, equipped ? T(ctx, 'armory.unequip') : T(ctx, 'armory.equip')),
      el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button', onclick: () => { store.toggleFavorite(w.id); ctx.actions.audio.uiClick(); paintList(); paintDetail(); } }, w.favorite ? T(ctx, 'armory.favorited') : T(ctx, 'armory.favorite')),
      el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button', onclick: () => { store.toggleLock(w.id); ctx.actions.audio.uiClick(); paintDetail(); } }, w.locked ? T(ctx, 'armory.locked') : T(ctx, 'armory.lock')),
      el('button', {
        class: 'btn btn-ghost btn-sm ui-interactive', type: 'button',
        onclick: () => {
          ctx.actions.audio.uiClick();
          openRenameDialog(ctx, store, w, () => { paintList(); paintDetail(); });
        },
      }, T(ctx, 'armory.rename')),
      el('button', {
        class: `btn btn-ghost btn-sm ui-interactive${compareId ? ' btn-secondary' : ''}`,
        type: 'button',
        onclick: () => {
          ctx.actions.audio.uiClick();
          if (compareId === w.id) compareId = '';
          else compareId = compareId ? w.id : (filtered().find((x) => x.id !== w.id)?.id ?? '');
          paintDetail();
          paintPreviewExtras();
        },
      }, compareId ? 'COMPARE ✕' : '⇄ COMPARE'),
    );
    detailCol.appendChild(actions);

    // skin row
    const skinRow = el('div', { class: 'ol-toggles' });
    skinRow.appendChild(el('span', { class: 'ol-mini-label' }, T(ctx, 'armory.skin')));
    const noneBtn = el('button', {
      class: `chip ui-interactive${!w.appearance.skin ? ' active' : ''}`, type: 'button',
      onclick: () => { store.applySkin(w.id, null); ctx.actions.audio.uiClick(); paintDetail(); },
    }, T(ctx, 'armory.forgeFinish'));
    skinRow.appendChild(noneBtn);
    for (const sid of store.state.capsule.ownedSkins) {
      const s = skinById(sid);
      if (!s) continue;
      skinRow.appendChild(el('button', {
        class: `chip ui-interactive${w.appearance.skin === sid ? ' active' : ''}`,
        type: 'button',
        style: `border-color:${hexCss(s.glow)};color:${hexCss(s.glow)}`,
        title: s.desc,
        onclick: () => { store.applySkin(w.id, sid); ctx.actions.audio.uiClick(); paintDetail(); },
      }, s.name));
    }
    detailCol.appendChild(skinRow);

    // forge palette (appearance recolor — cosmetic only)
    const palRow = el('div', { class: 'ol-toggles' });
    palRow.appendChild(el('span', { class: 'ol-mini-label' }, 'PALETTE'));
    APPEARANCE_PALETTES.forEach((pal, i) => {
      palRow.appendChild(el('button', {
        class: `chip ui-interactive${w.appearance.palette === i ? ' active' : ''}`,
        type: 'button',
        style: `border-color:${hexCss(pal.glow)};color:${hexCss(pal.glow)}`,
        title: pal.name,
        onclick: () => {
          const r2 = store.applyPalette(w.id, i);
          ctx.toast(r2.ok ? `パレット: ${pal.name}` : `失敗: ${r2.error}`, r2.ok ? 'good' : 'warn');
          ctx.actions.audio.uiClick();
          paintDetail();
        },
      }, pal.name));
    });
    detailCol.appendChild(palRow);

    // tuning
    const tuneBox = el('div', { class: 'arm-tune' });
    tuneBox.appendChild(el('div', { class: 'section-label' }, `${T(ctx, 'armory.tuning')} · CHIPS ×${store.state.tuningChips}`));
    const paramSel = el('select', { class: 'arm-select ui-interactive' }) as HTMLSelectElement;
    for (const p of PARAM_IDS) paramSel.appendChild(el('option', { value: p }, PARAM_INFO[p].label));
    const deltaSel = el('select', { class: 'arm-select ui-interactive' }) as HTMLSelectElement;
    for (const d of [-15, -10, -5, 5, 10, 15]) deltaSel.appendChild(el('option', { value: String(d) }, `${d > 0 ? '+' : ''}${d}`));
    const preview = el('div', { class: 'arm-tune-preview' });
    const refreshPreview = (): void => {
      clear(preview);
      const p = paramSel.value as ParamId;
      const d = Number(deltaSel.value);
      const changes = store.tunePreview(w, p, d);
      for (const c of changes) {
        preview.appendChild(el('span', { class: 'chip' }, `${PARAM_INFO[c.param].label} ${c.delta > 0 ? '+' : ''}${c.delta}`));
      }
      preview.appendChild(el('span', { class: 'chip' }, `COST ${tuningCost(d)} CHIP${tuningCost(d) > 1 ? 'S' : ''}`));
    };
    paramSel.onchange = refreshPreview;
    deltaSel.onchange = refreshPreview;
    refreshPreview();
    tuneBox.append(el('div', { class: 'ol-row' }, paramSel, deltaSel,
      el('button', {
        class: 'btn btn-secondary btn-sm ui-interactive', type: 'button',
        onclick: () => {
          const r2 = store.tune(w.id, paramSel.value as ParamId, Number(deltaSel.value));
          ctx.toast(r2.ok ? 'チューニングを適用しました' : `失敗: ${r2.error}`, r2.ok ? 'good' : 'warn');
          paintDetail();
        },
      }, T(ctx, 'armory.apply')),
      el('button', {
        class: 'btn btn-ghost btn-sm ui-interactive', type: 'button',
        onclick: () => {
          const r2 = store.untune(w.id);
          ctx.toast(r2.ok ? '直前の調整を取り消しました' : `失敗: ${r2.error}`, r2.ok ? 'good' : 'warn');
          paintDetail();
        },
      }, T(ctx, 'armory.undo')),
    ), preview);
    detailCol.appendChild(tuneBox);

    // salvage
    const yields = salvageYield(w);
    const salvageBtn = el('button', {
      class: 'btn btn-danger btn-sm ui-interactive', type: 'button',
      onclick: () => {
        if (w.favorite || w.locked || equipped) { ctx.toast('お気に入り/ロック/装備中の武器は分解できません', 'warn'); return; }
        const r2 = store.salvage(w.id);
        ctx.toast(r2.ok ? `分解しました: ${r2.message}` : `失敗: ${r2.error}`, r2.ok ? 'good' : 'warn');
        if (r2.ok) { setFocus(''); paintList(); paintDetail(); }
      },
    }, T(ctx, 'armory.salvage'));
    detailCol.appendChild(el('div', { class: 'arm-salvage' },
      el('span', {}, '分解で得られる素材: '),
      ...yields.map((y) => el('span', { class: 'chip' }, `${MATERIALS[y.kind].label}×${y.count}`)),
      salvageBtn,
    ));

    // weapon comparison (B picker + side-by-side params)
    if (compareId) {
      const cmp = store.weapon(compareId);
      if (cmp && cmp.id !== w.id) {
        detailCol.appendChild(el('div', { class: 'section-label' }, 'WEAPON COMPARISON — B'));
        const pick = el('select', { class: 'arm-select ui-interactive arm-select-wide' }) as HTMLSelectElement;
        for (const x of filtered()) {
          if (x.id === w.id) continue;
          pick.appendChild(el('option', { value: x.id, selected: x.id === compareId ? '' : undefined }, `${x.name} [${RARITIES[x.rarity].label}]`));
        }
        pick.onchange = () => { compareId = pick.value; paintDetail(); paintPreviewExtras(); };
        detailCol.appendChild(pick);
        detailCol.appendChild(compareTable(w, cmp));
      } else {
        compareId = '';
      }
    }
    syncPreview();
    paintPreviewExtras();
  };

  // 3D preview column (+ optional second stage for weapon comparison)
  const stage = getStage();
  const previewHost = el('div', { class: 'arm-preview' });
  const compareMount = el('div', { class: 'arm-preview' });
  const compareWrap = el('div', { class: 'arm-preview-extra', style: 'display:none' },
    el('div', { class: 'section-label' }, 'B — COMPARE PREVIEW'),
    compareMount,
  );
  previewCol.append(
    el('div', { class: 'section-label' }, T(ctx, 'armory.preview')),
    el('button', {
      class: 'btn btn-ghost btn-sm ui-interactive', type: 'button',
      onclick: () => { ctx.actions.audio.uiClick(); stage.demo(); },
    }, T(ctx, 'armory.demoFire')),
    previewHost,
    compareWrap,
  );
  stage.mount(previewHost);

  const paintPreviewExtras = (): void => {
    const w = store.weapon(getFocus());
    const cmp = compareId && w && compareId !== w.id ? store.weapon(compareId) : null;
    compareWrap.style.display = cmp ? '' : 'none';
    if (cmp) {
      compareStage ??= new PreviewStage();
      compareStage.mount(compareMount);
      compareStage.setWeapon(cmp.base, weaponGlowColor(cmp));
    }
  };

  wrap.append(listCol, previewCol, detailCol);
  paintList();
  paintDetail();
  syncPreview();
  return wrap;
}

// ---- FORGE -------------------------------------------------------------------------------

function renderForge(ctx: PanelCtx, store: ArmoryStore, _repaint: () => void): HTMLElement {
  const wrap = el('div', { class: 'arm-forge' });
  let slot: SlotKind = 'assault';
  let catId = categoriesOf('assault')[0].id;
  let variantId = categoryById(catId)!.variants[0].id;
  let mode: ForgeMode = 'standard';
  let gem: GemKind | '' = '';
  // mats[kind] = { rarity, count }
  const mats: Record<MatKind, { rarity: RarityId; count: number }> = Object.fromEntries(
    MAT_KINDS.map((k) => [k, { rarity: 'common' as RarityId, count: 0 }]),
  ) as Record<MatKind, { rarity: RarityId; count: number }>;

  const left = el('div', { class: 'arm-col' });
  const right = el('div', { class: 'arm-col' });
  // Forge idle cinematic as ambient background (muted loop, non-blocking).
  const bgHost = el('div', { style: 'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0;' });
  wrap.appendChild(bgHost);
  wrap.style.position = 'relative';
  cinematics.attachBackground(bgHost, 'forge-idle');

  const input = (): ForgeInput => ({
    categoryId: catId,
    variantId,
    mode,
    mats: Object.fromEntries(MAT_KINDS.filter((k) => mats[k].count > 0).map((k) => [k, mats[k].count])) as Partial<Record<MatKind, number>>,
    matRarities: Object.fromEntries(MAT_KINDS.filter((k) => mats[k].count > 0).map((k) => [k, mats[k].rarity])) as Partial<Record<MatKind, RarityId>>,
    gem: gem || null,
  });

  const paint = (): void => {
    clear(left); clear(right);
    const cat = categoryById(catId)!;
    // slot + category selects
    left.appendChild(el('div', { class: 'section-label' }, '01 — SLOT & CATEGORY'));
    const slotRow = el('div', { class: 'ol-toggles' });
    for (const s of ['assault', 'tactical'] as SlotKind[]) {
      slotRow.appendChild(el('button', {
        class: `chip ui-interactive${slot === s ? ' active' : ''}`, type: 'button',
        onclick: () => {
          slot = s;
          const first = categoriesOf(s)[0];
          catId = first.id; variantId = first.variants[0].id;
          ctx.actions.audio.uiClick(); paint();
        },
      }, s === 'assault' ? 'SLOT 01 · ASSAULT' : 'SLOT 02 · TACTICAL'));
    }
    left.appendChild(slotRow);
    const catSel = el('select', { class: 'arm-select ui-interactive arm-select-wide' }) as HTMLSelectElement;
    for (const c of categoriesOf(slot)) catSel.appendChild(el('option', { value: c.id, selected: c.id === catId ? '' : undefined }, `${String(c.index).padStart(2, '0')} ${c.name}`));
    catSel.onchange = () => {
      catId = catSel.value;
      const c = categoryById(catId)!;
      variantId = c.variants[0].id;
      ctx.actions.audio.uiClick(); paint();
    };
    left.appendChild(catSel);
    left.appendChild(el('p', { class: 'ol-desc' }, `${cat.jp} — ${cat.desc}（${WEAPONS[cat.base].name}）`));

    // variant select
    left.appendChild(el('div', { class: 'section-label' }, '02 — DERIVED TYPE'));
    const varRow = el('div', { class: 'ol-chip-grid' });
    for (const v of cat.variants) {
      varRow.appendChild(el('button', {
        class: `ol-opt ui-interactive${variantId === v.id ? ' active' : ''}`, type: 'button',
        onclick: () => { variantId = v.id; ctx.actions.audio.uiClick(); paint(); },
      }, el('b', {}, v.name), el('span', {}, ` ${v.jp}`)));
    }
    left.appendChild(varRow);

    // mode
    left.appendChild(el('div', { class: 'section-label' }, T(ctx, 'armory.forge.mode')));
    const modeRow = el('div', { class: 'ol-toggles' });
    for (const m of ['standard', 'advanced'] as ForgeMode[]) {
      modeRow.appendChild(el('button', {
        class: `chip ui-interactive${mode === m ? 'active' : ''}`, type: 'button',
        onclick: () => { mode = m; if (m === 'standard') gem = ''; ctx.actions.audio.uiClick(); paint(); },
      }, m === 'standard' ? `STANDARD · ${forgeCost('standard')} MATS` : `ADVANCED · ${forgeCost('advanced')} MATS + GEM`));
    }
    left.appendChild(modeRow);

    // materials
    left.appendChild(el('div', { class: 'section-label' }, '04 — MATERIALS'));
    const need = forgeCost(mode);
    let used = 0;
    for (const k of MAT_KINDS) used += mats[k].count;
    for (const k of MAT_KINDS) {
      const row = el('div', { class: 'arm-mat-row' });
      const info = MATERIALS[k];
      row.appendChild(el('div', { class: 'arm-mat-info' },
        el('b', {}, info.label),
        el('span', {}, `所持: ${store.matCount(k, mats[k].rarity)} (${RARITIES[mats[k].rarity].label})`),
      ));
      const rarSel = el('select', { class: 'arm-select ui-interactive' }) as HTMLSelectElement;
      for (const r of ['common', 'uncommon', 'rare', 'epic'] as RarityId[]) {
        rarSel.appendChild(el('option', { value: r, selected: r === mats[k].rarity ? '' : undefined }, RARITIES[r].label));
      }
      rarSel.onchange = () => { mats[k].rarity = rarSel.value as RarityId; ctx.actions.audio.uiClick(); paint(); };
      const cnt = mats[k].count;
      row.appendChild(el('div', { class: 'ol-row' },
        el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button', onclick: () => { if (cnt > 0) { mats[k].count--; ctx.actions.audio.uiClick(); paint(); } } }, '−'),
        el('span', { class: 'chip' }, `×${cnt}`),
        el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button', onclick: () => { mats[k].count = Math.min(8, cnt + 1); ctx.actions.audio.uiClick(); paint(); } }, '+'),
        rarSel,
      ));
      left.appendChild(row);
    }
    left.appendChild(el('div', { class: 'chip' }, `素材 ${used} / ${need}`));

    // gem (advanced only)
    if (mode === 'advanced') {
      left.appendChild(el('div', { class: 'section-label' }, '05 — FLUX GEM (OPTIONAL)'));
      const gemRow = el('div', { class: 'ol-chip-grid' });
      gemRow.appendChild(el('button', {
        class: `ol-opt ui-interactive${gem === '' ? ' active' : ''}`, type: 'button',
        onclick: () => { gem = ''; ctx.actions.audio.uiClick(); paint(); },
      }, 'NO GEM'));
      for (const g of GEM_ORDER) {
        gemRow.appendChild(el('button', {
          class: `ol-opt ui-interactive${gem === g ? ' active' : ''}`, type: 'button',
          disabled: store.gemCount(g) < 1,
          onclick: () => { gem = g; ctx.actions.audio.uiClick(); paint(); },
        }, `${GEMS[g].label} ×${store.gemCount(g)}`));
      }
      left.appendChild(gemRow);
    }

    // prediction (right)
    right.appendChild(el('div', { class: 'section-label' }, T(ctx, 'armory.forge.prediction')));
    const pred = el('div', { class: 'arm-prediction' });
    for (const line of forgePrediction(input())) pred.appendChild(el('div', { class: 'arm-pred-line' }, line));
    right.appendChild(pred);

    const forgeBtn = el('button', {
      class: 'btn btn-primary btn-wide ui-interactive', type: 'button',
      disabled: used !== need,
      onclick: async () => {
        // 1) Determine the result FIRST (materials consumed exactly once).
        const r = store.forge(input());
        if (!r.ok) { ctx.toast(`FORGE 失敗: ${r.error}`, 'warn'); return; }
        ctx.actions.audio.uiClick();
        forgeBtn.disabled = true;
        const w = r.weapon!;
        // 2) Cinematic sequence (skippable; result is already committed).
        await cinematics.playSequence(['forge-absorb', 'forge-scan', 'forge-complete'], { speed: 1.5 });
        // 3) Reveal the REAL generated weapon.
        const rr = RARITIES[w.rarity];
        // Result card.
        clear(right);
        right.appendChild(el('div', { class: 'section-label' }, T(ctx, 'armory.forge.complete')));
        right.appendChild(el('div', { class: 'dp-name', style: `color:${rr.css}` }, w.name));
        right.appendChild(el('div', { class: 'chip', style: `border-color:${rr.css};color:${rr.css}` }, `${rr.label} RARITY`));
        right.appendChild(weaponParams(w));
        right.appendChild(el('div', { class: 'ol-toggles' },
          el('button', { class: 'btn btn-primary btn-sm ui-interactive', type: 'button', onclick: () => { ctx.go('armory'); } }, T(ctx, 'armory.forge.view')),
          el('button', { class: 'btn btn-ghost btn-sm ui-interactive', type: 'button', onclick: () => { ctx.actions.audio.uiClick(); paint(); } }, T(ctx, 'armory.forge.again')),
        ));
        ctx.toast(`${w.name} を製造しました [${rr.label}]`, 'good');
        ctx.actions.onProfileChanged();
      },
    }, used === need ? T(ctx, 'armory.forge.start') : `${T(ctx, 'armory.forge.materials')} ${used}/${need}`);
    right.appendChild(forgeBtn);

    // forge log
    right.appendChild(el('div', { class: 'section-label' }, T(ctx, 'armory.forge.recent')));
    const log = el('div', { class: 'arm-log' });
    for (const f of store.state.forgeLog.slice(0, 8)) {
      const rr = RARITIES[f.rarity];
      log.appendChild(el('div', { class: 'arm-log-row' },
        el('span', { style: `color:${rr.css}` }, rr.label),
        el('span', {}, f.weaponName),
        el('span', { class: 'chip' }, f.mode === 'advanced' ? 'ADV' : 'STD'),
      ));
    }
    if (!store.state.forgeLog.length) log.appendChild(el('div', { class: 'ol-empty' }, 'まだ製造履歴がありません。'));
    right.appendChild(log);
  };

  paint();
  wrap.append(left, right);
  return wrap;
}

// ---- SHOP ---------------------------------------------------------------------------------

function renderShop(ctx: PanelCtx, store: ArmoryStore, repaint: () => void): HTMLElement {
  const wrap = el('div', { class: 'arm-shop' });
  let section: 'all' | 'weapon' | 'preset' | 'material' | 'gem' | 'tuning' | 'skin' = 'all';
  const list = el('div', { class: 'arm-shop-list' });

  const paint = (): void => {
    clear(list);
    const secs = el('div', { class: 'ol-toggles' });
    for (const s of ['all', 'weapon', 'preset', 'material', 'gem', 'tuning', 'skin'] as const) {
      secs.appendChild(el('button', {
        class: `chip ui-interactive${section === s ? ' active' : ''}`, type: 'button',
        onclick: () => { section = s; ctx.actions.audio.uiClick(); paint(); },
      }, s.toUpperCase()));
    }
    list.appendChild(secs);
    const credits = ctx.actions.profile.data.credits;
    list.appendChild(el('div', { class: 'chip chip-cyan' }, `BALANCE ${credits} CR`));

    const grid = el('div', { class: 'arm-shop-grid' });
    for (const item of store.catalog()) {
      if (section !== 'all' && item.kind !== section) continue;
      const afford = credits >= item.price;
      const owned = item.kind === 'skin' && store.state.capsule.ownedSkins.includes(item.refId);
      const card = el('div', { class: 'arm-shop-item', style: item.rarity ? `border-color:${RARITIES[item.rarity].css}` : '' },
        el('div', { class: 'arm-shop-head' },
          el('b', {}, item.label),
          item.rarity ? el('span', { class: 'chip', style: `color:${RARITIES[item.rarity].css};border-color:${RARITIES[item.rarity].css}` }, RARITIES[item.rarity].label) : null,
        ),
        el('div', { class: 'arm-shop-jp' }, item.jp),
        el('p', { class: 'arm-shop-desc' }, item.desc),
        el('button', {
          class: `btn ui-interactive btn-sm ${afford && !owned ? 'btn-primary' : 'btn-ghost'}`,
          type: 'button',
          disabled: !afford || owned,
          onclick: () => {
            const r = store.buy(item.id);
            ctx.toast(r.ok ? `購入しました: ${item.label}` : `購入失敗: ${r.error}`, r.ok ? 'good' : 'warn');
            ctx.actions.onProfileChanged();
            repaint();
          },
        }, owned ? 'OWNED' : afford ? `BUY — ${item.price} CR` : `NEED ${item.price - credits} CR`),
      );
      grid.appendChild(card);
    }
    list.appendChild(grid);
  };

  paint();
  wrap.appendChild(list);
  return wrap;
}

// ---- CAPSULE --------------------------------------------------------------------------------

function renderCapsule(ctx: PanelCtx, store: ArmoryStore, repaint: () => void): HTMLElement {
  const wrap = el('div', { class: 'arm-capsule' });
  const cap = store.capsuleState();
  const ev = CAPSULE_EVENT;

  wrap.appendChild(el('div', { class: 'section-label' }, 'LIMITED SKIN CAPSULE'));
  wrap.appendChild(el('div', { class: 'dp-name' }, `${ev.name} — ${ev.jp}`));
  wrap.appendChild(el('p', { class: 'dp-desc' }, `${ev.desc} 開催: ${ev.period}`));
  wrap.appendChild(el('div', { class: 'chip chip-cyan' }, `TICKETS ×${cap.tickets} — チケットは試合報酬で獲得`));

  // odds (explicit per spec)
  const totalW = ev.pool.reduce((s, p) => s + p.weight, 0) + ARSENAL_CAPSULE_POOL.reduce((s, p) => s + p.weight, 0);
  const odds = el('div', { class: 'arm-odds' });
  odds.appendChild(el('div', { class: 'section-label' }, 'EXACT ODDS'));
  for (const p of [...ev.pool, ...ARSENAL_CAPSULE_POOL].sort((a, b) => a.weight - b.weight)) {
    const s = skinById(p.skinId) ?? arsenalSkinById(p.skinId);
    odds.appendChild(el('div', { class: 'arm-odds-row' },
      el('span', { style: `color:${hexCss(s && 'glow' in s ? s.glow : (arsenalSkinById(p.skinId)?.color ?? 0xffffff))}` }, s?.name ?? p.skinId),
      el('span', { class: 'chip' }, `${((p.weight / totalW) * 100).toFixed(1)}%`),
      cap.ownedSkins.includes(p.skinId) ? el('span', { class: 'chip chip-good' }, 'OWNED') : null,
    ));
  }
  odds.appendChild(el('div', { class: 'arm-pred-line' }, `※ ${ev.pity}回ごとに未所持レアの確定枠。重複は ${ev.dupCredits} CR に変換。`));
  wrap.appendChild(odds);

  const openRow = el('div', { class: 'ol-toggles' });
  for (const n of [1, 5]) {
    openRow.appendChild(el('button', {
      class: 'btn btn-primary ui-interactive', type: 'button',
      disabled: cap.tickets < n,
      onclick: () => {
        const r = store.openCapsule(n);
        if (!r.ok) { ctx.toast(`開封失敗: ${r.error}`, 'warn'); return; }
        ctx.actions.audio.uiClick();
        for (const d of r.drops) {
          ctx.toast(`${d.dup ? '[DUP → CR]' : '[NEW]'} ${d.name}`, d.dup ? 'info' : 'good');
        }
        ctx.actions.onProfileChanged();
        repaint();
      },
    }, `OPEN ×${n}${n === 5 ? ' (ALL)' : ''}`));
  }
  wrap.appendChild(openRow);

  // owned skins
  wrap.appendChild(el('div', { class: 'section-label' }, `OWNED SKINS (${cap.ownedSkins.length})`));
  const owned = el('div', { class: 'ol-chip-grid' });
  if (!cap.ownedSkins.length) owned.appendChild(el('div', { class: 'ol-empty' }, 'まだスキンを所持していません。'));
  for (const sid of cap.ownedSkins) {
    const s = skinById(sid);
    const as = s ? null : arsenalSkinById(sid);
    if (!s && !as) continue;
    const glow = s?.glow ?? as!.color;
    owned.appendChild(el('span', { class: 'chip', style: `border-color:${hexCss(glow)};color:${hexCss(glow)}` }, s?.name ?? as!.name));
  }
  wrap.appendChild(owned);

  // history
  wrap.appendChild(el('div', { class: 'section-label' }, 'OPEN HISTORY'));
  const hist = el('div', { class: 'arm-log' });
  for (const h of cap.history.slice(0, 10)) {
    const s = skinById(h.skinId) ?? arsenalSkinById(h.skinId);
    hist.appendChild(el('div', { class: 'arm-log-row' },
      el('span', { style: `color:${hexCss(s && 'glow' in s ? s.glow : (arsenalSkinById(h.skinId)?.color ?? 0xffffff))}` }, s?.name ?? h.skinId),
      el('span', { class: 'chip' }, h.dup ? 'DUPLICATE' : 'NEW'),
      el('span', { class: 'chip' }, new Date(h.at).toLocaleDateString()),
    ));
  }
  if (!cap.history.length) hist.appendChild(el('div', { class: 'ol-empty' }, '—'));
  wrap.appendChild(hist);
  return wrap;
}

// ---- CHARACTER ---------------------------------------------------------------------------------

function renderCharacter(ctx: PanelCtx, store: ArmoryStore, repaint: () => void): HTMLElement {
  const wrap = el('div', { class: 'arm-char' });
  const p = ctx.actions.profile.data;
  const ch = store.state.character;

  wrap.appendChild(el('div', { class: 'section-label' }, T(ctx, 'armory.char.title')));
  wrap.appendChild(el('p', { class: 'ol-desc' }, '外見のカスタマイズです。戦闘性能には一切影響しません。'));

  // chassis colors (existing profile fields — real effect in-game)
  const colorRow = el('div', { class: 'swatch-row' });
  for (const c of [
    { name: 'CYAN', primary: 0x2fe6ff, secondary: 0x0a6d80 },
    { name: 'AMBER', primary: 0xffa42e, secondary: 0x8a5310 },
    { name: 'VIOLET', primary: 0x9b5cff, secondary: 0x3c1a7a },
    { name: 'ROSE', primary: 0xff4d8d, secondary: 0x7a1436 },
    { name: 'LIME', primary: 0x4dffa8, secondary: 0x0b6b43 },
    { name: 'ICE', primary: 0xd8f6ff, secondary: 0x4f7f96 },
  ]) {
    const active = p.primaryColor === c.primary;
    colorRow.appendChild(el('button', {
      class: `swatch ui-interactive${active ? ' active' : ''}`, type: 'button', title: c.name,
      style: `--c1:${hexCss(c.primary)};--c2:${hexCss(c.secondary)}`,
      onclick: () => {
        ctx.actions.profile.data.primaryColor = c.primary;
        ctx.actions.profile.data.secondaryColor = c.secondary;
        ctx.actions.profile.save();
        ctx.actions.onProfileChanged();
        ctx.actions.audio.uiClick();
        repaint();
      },
    }, el('span', { class: 'swatch-chip' }), el('span', { class: 'swatch-name' }, c.name)));
  }
  wrap.appendChild(el('div', { class: 'col-sub' }, T(ctx, 'armory.char.chassis')));
  wrap.appendChild(colorRow);

  // armory character options (applied to the in-game PlayerModel)
  const opts: [keyof typeof ch, string][] = [
    ['helmet', 'armory.char.helmet'], ['visor', 'armory.char.visor'],
    ['suitAccent', 'armory.char.suitAccent'], ['backUnit', 'armory.char.backUnit'],
  ];
  for (const [key, labelKey] of opts) {
    const row = el('div', { class: 'ol-toggles' });
    row.appendChild(el('span', { class: 'ol-mini-label' }, T(ctx, labelKey)));
    const max = key === 'backUnit' ? 3 : 5;
    for (let i = 0; i <= max; i++) {
      row.appendChild(el('button', {
        class: `chip ui-interactive${ch[key] === i ? ' active' : ''}`, type: 'button',
        onclick: () => { store.setCharacter({ [key]: i }); ctx.actions.audio.uiClick(); repaint(); },
      }, i === 0 ? T(ctx, 'armory.char.default') : `V${i}`));
    }
    wrap.appendChild(row);
  }
  return wrap;
}

// ---- BUILD LAB ---------------------------------------------------------------------------------

const LAB_TESTS: { id: LabTestId; name: string; jp: string; desc: string }[] = [
  { id: 'free', name: 'FREE TEST', jp: '自由試射', desc: '所有武器を自由に試射。サンドボックスのスポーンキー(B/N/M/X/C)も使用可。' },
  { id: 'damage', name: 'DAMAGE TEST', jp: 'ダメージ計測', desc: 'ターゲットへの命中・ダメージ・撃破数をリアルタイム計測。' },
  { id: 'trajectory', name: 'TRAJECTORY TEST', jp: '弾道確認', desc: '弾速・軌道・拡散・反射を実射で確認。武器性能表も表示。' },
  { id: 'magnet', name: 'MAGNET TEST', jp: '磁力実験', desc: '軽量/中量/重量オブジェクトをATTRACT・REPEL・ROTATEで操作。' },
  { id: 'tuning', name: 'TUNING TEST', jp: '調整テスト', desc: 'チューニング前後のパラメータ差を確認しながら試射。' },
  { id: 'compare', name: 'COMPARE TEST', jp: '比較テスト', desc: '2つの武器をスロット1/2に装備し同条件で比較。' },
];

function renderLab(ctx: PanelCtx, store: ArmoryStore): HTMLElement {
  const wrap = el('div', { class: 'arm-lab' });
  const loadout = ctx.actions.profile.loadout;
  const owned = [...store.state.weapons].sort((a, b) => b.createdAt - a.createdAt);
  let weaponId = store.state.equipped.assault ?? owned[0]?.id ?? '';
  let test: LabTestId = 'damage';
  let mapId: MapId = 'skyline';
  let compareId = '';
  let tuneParam: ParamId = 'power';
  let tuneDelta = 5;

  const left = el('div', { class: 'arm-col arm-lab-left' });
  const right = el('div', { class: 'arm-col arm-lab-right' });

  const paint = (): void => {
    clear(left); clear(right);
    const w = store.weapon(weaponId) ?? owned[0];
    if (!w) {
      left.appendChild(el('div', { class: 'ol-empty' }, '所有武器がありません。FORGE で製造してください。'));
      return;
    }
    if (store.weapon(weaponId)?.id !== w.id) weaponId = w.id;

    // ---- left: weapon picker ----
    left.appendChild(el('div', { class: 'section-label' }, '01 — TEST WEAPON'));
    left.appendChild(el('p', { class: 'ol-desc' }, '試射する所有武器を選択。性能パラメータがそのまま戦闘に反映されます。'));
    const wlist = el('div', { class: 'arm-lab-weapons' });
    for (const x of owned) {
      wlist.appendChild(weaponCard(x, x.id === w.id, () => { weaponId = x.id; ctx.actions.audio.uiClick(); paint(); }));
    }
    if (!owned.length) wlist.appendChild(el('div', { class: 'ol-empty' }, '—'));
    left.appendChild(wlist);
    left.appendChild(el('div', { class: 'section-label' }, 'WEAPON DATA'));
    left.appendChild(weaponParams(w));
    left.appendChild(combatFxBox(ctx, w));

    // ---- right: test config ----
    right.appendChild(el('div', { class: 'section-label' }, '02 — TEST TYPE'));
    const grid = el('div', { class: 'arm-lab-tests' });
    for (const t of LAB_TESTS) {
      grid.appendChild(el('button', {
        class: `arm-lab-test ui-interactive${test === t.id ? ' active' : ''}`, type: 'button',
        onclick: () => { test = t.id; ctx.actions.audio.uiClick(); paint(); },
      },
        el('b', {}, t.name),
        el('span', { class: 'arm-lab-test-jp' }, t.jp),
        el('span', { class: 'arm-lab-test-desc' }, t.desc),
      ));
    }
    right.appendChild(grid);

    right.appendChild(el('div', { class: 'section-label' }, '03 — ARENA'));
    const mapSel = el('select', { class: 'arm-select ui-interactive arm-select-wide' }) as HTMLSelectElement;
    for (const mid of MAP_ORDER) {
      const m = MAPS[mid];
      mapSel.appendChild(el('option', { value: mid, selected: mid === mapId ? '' : undefined }, `${m.name} — ${m.jp}`));
    }
    mapSel.onchange = () => { mapId = mapSel.value as MapId; ctx.actions.audio.uiClick(); };
    right.appendChild(mapSel);

    if (test === 'compare') {
      right.appendChild(el('div', { class: 'section-label' }, '04 — COMPARE WEAPON B (SLOT 2)'));
      const sel = el('select', { class: 'arm-select ui-interactive arm-select-wide' }) as HTMLSelectElement;
      sel.appendChild(el('option', { value: '' }, '(PROFILE SECONDARY)'));
      for (const x of owned) {
        if (x.id === w.id || x.base === w.base) continue;
        sel.appendChild(el('option', { value: x.id, selected: x.id === compareId ? '' : undefined }, `${x.name} [${RARITIES[x.rarity].label}]`));
      }
      sel.onchange = () => { compareId = sel.value; ctx.actions.audio.uiClick(); };
      right.appendChild(sel);
      right.appendChild(el('p', { class: 'ol-desc' }, '試験場では 1 / 2 キー(またはタッチのスロットボタン)で武器を切替えられます。'));
    }

    if (test === 'tuning') {
      right.appendChild(el('div', { class: 'section-label' }, '04 — TUNING PREVIEW'));
      const row = el('div', { class: 'ol-row' });
      const pSel = el('select', { class: 'arm-select ui-interactive' }) as HTMLSelectElement;
      for (const p of PARAM_IDS) pSel.appendChild(el('option', { value: p, selected: p === tuneParam ? '' : undefined }, PARAM_INFO[p].label));
      pSel.onchange = () => { tuneParam = pSel.value as ParamId; paintTuningPreview(); };
      const dSel = el('select', { class: 'arm-select ui-interactive' }) as HTMLSelectElement;
      for (const d of [-15, -10, -5, 5, 10, 15]) dSel.appendChild(el('option', { value: String(d), selected: d === tuneDelta ? '' : undefined }, `${d > 0 ? '+' : ''}${d}`));
      dSel.onchange = () => { tuneDelta = Number(dSel.value); paintTuningPreview(); };
      row.append(pSel, dSel);
      right.appendChild(row);
      const prev = el('div', { class: 'arm-tune-preview' });
      const paintTuningPreview = (): void => {
        clear(prev);
        const changes = store.tunePreview(w, tuneParam, tuneDelta);
        for (const c of changes) {
          prev.appendChild(el('span', { class: 'chip' }, `${PARAM_INFO[c.param].label} ${c.delta > 0 ? '+' : ''}${c.delta}`));
        }
        prev.appendChild(el('span', { class: 'chip' }, `COST ${tuningCost(tuneDelta)} CHIP${tuningCost(tuneDelta) > 1 ? 'S' : ''}`));
      };
      paintTuningPreview();
      right.appendChild(prev);
      right.appendChild(el('p', { class: 'ol-desc' }, '※ プレビューは未適用のシミュレーションです。実際に調整するには GARAGE の TUNING を使用してください。'));
    }

    // ---- launch ----
    right.appendChild(el('div', { class: 'section-label' }, 'LAUNCH'));
    right.appendChild(el('p', { class: 'ol-desc' }, `${w.name} — ${WEAPONS[w.base].name} / ${RARITIES[w.rarity].label} / TOTAL ${paramTotal(w.params)}`));
    const enterBtn = el('button', {
      class: 'btn btn-primary btn-wide ui-interactive', type: 'button',
      onclick: () => {
        const cur = store.weapon(weaponId) ?? owned[0];
        if (!cur) { ctx.toast('試射する武器がありません', 'warn'); return; }
        const p = ctx.actions.profile.data;
        const l = ctx.actions.profile.loadout;
        const mods: Partial<Record<WeaponId, WeaponCombatMods>> = { [cur.base]: combatModsFromParams(cur.params) };
        const acc: Partial<Record<WeaponId, number>> = { [cur.base]: weaponGlowColor(cur) };
        let secondary: WeaponId = l.secondary;
        let cmpLabel: string | undefined;
        if (test === 'compare') {
          const cmp = compareId ? store.weapon(compareId) : null;
          if (cmp && cmp.id !== cur.id && cmp.base !== cur.base) {
            mods[cmp.base] = combatModsFromParams(cmp.params);
            acc[cmp.base] = weaponGlowColor(cmp);
            secondary = cmp.base;
            cmpLabel = cmp.name;
          }
        }
        const cfg: MatchConfig = {
          mode: 'sandbox',
          map: mapId,
          weapon: cur.base,
          secondary,
          ability: l.ability,
          difficulty: 'normal',
          name: (p.name || 'OPERATOR').slice(0, 14).toUpperCase(),
          aimAssist: ctx.actions.settings.data.aimAssist,
          primaryColor: p.primaryColor,
          secondaryColor: p.secondaryColor,
          weaponMods: mods,
          weaponAccents: acc,
          lab: { test, weaponLabel: cur.name, compareLabel: cmpLabel },
        };
        ctx.actions.audio.uiClick();
        ctx.actions.onStartMatch(cfg);
      },
    }, 'ENTER BUILD LAB');
    right.appendChild(enterBtn);
    right.appendChild(el('p', { class: 'ol-desc' }, '試験場のデータは戦績・武器に一切影響しません。ESC または EXIT LAB で ARMORY に戻ります。'));
  };

  paint();
  wrap.append(left, right);
  return wrap;
}
