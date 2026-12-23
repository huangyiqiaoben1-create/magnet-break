// ---------------------------------------------------------------------------
// ZERO CURRENT — campaign progress store (thin wrapper over the 'story' save slice)
// ---------------------------------------------------------------------------

import { saveSystem } from '../core/SaveSystem';
import {
  betterEnding,
  betterRank,
  computeEnding,
  defaultStoryProgress,
  mainStages,
  storyCompletion,
  STORY_STAGE_MAP,
  STORY_STAGES,
  type StoryProgress,
  type StoryRank,
  type StoryStageRecord,
} from '../../shared/story';
import type { StoryResultPayload } from '../../shared/types';

export interface StoryRunOutcome {
  stage: string;
  clear: boolean;
  time: number;
  rank: StoryRank;
  collectibles: number;
  pickups: { archive: number; flux: number; emblem: boolean };
}

export class StoryProgressStore {
  data: StoryProgress;

  constructor() {
    this.data = saveSystem.readStory();
  }

  reload(): StoryProgress {
    this.data = saveSystem.readStory();
    return this.data;
  }

  save(): boolean {
    return saveSystem.writeStory(this.data);
  }

  record(outcome: StoryRunOutcome): void {
    // pickups bank even on failed runs — collection is permanent progress
    this.data.archive += outcome.pickups.archive;
    this.data.flux += outcome.pickups.flux;
    if (outcome.pickups.emblem) {
      const stage = STORY_STAGE_MAP[outcome.stage];
      if (stage && !this.data.emblems.includes(stage.id)) this.data.emblems.push(stage.id);
    }
    if (outcome.clear) {
      const prev = this.data.cleared[outcome.stage];
      const rec: StoryStageRecord = {
        rank: betterRank(prev?.rank, outcome.rank),
        time: prev ? Math.min(prev.time, Math.round(outcome.time)) : Math.round(outcome.time),
        collectibles: Math.max(prev?.collectibles ?? 0, outcome.collectibles),
        clearedAt: Date.now(),
      };
      this.data.cleared[outcome.stage] = rec;
    }
    this.data.totalPlayTime += Math.round(outcome.time);
    // final MAIN stage clear evaluates the campaign ending
    const main = mainStages();
    if (outcome.clear && outcome.stage === main[main.length - 1].id) {
      this.data.ending = betterEnding(this.data.ending, computeEnding(this.data));
    }
    this.save();
  }

  completion() {
    return storyCompletion(this.data);
  }

  /** Full ordered stage list for the story menu. */
  stages() {
    return STORY_STAGES;
  }

  /** SURVIVAL ARENA / BOSS RUSH / TIME TRIAL personal bests (persisted in the story slice). */
  recordChallenge(mode: 'survival' | 'rush' | 'trial', value: number): void {
    if (mode === 'survival') this.data.survivalBest = Math.max(this.data.survivalBest, value);
    else if (mode === 'rush') this.data.rushBest = Math.max(this.data.rushBest, value);
    else this.data.trialBest = this.data.trialBest === 0 ? value : Math.min(this.data.trialBest, value);
    this.save();
  }

  /** Flag that a stage was cleared under NEW GAME+ (achievement). */
  recordNgClear(): void {
    if (this.data.ngCleared) return;
    this.data.ngCleared = true;
    this.save();
  }

  /** NEW GAME+ unlock check + toggle. */
  ngUnlocked(): boolean {
    return this.data.ending !== 'none';
  }

  reset(): void {
    this.data = defaultStoryProgress();
    this.save();
  }
}

export const storyProgress = new StoryProgressStore();

/** Helper for Game.ts: build the result payload the story menu expects. */
export function storyResultFromMatch(res: { story?: StoryResultPayload }): StoryRunOutcome | null {
  if (!res.story) return null;
  return {
    stage: res.story.stage,
    clear: res.story.clear,
    time: res.story.time,
    rank: res.story.rank,
    collectibles: res.story.collectibles,
    pickups: res.story.pickups,
  };
}
