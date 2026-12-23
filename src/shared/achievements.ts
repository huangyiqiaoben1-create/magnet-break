// ---------------------------------------------------------------------------
// MAGNET BREAK — ACHIEVEMENTS / TROPHIES
//
// Shared, serializable achievement definitions + pure unlock checks.
// Persisted through SaveSystem as the 'achievements' slice (unlocked ids only).
// Evaluation is derived from existing state (story progress, progression,
// armory) so there is no duplicated stats store to keep in sync.
// ---------------------------------------------------------------------------

import { STORY_STAGES } from './story';
import type { ProgressionState } from './progression';
import type { StoryProgress } from './story';

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  /** Japanese name/description (language 'ja') */
  nameJa?: string;
  descJa?: string;
  /** short glyph shown on the trophy card */
  icon: string;
  group: 'campaign' | 'challenge' | 'operator';
}

export const achievementName = (a: AchievementDef, lang?: string): string =>
  lang === 'ja' && a.nameJa ? a.nameJa : a.name;
export const achievementDesc = (a: AchievementDef, lang?: string): string =>
  lang === 'ja' && a.descJa ? a.descJa : a.desc;

export interface AchievementCtx {
  story: StoryProgress;
  progression: ProgressionState;
  /** number of owned armory weapon instances */
  armoryWeapons: number;
  /** number of discovered codex categories */
  codexCount: number;
  /** lifetime online match wins (host or guest) */
  onlineWins: number;
  /** lifetime online co-op wins (SURVIVAL ARENA / BOSS RUSH) */
  coopWins: number;
}

const bossStageIds = STORY_STAGES.filter((s) => s.boss).map((s) => s.id);

