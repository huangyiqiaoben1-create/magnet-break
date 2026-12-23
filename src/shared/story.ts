// ---------------------------------------------------------------------------
// MAGNET BREAK: ZERO CURRENT — campaign data
//
// 41-stage single-player campaign: 32 main story stages + 9 SIDE OPERATIONS.
// Stages are data-driven: each stage
// picks an existing arena map, a list of objective steps, an enemy count and
// an optional boss archetype. Positions inside steps are NORMALIZED arena
// coordinates ([0..1] across the map bounds for x/z, absolute y) so the same
// stage data works on every map layout.
// ---------------------------------------------------------------------------

import type { MapId } from './types';

// ---- step / stage types ----------------------------------------------------

export type StoryStepType = 'reach' | 'clear' | 'collect' | 'boss' | 'survive';
export type CollectKind = 'archive' | 'flux' | 'emblem';

export interface StoryStep {
  type: StoryStepType;
  /** clear: kills required · collect: pickups required */
  count?: number;
  /** reach: normalized [fx, y, fz] center + radius (world units) */
  pos?: [number, number, number];
  r?: number;
  /** survive: seconds to hold out */
  seconds?: number;
  /** collect: which pickup kind this step counts */
  kind?: CollectKind;
  /** HUD label override (defaults derived from type) */
  label?: string;
  /** Japanese HUD label override */
  labelJp?: string;
}

export interface StoryLine {
  who: string;
  text: string;
  /** Japanese dialogue text (shown when settings.language === 'ja') */
  ja?: string;
}

export interface StoryStageDef {
  id: string;
  /** 1..32 display index for campaign stages; side ops continue 33..41 */
  index: number;
  chapter: string;
  region: string;
  name: string;
  /** 'main' (default) = campaign spine · 'side' = optional side operation */
  category?: 'main' | 'side';
  /** side ops: id of the campaign stage that must be cleared to unlock */
  requires?: string;
  /** stage briefing shown on the detail / stage-select screen */
  desc?: string;
  descJp?: string;
  /** Japanese display strings */
  chapterJp?: string;
  regionJp?: string;
  nameJp?: string;
  map: MapId;
  timeLimit: number;
  /** hostile bots spawned for this stage */
  enemies: number;
  steps: StoryStep[];
  boss?: string;
  intro: StoryLine[];
  outro: StoryLine[];
  hint?: string;
  hintJp?: string;
  /** total pickups scattered (archive/flux/emblem mix) */
  collectibles: number;
}

// ---- bosses -----------------------------------------------------------------

export interface BossAttack {
  /** slam = telegraphed AoE · charge = rush · volley = radial burst */
  kind: 'slam' | 'charge' | 'volley';
  /** seconds between uses */
  cd: number;
  /** damage */
  dmg: number;
  /** telegraph / windup seconds */
  windup: number;
}

export interface BossDef {
  id: string;
  name: string;
  hp: number;
  speed: number;
  /** world scale multiplier for the boss body */
  scale: number;
  color: number;
  accent: number;
  attacks: BossAttack[];
  /** hp fraction (0..1) at which phase 2 enrage attacks unlock */
  enrageAt: number;
  /** dossier flavor text */
  desc?: string;
  /** Japanese display strings */
  nameJp?: string;
  descJp?: string;
}

export const STORY_BOSSES: Record<string, BossDef> = {
  'bolt-0': {
    id: 'bolt-0',
    name: 'BOLT-0 GATE WARDEN',
    nameJp: 'ボルト-0 ゲートウォーデン',
    desc: 'Gate keeper unit. Slow and deliberate — learn the tells before it learns you.',
    descJp: '門番ユニット。鈍く、着実。先にその間合いを読め。',
    hp: 1500,
    speed: 4.2,
    scale: 1.15,
    color: 0x2a3f66,
    accent: 0x54e0ff,
    attacks: [
      { kind: 'slam', cd: 5.2, dmg: 26, windup: 1.0 },
      { kind: 'charge', cd: 8.5, dmg: 22, windup: 0.7 },
    ],
    enrageAt: 0.5,
  },
  mulch: {
    id: 'mulch',
    name: 'MULCH THE RECLAIMER',
    nameJp: 'マルチ ザ・リクレイマー',
    desc: 'Reclaimer frame built for teardown. Area-denial slams and wide shrapnel volleys.',
    descJp: '解体用リクレイマーフレーム。範囲制圧のスラムと広範囲の破片斉射。',
    hp: 1700,
    speed: 3.6,
    scale: 1.3,
    color: 0x5a4632,
    accent: 0xffa42e,
    attacks: [
      { kind: 'slam', cd: 4.6, dmg: 30, windup: 0.9 },
      { kind: 'volley', cd: 7.5, dmg: 14, windup: 0.8 },
    ],
    enrageAt: 0.45,
  },
  switchback: {
    id: 'switchback',
    name: 'SWITCHBACK COLOSSUS',
    nameJp: 'スイッチバック コロッサス',
    desc: 'Fast colossus chassis. Relentless charges — sidestep the windup, do not outrun it.',
    descJp: '高速コロッサスシャーシ。容赦ない突進——溜めを横に躱し、逃げ切ろうとするな。',
    hp: 1900,
    speed: 5.4,
    scale: 1.4,
    color: 0x27354f,
    accent: 0x7df9ff,
    attacks: [
      { kind: 'charge', cd: 6.0, dmg: 26, windup: 0.6 },
      { kind: 'slam', cd: 6.5, dmg: 30, windup: 1.1 },
      { kind: 'volley', cd: 9.0, dmg: 16, windup: 0.7 },
    ],
    enrageAt: 0.55,
  },
  'prism-9': {
    id: 'prism-9',
    name: 'PRISM-9 MIRROR WARDEN',
    nameJp: 'プリズム-9 ミラーウォーデン',
    desc: 'Mirror warden. Volley patterns rotate through its facets — the gaps are always there.',
    descJp: 'ミラーの番人。斉射パターンは面ごとに回転する——隙は必ずある。',
    hp: 1800,
    speed: 5.0,
    scale: 1.2,
    color: 0x3a2a5e,
    accent: 0xd98cff,
    attacks: [
      { kind: 'volley', cd: 5.0, dmg: 18, windup: 0.6 },
      { kind: 'slam', cd: 7.0, dmg: 28, windup: 1.0 },
      { kind: 'charge', cd: 9.0, dmg: 24, windup: 0.6 },
    ],
    enrageAt: 0.5,
  },
  'abyssal-relay': {
    id: 'abyssal-relay',
    name: 'ABYSSAL RELAY',
    nameJp: 'アビッサルリレー',
    desc: 'A relay node grown into a body. Heavy slams and sustained volleys from below.',
    descJp: '中継ノードが肉体へと育ったもの。重いスラムと下からの連続斉射。',
    hp: 2000,
    speed: 3.4,
    scale: 1.45,
    color: 0x123a4a,
    accent: 0x3fd8ff,
    attacks: [
      { kind: 'slam', cd: 5.5, dmg: 32, windup: 1.1 },
      { kind: 'volley', cd: 7.0, dmg: 16, windup: 0.9 },
    ],
    enrageAt: 0.5,
  },
  'kestrel-regent': {
    id: 'kestrel-regent',
    name: 'KESTREL FOUNDRY REGENT',
    nameJp: 'ケストレル ファウンドリーレジェント',
    desc: 'Foundry regent. Fast, aggressive, all three attack classes — respect every opening.',
    descJp: '鋳造所の摂政。高速・攻撃的・全攻撃種を使いこなす——隙は逃すな。',
    hp: 2300,
    speed: 4.6,
    scale: 1.5,
    color: 0x4a2c1a,
    accent: 0xffc46b,
    attacks: [
      { kind: 'slam', cd: 4.8, dmg: 32, windup: 0.9 },
      { kind: 'charge', cd: 7.0, dmg: 28, windup: 0.6 },
      { kind: 'volley', cd: 8.5, dmg: 18, windup: 0.7 },
    ],
    enrageAt: 0.45,
  },
  sovereign: {
    id: 'sovereign',
    name: 'SOVEREIGN — THE POLARITY KING',
    nameJp: 'ソブリン——極性の王',
    desc: 'Voss\'s apex chassis. It adapts to your rhythm mid-fight. The final polarity.',
    descJp: 'ヴォスの最高峰シャーシ。戦闘中にあなたのリズムへ適応する。最後の極性。',
    hp: 2800,
    speed: 4.8,
    scale: 1.7,
    color: 0x1c1440,
    accent: 0xff5d8f,
    attacks: [
      { kind: 'slam', cd: 4.4, dmg: 34, windup: 0.9 },
      { kind: 'charge', cd: 6.5, dmg: 30, windup: 0.6 },
      { kind: 'volley', cd: 7.5, dmg: 20, windup: 0.7 },
    ],
    enrageAt: 0.4,
  },
};

// ---- the 21 stages -----------------------------------------------------------

const L = (who: string, text: string, ja?: string): StoryLine => ({ who, text, ja });

// ---- localization helpers ----------------------------------------------------
// Campaign text is authored in English with optional Japanese overrides;
// `lang === 'ja'` (the default UI language) prefers the Japanese string.

export type StoryLang = 'ja' | 'en' | string | undefined;

export const stageName = (s: StoryStageDef, lang?: StoryLang): string =>
  (lang === 'ja' && s.nameJp) ? s.nameJp : s.name;
export const stageChapter = (s: StoryStageDef, lang?: StoryLang): string =>
  (lang === 'ja' && s.chapterJp) ? s.chapterJp : s.chapter;
export const stageRegion = (s: StoryStageDef, lang?: StoryLang): string =>
  (lang === 'ja' && s.regionJp) ? s.regionJp : s.region;
export const stageHint = (s: StoryStageDef, lang?: StoryLang): string | undefined =>
  (lang === 'ja' && s.hintJp) ? s.hintJp : s.hint;
export const stageDesc = (s: StoryStageDef, lang?: StoryLang): string | undefined =>
  (lang === 'ja' && s.descJp) ? s.descJp : s.desc;
export const lineText = (l: StoryLine, lang?: StoryLang): string =>
  (lang === 'ja' && l.ja) ? l.ja : l.text;
export const stepLabel = (s: StoryStep, lang?: StoryLang): string | undefined =>
  (lang === 'ja' && s.labelJp) ? s.labelJp : s.label;
export const bossName = (b: BossDef, lang?: StoryLang): string =>
  (lang === 'ja' && b.nameJp) ? b.nameJp : b.name;
export const bossDesc = (b: BossDef, lang?: StoryLang): string | undefined =>
  (lang === 'ja' && b.descJp) ? b.descJp : b.desc;
export const endingTitle = (e: 'normal' | 'complete' | 'secret', lang?: StoryLang): string =>
  (lang === 'ja' ? ENDING_INFO[e].titleJa ?? ENDING_INFO[e].title : ENDING_INFO[e].title);
export const endingDesc = (e: 'normal' | 'complete' | 'secret', lang?: StoryLang): string =>
  (lang === 'ja' ? ENDING_INFO[e].descJa ?? ENDING_INFO[e].desc : ENDING_INFO[e].desc);

