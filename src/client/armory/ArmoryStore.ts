// ---------------------------------------------------------------------------
// MAGNET BREAK — ArmoryStore
//
// Business logic for the armory meta layer: materials, gems, forged/purchased
// weapon instances, capsules, skins, tuning and salvage. Every mutating op is
// validated first, applied to the in-memory ArmoryState, then persisted via
// saveSystem.commit() so a failure can never consume currency without the
// matching result being saved.
// ---------------------------------------------------------------------------

import {
  APPEARANCE_PALETTES,
  applyParamDelta,
  baseParamsFor,
  CAPSULE_EVENT,
  categoryById,
  forgeCost,
  forgePrediction,
  hashSeed,
  GEMS,
  GEM_ORDER,
  MATERIALS,
  MAT_KINDS,
  PARAM_BUDGET,
  PARAM_IDS,
  paramTotal,
  predictDelta,
  PRESET_WEAPONS,
  RARITIES,
  RARITY_ORDER,
  rollCapsule,
  rollWeapon,
  salvageYield,
  shopCatalog,
  skinById,
  tuningCost,
  validateForgeInput,
  type ArmoryState,
  type ForgeInput,
  type ForgeMode,
  type GemKind,
  type MatKind,
  type MaterialStack,
  type ParamId,
  type Params,
  type RarityId,
  type ShopItem,
  type SlotKind,
  type WeaponInstance,
} from '../../shared/armory';
import { ARSENAL_CAPSULE_POOL, arsenalSkinById } from '../../shared/arsenal';
import { saveSystem } from '../core/SaveSystem';
import type { ProfileStore } from '../core/Storage';
import type { WeaponId } from '../../shared/types';

