// ---------------------------------------------------------------------------
// MAGNET BREAK — ProgressionStore
//
// Long-term progression meta layer: OPERATOR CONTRACTS (daily/weekly),
// WEAPON MASTERY counters and the armory CODEX discovery log. Persisted via
// the SaveSystem 'progression' slice; contract rewards are committed
// atomically together with profile credits and armory materials/gems.
// ---------------------------------------------------------------------------

import {
  activeContracts,
  claimKey,
  contractById,
  dailyContracts,
  dayKey,
  weekKey,
  weeklyContracts,
  type ContractDef,
  type ContractMetric,
  type MasteryEntry,
  type ProgressionState,
} from '../../shared/progression';
import type { MatKind, GemKind, RarityId } from '../../shared/armory';
import { saveSystem } from '../core/SaveSystem';
import type { ProfileStore } from '../core/Storage';
import type { ArmoryStore } from '../armory/ArmoryStore';
import type { ModeId, WeaponId } from '../../shared/types';

export interface MatchProgressInput {
  mode: ModeId;
  win: boolean;
  kills: number;
  assists: number;
  objective: number;
  magnetOps: number;
  /** Chassis weapons equipped for this match (primary + secondary). */
  weapons: WeaponId[];
  /** Per-weapon shot/kills counters for the local player (optional, local matches). */
  weaponStats?: Partial<Record<WeaponId, { shots: number; kills: number }>>;
  /** Armory category ids owned (for codex discovery). */
  ownedCategories?: string[];
}

export interface ContractView extends ContractDef {
  progress: number;
  claimed: boolean;
  complete: boolean;
}

export class ProgressionStore {
  state: ProgressionState;
  private profile: ProfileStore;

  constructor(profile: ProfileStore) {
    this.profile = profile;
    this.state = saveSystem.read<ProgressionState>('progression');
    this.ensurePeriod();
  }

  /** Reset contract progress when the day/week rolled over (keeps claimed history). */
  private ensurePeriod(): void {
    const dk = dayKey();
    const wk = weekKey();
    if (this.state.contractDay === dk && this.state.contractWeek === wk) return;
    this.state.contractDay = dk;
    this.state.contractWeek = wk;
    this.state.contractProgress = {};
    this.commitProgressionOnly();
  }

  private commitProgressionOnly(): boolean {
    return saveSystem.write('progression', this.state);
  }

  private commit(armory?: ArmoryStore): boolean {
    const writes: Record<string, unknown> = { progression: this.state, profile: this.profile.data };
    if (armory) writes.armory = armory.state;
    return saveSystem.commit({ writes }).ok;
  }

  // ---- match recording ---------------------------------------------------------

  /** Call once per finished match (local or online guest). Never throws. */
  recordMatch(input: MatchProgressInput, armory?: ArmoryStore): void {
    try {
      const s = this.state;
      const now = Date.now();
      this.ensurePeriod();

      // mastery + usage sets
      const uniqWeapons = [...new Set(input.weapons.filter((w) => typeof w === 'string'))];
      for (const wid of uniqWeapons) {
        if (!s.weaponsUsed.includes(wid)) s.weaponsUsed.push(wid);
        const entry: MasteryEntry = (s.mastery[wid] ??= { uses: 0, shots: 0, kills: 0, lastAt: 0 });
        entry.uses += 1;
        entry.lastAt = now;
        const ws = input.weaponStats?.[wid];
        if (ws) {
          entry.shots += ws.shots;
          entry.kills += ws.kills;
        }
      }
      if (s.weaponsUsed.length > 16) s.weaponsUsed = s.weaponsUsed.slice(-16);

      if (input.win && input.mode !== 'sandbox' && input.mode !== 'training') {
        if (!s.modesWon.includes(input.mode)) s.modesWon.push(input.mode);
      }

      // codex discovery: owning a weapon marks its category seen
      if (armory) {
        for (const w of armory.state.weapons) {
          if (!s.codex[w.categoryId]) s.codex[w.categoryId] = now;
        }
      }

      // contract progress deltas
      const delta: Partial<Record<ContractMetric, number>> = {
        matches: 1,
        wins: input.win ? 1 : 0,
        kills: input.kills,
        assists: input.assists,
        magnetOps: input.magnetOps,
        objective: input.objective,
        distinctWeapons: s.weaponsUsed.length,
        distinctModes: s.modesWon.length,
      };
      for (const c of activeContracts()) {
        const d = delta[c.metric] ?? 0;
        if (d <= 0) continue;
        const cur = s.contractProgress[c.id] ?? 0;
        // distinct-* metrics are absolute levels, others accumulate per match.
        const next = c.metric === 'distinctWeapons' || c.metric === 'distinctModes'
          ? Math.max(cur, d)
          : cur + d;
        s.contractProgress[c.id] = Math.min(next, c.target * 4);
      }

      this.commit(armory);
    } catch {
      /* progression must never break the match flow */
    }
  }