export const STORY_STAGES: StoryStageDef[] = [
  // PROLOGUE ---------------------------------------------------------------
  {
    id: 's01-calibration', index: 1, chapter: 'PROLOGUE', region: 'TRAINING FACILITY',
    chapterJp: 'プロローグ', regionJp: '訓練施設', nameJp: 'キャリブレーション・クラッシュ',
    name: 'CALIBRATION CRASH', map: 'plaza', timeLimit: 300, enemies: 4,
    steps: [
      { type: 'clear', count: 4, label: 'SHUT DOWN THE ROGUE UNITS', labelJp: '暴走ユニットを停止せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.85], r: 5, label: 'REACH THE EXIT GATE', labelJp: '出口ゲートへ到達せよ' },
    ],
    intro: [
      L('NEMA', 'Morning, Operator. Standard calibration drill — attract, repel, rotate. Try not to break anything.', 'おはよう、オペレーター。通常のキャリブレーション訓練よ——吸引、反発、回転。壊すなよ。'),
      L('NEMA', 'Wait — the test rigs are going haywire! The whole facility just lost polarity!', '待って——試験リグが暴走してる！施設全体の極性が落ちた！'),
    ],
    outro: [
      L('NEMA', 'You made it out. …That was not a drill. Something is very wrong with the GRID.', 'よく脱出したわ。……あれは訓練じゃなかった。GRIDに重大な異常がある。'),
      L('TORQ', 'This is Torq. I am watching your feed. Get to the city — Voss is locking down central control.', 'トルクだ。君の映像を見ている。街へ向かえ——ヴォスが中央管制をロックダウンしている。'),
    ],
    hint: '磁力で金属物を動かして訓練ユニットを無力化しよう。',
    collectibles: 3,
  },

  // REGION 1 : NEON DISTRICT ----------------------------------------------
  {
    id: 's02-city-static', index: 2, chapter: 'REGION 1', region: 'NEON DISTRICT',
    chapterJp: 'リージョン1', regionJp: 'ネオン地区', nameJp: '静寂の都',
    name: 'CITY AFTER STATIC', map: 'skyline', timeLimit: 360, enemies: 5,
    steps: [
      { type: 'clear', count: 5, label: 'DISABLE THE SECURITY DRONES', labelJp: '警備ドローンを無力化せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.12], r: 6, label: 'REACH THE TRANSIT HUB', labelJp: 'トランジットハブへ到達せよ' },
    ],
    intro: [
      L('TORQ', 'Aurelia is drowning in its own machines. Security units are treating civilians as hostile.', 'オーレリアは自らの機械に溺れている。治安ユニットが民間人を敵として扱っている。'),
      L('NEMA', 'The magnetic rails are dead too. We need to reach the transit hub — stay sharp.', '磁気レールも停止している。トランジットハブへ向かうわ——気を抜かないで。'),
    ],
    outro: [
      L('TORQ', 'Voss activated CENTRAL OVERRIDE an hour ago. He thinks locking everything down will save the city.', 'ヴォスが一時間前に中央オーバーライドを起動した。全ロックダウンで街を救せると思っているらしい。'),
      L('NEMA', 'It is doing the opposite — every lockdown feeds the NULL CURRENT. We have to reach the crossing.', '逆効果よ——ロックダウンのたびにNULLカレントが強まる。連絡橋へ向かわないと。'),
    ],
    hint: '浮遊車両を磁力で足場に使い、高低差を活かして移動しよう。',
    collectibles: 4,
  },
  {
    id: 's03-broken-crossing', index: 3, chapter: 'REGION 1', region: 'NEON DISTRICT',
    chapterJp: 'リージョン1', regionJp: 'ネオン地区', nameJp: '断ち切られた連絡線',
    name: 'BROKEN CROSSING', map: 'plaza', timeLimit: 360, enemies: 6,
    steps: [
      { type: 'clear', count: 6, label: 'CLEAR THE RAIL JUNCTION', labelJp: 'レール分岐点を制圧せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'CROSS TO THE FAR PLATFORM', labelJp: '対岸のプラットフォームへ渡れ' },
      { type: 'collect', kind: 'archive', count: 2, label: 'RECOVER ARCHIVE DATA (2)', labelJp: 'アーカイブデータを回収せよ (2)' },
    ],
    intro: [
      L('TORQ', 'The crossing collapsed when the rail polarity flipped. The far side is our only route north.', 'レールの極性反転で連絡橋が崩落した。対岸が北への唯一のルートだ。'),
      L('NEMA', 'There are maintenance panels along the way — magnetize debris into a path if you need one.', '途中に保守パネルがあるわ——必要なら瓦礫を磁化して道を作れる。'),
    ],
    outro: [
      L('NEMA', 'Found an old routing log — the GRID used to heal itself. That was before Voss centralized everything.', '古い経路ログを見つけた——GRIDは自らを癒やしていた。ヴォスが一元化する前の話だけど。'),
      L('TORQ', 'Energy control facility is next. Something big is guarding the gate.', '次はエネルギー管制施設だ。門を何か大きなものが守っている。'),
    ],
    hint: '崩れた経路は金属片を磁力で並べて渡ろう。',
    collectibles: 4,
  },
  {
    id: 's04-bolt0', index: 4, chapter: 'REGION 1', region: 'NEON DISTRICT',
    chapterJp: 'リージョン1', regionJp: 'ネオン地区', nameJp: 'ボルト-0 ゲートウォーデン',
    name: 'BOLT-0 GATE WARDEN', map: 'factory', timeLimit: 420, enemies: 3,
    steps: [
      { type: 'clear', count: 3, label: 'BREACH THE PERIMETER', labelJp: '外周を突破せよ' },
      { type: 'boss', label: 'DESTROY BOLT-0 GATE WARDEN', labelJp: 'ボルト-0を撃破せよ' },
    ],
    boss: 'bolt-0',
    intro: [
      L('TORQ', 'BOLT-0. Pre-war gate security, still running on autopilot. Its shield eats anything we throw at it.', 'ボルト-0。戦前の門番で、いまだ自動運転中だ。盾はこちらの攻撃を何でも喰らう。'),
      L('NEMA', 'Its polarity field is scrambled by the NULL CURRENT — that is our opening. Hit it when it staggers.', 'NULLカレントで極性フィールドが乱れている——そこが隙よ。怯んだ瞬間を狙って。'),
    ],
    outro: [
      L('NEMA', 'We pulled the district control data. The anomaly is not an accident — it is a feedback loop.', '地区管制データを回収した。異常は事故じゃない——フィードバックループなの。'),
      L('KIRI', '…You are the Operator, are not you. I am Kiri. I need to tell you something about the GRID before you go further.', '……あなたがオペレーターね。私はキリ。この先に進む前に、GRIDについて話さなきゃいけないことがあるの。'),
    ],
    hint: 'ボスのスラム予告を避け、隙を突いて攻撃しよう。',
    collectibles: 4,
  },

  // REGION 2 : SCRAP ORCHARD ----------------------------------------------
  {
    id: 's05-scrap-fields', index: 5, chapter: 'REGION 2', region: 'SCRAP ORCHARD',
    chapterJp: 'リージョン2', regionJp: 'スクラップ・オーチャード', nameJp: 'スクラップ・フィールド',
    name: 'THE SCRAP FIELDS', map: 'ironharbor', timeLimit: 360, enemies: 6,
    steps: [
      { type: 'clear', count: 6, label: 'DISMANTLE THE SALVAGE PACKS', labelJp: '回収パックを解体せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE SORTING CRANE', labelJp: '選別クレーンへ到達せよ' },
      { type: 'collect', kind: 'flux', count: 2, label: 'RECOVER FLUX FRAGMENTS (2)', labelJp: 'フラックス片を回収せよ (2)' },
    ],
    intro: [
      L('NEMA', 'The scrap fields are a magnet playground — everything here answers to polarity.', 'スクラップフィールドは磁力の遊び場よ——ここでは全てが極性に反応する。'),
      L('TORQ', 'Reclaimers are stripping the district for parts. Thin them out and get to the crane.', 'リクレイマーどもが地区を部品狩りしている。数を減らしてクレーンへ向かえ。'),
    ],
    outro: [
      L('NEMA', 'Half this scrap was once GRID infrastructure. Voss is stripping the city bare to feed the core.', 'この廃材の半分はかつてGRIDの基盤だった。ヴォスが街を裸にしてコアを養っているの。'),
      L('TORQ', 'Assembly plant ahead. Watch the conveyors — they are still running on dead logic.', '先は組立工場だ。コンベアに注意——死んだ論理のまま動いている。'),
    ],
    hint: '大量の廃材を磁力で集め、足場や武器に変えよう。',
    collectibles: 5,
  },
  {
    id: 's06-assembly-maze', index: 6, chapter: 'REGION 2', region: 'SCRAP ORCHARD',
    chapterJp: 'リージョン2', regionJp: 'スクラップ・オーチャード', nameJp: 'アセンブリ・メイズ',
    name: 'ASSEMBLY MAZE', map: 'factory', timeLimit: 420, enemies: 7,
    steps: [
      { type: 'clear', count: 7, label: 'SHUT DOWN THE ASSEMBLY LINE', labelJp: '組立ラインを停止せよ' },
      { type: 'survive', seconds: 30, label: 'HOLD THE LINE FOR 30s', labelJp: '30秒間ラインを死守せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE EXIT CONVEYOR', labelJp: '出口コンベアへ到達せよ' },
    ],
    intro: [
      L('TORQ', 'The line never stopped. It is building things nobody ordered — we need to reach the far side.', 'ラインは止まらない。誰も注文していないものを造り続けている——向こう側へ抜けるぞ。'),
      L('NEMA', 'The arms are slow but the press zones are lethal. Keep moving.', 'アームは遅いがプレス区域は致命的よ。動き続けて。'),
    ],
    outro: [
      L('NEMA', 'The line was fabricating containment cells. Kiri was right — someone knew this was coming.', 'ラインは封じ込めセルを製造していた。キリの言う通り——誰かがこれを予見していたの。'),
      L('TORQ', 'Deepest part of the orchard. The RECLAIMER is awake.', 'オーチャードの最深部だ。リクレイマーが目覚めている。'),
    ],
    hint: 'コンベアと機械アームの間を縫って進もう。',
    collectibles: 5,
  },
  {
    id: 's07-mulch', index: 7, chapter: 'REGION 2', region: 'SCRAP ORCHARD',
    chapterJp: 'リージョン2', regionJp: 'スクラップ・オーチャード', nameJp: 'マルチ・ザ・リクレイマー',
    name: 'MULCH THE RECLAIMER', map: 'foundry', timeLimit: 480, enemies: 4,
    steps: [
      { type: 'clear', count: 4, label: 'CLEAR THE FEED DECK', labelJp: '投入デッキを制圧せよ' },
      { type: 'boss', label: 'DESTROY MULCH THE RECLAIMER', labelJp: 'マルチを撃破せよ' },
    ],
    boss: 'mulch',
    intro: [
      L('NEMA', 'MULCH eats scrap and grows. Every part it swallows makes it stronger — starve it.', 'マルチは廃材を喰らって育つ。呑み込むたびに強くなる——飢えさせろ。'),
      L('TORQ', 'It can change shape mid-fight. Do not commit to one attack pattern.', '戦闘中に形を変える。一つの攻撃パターンに固執するな。'),
    ],
    outro: [
      L('NEMA', 'It was built to break machines down for the GRID. Now the GRID broke it down instead.', 'GRIDのために機械を解体するために造られた。今度はGRIDがそれを解体したわ。'),
      L('TORQ', 'Skyrail next. The city above the clouds — try not to fall.', '次はスカイレイルだ。雲の上の街——落ちないようにな。'),
    ],
    hint: '遠距離攻撃と接近戦を使い分け、スラムの予告を確認しよう。',
    collectibles: 5,
  },

  // REGION 3 : SKYRAIL EXPANSE ---------------------------------------------
  {
    id: 's08-above-clouds', index: 8, chapter: 'REGION 3', region: 'SKYRAIL EXPANSE',
    chapterJp: 'リージョン3', regionJp: 'スカイレイル区', nameJp: '雲の上',
    name: 'ABOVE THE CLOUDS', map: 'summit', timeLimit: 360, enemies: 6,
    steps: [
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE SKY DOCK', labelJp: 'スカイドックへ到達せよ' },
      { type: 'clear', count: 6, label: 'DISABLE THE SKY PATROL', labelJp: '空中哨戒を無力化せよ' },
      { type: 'collect', kind: 'emblem', count: 1, label: 'FIND THE HIDDEN EMBLEM', labelJp: '隠しエンブレムを見つけよ' },
    ],
    intro: [
      L('TORQ', 'The skyrail network is the GRID\'s bloodstream. Every car up here is a potential weapon.', 'スカイレイル網はGRIDの血流だ。ここでは全ての車両が武器になりうる。'),
      L('NEMA', 'Mind the edges. Falling is recoverable but it costs time.', '淵に気をつけて。落ちても助かるけど、時間をロスするわ。'),
    ],
    outro: [
      L('NEMA', 'You found the district emblem — rare. The patrol logs mention a mobile platform…', '地区のエンブレムを見つけたわ——珍しい。哨戒ログに移動プラットフォームの記述がある……'),
      L('TORQ', 'The transport line is next. Everything on it is moving — including us, if we are lucky.', '次は輸送ラインだ。あそこでは全てが動いている——運が良ければ、我々もな。'),
    ],
    hint: '高所での磁力移動が鍵。落下しても復帰ルートはある。',
    collectibles: 5,
  },
  {
    id: 's09-moving-horizon', index: 9, chapter: 'REGION 3', region: 'SKYRAIL EXPANSE',
    chapterJp: 'リージョン3', regionJp: 'スカイレイル区', nameJp: '移動する地平線',
    name: 'MOVING HORIZON', map: 'ocean', timeLimit: 420, enemies: 7,
    steps: [
      { type: 'clear', count: 7, label: 'BOARDING ACTION — CLEAR THE DECK', labelJp: '強行乗り込み——甲板を制圧せよ' },
      { type: 'survive', seconds: 25, label: 'HOLD THE CARRIAGE', labelJp: '車両を死守せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE NEXT PLATFORM', labelJp: '次のプラットフォームへ到達せよ' },
    ],
    intro: [
      L('TORQ', 'Freight line still running on autopilot. Hostiles are using the moving decks as cover.', '貨物ラインは自動運転のままだ。敵が動く甲板を遮蔽に使っている。'),
      L('NEMA', 'Time your crossings — the platform shifts under you.', '渡るタイミングを計って——足場は絶えず動いているわ。'),
    ],
    outro: [
      L('NEMA', 'The routing core for the whole skyrail is ahead. If we take it, the sky opens up.', 'スカイレイル全体のルーティングコアが先にある。奪えば空が開けるわ。'),
      L('TORQ', 'Something enormous is guarding it. The COLOSSUS.', '何か巨大なものがそれを守っている。コロッサスだ。'),
    ],
    hint: '動く足場の上で戦おう。磁力で足場を固定するのも有効。',
    collectibles: 5,
  },
  {
    id: 's10-switchback', index: 10, chapter: 'REGION 3', region: 'SKYRAIL EXPANSE',
    chapterJp: 'リージョン3', regionJp: 'スカイレイル区', nameJp: 'スイッチバック・コロッサス',
    name: 'SWITCHBACK COLOSSUS', map: 'skyline', timeLimit: 480, enemies: 4,
    steps: [
      { type: 'clear', count: 4, label: 'REACH THE RAIL HUB', labelJp: 'レイルハブへ到達せよ' },
      { type: 'boss', label: 'DESTROY SWITCHBACK COLOSSUS', labelJp: 'コロッサスを撃破せよ' },
    ],
    boss: 'switchback',
    intro: [
      L('TORQ', 'The COLOSSUS controls every rail in this sector. It can reverse the lines mid-fight.', 'コロッサスがこの区画の全レールを支配している。戦闘中に路線を逆転できる。'),
      L('NEMA', 'Its carriages are separate targets — break them to expose the core.', '車両は別個の標的よ——壊せばコアが剥き出しになる。'),
    ],
    outro: [
      L('NEMA', 'Skyrail data secured. Next stop: the archive — where the GRID keeps its memories.', 'スカイレイルのデータを確保。次はアーカイブ——GRIDが記憶を保管する場所よ。'),
      L('KIRI', 'I have been decoding the archive from here. There is something you need to see — about me.', 'ここからアーカイブを解読していたの。あなたに見てほしいものがある——私についての。'),
    ],
    hint: '高速で突進してくる。スラム予告とチャージに注意。',
    collectibles: 5,
  },

  // REGION 4 : PRISM ARCHIVE -----------------------------------------------
  {
    id: 's11-reflection-room', index: 11, chapter: 'REGION 4', region: 'PRISM ARCHIVE',
    chapterJp: 'リージョン4', regionJp: 'プリズム・アーカイブ', nameJp: 'リフレクション・ルーム',
    name: 'REFLECTION ROOM', map: 'vanta', timeLimit: 420, enemies: 6,
    steps: [
      { type: 'clear', count: 6, label: 'CALIBRATE THE OPTICS', labelJp: '光学系を調整せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE DATA VAULT', labelJp: 'データヴォールトへ到達せよ' },
      { type: 'collect', kind: 'archive', count: 2, label: 'RECOVER ARCHIVE DATA (2)', labelJp: 'アーカイブデータを回収せよ (2)' },
    ],
    intro: [
      L('KIRI', 'The archive stores every GRID decision ever made. The reflections here are… unstable.', 'アーカイブはGRIDの全決定を保管している。ここの反射は……不安定なの。'),
      L('TORQ', 'Unstable or not, the vault is our next objective. Watch for duplicates.', '不安定でもヴォールトが次の目標だ。複製に注意しろ。'),
    ],
    outro: [
      L('KIRI', 'The vault logs reference a researcher — K. Hoshino. That was my designation, years ago.', 'ヴォールトのログに研究者の名がある——K・ホシノ。何年も前の、私のコードネームよ。'),
      L('NEMA', 'Kiri designed the distributed GRID. She proposed it. Voss rejected it. And now look where we are.', 'キリは分散型GRIDを設計した。提案したの。ヴォスが却下した。そして今、私たちはここにいる。'),
    ],
    hint: '光るパネルと磁力を組み合わせて経路を作ろう。',
    collectibles: 6,
  },
  {
    id: 's12-prism-network', index: 12, chapter: 'REGION 4', region: 'PRISM ARCHIVE',
    chapterJp: 'リージョン4', regionJp: 'プリズム・アーカイブ', nameJp: 'プリズム・ネットワーク',
    name: 'PRISM NETWORK', map: 'vanta', timeLimit: 420, enemies: 7,
    steps: [
      { type: 'clear', count: 7, label: 'SYNC THE NETWORK NODES', labelJp: 'ネットワークノードを同期せよ' },
      { type: 'survive', seconds: 30, label: 'DEFEND THE CORE NODE', labelJp: 'コアノードを防衛せよ' },
      { type: 'collect', kind: 'flux', count: 2, label: 'RECOVER FLUX FRAGMENTS (2)', labelJp: 'フラックス片を回収せよ (2)' },
    ],
    intro: [
      L('KIRI', 'Each node routes a slice of GRID memory. Reconnecting them will reveal the truth.', '各ノードはGRID記憶の一部を中継している。再接続すれば真実が見えるわ。'),
      L('TORQ', 'The archive defenses are waking up. Expect mirror tricks.', 'アーカイブの防衛機構が目覚めている。鏡のトリックを覚悟しろ。'),
    ],
    outro: [
      L('KIRI', 'The network shows the original design — six independent regions, one shared protocol.', 'ネットワークがオリジナル設計を示している——六つの独立した地域、一本の共有プロトコル。'),
      L('NEMA', 'Voss fused them into one core. One failure point. That is why everything is collapsing.', 'ヴォスはそれらを一つのコアに融合した。単一障害点。だから全てが崩壊しているの。'),
    ],
    hint: '複数の光路を同時に繋ぐと効率が上がる。',
    collectibles: 6,
  },
  {
    id: 's13-prism-9', index: 13, chapter: 'REGION 4', region: 'PRISM ARCHIVE',
    chapterJp: 'リージョン4', regionJp: 'プリズム・アーカイブ', nameJp: 'プリズム-9 ミラーウォーデン',
    name: 'PRISM-9 MIRROR WARDEN', map: 'summit', timeLimit: 480, enemies: 4,
    steps: [
      { type: 'clear', count: 4, label: 'ENTER THE CENTRAL LAB', labelJp: '中央研究所へ侵入せよ' },
      { type: 'boss', label: 'DESTROY PRISM-9 MIRROR WARDEN', labelJp: 'プリズム-9を撃破せよ' },
    ],
    boss: 'prism-9',
    intro: [
      L('KIRI', 'PRISM-9 guards the archive\'s core. It reflects everything — including your attacks.', 'プリズム-9がアーカイブのコアを守っている。全てを反射する——君の攻撃も。'),
      L('TORQ', 'It has decoys. Watch which one bleeds.', '囮がいる。どれが血を流すか見極めろ。'),
    ],
    outro: [
      L('KIRI', 'I remember building PRISM-9. It was meant to protect the archive, not the system that betrayed us.', 'プリズム-9を造ったのを覚えている。アーカイブを守るためだった——私たちを裏切ったシステムのためじゃない。'),
      L('TORQ', 'The deep current facility is next. Pressure, cold, and something very old.', '次は深層海流施設だ。圧力と冷気、そして何かとても古いものが待っている。'),
    ],
    hint: '分身に注意。本物を見極めて攻撃しよう。',
    collectibles: 6,
  },

  // REGION 5 : DEEP CURRENT -----------------------------------------------
  {
    id: 's14-submerged', index: 14, chapter: 'REGION 5', region: 'DEEP CURRENT',
    chapterJp: 'リージョン5', regionJp: '深層海流', nameJp: 'サブマージド',
    name: 'SUBMERGED', map: 'ocean', timeLimit: 420, enemies: 6,
    steps: [
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE PRESSURE LOCK', labelJp: '圧力ロックへ到達せよ' },
      { type: 'clear', count: 6, label: 'CLEAR THE FLOODGATES', labelJp: '水門を制圧せよ' },
      { type: 'collect', kind: 'archive', count: 2, label: 'RECOVER ARCHIVE DATA (2)', labelJp: 'アーカイブデータを回収せよ (2)' },
    ],
    intro: [
      L('NEMA', 'Below the waves the GRID runs on ocean thermal energy. Everything is… heavy down here.', '波の下ではGRIDは海洋熱エネルギーで動いている。こっちは……全てが重いの。'),
      L('TORQ', 'The pressure system is failing. If it goes, the whole district floods — literally.', '圧力システムが故障しつつある。壊れたら地区ごと水没する——文字通りな。'),
    ],
    outro: [
      L('NEMA', 'The deep current logs show Voss knew about the sync failure months ago.', '深層海流のログが示す——ヴォスは数ヶ月前から同期障害を知っていた。'),
      L('TORQ', 'He chose central control anyway. We need the pressure system online — now.', 'それでも彼は中央管制を選んだ。圧力システムを復旧させる——今すぐだ。'),
    ],
    hint: '水中では磁力の届く範囲が変わる。近距離で操作しよう。',
    collectibles: 6,
  },
  {
    id: 's15-pressure-system', index: 15, chapter: 'REGION 5', region: 'DEEP CURRENT',
    chapterJp: 'リージョン5', regionJp: '深層海流', nameJp: 'プレッシャー・システム',
    name: 'PRESSURE SYSTEM', map: 'frostline', timeLimit: 480, enemies: 7,
    steps: [
      { type: 'clear', count: 7, label: 'REBOOT THE PUMP ARRAY', labelJp: 'ポンプ群を再起動せよ' },
      { type: 'survive', seconds: 35, label: 'HOLD AGAINST THE SWARM', labelJp: '群れの攻撃を耐え抜け' },
      { type: 'collect', kind: 'flux', count: 2, label: 'RECOVER FLUX FRAGMENTS (2)', labelJp: 'フラックス片を回収せよ (2)' },
    ],
    intro: [
      L('TORQ', 'The pumps drive the entire cooling loop. Lose them and the core overheats.', 'ポンプは冷却ループ全体を駆動している。失えばコアが過熱する。'),
      L('NEMA', 'Cold here slows everything — including you. Keep the magnet tight.', 'ここの寒さは全てを鈍らせる——君も含めて。磁力をしっかり保って。'),
    ],
    outro: [
      L('NEMA', 'Pressure restored. The relay at the bottom is the last gate before the foundry.', '圧力を回復した。底にあるリレーが鋳造所への最後の門よ。'),
      L('KIRI', 'The ABYSSAL RELAY. It has been broadcasting the NULL CURRENT signal for weeks.', 'アビッサルリレー。数週間前からNULLカレント信号を発信し続けているの。'),
    ],
    hint: '冷気で動きが重い。回復を計画的に使おう。',
    collectibles: 6,
  },
  {
    id: 's16-abyssal-relay', index: 16, chapter: 'REGION 5', region: 'DEEP CURRENT',
    chapterJp: 'リージョン5', regionJp: '深層海流', nameJp: 'アビッサルリレー',
    name: 'ABYSSAL RELAY', map: 'ocean', timeLimit: 480, enemies: 4,
    steps: [
      { type: 'clear', count: 4, label: 'REACH THE RELAY CORE', labelJp: 'リレーコアへ到達せよ' },
      { type: 'boss', label: 'DESTROY ABYSSAL RELAY', labelJp: 'アビッサルリレーを撃破せよ' },
    ],
    boss: 'abyssal-relay',
    intro: [
      L('KIRI', 'The relay amplifies whatever it hears. Right now it is screaming NULL CURRENT.', 'リレーは聞こえるもの全てを増幅する。今はNULLカレントを叫んでいるの。'),
      L('TORQ', 'Its armor is rated for deep sea pressure. We hit it until the sea pushes back.', '装甲は深海圧に耐える等級だ。海が押し返すまで叩き続けるぞ。'),
    ],
    outro: [
      L('NEMA', 'Five of six data cores recovered. Only the foundry remains.', '六つのデータコアのうち五つを回収。残るは鋳造所だけ。'),
      L('TORQ', 'Voss is waiting at the heartline. Finish this — then we end this.', 'ヴォスはハートラインで待っている。これを終わらせて——それから終わらせる。'),
    ],
    hint: '重装甲ボス。装甲の隙を狙い、スラムを避けよう。',
    collectibles: 6,
  },

  // REGION 6 : CROWN FOUNDRY ----------------------------------------------
  {
    id: 's17-forge-entrance', index: 17, chapter: 'REGION 6', region: 'CROWN FOUNDRY',
    chapterJp: 'リージョン6', regionJp: 'クラウン・ファウンドリ', nameJp: '鋳造所の入口',
    name: 'FORGE ENTRANCE', map: 'foundry', timeLimit: 420, enemies: 8,
    steps: [
      { type: 'clear', count: 8, label: 'SHUT DOWN THE FORGE LINE', labelJp: '鋳造ラインを停止せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE CONTROL TOWER', labelJp: '管制塔へ到達せよ' },
      { type: 'collect', kind: 'archive', count: 2, label: 'RECOVER ARCHIVE DATA (2)', labelJp: 'アーカイブデータを回収せよ (2)' },
    ],
    intro: [
      L('NEMA', 'This is where the GRID\'s hearts are forged. Everything here is built to be unbreakable.', 'ここはGRIDの心臓が鍛造される場所。ここの全ては壊せないよう造られている。'),
      L('TORQ', 'It was built to be unbreakable by machines. You are not a machine.', '機械には壊せないよう造られた。君は機械じゃない。'),
    ],
    outro: [
      L('KIRI', 'The foundry logs are the last piece — Voss has been lying to the board for years.', '鋳造所のログが最後のピース——ヴォスは何年も理事会に嘘をついていた。'),
      L('NEMA', 'He knows we are coming. The KESTREL REGENT is his last line of defense.', '彼は我々が来るのを知っている。ケストレル・レジェントが最後の防衛線よ。'),
    ],
    hint: 'これまでのギミックが複合している。冷静に一つずつ解こう。',
    collectibles: 7,
  },
  {
    id: 's18-control-tower', index: 18, chapter: 'REGION 6', region: 'CROWN FOUNDRY',
    chapterJp: 'リージョン6', regionJp: 'クラウン・ファウンドリ', nameJp: '管制塔',
    name: 'THE CONTROL TOWER', map: 'skyline', timeLimit: 480, enemies: 8,
    steps: [
      { type: 'clear', count: 8, label: 'ASCEND THE TOWER', labelJp: '塔を登れ' },
      { type: 'survive', seconds: 30, label: 'HOLD THE SUMMIT', labelJp: '頂上を死守せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE REGENT\'S THRESHOLD', labelJp: 'レジェントの間へ到達せよ' },
    ],
    intro: [
      L('TORQ', 'The tower climbs straight into the foundry core. Every floor is a different trap.', '塔は鋳造コアへ真っ直ぐ登る。各階が異なる罠だ。'),
      L('NEMA', 'Voss\'s defenses are personalized — he studied all of us. Especially you.', 'ヴォスの防衛はパーソナライズされている——我々全員を研究したの。特に君を。'),
    ],
    outro: [
      L('KIRI', 'This is it. Beyond this door is the REGENT — and then the HEARTLINE.', 'これが最後。あの扉の先にはレジェント——そしてハートライン。'),
      L('NEMA', 'One more boss. Then we take back the world.', 'あと一体のボス。それから世界を取り戻すわ。'),
    ],
    hint: '高所戦。落下に注意しつつ、磁力で足場を作ろう。',
    collectibles: 7,
  },
  {
    id: 's19-kestrel', index: 19, chapter: 'REGION 6', region: 'CROWN FOUNDRY',
    chapterJp: 'リージョン6', regionJp: 'クラウン・ファウンドリ', nameJp: 'ケストレル・ファウンドリーレジェント',
    name: 'KESTREL FOUNDRY REGENT', map: 'foundry', timeLimit: 540, enemies: 5,
    steps: [
      { type: 'clear', count: 5, label: 'BREACH THE FOUNDRY FLOOR', labelJp: '鋳造フロアを突破せよ' },
      { type: 'boss', label: 'DESTROY KESTREL FOUNDRY REGENT', labelJp: 'ケストレルを撃破せよ' },
    ],
    boss: 'kestrel-regent',
    intro: [
      L('NEMA', 'The REGENT was Voss\'s answer to every threat we could bring. It rebuilds itself.', 'レジェントはヴォスが我々の脅威への回答として造ったもの。自己再構築する。'),
      L('TORQ', 'Break its arms first — it cannot rebuild what it cannot reach.', 'まず腕を破壊しろ——届かないものは再構築できない。'),
    ],
    outro: [
      L('KIRI', 'Six data cores. The HEARTLINE is exposed. Voss is there — waiting.', '六つのデータコア。ハートラインが露出した。ヴォスはそこに——待っている。'),
      L('TORQ', 'He will not surrender easily. He believes he is saving the world.', '簡単には降伏しないだろう。世界を救っていると信じているからな。'),
    ],
    hint: '再構築するボス。攻撃の隙を逃さず、連携して削ろう。',
    collectibles: 7,
  },

  // FINAL : HEARTLINE CORE -----------------------------------------------
  {
    id: 's20-zero-current', index: 20, chapter: 'FINAL', region: 'HEARTLINE CORE',
    chapterJp: '最終章', regionJp: 'ハートライン・コア', nameJp: 'ゼロ・カレント',
    name: 'ZERO CURRENT', map: 'vanta', timeLimit: 480, enemies: 8,
    steps: [
      { type: 'clear', count: 8, label: 'STABILIZE THE SIX REGIONS', labelJp: '六つの地域を安定化せよ' },
      { type: 'collect', kind: 'archive', count: 3, label: 'CONNECT ALL DATA CORES (3)', labelJp: '全データコアを接続せよ (3)' },
      { type: 'survive', seconds: 40, label: 'HOLD THE CORE STABLE', labelJp: 'コアの安定を40秒維持せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.5], r: 7, label: 'REACH THE SOVEREIGN', labelJp: 'ソブリンへ到達せよ' },
    ],
    intro: [
      L('KIRI', 'The heartline is a single point of failure by design. Voss made it that way.', 'ハートラインは設計上の単一障害点。ヴォスがそう造ったの。'),
      L('TORQ', 'We reconnect the six regions here — then the system can heal itself again.', 'ここで六つの地域を再接続する——そうすればシステムは再び自らを癒やせる。'),
      L('NEMA', 'Voss knows. He is coming. This is the last fight.', 'ヴォスは知っている。彼が来る。これが最後の戦いよ。'),
    ],
    outro: [
      L('VOSS', 'You should not have come this far. Central control was the only way to prevent another collapse.', 'ここまで来るべきではなかった。中央管制こそが再崩壊を防ぐ唯一の道だった。'),
      L('KIRI', 'He is not wrong about the danger — only about the cure. Distributed. Six regions. That is the cure.', '危険については間違っていない——間違っているのは治療法だけ。分散。六つの地域。それが治療法。'),
    ],
    hint: 'すべての操作がここで試される。落ち着いて進もう。',
    collectibles: 8,
  },
  {
    id: 's21-last-polarity', index: 21, chapter: 'FINAL', region: 'HEARTLINE CORE',
    chapterJp: '最終章', regionJp: 'ハートライン・コア', nameJp: '最後の極性',
    name: 'THE LAST POLARITY', map: 'summit', timeLimit: 600, enemies: 5,
    steps: [
      { type: 'clear', count: 5, label: 'BREACH THE FINAL SANCTUM', labelJp: '最終聖域を突破せよ' },
      { type: 'boss', label: 'DEFEAT THE SOVEREIGN', labelJp: 'ソブリンを倒せ' },
    ],
    boss: 'sovereign',
    intro: [
      L('VOSS', 'I am Voss. Director of the AURORA GRID. I centralized the network because I watched it fail once before.', '私はヴォス。オーロラGRIDのディレクターだ。ネットワークを一元化したのは、一度その崩壊を見たからだ。'),
      L('VOSS', 'Every calculation says you cannot win. But you are not a calculation. You are the Operator.', '全ての計算があなたの勝利を否定する。だがあなたは計算じゃない。オペレーターだ。'),
      L('NEMA', 'He is bigger than anything we have faced. Use everything — every magnet, every trick.', 'これまでの何よりも大きい。全てを使え——全ての磁力、全ての技を。'),
    ],
    outro: [
      L('VOSS', '…You were right. The system was never meant to be one thing. I could not let go — I thought letting go meant losing everything.', '……お前が正しかった。システムは一つのものになるために造られたのではない。手放せなかった——手放すことは全てを失うことだと思っていた。'),
      L('KIRI', 'The six regions are reconnecting. The GRID will heal — not perfectly, but enough.', '六つの地域が再接続されている。GRIDは癒える——完璧じゃないが、十分に。'),
      L('NEMA', 'We did it. The world has its polarity back. …Good work, Operator.', 'やったわ。世界に極性が戻った。……よくやった、オペレーター。'),
      L('TORQ', 'Aurelia is rebuilding. There will be work for operators like us — always.', 'オーレリアは再建中だ。我々のようなオペレーターの仕事は——いつまでもある。'),
    ],
    hint: '最終決戦。フェーズが変わるたびに戦い方を変えよう。',
    collectibles: 8,
  },

  // ======================================================================
  // EPILOGUE — post-collapse remnant actions. The GRID is stable but rogue
  // machine fragments still drift the old routes; clear them to truly finish
  // the restoration. 11 stages: sprint ops, remnant purges, boss reprises.
  // ======================================================================
  {
    id: 's31-tailwind-sweep', index: 22, chapter: 'EPILOGUE', region: 'NEON DISTRICT',
    chapterJp: 'エピローグ', regionJp: 'ネオン地区', nameJp: 'テイルウィンド掃討',
    name: 'TAILWIND SWEEP', map: 'plaza', timeLimit: 240, enemies: 3,
    steps: [
      { type: 'reach', pos: [0.3, 1.2, 0.3], r: 5, label: 'SWEEP SECTOR A', labelJp: 'セクターAを掃討せよ' },
      { type: 'reach', pos: [0.7, 1.2, 0.35], r: 5, label: 'SWEEP SECTOR B', labelJp: 'セクターBを掃討せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.8], r: 5, label: 'SWEEP SECTOR C', labelJp: 'セクターCを掃討せよ' },
      { type: 'clear', count: 3, label: 'DISABLE REMNANT DRONES', labelJp: '残存ドローンを無力化せよ' },
    ],
    intro: [
      L('NEMA', 'Postscript, Operator: the GRID healed, but a few remnant machines never got the memo. Light work — three sectors, move fast.', '追伸よ、オペレーター：GRIDは癒えたけど、連絡を受け取らなかった残存機械がまだいるの。軽い仕事よ——三区画、急いで。'),
    ],
    outro: [
      L('TORQ', 'Sectors clear. That is the whole job — the city finally sleeps without machine ghosts in the vents.', '区画クリア。仕事はそれだけ——街はついに、換気口の機械の亡霊なしで眠れる。'),
    ],
    hint: '移動主体のショートステージ。レールとスイングで駆け抜けよう。',
    hintJp: '移動主体のショートステージ。レールとスイングで駆け抜けよう。',
    collectibles: 3,
  },
  {
    id: 's32-static-bloom', index: 23, chapter: 'EPILOGUE', region: 'SCRAP ORCHARD',
    chapterJp: 'エピローグ', regionJp: 'スクラップ・オーチャード', nameJp: '静電の開花',
    name: 'STATIC BLOOM', map: 'factory', timeLimit: 300, enemies: 4,
    steps: [
      { type: 'clear', count: 4, label: 'PURGE THE STATIC NESTS', labelJp: '静電の巣を一掃せよ' },
      { type: 'collect', kind: 'flux', count: 2, label: 'RECOVER FLUX COILS (2)', labelJp: 'フラックスコイルを回収せよ (2)' },
      { type: 'reach', pos: [0.5, 1.2, 0.88], r: 6, label: 'REACH THE RECLAIM GATE', labelJp: 'リクレイムゲートへ到達せよ' },
    ],
    intro: [
      L('KIRI', 'The orchard still grows dead machines where the polarity died. They bloom static now — pretty, and hungry.', '果樹園には今も、極性が死んだ場所に機械の死骸が実る。今は静電気を咲かせている——綺麗だけど、飢えてる。'),
    ],
    outro: [
      L('NEMA', 'Nests cleared. The orchard can compost in peace now.', '巣は一掃したわ。果樹園はこれで静かに堆肥になれる。'),
    ],
    hint: '静電フィールドで視界が歪む。音と動きで敵を捉えよう。',
    collectibles: 4,
  },
  {
    id: 's33-iron-circuit', index: 24, chapter: 'EPILOGUE', region: 'CROWN FOUNDRY',
    chapterJp: 'エピローグ', regionJp: 'クラウン・ファウンドリ', nameJp: '鉄の回路',
    name: 'IRON CIRCUIT', map: 'ironharbor', timeLimit: 420, enemies: 6,
    steps: [
      { type: 'clear', count: 4, label: 'CUT THE REMNANT LINE', labelJp: '残存回路を切断せよ' },
      { type: 'survive', seconds: 30, label: 'HOLD THE HARBOUR LINE', labelJp: '港のラインを30秒死守せよ' },
      { type: 'clear', count: 3, label: 'FINISH THE SWEEP', labelJp: '掃討を完了せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE DRY DOCK', labelJp: 'ドライドックへ到達せよ' },
    ],
    intro: [
      L('TORQ', 'Harbor still runs an old alloy line — it will not stop until we cut it. Expect resistance: the line defends itself.', '港ではまだ古い合金回路が動いている——切るまで止まらない。抵抗を覚悟して：回路は自らを守る。'),
    ],
    outro: [
      L('KIRI', 'Circuit dead. The harbor cranes will rest tonight — first time in years.', '回路は停止。港のクレーンが今夜は休める——何年ぶりかのことだ。'),
    ],
    hint: '防衛フェーズあり。高所から敵を捌きつつ耐え抜こう。',
    collectibles: 5,
  },
  {
    id: 's34-cloud-descent', index: 25, chapter: 'EPILOGUE', region: 'SKYRAIL EXPANSE',
    chapterJp: 'エピローグ', regionJp: 'スカイレイル・エクスパン', nameJp: '雲の下降',
    name: 'CLOUD DESCENT', map: 'summit', timeLimit: 300, enemies: 3,
    steps: [
      { type: 'reach', pos: [0.25, 1.2, 0.7], r: 6, label: 'DESCEND THE WEST FACE', labelJp: '西壁を下降せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.45], r: 6, label: 'CROSS THE CLOUD DECK', labelJp: '雲の甲板を渡れ' },
      { type: 'reach', pos: [0.75, 1.2, 0.25], r: 6, label: 'REACH THE LOWER SPIRE', labelJp: '下層スパイアへ到達せよ' },
      { type: 'collect', kind: 'flux', count: 1, label: 'RECOVER A FLUX CELL', labelJp: 'フラックスセルを回収せよ' },
    ],
    intro: [
      L('NEMA', 'A skiff route collapsed up here — the descent path is all that is left. Pure movement drill, Operator. Do not look down.', 'ここのスキフ航路が崩落したわ——下降路だけが残ってる。純粋な移動訓練よ、オペレーター。下を見ないで。'),
    ],
    outro: [
      L('TORQ', 'You flew that like you were born to it. The route is marked — skiffs can run it again.', 'まるで生まれつきのように飛んだな。航路は記録した——スキフがまた走れる。'),
    ],
    hint: '長距離トラバース主体。アンカー連鎖を切らさないこと。',
    collectibles: 3,
  },
  {
    id: 's35-archive-ghost', index: 26, chapter: 'EPILOGUE', region: 'PRISM ARCHIVE',
    chapterJp: 'エピローグ', regionJp: 'プリズム・アーカイブ', nameJp: 'アーカイブの亡霊',
    name: 'ARCHIVE GHOST', map: 'vanta', timeLimit: 360, enemies: 5,
    steps: [
      { type: 'collect', kind: 'archive', count: 2, label: 'RECOVER LOST ARCHIVES (2)', labelJp: '失われたアーカイブを回収せよ (2)' },
      { type: 'clear', count: 5, label: 'DISPERSE THE GHOST SWARM', labelJp: '亡霊の群れを散らせ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE DEEP STACKS', labelJp: '奥の書庫へ到達せよ' },
    ],
    intro: [
      L('KIRI', 'Some archives were copied before the collapse — echoes of Kiri\'s old index routines still patrol them. They mistake you for a glitch.', '崩壊前にコピーされたアーカイブがあるわ——キリの古い索引ルーチンの残響がまだ巡回してる。あなたをグリッチと間違えるの。'),
    ],
    outro: [
      L('KIRI', 'Recovered. Two more voices from before — thank you for listening to them.', '回収したわ。崩壊以前の声があと二つ——耳を傾けてくれてありがとう。'),
    ],
    hint: '回収物優先。群れは範囲攻撃でまとめて処理しよう。',
    collectibles: 5,
  },
  {
    id: 's36-pressure-bloom', index: 27, chapter: 'EPILOGUE', region: 'DEEP CURRENT',
    chapterJp: 'エピローグ', regionJp: 'ディープ・カレント', nameJp: '圧力の開花',
    name: 'PRESSURE BLOOM', map: 'ocean', timeLimit: 420, enemies: 6,
    steps: [
      { type: 'clear', count: 4, label: 'CLEAR THE PRESSURE GARDEN', labelJp: '圧力庭園を制圧せよ' },
      { type: 'survive', seconds: 40, label: 'HOLD AGAINST THE SURGE', labelJp: 'サージに40秒耐え抜け' },
      { type: 'clear', count: 4, label: 'FINISH THE BLOOM', labelJp: '開花を鎮めよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.88], r: 6, label: 'REACH THE CALM LAGOON', labelJp: '静穏のラグーンへ到達せよ' },
    ],
    intro: [
      L('TORQ', 'Deep current still pushes remnant pressure blooms — pockets where the old tides never died. They crack ships in half.', '深層流は今も残存の圧力開花を押し流しているわ——古い潮が死ななかったポケット。船を真っ二つにするの。'),
    ],
    outro: [
      L('NEMA', 'Bloom collapsed. The lagoon is calm for the first time since the incident.', '開花は崩れたわ。事件以来初めて、ラグーンが穏やかね。'),
    ],
    hint: '長時間防衛あり。水中に落ちたらスキムで浮上を。',
    collectibles: 5,
  },
  {
    id: 's37-switchback-reprise', index: 28, chapter: 'EPILOGUE', region: 'SKYRAIL EXPANSE',
    chapterJp: 'エピローグ', regionJp: 'スカイレイル・エクスパン', nameJp: 'スイッチバック再演',
    name: 'SWITCHBACK REPRISE', map: 'skyline', timeLimit: 480, enemies: 4,
    steps: [
      { type: 'clear', count: 4, label: 'REACH THE ELEVATED TRACK', labelJp: '高架線路へ到達せよ' },
      { type: 'boss', label: 'DEFEAT SWITCHBACK COLOSSUS', labelJp: 'スイッチバック・コロッサスを倒せ' },
    ],
    boss: 'switchback',
    intro: [
      L('TORQ', 'A colossus frame never stood down — it patrols the old elevated track like a ghost of the war. SWITCHBACK protocol, still running.', 'コロッサスフレームが一機、まだ降りていないわ——戦争の亡霊のように旧高架線を巡回してる。スイッチバック・プロトコル、まだ稼働中。'),
    ],
    outro: [
      L('KIRI', 'It powers down gently. The track is quiet — the sky belongs to skiffs again.', '静かに電源が落ちたわ。線路は静か——空は再びスキフのもの。'),
    ],
    hint: '高速ボス。突進の溜めを見て横に躱せ。',
    collectibles: 5,
  },
  {
    id: 's38-foundry-gauntlet', index: 29, chapter: 'EPILOGUE', region: 'CROWN FOUNDRY',
    chapterJp: 'エピローグ', regionJp: 'クラウン・ファウンドリ', nameJp: 'ファウンドリ・ガントレット',
    name: 'FOUNDRY GAUNTLET', map: 'foundry', timeLimit: 420, enemies: 8,
    steps: [
      { type: 'clear', count: 5, label: 'FORGE THROUGH WAVE 1', labelJp: 'ウェーブ1を突破せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.5], r: 6, label: 'CROSS THE SMELTER HALL', labelJp: '精錬ホールを横断せよ' },
      { type: 'clear', count: 5, label: 'FORGE THROUGH WAVE 2', labelJp: 'ウェーブ2を突破せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 6, label: 'REACH THE CROWN GATE', labelJp: 'クラウンゲートへ到達せよ' },
    ],
    intro: [
      L('NEMA', 'The foundry remnant runs a last production order — infinite, pointless, eternal. We are going to make it run out of things to make.', 'ファウンドリの残存ユニットが最後の生産指令を回し続けてるわ——無限で、無意味で、永遠。作るものを尽きさせてやる。'),
    ],
    outro: [
      L('TORQ', 'Production halted. The crown gate stands open — nobody left to guard it but the wind.', '生産停止。クラウンゲートは開いたまま——守る者は風だけだ。'),
    ],
    hint: '大量戦闘ステージ。磁力で地形を味方にしよう。',
    collectibles: 6,
  },
  {
    id: 's39-frostline-watch', index: 30, chapter: 'EPILOGUE', region: 'DEEP CURRENT',
    chapterJp: 'エピローグ', regionJp: 'ディープ・カレント', nameJp: 'フロストライン哨戒',
    name: 'FROSTLINE WATCH', map: 'frostline', timeLimit: 360, enemies: 5,
    steps: [
      { type: 'clear', count: 3, label: 'CLEAR THE LOWER WATCH', labelJp: '下層哨戒を制圧せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.35], r: 6, label: 'ASCEND THE ICE SPINE', labelJp: '氷の背骨を登れ' },
      { type: 'clear', count: 4, label: 'CLEAR THE UPPER WATCH', labelJp: '上層哨戒を制圧せよ' },
      { type: 'collect', kind: 'flux', count: 1, label: 'RECOVER A COLD FLUX CELL', labelJp: '寒冷フラックスセルを回収せよ' },
    ],
    intro: [
      L('KIRI', 'The frostline never fully froze — it just stopped paying attention. Remnant watchers still scan the ice for intruders that are no longer coming.', 'フロストラインは完全には凍らなかったわ——ただ注意を払うのをやめただけ。残存の監視機が、もう来ない侵入者を今も氷の上で探してる。'),
    ],
    outro: [
      L('NEMA', 'Both watches dark. The frostline is just weather now — beautiful, and finally harmless.', '両哨戒が消灯したわ。フロストラインはただの天気になった——美しく、そしてついに無害。'),
    ],
    hint: '高低差のあるマップ。氷の滑りに注意しつつ登攀せよ。',
    collectibles: 4,
  },
  {
    id: 's40-zero-tide', index: 31, chapter: 'EPILOGUE', region: 'DEEP CURRENT',
    chapterJp: 'エピローグ', regionJp: 'ディープ・カレント', nameJp: 'ゼロ潮汐',
    name: 'ZERO TIDE', map: 'ocean', timeLimit: 540, enemies: 6,
    steps: [
      { type: 'clear', count: 4, label: 'CALM THE OUTER REEF', labelJp: '外洋リーフを鎮めよ' },
      { type: 'boss', label: 'DEFEAT ABYSSAL RELAY', labelJp: 'アビサル・リレーを倒せ' },
      { type: 'reach', pos: [0.5, 1.2, 0.9], r: 7, label: 'REACH THE STILL WATERS', labelJp: '凪の海へ到達せよ' },
    ],
    boss: 'abyssal-relay',
    intro: [
      L('TORQ', 'One relay buoy still broadcasts the old deep protocol — it calls the tide to come in forever. ABYSSAL RELAY unit, still anchored below.', 'ブイ型リレーが一基、まだ古い深層プロトコルを流し続けてるわ——永遠に潮を呼び寄せる。アビサル・リレー機、まだ海底に錨を下ろしてる。'),
    ],
    outro: [
      L('KIRI', 'The tide is still. Somewhere below, an old machine finally powers down — and the deep goes quiet.', '潮が凪いだ。どこか深海で、古い機械がついに電源を落とした——そして深淵は静かになった。'),
    ],
    hint: '水上ボス戦。足場の確保と距離管理が鍵。',
    collectibles: 6,
  },
  {
    id: 's41-last-spark', index: 32, chapter: 'EPILOGUE', region: 'HEARTLINE CORE',
    chapterJp: 'エピローグ', regionJp: 'ハートライン・コア', nameJp: '最後の火花',
    name: 'THE LAST SPARK', map: 'plaza', timeLimit: 600, enemies: 5,
    steps: [
      { type: 'clear', count: 5, label: 'SWEEP THE LAST EMBERS', labelJp: '最後の残り火を掃討せよ' },
      { type: 'survive', seconds: 45, label: 'HOLD THE PLAZA UNTIL DAWN', labelJp: '夜明けまで広場を死守せよ' },
      { type: 'boss', label: 'FACE THE SOVEREIGN ONE LAST TIME', labelJp: '最後にもう一度ソブリンと対峙せよ' },
    ],
    boss: 'sovereign',
    intro: [
      L('VOSS', 'I left the plaza a gift — my old frame, still warm. Call it a rematch, Operator. Or a goodbye.', '広場に餞別を残していった——私の古いフレーム、まだ温かい。再戦と呼ぶか、別れと呼ぶかは君次第だ。'),
      L('NEMA', 'He means it kindly. The GRID is stable — this is just two old friends settling an argument.', '善意なんでしょうね。GRIDは安定してるわ——これはただ、旧友同士の言い争いの決着よ。'),
    ],
    outro: [
      L('VOSS', '…Same result. The system heals better distributed. I finally believe it.', '……同じ結果だ。システムは分散のほうがよく癒える。ついに信じられたよ。'),
      L('NEMA', 'That is all of it, Operator. Aurelia is quiet, the GRID is whole, and the world has its polarity back. Rest now.', 'これで全てよ、オペレーター。オーレリアは静かで、GRIDは完全で、世界に極性が戻った。もう休んでいいわ。'),
    ],
    hint: 'キャンペーン総決算。防衛とボスの合わせ技——全てを出せ。',
    collectibles: 8,
  },

  // ======================================================================
  // SIDE OPERATIONS — optional contracts unlocked by clearing the region's
  // sector commander. They do not gate the campaign ending.
  // ======================================================================
  {
    id: 's22-neon-ghost', index: 33, chapter: 'SIDE OPS', region: 'NEON DISTRICT',
    chapterJp: 'サイドオペレーション', regionJp: 'ネオン地区', nameJp: 'ネオングースト',
    category: 'side', requires: 's04-bolt0',
    name: 'NEON GHOST', map: 'skyline', timeLimit: 420, enemies: 5,
    desc: 'A rogue maintenance unit is stripping power cells from the transit grid under cover of the static. Intercept it before the district goes dark.',
    descJp: '暴走した整備ユニットが静寂に紛れてトランジットグリッドの電池を抜き取っている。地区が暗闇に沈む前に迎撃せよ。',
    steps: [
      { type: 'clear', count: 5, label: 'INTERCEPT THE SABOTEUR', labelJp: '破壊工作ユニットを迎撃せよ' },
      { type: 'collect', kind: 'archive', count: 2, label: 'RECOVER GRID DATA (2)', labelJp: 'グリッドデータを回収せよ (2)' },
      { type: 'reach', pos: [0.5, 1.2, 0.5], r: 6, label: 'REACH THE SUBSTATION', labelJp: '変電所へ到達せよ' },
    ],
    intro: [
      L('TORQ', 'Contract job — a maintenance unit went rogue in the skyline district and it is eating the power grid.', '契約仕事だ——スカイライン地区で整備ユニットが暴走し、電力グリッドを喰っている。'),
      L('NEMA', 'It leaves a magnetic signature like a breadcrumb trail. Follow it — but do not get greedy.', '磁気シグネチャーがパンくずのように残っている。追え——ただし欲張るな。'),
    ],
    outro: [
      L('TORQ', 'Grid stable. The district owes you one, Operator.', 'グリッドは安定した。地区はお前に借りができたぞ、オペレーター。'),
    ],
    hint: '回収物は任意だが、アーカイブは物語の欠片。高所はスイングで。',
    hintJp: '回収物は任意だが、アーカイブは物語の欠片。高所はスイングで。',
    collectibles: 5,
  },
  {
    id: 's23-scrap-run', index: 34, chapter: 'SIDE OPS', region: 'SCRAP ORCHARD',
    chapterJp: 'サイドオペレーション', regionJp: 'スクラップ・オーチャード', nameJp: 'スクラップラン',
    category: 'side', requires: 's07-mulch',
    name: 'SCRAP RUN', map: 'ironharbor', timeLimit: 480, enemies: 6,
    desc: 'Salvage crews are pinned between the shredder line and a pack of hostile frames. Punch a corridor through and bring them home.',
    descJp: 'サルベージクルーがシュレッダーラインと敵性フレームの挟撃に追い込まれている。回廊を切り開き、彼らを救出せよ。',
    steps: [
      { type: 'clear', count: 6, label: 'CLEAR THE SHREDDER LINE', labelJp: 'シュレッダーラインを制圧せよ' },
      { type: 'survive', seconds: 35, label: 'HOLD FOR THE CREW', labelJp: 'クルーのために死守せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.5], r: 7, label: 'REACH THE EXTRACTION POINT', labelJp: '抽出ポイントへ到達せよ' },
    ],
    intro: [
      L('NEMA', 'Salvage crews are pinned between the shredder line and something with too many joints.', 'サルベージクルーがシュレッダーラインと、関節の多すぎる何かに挟まれている。'),
      L('TORQ', 'You clear, we extract. Standard contract — nothing personal.', 'お前が制圧、我々が回収。通常契約——個人的な恨みはない。'),
    ],
    outro: [
      L('NEMA', 'All crews accounted for. The orchard hums a little quieter tonight.', '全クルー無事。今夜のオーチャードは少し静かに鳴っているわ。'),
    ],
    hint: '死守フェーズは中央寄りで耐えろ。敵は時間切れまで湧き続ける。',
    hintJp: '死守フェーズは中央寄りで耐えろ。敵は時間切れまで湧き続ける。',
    collectibles: 5,
  },
  {
    id: 's24-deep-dig', index: 35, chapter: 'SIDE OPS', region: 'SCRAP ORCHARD',
    chapterJp: 'サイドオペレーション', regionJp: 'スクラップ・オーチャード', nameJp: '深掘り',
    category: 'side', requires: 's07-mulch',
    name: 'DEEP DIG', map: 'factory', timeLimit: 480, enemies: 6,
    desc: 'Buried beneath the old foundry floor is a pre-collapse data vault. Whatever is down there has been awake for years.',
    descJp: '旧鋳造フロアの地下には崩壊以前のデータ保管庫が眠る。そこにある何かは、何年も目覚めていた。',
    steps: [
      { type: 'clear', count: 6, label: 'CLEAR THE DIG SITE', labelJp: '掘削現場を制圧せよ' },
      { type: 'collect', kind: 'archive', count: 2, label: 'RECOVER VAULT DATA (2)', labelJp: '保管庫データを回収せよ (2)' },
      { type: 'reach', pos: [0.5, 1.2, 0.5], r: 7, label: 'REACH THE VAULT DOOR', labelJp: '保管庫の扉へ到達せよ' },
    ],
    intro: [
      L('KIRI', 'The vault predates the GRID. If it survived, it remembers things Voss would rather forget.', 'その保管庫はGRIDより古い。生き残っているなら、ヴォスが忘れたいことを覚えている。'),
      L('TORQ', 'Something down there answers magnetic pulses. It is not dormant — it is listening.', '地下の何かが磁気パルスに応答する。休眠じゃない——聞いているんだ。'),
    ],
    outro: [
      L('KIRI', 'Pre-collapse architecture. The original designers meant the world to be shared, not owned.', '崩壊以前の建築だ。本来の設計者たちは、世界を所有するのでなく分かち合うことを望んでいた。'),
    ],
    hint: 'アーカイブ回収がこの契約の本題。脇道の高所も忘れずに。',
    hintJp: 'アーカイブ回収がこの契約の本題。脇道の高所も忘れずに。',
    collectibles: 6,
  },
  {
    id: 's25-high-wire', index: 36, chapter: 'SIDE OPS', region: 'SKYRAIL EXPANSE',
    chapterJp: 'サイドオペレーション', regionJp: 'スカイレイル区', nameJp: 'ハイワイヤー',
    category: 'side', requires: 's10-switchback',
    name: 'HIGH WIRE', map: 'summit', timeLimit: 540, enemies: 5,
    desc: 'A maintenance drone has nested in the skyrail catwalk and is herding conductor shards toward the void. Drop it off the wire.',
    descJp: '整備ドローンがスカイレイルのキャットウォークに巣を作り、導体シャードを虚空へ追いやっている。線路から叩き落とせ。',
    steps: [
      { type: 'clear', count: 4, label: 'CLEAR THE CATWALK', labelJp: 'キャットウォークを制圧せよ' },
      { type: 'boss', label: 'DESTROY SWITCHBACK COLOSSUS', labelJp: 'スイッチバックを撃破せよ' },
      { type: 'collect', kind: 'flux', count: 2, label: 'RECOVER CONDUCTOR SHARDS (2)', labelJp: '導体シャードを回収せよ (2)' },
    ],
    boss: 'switchback',
    intro: [
      L('TORQ', 'Skyrail contract — a colossus frame nested in the catwalks and it is stripping conductor shards.', 'スカイレイルの契約だ——コロッサス級フレームがキャットウォークに巣食い、導体シャードを剥がしている。'),
      L('NEMA', 'High ground, long drops. This is your kind of stage, Operator.', '高所、長い落下。あなた好みのステージよ、オペレーター。'),
    ],
    outro: [
      L('TORQ', 'Rails humming again. The trains will not know how close they came.', 'レールが再び唸っている。列車はどれほど危なかったか知らないだろう。'),
    ],
    hint: 'ボスは高速突進型。溜めの合図で横に躱せ——高所での戦いは落下に注意。',
    hintJp: 'ボスは高速突進型。溜めの合図で横に躱せ——高所での戦いは落下に注意。',
    collectibles: 6,
  },
  {
    id: 's26-quiet-shelves', index: 37, chapter: 'SIDE OPS', region: 'PRISM ARCHIVE',
    chapterJp: 'サイドオペレーション', regionJp: 'プリズム・アーカイブ', nameJp: '静寂の書架',
    category: 'side', requires: 's13-prism-9',
    name: 'QUIET SHELVES', map: 'vanta', timeLimit: 480, enemies: 5,
    desc: 'The archive shelves have gone silent — index wraiths are devouring the catalog from the inside. Restore the silence they broke.',
    descJp: 'アーカイブの書架が沈黙した——索引の亡霊が内側から目録を喰っている。彼らが破った静寂を取り戻せ。',
    steps: [
      { type: 'clear', count: 5, label: 'PURGE THE INDEX WRAITHS', labelJp: '索引の亡霊を浄化せよ' },
      { type: 'collect', kind: 'archive', count: 3, label: 'RECOVER CATALOG FRAGMENTS (3)', labelJp: '目録の欠片を回収せよ (3)' },
      { type: 'reach', pos: [0.5, 1.2, 0.5], r: 6, label: 'REACH THE MASTER INDEX', labelJp: 'マスター索引へ到達せよ' },
    ],
    intro: [
      L('KIRI', 'The archive is not a building — it is a memory. Something is eating the memory.', 'アーカイブは建物じゃない——記憶よ。何かがその記憶を喰っている。'),
      L('NEMA', 'Index wraiths. They dissolve into the stacks when threatened. Do not chase — herd them.', '索引の亡霊。脅かされると書架に溶ける。追うな——追い込め。'),
    ],
    outro: [
      L('KIRI', 'The catalog breathes again. Every recovered fragment is a name we almost lost.', '目録が再び息づいた。回収した欠片は、失いかけた一つひとつの名だ。'),
    ],
    hint: '回収物が多い契約。書架の間の高所をスイングで縫って回収しよう。',
    hintJp: '回収物が多い契約。書架の間の高所をスイングで縫って回収しよう。',
    collectibles: 6,
  },
  {
    id: 's27-pressure-valve', index: 38, chapter: 'SIDE OPS', region: 'DEEP CURRENT',
    chapterJp: 'サイドオペレーション', regionJp: '深層海流', nameJp: '圧力弁',
    category: 'side', requires: 's16-abyssal-relay',
    name: 'PRESSURE VALVE', map: 'ocean', timeLimit: 540, enemies: 6,
    desc: 'A pressure valve deep in the current is failing. If it blows, the drowned district floods for good. Hold the line until it seals.',
    descJp: '深層の圧力弁が故障寸前だ。破裂すれば水没地区は永遠に水没する。封鎖されるまで線を死守せよ。',
    steps: [
      { type: 'clear', count: 6, label: 'CLEAR THE VALVE SITE', labelJp: '弁サイトを制圧せよ' },
      { type: 'survive', seconds: 40, label: 'HOLD THE PRESSURE LINE', labelJp: '圧力ラインを死守せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.5], r: 7, label: 'REACH THE SURFACE LIFT', labelJp: '浮上リフトへ到達せよ' },
    ],
    intro: [
      L('TORQ', 'Deep contract — the pressure valve is failing and the whole drowned district hangs on it.', '深海の契約だ——圧力弁が故障し、水没地区全体がそれに懸かっている。'),
      L('NEMA', 'The current does not care about your contract. Neither do the things living in it.', '潮流は契約を気にしない。そこに棲むものも同じよ。'),
    ],
    outro: [
      L('NEMA', 'Valve sealed. The district keeps its water where it belongs — under it.', '弁は封鎖された。地区は水をあるべき場所——下に——保っているわ。'),
    ],
    hint: '死守中は高所のアンカーを確保しておくと立て直しが速い。',
    hintJp: '死守中は高所のアンカーを確保しておくと立て直しが速い。',
    collectibles: 5,
  },
  {
    id: 's28-crown-audit', index: 39, chapter: 'SIDE OPS', region: 'CROWN FOUNDRY',
    chapterJp: 'サイドオペレーション', regionJp: 'クラウン・ファウンドリ', nameJp: '王冠監査',
    category: 'side', requires: 's19-kestrel',
    name: 'CROWN AUDIT', map: 'factory', timeLimit: 540, enemies: 6,
    desc: 'Foundry overseers want the crown line audited before restart. The line disagrees — and it brought friends.',
    descJp: '再起動前に王冠ラインの監査を求める鋳造所の管理者。ラインは異議あり——そして友達を連れてきた。',
    steps: [
      { type: 'clear', count: 6, label: 'CLEAR THE CROWN LINE', labelJp: '王冠ラインを制圧せよ' },
      { type: 'boss', label: 'DESTROY KESTREL FOUNDRY REGENT', labelJp: 'ケストレルを撃破せよ' },
      { type: 'collect', kind: 'flux', count: 2, label: 'RECOVER ALLOY SAMPLES (2)', labelJp: '合金サンプルを回収せよ (2)' },
    ],
    boss: 'kestrel-regent',
    intro: [
      L('TORQ', 'Audit contract from the foundry overseers. The crown line is crawling with frames — and the regent is back on shift.', '鋳造所管理者からの監査契約。王冠ラインはフレームだらけ——そしてレジェントが再び勤務中だ。'),
      L('NEMA', 'It rebuilt itself last time. This time, audit it into the ground.', '前回は自己再構築したわ。今度は地面に監査してやる。'),
    ],
    outro: [
      L('NEMA', 'Audit complete. The crown line passes — mostly because it no longer exists.', '監査完了。王冠ラインは合格——主にもう存在しないからだけど。'),
    ],
    hint: 'ボスは三種の攻撃を使い分ける。溜めを読んで、隙だけを撃て。',
    hintJp: 'ボスは三種の攻撃を使い分ける。溜めを読んで、隙だけを撃て。',
    collectibles: 6,
  },
  {
    id: 's29-slag-run', index: 40, chapter: 'SIDE OPS', region: 'CROWN FOUNDRY',
    chapterJp: 'サイドオペレーション', regionJp: 'クラウン・ファウンドリ', nameJp: 'スラグラン',
    category: 'side', requires: 's19-kestrel',
    name: 'SLAG RUN', map: 'foundry', timeLimit: 420, enemies: 6,
    desc: 'A slag flood is rolling toward the worker housing. Ride the conveyor line, dam the flow, and keep the night shift alive.',
    descJp: 'スラグの洪水が労働者住宅へ押し寄せている。コンベアラインに乗り、流れを堰き止め、夜勤を生かせ。',
    steps: [
      { type: 'clear', count: 6, label: 'CLEAR THE CONVEYOR LINE', labelJp: 'コンベアラインを制圧せよ' },
      { type: 'survive', seconds: 30, label: 'DAM THE SLAG FLOW', labelJp: 'スラグの流れを堰き止めよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.5], r: 7, label: 'REACH THE SAFETY GATE', labelJp: '安全ゲートへ到達せよ' },
    ],
    intro: [
      L('NEMA', 'Slag flood warning — the night shift is still on the floor and the conveyor is the only high ground left.', 'スラグ洪水警報——夜勤がまだフロアにいて、コンベアだけが残った高所よ。'),
      L('TORQ', 'You dam it, we walk them out. Fast.', 'お前が堰き止め、我々が誘導する。急げ。'),
    ],
    outro: [
      L('NEMA', 'Every worker accounted for. The slag cooled into a monument nobody asked for.', '全作業員無事。スラグは誰も望まなかった記念碑へと冷えていったわ。'),
    ],
    hint: '短時間の死守。コンベア上の高所を活かして敵を分断しよう。',
    hintJp: '短時間の死守。コンベア上の高所を活かして敵を分断しよう。',
    collectibles: 4,
  },
  {
    id: 's30-last-light', index: 41, chapter: 'SIDE OPS', region: 'HEARTLINE CORE',
    chapterJp: 'サイドオペレーション', regionJp: 'ハートライン・コア', nameJp: '最後の灯',
    category: 'side', requires: 's21-last-polarity',
    name: 'THE LAST LIGHT', map: 'plaza', timeLimit: 480, enemies: 5,
    desc: 'After the Sovereign fell, one last echo of the old order remains — a lantern-keeper construct that still walks its rounds. Retire it gently.',
    descJp: 'ソブリン撃破後も、旧秩序の最後の残響が残る——巡回を続ける提灯守の構造体。優しく引退させよ。',
    steps: [
      { type: 'clear', count: 5, label: 'RETIRE THE OLD PATROLS', labelJp: '旧巡回ユニットを引退させよ' },
      { type: 'collect', kind: 'emblem', count: 1, label: "RECOVER THE KEEPER'S EMBLEM", labelJp: '守のエンブレムを回収せよ' },
      { type: 'reach', pos: [0.5, 1.2, 0.5], r: 6, label: 'REACH THE LAST LANTERN', labelJp: '最後の提灯へ到達せよ' },
    ],
    intro: [
      L('KIRI', 'One construct still walks the plaza — a lantern-keeper from before the collapse. It does not know the war is over.', 'ひとつの構造体がまだ広場を巡回している——崩壊以前の提灯守。戦争が終わったことを知らない。'),
      L('NEMA', 'Retire it gently, Operator. Some machines deserve a light left on.', '優しく引退させて、オペレーター。灯りを残す価値のある機械もある。'),
    ],
    outro: [
      L('KIRI', 'The last lantern is lit. The plaza is quiet — and for the first time, it is peace.', '最後の提灯が灯った。広場は静か——そして初めて、それは平和だ。'),
    ],
    hint: 'エンブレム回収が必須。最終盤の高所をスイングで探せ。',
    hintJp: 'エンブレム回収が必須。最終盤の高所をスイングで探せ。',
    collectibles: 5,
  },
];

export const STORY_STAGE_MAP: Record<string, StoryStageDef> = Object.fromEntries(
  STORY_STAGES.map((s) => [s.id, s]),
);

export function storyStageByIndex(index: number): StoryStageDef | null {
  return STORY_STAGES.find((s) => s.index === index) ?? null;
}

/** Campaign spine stages (excludes SIDE OPERATIONS). */
export const mainStages = (): StoryStageDef[] => STORY_STAGES.filter((s) => s.category !== 'side');
/** Optional side-operation contracts. */
export const sideStages = (): StoryStageDef[] => STORY_STAGES.filter((s) => s.category === 'side');

// ---- per-region atmosphere --------------------------------------------------
// Each campaign region gets its own sky/fog/ambient palette so stages feel
// visually distinct even when they reuse an arena map.

export interface RegionAtmo {
  fogColor: number;
  fogDensity: number;
  skyTop: number;
  skyBottom: number;
  ambientColor: number;
  accentColor: number;
}

export const REGION_ATMO: Record<string, RegionAtmo> = {
  'TRAINING FACILITY': {
    fogColor: 0x0a1622, fogDensity: 0.012,
    skyTop: 0x050b18, skyBottom: 0x1d4a66,
    ambientColor: 0x3d5a78, accentColor: 0x54e0ff,
  },
  'NEON DISTRICT': {
    fogColor: 0x12061f, fogDensity: 0.008,
    skyTop: 0x05030f, skyBottom: 0x3d1160,
    ambientColor: 0x4a2a6a, accentColor: 0xff3df0,
  },
  'SCRAP ORCHARD': {
    fogColor: 0x1c0d05, fogDensity: 0.007,
    skyTop: 0x0c0503, skyBottom: 0xb3541e,
    ambientColor: 0x6a3a20, accentColor: 0xffa040,
  },
  'SKYRAIL EXPANSE': {
    fogColor: 0x06202e, fogDensity: 0.0035,
    skyTop: 0x04121f, skyBottom: 0xbfeaff,
    ambientColor: 0x6a9ab8, accentColor: 0x7df9ff,
  },
  'PRISM ARCHIVE': {
    fogColor: 0x0d0524, fogDensity: 0.007,
    skyTop: 0x060218, skyBottom: 0x6a2ab8,
    ambientColor: 0x4a3a7a, accentColor: 0xc86bff,
  },
  'DEEP CURRENT': {
    fogColor: 0x02141f, fogDensity: 0.009,
    skyTop: 0x020a12, skyBottom: 0x0e5a72,
    ambientColor: 0x1e4a5a, accentColor: 0x2fe6d8,
  },
  'CROWN FOUNDRY': {
    fogColor: 0x1a0805, fogDensity: 0.008,
    skyTop: 0x120402, skyBottom: 0xd83a14,
    ambientColor: 0x6a2418, accentColor: 0xff5a2a,
  },
  'HEARTLINE CORE': {
    fogColor: 0x0a0a14, fogDensity: 0.006,
    skyTop: 0x05050c, skyBottom: 0x8a7ad8,
    ambientColor: 0x5a5a8a, accentColor: 0xffe14d,
  },
};

/** Atmosphere palette for a stage (falls back to a neutral default). */
export function storyAtmo(stage: StoryStageDef): RegionAtmo {
  return (
    REGION_ATMO[stage.region] ?? {
      fogColor: 0x081018, fogDensity: 0.008,
      skyTop: 0x040810, skyBottom: 0x2a4a66,
      ambientColor: 0x4a5a6a, accentColor: 0x54e0ff,
    }
  );
}

// ---- campaign progress ------------------------------------------------------

export type StoryRank = 'S' | 'A' | 'B' | 'C';

export interface StoryStageRecord {
  rank: StoryRank;
  /** clear time in seconds */
  time: number;
  /** collectibles grabbed this run */
  collectibles: number;
  clearedAt: number;
}

export interface StoryProgress {
  version: 1;
  /** stageId -> best record */
  cleared: Record<string, StoryStageRecord>;
  /** global pickup tallies */
  archive: number;
  flux: number;
  emblems: string[];
  totalPlayTime: number;
  /** campaign difficulty: STORY=easy, NORMAL=normal, CHALLENGE=hard */
  difficulty: 'easy' | 'normal' | 'hard';
  /** best ending unlocked by the final stage clear */
  ending: 'none' | 'normal' | 'complete' | 'secret';
  /** NEW GAME+ toggle — unlocked once any ending is earned */
  ng: boolean;
  /** a stage was cleared while NG+ was active (achievement flag) */
  ngCleared: boolean;
  /** SURVIVAL ARENA: best wave count cleared */
  survivalBest: number;
  /** BOSS RUSH: best number of commanders downed (7 = full clear) */
  rushBest: number;
  /** TIME TRIAL: best clear time in seconds (0 = none) */
  trialBest: number;
}

export const defaultStoryProgress = (): StoryProgress => ({
  version: 1,
  cleared: {},
  archive: 0,
  flux: 0,
  emblems: [],
  totalPlayTime: 0,
  difficulty: 'normal',
  ending: 'none',
  ng: false,
  ngCleared: false,
  survivalBest: 0,
  rushBest: 0,
  trialBest: 0,
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const RANKS: StoryRank[] = ['S', 'A', 'B', 'C'];
const RANK_ORDER: Record<StoryRank, number> = { S: 0, A: 1, B: 2, C: 3 };

export function betterRank(a: StoryRank | undefined, b: StoryRank): StoryRank {
  if (!a) return b;
  return RANK_ORDER[b] < RANK_ORDER[a] ? b : a;
}

/** Sanitize untrusted save data into a valid StoryProgress. */
export function sanitizeStoryProgress(raw: unknown): StoryProgress {
  const out = defaultStoryProgress();
  if (!isRecord(raw)) return out;
  if (isRecord(raw.cleared)) {
    for (const [k, v] of Object.entries(raw.cleared)) {
      if (!STORY_STAGE_MAP[k] || !isRecord(v)) continue;
      const rank = RANKS.includes(v.rank as StoryRank) ? (v.rank as StoryRank) : 'C';
      out.cleared[k] = {
        rank,
        time: typeof v.time === 'number' && Number.isFinite(v.time) ? Math.max(0, v.time) : 0,
        collectibles: typeof v.collectibles === 'number' && Number.isFinite(v.collectibles) ? Math.max(0, Math.floor(v.collectibles)) : 0,
        clearedAt: typeof v.clearedAt === 'number' && Number.isFinite(v.clearedAt) ? v.clearedAt : 0,
      };
    }
  }
  out.archive = typeof raw.archive === 'number' && Number.isFinite(raw.archive) ? Math.max(0, Math.floor(raw.archive)) : 0;
  out.flux = typeof raw.flux === 'number' && Number.isFinite(raw.flux) ? Math.max(0, Math.floor(raw.flux)) : 0;
  if (Array.isArray(raw.emblems)) {
    out.emblems = raw.emblems
      .filter((e): e is string => typeof e === 'string' && !!STORY_STAGE_MAP[e])
      .slice(0, 64);
  }
  out.totalPlayTime = typeof raw.totalPlayTime === 'number' && Number.isFinite(raw.totalPlayTime) ? Math.max(0, raw.totalPlayTime) : 0;
  out.difficulty = raw.difficulty === 'easy' || raw.difficulty === 'hard' ? raw.difficulty : 'normal';
  out.ending = raw.ending === 'normal' || raw.ending === 'complete' || raw.ending === 'secret' ? raw.ending : 'none';
  out.ng = raw.ng === true && out.ending !== 'none';
  out.ngCleared = raw.ngCleared === true;
  out.survivalBest = typeof raw.survivalBest === 'number' && Number.isFinite(raw.survivalBest) ? Math.max(0, Math.min(8, Math.floor(raw.survivalBest))) : 0;
  out.rushBest = typeof raw.rushBest === 'number' && Number.isFinite(raw.rushBest) ? Math.max(0, Math.min(7, Math.floor(raw.rushBest))) : 0;
  out.trialBest = typeof raw.trialBest === 'number' && Number.isFinite(raw.trialBest) ? Math.max(0, Math.min(600, Math.floor(raw.trialBest))) : 0;
  return out;
}

/** Highest MAIN stage index the player may launch (sequential unlock). */
export function unlockedStageCount(p: StoryProgress): number {
  const main = mainStages();
  let count = 1; // stage 1 is always available
  for (let i = 2; i <= main.length; i++) {
    const prev = main[i - 2];
    if (p.cleared[prev.id]) count = i;
    else break;
  }
  return count;
}

export function stageUnlocked(p: StoryProgress, stageId: string): boolean {
  const s = STORY_STAGE_MAP[stageId];
  if (!s) return false;
  // cleared stages are always replayable
  if (p.cleared[stageId]) return true;
  // side operations unlock via their required campaign stage
  if (s.category === 'side') {
    return !!s.requires && !!p.cleared[s.requires];
  }
  if (s.index === 1) return true;
  const prev = storyStageByIndex(s.index - 1);
  return !!prev && !!p.cleared[prev.id];
}

/** Completion stats for the story menu / endings. */
export function storyCompletion(p: StoryProgress): {
  cleared: number;
  total: number;
  mainCleared: number;
  mainTotal: number;
  sideCleared: number;
  sideTotal: number;
  archive: number;
  flux: number;
  emblems: number;
  pct: number;
} {
  const main = mainStages();
  const side = sideStages();
  const mainCleared = main.filter((s) => p.cleared[s.id]).length;
  const sideCleared = side.filter((s) => p.cleared[s.id]).length;
  const cleared = mainCleared + sideCleared;
  const total = main.length + side.length;
  return {
    cleared,
    total,
    mainCleared,
    mainTotal: main.length,
    sideCleared,
    sideTotal: side.length,
    archive: p.archive,
    flux: p.flux,
    emblems: p.emblems.length,
    pct: Math.round((cleared / total) * 100),
  };
}

export type StoryEnding = 'none' | 'normal' | 'complete' | 'secret';

const ENDING_ORDER: Record<StoryEnding, number> = { none: 0, normal: 1, complete: 2, secret: 3 };

/** Derive the best ending earned so far (call after recording a clear). */
export function computeEnding(p: StoryProgress): StoryEnding {
  // campaign ending is gated on the 21-stage spine; SIDE OPS are optional
  const main = mainStages();
  const allCleared = main.every((s) => p.cleared[s.id]);
  if (!allCleared) return p.ending === 'none' ? 'none' : p.ending;
  // OPEN CIRCUIT: every main stage cleared and every main emblem recovered
  if (main.every((s) => p.emblems.includes(s.id))) return 'secret';
  // COMPLETE: all stages + every ARCHIVE DATA fragment recovered
  if (p.archive >= 11 && main.filter((s) => p.emblems.includes(s.id)).length >= 10) return 'complete';
  return 'normal';
}

export function betterEnding(a: StoryEnding, b: StoryEnding): StoryEnding {
  return ENDING_ORDER[b] > ENDING_ORDER[a] ? b : a;
}

export const ENDING_INFO: Record<Exclude<StoryEnding, 'none'>, { title: string; titleJa?: string; desc: string; descJa?: string }> = {
  normal: {
    title: 'NORMAL ENDING',
    titleJa: 'ノーマルエンド',
    desc: 'The GRID is stabilizing. Voss accepts his mistake. Aurelia begins to rebuild — one central core at a time, but safer than before.',
    descJa: 'GRIDは安定化しつつある。ヴォスは自らの過ちを認め、オーレリアは中央コアを一つずつ、安全に再建し始めた。',
  },
  complete: {
    title: 'COMPLETE ENDING',
    titleJa: 'コンプリートエンド',
    desc: 'Every archive recovered. Kiri\'s original distributed design is restored — six regions, one shared protocol. The GRID can now heal itself.',
    descJa: '全アーカイブを回収。キリのオリジナル分散設計が復元され、六つの地域が一つのプロトコルで繋がった。GRIDは自らを癒やせる。',
  },
  secret: {
    title: 'SECRET ENDING — OPEN CIRCUIT',
    titleJa: 'シークレットエンド — オープン・サーキット',
    desc: 'Hidden records reveal VOSS and KIRI once shared the same dream: a magnetized world that sets itself free. The polarity is restored — and so is their friendship.',
    descJa: '隠された記録が明かす——ヴォスとキリはかつて同じ夢を見ていた。磁力で満ちた世界が自らを解放するという夢を。極性は取り戻され、彼らの友情も。',
  },
};