let uidCounter = 0;
const uid = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${(uidCounter++).toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

export interface OpResult {
  ok: boolean;
  error?: string;
  message?: string;
}

export class ArmoryStore {
  state: ArmoryState;
  private profile: ProfileStore;

  constructor(profile: ProfileStore) {
    this.profile = profile;
    this.state = saveSystem.readArmory();
    this.ensureStarterLoadout();
  }

  /**
   * Level-based unlocks are gone: every operator starts with one ASSAULT
   * weapon and one TACTICAL equipment piece, both auto-equipped. Additional
   * gear comes from the SHOP (standard issue + presets), FORGE and CAPSULE.
   */
  private ensureStarterLoadout(): void {
    const starters: [SlotKind, string, string][] = [
      ['assault', 'coil-blaster', 'cb-std'],
      ['tactical', 'mag-sling', 'ms-std'],
    ];
    let dirty = false;
    for (const [slot, catId, varId] of starters) {
      const owned = this.state.weapons.filter((w) => w.slot === slot);
      if (!owned.length) {
        const w = this.makeStandardWeapon(catId, varId);
        if (w) {
          w.source = 'starter';
          w.name = categoryById(catId)?.name ?? w.name;
          this.state.weapons.push(w);
          dirty = true;
        }
      }
      const eqId = this.state.equipped[slot];
      const eqOk = eqId && this.state.weapons.some((w) => w.id === eqId && w.slot === slot);
      if (!eqOk) {
        const first = this.state.weapons.find((w) => w.slot === slot);
        if (first) {
          this.state.equipped[slot] = first.id;
          this.profile.loadout[slot === 'assault' ? 'primary' : 'secondary'] = first.base;
          dirty = true;
        }
      }
    }
    if (dirty) this.commit();
  }

  /** Persist armory + profile together (credits live on the profile). */
  private persist(): boolean {
    const okArm = saveSystem.writeArmory(this.state);
    const okProf = this.profile.save();
    return okArm && okProf;
  }

  private commit(): boolean {
    return saveSystem.commit({
      writes: { armory: this.state, profile: this.profile.data },
    }).ok;
  }

  // ---- materials / gems ------------------------------------------------------

  matCount(kind: MatKind, rarity: RarityId): number {
    return this.state.materials.find((m) => m.kind === kind && m.rarity === rarity)?.count ?? 0;
  }

  gemCount(kind: GemKind): number {
    return this.state.gems.find((g) => g.kind === kind)?.count ?? 0;
  }

  tuningChips(): number {
    return this.state.tuningChips ?? 0;
  }

  private addMaterial(kind: MatKind, rarity: RarityId, count: number): void {
    if (count <= 0) return;
    const ex = this.state.materials.find((m) => m.kind === kind && m.rarity === rarity);
    if (ex) ex.count += count;
    else this.state.materials.push({ kind, rarity, count });
  }

  private takeMaterial(kind: MatKind, rarity: RarityId, count: number): boolean {
    const ex = this.state.materials.find((m) => m.kind === kind && m.rarity === rarity);
    if (!ex || ex.count < count) return false;
    ex.count -= count;
    return true;
  }

  private addGem(kind: GemKind, count: number): void {
    if (count <= 0) return;
    const ex = this.state.gems.find((g) => g.kind === kind);
    if (ex) ex.count += count;
    else this.state.gems.push({ kind, count });
  }

  /** Public grant used by contract rewards / events (does NOT persist alone). */
  grantMaterial(kind: MatKind, rarity: RarityId, count: number): void {
    this.addMaterial(kind, rarity, count);
  }

  /** Public grant used by contract rewards / events (does NOT persist alone). */
  grantGem(kind: GemKind, count: number): void {
    this.addGem(kind, count);
  }

  // ---- shop --------------------------------------------------------------------

  catalog(): ShopItem[] {
    return shopCatalog();
  }

  buy(itemId: string): OpResult {
    const item = this.catalog().find((i) => i.id === itemId);
    if (!item) return { ok: false, error: 'UNKNOWN_ITEM' };
    const credits = this.profile.data.credits;
    if (credits < item.price) return { ok: false, error: 'INSUFFICIENT_CREDITS' };

    // Validate the grant BEFORE spending.
    switch (item.kind) {
      case 'weapon': {
        const cat = categoryById(item.refId);
        if (!cat) return { ok: false, error: 'UNKNOWN_ITEM' };
        const w = this.makeStandardWeapon(cat.id, cat.variants[0].id);
        if (!w) return { ok: false, error: 'GENERIC' };
        this.profile.data.credits -= item.price;
        this.state.weapons.push(w);
        break;
      }
      case 'preset': {
        const preset = PRESET_WEAPONS.find((p) => p.id === item.refId);
        if (!preset) return { ok: false, error: 'UNKNOWN_ITEM' };
        const w = this.makePresetWeapon(preset.id);
        if (!w) return { ok: false, error: 'GENERIC' };
        this.profile.data.credits -= item.price;
        this.state.weapons.push(w);
        break;
      }
      case 'material': {
        const [kind, rarity] = item.refId.split(':') as [MatKind, RarityId];
        if (!MAT_KINDS.includes(kind) || !RARITY_ORDER.includes(rarity)) return { ok: false, error: 'UNKNOWN_ITEM' };
        this.profile.data.credits -= item.price;
        this.addMaterial(kind, rarity, 1);
        break;
      }
      case 'gem': {
        const g = item.refId as GemKind;
        if (!GEM_ORDER.includes(g)) return { ok: false, error: 'UNKNOWN_ITEM' };
        this.profile.data.credits -= item.price;
        this.addGem(g, 1);
        break;
      }
      case 'tuning': {
        // 'chip' grants 1 tuning chip; 'reset' grants 1 undo credit (also stored as a chip).
        this.profile.data.credits -= item.price;
        this.state.tuningChips = (this.state.tuningChips ?? 0) + 1;
        break;
      }
      case 'skin': {
        const skin = skinById(item.refId);
        if (!skin) return { ok: false, error: 'UNKNOWN_ITEM' };
        if (this.state.capsule.ownedSkins.includes(skin.id)) return { ok: false, error: 'ALREADY_OWNED' };
        this.profile.data.credits -= item.price;
        this.state.capsule.ownedSkins.push(skin.id);
        break;
      }
    }
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true, message: item.label };
  }

  private makeStandardWeapon(categoryId: string, variantId: string): WeaponInstance | null {
    const cat = categoryById(categoryId);
    if (!cat) return null;
    const input: ForgeInput = {
      categoryId, variantId, mode: 'standard',
      mats: { core: 3, frame: 3 },
      matRarities: { core: 'common', frame: 'common' },
    };
    // Standard-issue weapons are fixed-stat (deterministic seed by category).
    const w = rollWeapon({ ...input, seed: 0x5eed + cat.index * 77 }, uid('w'), Date.now(), 'shop');
    if (!w) return null;
    // Flatten params toward the category baseline so shop weapons are predictable.
    const base = baseParamsFor(cat);
    for (const p of PARAM_IDS) w.params[p] = base[p];
    w.rarity = 'common';
    w.name = `${cat.name.split(' ')[0]} STD`;
    return w;
  }

  private makePresetWeapon(presetId: string): WeaponInstance | null {
    const preset = PRESET_WEAPONS.find((p) => p.id === presetId);
    if (!preset) return null;
    const cat = categoryById(preset.categoryId);
    if (!cat) return null;
    const input: ForgeInput = {
      categoryId: preset.categoryId, variantId: preset.variantId, mode: 'advanced',
      mats: { core: 4, driver: 2, focus: 2 },
      matRarities: { core: 'rare', driver: 'rare', focus: 'uncommon' },
      seed: hashSeed(preset.id),
    };
    const w = rollWeapon(input, uid('w'), Date.now(), 'preset');
    if (!w) return null;
    for (const p of PARAM_IDS) w.params[p] = preset.params[p] ?? w.params[p];
    w.rarity = preset.rarity;
    w.name = preset.name;
    w.presetId = preset.id;
    w.appearance.palette = preset.palette;
    return w;
  }

  // ---- forge ---------------------------------------------------------------------

  forge(input: ForgeInput): OpResult & { weapon?: WeaponInstance; prediction?: string[] } {
    const err = validateForgeInput(input);
    if (err) return { ok: false, error: err };
    // Check materials.
    for (const k of MAT_KINDS) {
      const n = input.mats[k] ?? 0;
      if (n <= 0) continue;
      const rarity = input.matRarities[k] ?? 'common';
      if (this.matCount(k, rarity) < n) return { ok: false, error: 'INSUFFICIENT_MATERIALS' };
    }
    if (input.gem && this.gemCount(input.gem) < 1) return { ok: false, error: 'NO_GEM' };
    const prediction = forgePrediction(input);
    // Consume.
    for (const k of MAT_KINDS) {
      const n = input.mats[k] ?? 0;
      if (n > 0) this.takeMaterial(k, input.matRarities[k] ?? 'common', n);
    }
    if (input.gem) this.addGem(input.gem, -1);
    const weapon = rollWeapon(input, uid('w'), Date.now(), 'forge');
    if (!weapon) return { ok: false, error: 'GENERIC' };
    this.state.weapons.push(weapon);
    this.state.forgeLog.unshift({ at: Date.now(), weaponId: weapon.id, weaponName: weapon.name, rarity: weapon.rarity, mode: input.mode });
    this.state.forgeLog = this.state.forgeLog.slice(0, 50);
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true, weapon, prediction };
  }

  // ---- weapons management -----------------------------------------------------------

  weapon(id: string): WeaponInstance | undefined {
    return this.state.weapons.find((w) => w.id === id);
  }

  rename(id: string, name: string): OpResult {
    const w = this.weapon(id);
    if (!w) return { ok: false, error: 'NOT_FOUND' };
    const clean = name.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
    if (!clean) return { ok: false, error: 'EMPTY_NAME' };
    w.name = clean;
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true };
  }

  toggleFavorite(id: string): OpResult {
    const w = this.weapon(id);
    if (!w) return { ok: false, error: 'NOT_FOUND' };
    w.favorite = !w.favorite;
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true };
  }

  toggleLock(id: string): OpResult {
    const w = this.weapon(id);
    if (!w) return { ok: false, error: 'NOT_FOUND' };
    w.locked = !w.locked;
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true };
  }

  equip(id: string | null, slot: SlotKind): OpResult {
    if (id) {
      const w = this.weapon(id);
      if (!w || w.slot !== slot) return { ok: false, error: 'WRONG_SLOT' };
      this.state.equipped[slot] = id;
      // Mirror the chassis into the classic loadout so matches use it.
      if (slot === 'assault') this.profile.loadout.primary = w.base as WeaponId;
      else this.profile.loadout.secondary = w.base as WeaponId;
    } else {
      this.state.equipped[slot] = '';
    }
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true };
  }

  equippedWeapon(slot: SlotKind): WeaponInstance | null {
    const id = this.state.equipped[slot];
    return id ? this.weapon(id) ?? null : null;
  }

  salvage(id: string): OpResult {
    const w = this.weapon(id);
    if (!w) return { ok: false, error: 'NOT_FOUND' };
    if (w.favorite) return { ok: false, error: 'FAVORITE_LOCKED' };
    if (w.locked) return { ok: false, error: 'LOCKED' };
    if (this.state.equipped.assault === id || this.state.equipped.tactical === id) return { ok: false, error: 'EQUIPPED' };
    const yields = salvageYield(w);
    this.state.weapons = this.state.weapons.filter((x) => x.id !== id);
    for (const y of yields) this.addMaterial(y.kind, y.rarity, y.count);
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true, message: yields.map((y) => `${MATERIALS[y.kind].label}×${y.count}`).join(', ') };
  }

  salvageMany(ids: string[]): OpResult {
    const results: string[] = [];
    const skipped: string[] = [];
    for (const id of ids) {
      const r = this.salvage(id);
      if (r.ok) results.push(r.message ?? '');
      else skipped.push(r.error ?? 'ERR');
    }
    if (!results.length) return { ok: false, error: skipped[0] ?? 'NONE' };
    return { ok: true, message: `${results.length} dismantled${skipped.length ? `, ${skipped.length} skipped` : ''}` };
  }

  // ---- tuning -------------------------------------------------------------------------

  tunePreview(w: WeaponInstance, param: ParamId, delta: number): { param: ParamId; delta: number }[] {
    return predictDelta(w.params, w.slot, param, delta);
  }

  tune(id: string, param: ParamId, delta: number): OpResult {
    const w = this.weapon(id);
    if (!w) return { ok: false, error: 'NOT_FOUND' };
    if (w.locked) return { ok: false, error: 'LOCKED' };
    if (Math.abs(delta) > 15 || delta === 0) return { ok: false, error: 'BAD_DELTA' };
    const cost = tuningCost(delta);
    if (this.tuningChips() < cost) return { ok: false, error: 'NO_TUNING_CHIP' };
    const before = { ...w.params };
    w.params = applyParamDelta(w.params, w.slot, param, delta);
    w.tuning.push({ param, delta, at: Date.now() });
    w.tuning = w.tuning.slice(-30);
    // Consume chips.
    this.state.tuningChips = Math.max(0, this.state.tuningChips - cost);
    void before;
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true };
  }

  /** Undo the most recent tuning step on a weapon (costs nothing; uses history). */
  untune(id: string): OpResult {
    const w = this.weapon(id);
    if (!w) return { ok: false, error: 'NOT_FOUND' };
    const last = w.tuning[w.tuning.length - 1];
    if (!last) return { ok: false, error: 'NO_HISTORY' };
    w.tuning.pop();
    // Recompute params from scratch is complex; apply inverse delta instead.
    w.params = applyParamDelta(w.params, w.slot, last.param, -last.delta);
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true };
  }

  // ---- capsule ---------------------------------------------------------------------------

  capsuleState() {
    return this.state.capsule;
  }

  /** Award match rewards: capsule tickets scale with performance. */
  addMatchRewards(opts: { win: boolean; kills: number; objective: number }): void {
    const tickets = 1 + (opts.win ? 1 : 0) + (opts.kills >= 8 ? 1 : 0) + (opts.objective >= 3 ? 1 : 0);
    this.state.capsule.tickets += tickets;
    this.commit();
  }

  openCapsule(count: number): { ok: boolean; error?: string; drops: { skinId: string; name: string; dup: boolean }[] } {
    count = Math.max(1, Math.min(10, Math.floor(count)));
    if (this.state.capsule.tickets < count) return { ok: false, error: 'NO_TICKETS', drops: [] };
    const drops: { skinId: string; name: string; dup: boolean }[] = [];
    // BATTLE EVOLUTION: class skins share the capsule pool & ownership list.
    const pool = [...CAPSULE_EVENT.pool, ...ARSENAL_CAPSULE_POOL];
    this.state.capsule.tickets -= count;
    for (let i = 0; i < count; i++) {
      let skinId = rollCapsule(pool, Math.random);
      const owned = this.state.capsule.ownedSkins.includes(skinId);
      // Pity: every N pulls without a new skin guarantees the rarest unowned pool skin.
      this.state.capsule.sinceNew += 1;
      if (this.state.capsule.sinceNew >= 10) {
        const unowned = pool.filter((p) => !this.state.capsule.ownedSkins.includes(p.skinId));
        if (unowned.length) {
          skinId = unowned.sort((a, b) => a.weight - b.weight)[0].skinId;
          this.state.capsule.sinceNew = 0;
        }
      }
      const dup = owned || this.state.capsule.ownedSkins.includes(skinId);
      if (!dup) {
        this.state.capsule.ownedSkins.push(skinId);
        this.state.capsule.sinceNew = 0;
      } else {
        this.profile.data.credits += 300; // duplicate compensation
      }
      const skin = skinById(skinId) ?? arsenalSkinById(skinId);
      drops.push({ skinId, name: skin?.name ?? skinId, dup });
      this.state.capsule.history.unshift({ skinId, at: Date.now(), dup });
    }
    this.state.capsule.history = this.state.capsule.history.slice(0, 50);
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED', drops: [] };
    return { ok: true, drops };
  }

  applySkin(weaponId: string, skinId: string | null): OpResult {
    const w = this.weapon(weaponId);
    if (!w) return { ok: false, error: 'NOT_FOUND' };
    if (skinId && !this.state.capsule.ownedSkins.includes(skinId) && !this.ownsPaidSkin(skinId)) {
      return { ok: false, error: 'SKIN_NOT_OWNED' };
    }
    if (skinId && !skinById(skinId)) return { ok: false, error: 'UNKNOWN_SKIN' };
    w.appearance.skin = skinId ?? '';
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true };
  }

  applyPalette(weaponId: string, palette: number): OpResult {
    const w = this.weapon(weaponId);
    if (!w) return { ok: false, error: 'NOT_FOUND' };
    if (!Number.isInteger(palette) || palette < 0 || palette >= APPEARANCE_PALETTES.length) {
      return { ok: false, error: 'UNKNOWN_PALETTE' };
    }
    w.appearance.palette = palette;
    if (!this.commit()) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true };
  }

  private ownsPaidSkin(skinId: string): boolean {
    // Paid skins are recorded by purchase into ownedSkins too, so this is just a guard.
    return this.state.capsule.ownedSkins.includes(skinId);
  }

  // ---- character -------------------------------------------------------------------------

  setCharacter(patch: Partial<ArmoryState['character']>): void {
    Object.assign(this.state.character, patch);
    this.commit();
  }
}