export const ACHIEVEMENTS: AchievementDef[] = [
  // ---- campaign -------------------------------------------------------------
  { id: 'zc-first-light', name: 'FIRST LIGHT', nameJa: 'ファーストライト', icon: '◈', group: 'campaign',
    desc: 'Clear your first ZERO CURRENT mission.', descJa: 'ZERO CURRENTのミッションを初めてクリアする。' },
  { id: 'zc-veteran', name: 'GRID VETERAN', nameJa: 'グリッドの古参', icon: '◈◈', group: 'campaign',
    desc: 'Clear 10 campaign stages.', descJa: 'キャンペーンステージを10個クリアする。' },
  { id: 'zc-full-grid', name: 'FULL GRID', nameJa: 'フルグリッド', icon: '◈◈◈', group: 'campaign',
    desc: `Clear all ${STORY_STAGES.length} campaign stages.`, descJa: `全${STORY_STAGES.length}ステージをクリアする。` },
  { id: 'zc-flawless', name: 'FLAWLESS CURRENT', nameJa: '完璧な電流', icon: 'S', group: 'campaign',
    desc: 'Earn an S rank on any campaign stage.', descJa: 'いずれかのステージでSランクを獲得する。' },
  { id: 'zc-boss-hunter', name: 'BOSS HUNTER', nameJa: 'ボスハンター', icon: '✦', group: 'campaign',
    desc: 'Defeat all 7 sector commanders.', descJa: '全7人のセクター司令官を撃破する。' },
  { id: 'zc-archivist', name: 'ARCHIVIST', nameJa: 'アーカイブ管理人', icon: '▣', group: 'campaign',
    desc: 'Recover 11 ARCHIVE DATA cores.', descJa: 'アーカイブデータを11個回収する。' },
  { id: 'zc-emblem-keeper', name: 'EMBLEM KEEPER', nameJa: 'エンブレムの守り手', icon: '⬡', group: 'campaign',
    desc: `Recover every hidden emblem (${STORY_STAGES.length}).`, descJa: `全ての隠しエンブレムを回収する（${STORY_STAGES.length}個）。` },
  { id: 'zc-complete', name: 'COMPLETE', nameJa: 'コンプリート', icon: '★', group: 'campaign',
    desc: 'Reach the COMPLETE ending.', descJa: 'COMPLETEエンディングに到達する。' },
  { id: 'zc-open-circuit', name: 'OPEN CIRCUIT', nameJa: 'オープンサーキット', icon: '◉', group: 'campaign',
    desc: 'Reach the SECRET ending — OPEN CIRCUIT.', descJa: 'シークレットエンディング「オープンサーキット」に到達する。' },
  { id: 'zc-ng', name: 'NEW GAME+', nameJa: 'ニューゲーム+', icon: '↻', group: 'campaign',
    desc: 'Clear a stage in NEW GAME+ mode.', descJa: 'ニューゲーム+モードでステージをクリアする。' },
  // ---- challenge modes --------------------------------------------------------
  { id: 'zc-survival', name: 'SURVIVOR', nameJa: 'サバイバー', icon: '≋', group: 'challenge',
    desc: 'Reach wave 8 in SURVIVAL ARENA.', descJa: 'サバイバルアリーナでウェーブ8に到達する。' },
  { id: 'zc-rush', name: 'RUSH HOUR', nameJa: 'ラッシュアワー', icon: '≫', group: 'challenge',
    desc: 'Defeat all 7 commanders in BOSS RUSH.', descJa: 'ボスラッシュで全7人の司令官を撃破する。' },
  { id: 'zc-trial', name: 'CHRONO', nameJa: 'クロノ', icon: '◷', group: 'challenge',
    desc: 'Finish a TIME TRIAL run.', descJa: 'タイムトライアルを完走する。' },
  { id: 'zc-speed', name: 'OVERCLOCK', nameJa: 'オーバークロック', icon: '⚡', group: 'challenge',
    desc: 'Finish TIME TRIAL in under 60 seconds.', descJa: 'タイムトライアルを60秒以内で完走する。' },
  // ---- operator / arena ---------------------------------------------------------
  { id: 'zc-polymath', name: 'POLYMATH', nameJa: 'ポリマス', icon: '✚', group: 'operator',
    desc: 'Win in 5 different arena modes.', descJa: '5種類のアリーナモードで勝利する。' },
  { id: 'zc-arsenal', name: 'ARSENAL', nameJa: 'アーセナル', icon: '⌘', group: 'operator',
    desc: 'Use 8 different weapons in finished matches.', descJa: '試合で8種類の武器を使用する。' },
  { id: 'zc-kills-100', name: 'SCRAPPER', nameJa: 'スクラッパー', icon: '†', group: 'operator',
    desc: 'Score 100 total weapon kills.', descJa: '武器キルを累計100回達成する。' },
  { id: 'zc-kills-1000', name: 'ANNIHILATOR', nameJa: 'アナイアレーター', icon: '☠', group: 'operator',
    desc: 'Score 1000 total weapon kills.', descJa: '武器キルを累計1000回達成する。' },
  { id: 'zc-forge-10', name: 'FORGE MASTER', nameJa: 'フォージマスター', icon: '⚒', group: 'operator',
    desc: 'Own 10 armory weapons at once.', descJa: 'アーモリーで武器を10挺同時に所持する。' },
  { id: 'zc-cartographer', name: 'CARTOGRAPHER', nameJa: 'カートグラファー', icon: '⌖', group: 'operator',
    desc: 'Discover 8 armory codex entries.', descJa: 'アーモリーのコデックスを8件発見する。' },
  // ---- online -------------------------------------------------------------------
  { id: 'zc-online', name: 'NETWORKED', nameJa: 'ネットワーク接続', icon: '⇄', group: 'operator',
    desc: 'Win an online match.', descJa: 'オンラインマッチで勝利する。' },
  { id: 'zc-coop', name: 'CREW PROTOCOL', nameJa: 'クループロトコル', icon: '⛭', group: 'operator',
    desc: 'Win SURVIVAL ARENA or BOSS RUSH in online co-op.', descJa: 'オンラインCO-OPでサバイバルまたはボスラッシュに勝利する。' },
];

