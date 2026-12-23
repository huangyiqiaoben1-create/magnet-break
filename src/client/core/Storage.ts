import type { Profile } from '../../shared/types';
import { XP_TABLE } from '../../shared/gameData';
import { defaultLoadout, defaultProfile, saveSystem, type Loadout, type LoadoutPreset } from './SaveSystem';

export type { Loadout, LoadoutPreset } from './SaveSystem';

export class ProfileStore {
  data: Profile;
  loadout: Loadout;
  /** Saved loadout presets (armory weapon ids + ability). */
  presets: LoadoutPreset[];
  /** True when the most recent save could not be persisted (storage unavailable/full). */
  lastSaveFailed = false;

  constructor() {
    this.data = saveSystem.readProfile();
    this.loadout = saveSystem.readLoadout();
    this.presets = saveSystem.readPresets();
  }

  loadProfile(): Profile {
    return saveSystem.readProfile();
  }

  loadLoadout(): Loadout {
    return saveSystem.readLoadout();
  }

  /** Persist profile + loadout + presets. Returns false if any slice failed. */
  save(): boolean {
    const a = saveSystem.writeProfile(this.data);
    const b = saveSystem.writeLoadout(this.loadout);
    const c = saveSystem.writePresets(this.presets);
    this.lastSaveFailed = !(a && b && c);
    return a && b && c;
  }

  isUnlocked(id: string): boolean {
    return this.data.unlocked.includes(id);
  }

  /** Award XP and return level-ups. Level no longer gates any unlocks. */
  addXp(amount: number): { levels: number; unlocked: { id: string; name: string }[] } {
    const before = this.data.level;
    this.data.xp += Math.max(0, Math.round(amount));
    let guard = 0;
    while (this.data.xp >= XP_TABLE(this.data.level) && guard++ < 200) {
      this.data.xp -= XP_TABLE(this.data.level);
      this.data.level++;
    }
    this.save();
    return { levels: this.data.level - before, unlocked: [] };
  }

  xpProgress(): { current: number; needed: number; ratio: number } {
    const needed = XP_TABLE(this.data.level);
    return { current: this.data.xp, needed, ratio: Math.min(1, this.data.xp / needed) };
  }

  /** Reset local progression (explicit user action only). */
  reset(): void {
    this.data = defaultProfile();
    this.loadout = defaultLoadout();
    this.presets = [];
    this.save();
  }
}
