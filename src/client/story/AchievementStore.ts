// ---------------------------------------------------------------------------
// ZERO CURRENT — trophy store (thin wrapper over the 'achievements' slice)
//
// Unlocks are derived on demand from existing meta state (story progress,
// progression counters, armory inventory) — no duplicated stats to drift.
// ---------------------------------------------------------------------------

import {
  ACHIEVEMENTS,
  achievementUnlocked,
  type AchievementCtx,
  type AchievementDef,
} from '../../shared/achievements';
import { saveSystem, type AchievementsState } from '../core/SaveSystem';
import { storyProgress } from './StoryProgress';
import type { ProgressionStore } from '../progression/ProgressionStore';
import type { ArmoryStore } from '../armory/ArmoryStore';
import type { ProgressionState } from '../../shared/progression';

export class AchievementStore {
  state: AchievementsState;
  /** defs unlocked by the most recent sync() — for the results banner */
  lastFresh: AchievementDef[] = [];

  constructor() {
    this.state = saveSystem.readAchievements();
  }

  reload(): AchievementsState {
    this.state = saveSystem.readAchievements();
    return this.state;
  }

  save(): boolean {
    return saveSystem.writeAchievements(this.state);
  }

  isUnlocked(id: string): boolean {
    return this.state.unlocked.includes(id);
  }

  buildCtx(progression?: ProgressionStore, armory?: ArmoryStore): AchievementCtx {
    storyProgress.reload();
    const progState: ProgressionState = progression?.state ?? saveSystem.read<ProgressionState>('progression');
    return {
      story: storyProgress.data,
      progression: progState,
      armoryWeapons: armory?.state.weapons.length ?? 0,
      codexCount: Object.keys(progState.codex ?? {}).length,
      onlineWins: this.state.stats.onlineWins,
      coopWins: this.state.stats.coopWins,
    };
  }

  /** Count online / co-op wins that can't be derived from other slices. */
  recordMatch(win: boolean, mode: string, isOnline: boolean): void {
    if (!win || !isOnline) return;
    this.state.stats.onlineWins += 1;
    if (mode === 'survival' || mode === 'rush') this.state.stats.coopWins += 1;
    this.save();
  }

  /** Evaluate all defs; persist + return defs unlocked by this sync. */
  sync(progression?: ProgressionStore, armory?: ArmoryStore): AchievementDef[] {
    const ctx = this.buildCtx(progression, armory);
    const fresh: AchievementDef[] = [];
    for (const def of ACHIEVEMENTS) {
      if (this.state.unlocked.includes(def.id)) continue;
      if (achievementUnlocked(def, ctx)) {
        this.state.unlocked.push(def.id);
        fresh.push(def);
      }
    }
    if (fresh.length) this.save();
    this.lastFresh = fresh;
    return fresh;
  }
}

export const achievementStore = new AchievementStore();
