// ---------------------------------------------------------------------------
// WILDSHIFT — VAELORA open-world progress store
// Thin wrapper over the 'wildshift' save slice.
// ---------------------------------------------------------------------------

import { saveSystem } from '../core/SaveSystem';
import {
  defaultWildshiftProgress,
  type WildshiftProgress,
} from '../../shared/wildshift';

export class WildshiftProgressStore {
  data: WildshiftProgress;

  constructor() {
    this.data = saveSystem.readWildshift();
  }

  reload(): WildshiftProgress {
    this.data = saveSystem.readWildshift();
    return this.data;
  }

  save(): boolean {
    return saveSystem.writeWildshift(this.data);
  }

  reset(): void {
    this.data = defaultWildshiftProgress();
    this.save();
  }

  /** Completion summary for menus/HUD. */
  summary(): { regions: number; rifts: number; creatures: number; shards: number } {
    return {
      regions: Object.values(this.data.regions).filter(Boolean).length,
      rifts: Object.keys(this.data.rifts).length,
      creatures: this.data.creatures.length,
      shards: this.data.shards,
    };
  }
}

export const wildshiftProgress = new WildshiftProgressStore();
