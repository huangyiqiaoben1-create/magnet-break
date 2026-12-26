// ---------------------------------------------------------------------------
// CITYCORE — shared city layout contract.
//
// The city hub is a normal Match (mode 'city', map 'citycore'). The map
// builder uses these spots for terminals/signage and CityHubMode uses the
// same coordinates for proximity prompts, so visuals and logic never drift.
// Positions are world units (map scale = 1, zStretch = 1).
// ---------------------------------------------------------------------------

export type CityActionId =
  | 'shop'
  | 'online'
  | 'zero'
  | 'wilds'
  | 'train'
  | 'style'
  | 'career'
  | 'stage';

export interface CitySpot {
  id: CityActionId;
  /** Terminal/interactable ground position (world x,z). */
  x: number;
  z: number;
  /** Short HUD label key suffix (EN). */
  label: string;
  /** Accent colour for the terminal glow. */
  color: number;
}

/** Terminal positions — must match buildCityCore in maps.ts. */
export const CITY_SPOTS: CitySpot[] = [
  { id: 'shop', x: -16.8, z: -24, label: 'MAGNET SHOP', color: 0x54e0ff },
  { id: 'online', x: 17.2, z: -24, label: 'ONLINE LOBBY', color: 0xb46bff },
  { id: 'zero', x: -26.8, z: 4, label: 'ZERO CURRENT OPS', color: 0xff4d8d },
  { id: 'train', x: 26.8, z: 4, label: 'TRAINING FACILITY', color: 0x4dffa8 },
  { id: 'style', x: 0, z: -30.2, label: 'STYLE STUDIO', color: 0xff8ad8 },
  { id: 'wilds', x: 0, z: 31, label: 'WILDSHIFT GATE', color: 0x7dff6a },
  { id: 'career', x: 12.4, z: 17, label: 'CAREER CENTER', color: 0xffd27a },
  { id: 'stage', x: -14.5, z: 17, label: 'STAGE CREATOR', color: 0x54e0ff },
];

export interface CityNpcDef {
  id: string;
  name: string;
  color: number;
  x: number;
  z: number;
  lines: string[];
  linesJa: string[];
}

/** Ambient citizens — slow ambient wander with proximity comms. */
export const CITY_NPCS: CityNpcDef[] = [
  {
    id: 'VEX', name: 'VEX', color: 0x54e0ff, x: -21, z: -21,
    lines: [
      'Fresh stock every cycle. Everything here is 1,000 credits — no crates, no mystery boxes.',
      'Test-fire before you buy. The range pad is right there — respect the glass.',
      'Credits come from contracts, rifts and salvaged cores. Spend them here or nowhere.',
    ],
    linesJa: [
      '新作は毎サイクル入荷よ。全部1,000クレジット——箱もガチャもなし。',
      '試射してから買いなさい。射撃場はあそこ——ガラスは割らないでね。',
      'クレジットはコントラクトとリフトとコア回収で稼ぐの。使い道はここだけ。',
    ],
  },
  {
    id: 'MIRA', name: 'MIRA', color: 0xb46bff, x: 26, z: -22,
    lines: [
      'The lobby uplink is always open. Step up to the terminal and the network finds you.',
      'Holograms in here are courtesy of whoever is actually online. Wave at them.',
      'Matchmaking terminal on the east wall — it remembers your last loadout.',
    ],
    linesJa: [
      'ロビーのアップリンクは常時オープン。端末に近づけばネットワークが君を見つけるわ。',
      'ここのホログラムは実際にオンラインの誰かよ。手を振ってあげて。',
      '東の壁にマッチメイキング端末があるわ——前回のロードアウトを覚えてるの。',
    ],
  },
  {
    id: 'DOSS', name: 'DOSS', color: 0xff4d8d, x: -24, z: 7,
    lines: [
      'ZERO CURRENT runs from this desk. Story stages, NG+ clears, the whole file.',
      'The campaign remembers everything you do. Even the things you forgot.',
    ],
    linesJa: [
      'ZERO CURRENTはこのデスクから動いてる。ストーリーステージもNG+も全部ここ。',
      'キャンペーンは君のすべてを覚えてる。君が忘れたこともね。',
    ],
  },
  {
    id: 'COACH', name: 'COACH', color: 0x4dffa8, x: 24, z: 7,
    lines: [
      'Range is open. Move with WASD, fire with LMB — break every target before you leave.',
      'If the dummy hits you back, you are standing in the wrong place.',
    ],
    linesJa: [
      '射撃場は開いてるよ。WASDで移動、LMBで射撃——出る前に全部壊していきな。',
      'ダミーが反撃してきたら、立つ場所を間違えてるってことだ。',
    ],
  },
  {
    id: 'LUMA', name: 'LUMA', color: 0xff8ad8, x: 4, z: -26,
    lines: [
      'The studio mirrors your operator in real time. Change colours, emblems — it updates live.',
      'Your style persists everywhere. Even in the wild.',
    ],
    linesJa: [
      'スタジオは君のオペレーターをリアルタイムで映すわ。色もエンブレムも——即反映よ。',
      '君のスタイルはどこにでも残る。野生の中でもね。',
    ],
  },
  {
    id: 'SAGE', name: 'SAGE', color: 0x7dff6a, x: 4, z: 26,
    lines: [
      'The gate is calibrated. Step through the arch and VAELORA takes over.',
      'Waystones out there remember where you have been. The rifts remember what you broke.',
    ],
    linesJa: [
      'ゲートは調整済みよ。アーチをくぐればVAELORAが引き継ぐわ。',
      '向こうのウェイストーンは君の足跡を覚えてる。リフトは壊したものを覚えてるの。',
    ],
  },
];

/** Per-action flavour text shown once when first approaching a terminal. */
export const CITY_ACTION_HINTS: Record<CityActionId, { en: string; ja: string }> = {
  shop: { en: 'Browse the armoury — every STANDARD weapon, 1,000 CR, real 3D models on the floor.', ja: 'アーモリーを閲覧——全STANDARD武器、1,000クレジット、床には実物の3Dモデル。' },
  online: { en: 'Step into the uplink lounge — connect to the network and find your squad.', ja: 'アップリンクラウンジへ——ネットワークに接続してスクワッドを見つけよう。' },
  zero: { en: 'ZERO CURRENT operations desk — campaign stages and mission log.', ja: 'ZERO CURRENT作戦デスク——キャンペーンステージとミッションログ。' },
  wilds: { en: 'The WILDSHIFT gate — step into VAELORA, the living continent.', ja: 'WILDSHIFTゲート——生きた大陸VAELORAへ踏み出せ。' },
  train: { en: 'Training facility — warm up before you deploy.', ja: 'トレーニング施設——出撃前のウォームアップに。' },
  style: { en: 'Style studio — recolour your operator and save the look.', ja: 'スタイルスタジオ——オペレーターのカラーを変えて保存。' },
  career: { en: 'Career terminal — contracts, trophies and service record.', ja: 'キャリア端末——コントラクト、トロフィー、サービス記録。' },
  stage: { en: 'Stage Creator workshop — design, test and publish your own arena.', ja: 'ステージクリエイター工房——オリジナルアリーナを制作・テスト・公開。' },
};