export const ACHIEVEMENT_MAP: Record<string, AchievementDef> = Object.fromEntries(
  ACHIEVEMENTS.map((a) => [a.id, a]),
);

function clearedCount(s: StoryProgress): number {
  return Object.keys(s.cleared).length;
}

function stageRanksS(s: StoryProgress): number {
  return Object.values(s.cleared).filter((r) => r.rank === 'S').length;
}

function totalKills(p: ProgressionState): number {
  let n = 0;
  for (const e of Object.values(p.mastery)) n += e.kills;
  return n;
}

/** True once the achievement condition is met by the current meta state. */
export function achievementUnlocked(def: AchievementDef, ctx: AchievementCtx): boolean {
  const s = ctx.story;
  switch (def.id) {
    case 'zc-first-light': return clearedCount(s) >= 1;
    case 'zc-veteran': return clearedCount(s) >= 10;
    case 'zc-full-grid': return clearedCount(s) >= STORY_STAGES.length;
    case 'zc-flawless': return stageRanksS(s) >= 1;
    case 'zc-boss-hunter': return bossStageIds.every((id) => !!s.cleared[id]);
    case 'zc-archivist': return s.archive >= 11;
    case 'zc-emblem-keeper': return s.emblems.length >= STORY_STAGES.length;
    case 'zc-complete': return s.ending === 'complete' || s.ending === 'secret';
    case 'zc-open-circuit': return s.ending === 'secret';
    case 'zc-ng': return s.ngCleared;
    case 'zc-survival': return s.survivalBest >= 8;
    case 'zc-rush': return s.rushBest >= 7;
    case 'zc-trial': return s.trialBest > 0;
    case 'zc-speed': return s.trialBest > 0 && s.trialBest <= 60;
    case 'zc-polymath': return ctx.progression.modesWon.length >= 5;
    case 'zc-arsenal': return ctx.progression.weaponsUsed.length >= 8;
    case 'zc-kills-100': return totalKills(ctx.progression) >= 100;
    case 'zc-kills-1000': return totalKills(ctx.progression) >= 1000;
    case 'zc-forge-10': return ctx.armoryWeapons >= 10;
    case 'zc-cartographer': return ctx.codexCount >= 8;
    case 'zc-online': return ctx.onlineWins >= 1;
    case 'zc-coop': return ctx.coopWins >= 1;
    default: return false;
  }
}

/** Progress display for the trophy card: [current, target] or null if binary. */
export function achievementProgress(def: AchievementDef, ctx: AchievementCtx): [number, number] | null {
  const s = ctx.story;
  const p = ctx.progression;
  switch (def.id) {
    case 'zc-first-light': return [clearedCount(s), 1];
    case 'zc-veteran': return [clearedCount(s), 10];
    case 'zc-full-grid': return [clearedCount(s), STORY_STAGES.length];
    case 'zc-flawless': return [stageRanksS(s), 1];
    case 'zc-boss-hunter': return [bossStageIds.filter((id) => !!s.cleared[id]).length, bossStageIds.length];
    case 'zc-archivist': return [s.archive, 11];
    case 'zc-emblem-keeper': return [s.emblems.length, STORY_STAGES.length];
    case 'zc-survival': return [s.survivalBest, 8];
    case 'zc-rush': return [s.rushBest, 7];
    case 'zc-polymath': return [p.modesWon.length, 5];
    case 'zc-arsenal': return [p.weaponsUsed.length, 8];
    case 'zc-kills-100': return [totalKills(p), 100];
    case 'zc-kills-1000': return [totalKills(p), 1000];
    case 'zc-forge-10': return [ctx.armoryWeapons, 10];
    case 'zc-cartographer': return [ctx.codexCount, 8];
    case 'zc-online': return [ctx.onlineWins, 1];
    case 'zc-coop': return [ctx.coopWins, 1];
    case 'zc-speed': return s.trialBest > 0 ? [s.trialBest, 60] : [0, 60];
    default: return null;
  }
}