  // ---- contracts UI ------------------------------------------------------------

  contracts(): { daily: ContractView[]; weekly: ContractView[] } {
    this.ensurePeriod();
    const view = (c: ContractDef): ContractView => {
      const progress = Math.min(this.state.contractProgress[c.id] ?? 0, c.target);
      return {
        ...c,
        progress,
        claimed: this.state.contractClaimed.includes(claimKey(c.period, c.id)),
        complete: progress >= c.target,
      };
    };
    return { daily: dailyContracts().map(view), weekly: weeklyContracts().map(view) };
  }

  /** Claim a completed contract; grants rewards atomically. */
  claimContract(id: string, armory?: ArmoryStore): { ok: boolean; error?: string; message?: string } {
    const def = contractById(id);
    if (!def) return { ok: false, error: 'UNKNOWN_CONTRACT' };
    this.ensurePeriod();
    const key = claimKey(def.period, id);
    if (this.state.contractClaimed.includes(key)) return { ok: false, error: 'ALREADY_CLAIMED' };
    const progress = this.state.contractProgress[id] ?? 0;
    if (progress < def.target) return { ok: false, error: 'NOT_COMPLETE' };

    const rw = def.reward;
    const granted: string[] = [];
    if (rw.credits) {
      this.profile.data.credits += rw.credits;
      granted.push(`${rw.credits} CR`);
    }
    if (rw.tuningChips && armory) {
      armory.state.tuningChips = (armory.state.tuningChips ?? 0) + rw.tuningChips;
      granted.push(`CHIPS ×${rw.tuningChips}`);
    }
    if (rw.materials && armory) {
      for (const m of rw.materials) {
        armory.grantMaterial(m.kind, m.rarity, m.count);
        granted.push(`${m.count}× ${m.kind.toUpperCase()}`);
      }
    }
    if (rw.gem && armory) {
      armory.grantGem(rw.gem.kind, rw.gem.count);
      granted.push(`GEM ×${rw.gem.count}`);
    }
    this.state.contractClaimed.push(key);
    if (this.state.contractClaimed.length > 500) this.state.contractClaimed = this.state.contractClaimed.slice(-500);
    if (!this.commit(armory)) return { ok: false, error: 'SAVE_FAILED' };
    return { ok: true, message: granted.join(' + ') || 'REWARD' };
  }

  // ---- mastery / codex queries ---------------------------------------------------

  masteryOf(weaponId: WeaponId): MasteryEntry {
    return this.state.mastery[weaponId] ?? { uses: 0, shots: 0, kills: 0, lastAt: 0 };
  }

  masteryAll(): { weaponId: WeaponId; entry: MasteryEntry }[] {
    return (Object.keys(this.state.mastery) as WeaponId[])
      .map((weaponId) => ({ weaponId, entry: this.state.mastery[weaponId] }))
      .sort((a, b) => b.entry.uses - a.entry.uses || b.entry.kills - a.entry.kills);
  }

  codexSeen(): Record<string, number> {
    return this.state.codex;
  }

  markCodex(categoryIds: string[]): void {
    const now = Date.now();
    let dirty = false;
    for (const id of categoryIds) {
      if (!this.state.codex[id]) {
        this.state.codex[id] = now;
        dirty = true;
      }
    }
    if (dirty) this.commitProgressionOnly();
  }
}
