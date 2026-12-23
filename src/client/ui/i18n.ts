// ---------------------------------------------------------------------------
// MAGNET BREAK — UI string table (JA/EN)
//
// Central place for player-facing strings. `t()` resolves a key against the
// active settings language and falls back to Japanese, then to the key itself.
// New UI should add keys here instead of hardcoding literals.
// ---------------------------------------------------------------------------

import type { Language } from '../../shared/types';

interface Entry {
  ja: string;
  en: string;
}

const STRINGS: Record<string, Entry> = {
  // ---- armory tabs ----
  'armory.tab.garage': { ja: 'ガレージ', en: 'GARAGE' },
  'armory.tab.forge': { ja: 'フォージ', en: 'FORGE' },
  'armory.tab.shop': { ja: 'ショップ', en: 'SHOP' },
  'armory.tab.capsule': { ja: 'カプセル', en: 'CAPSULE' },
  'armory.tab.character': { ja: 'キャラ', en: 'CHARACTER' },
  'armory.tab.lab': { ja: 'LAB', en: 'LAB' },

  // ---- garage ----
  'armory.preview': { ja: '3Dプレビュー — ドラッグ / ホイール', en: '3D PREVIEW — DRAG / WHEEL' },
  'armory.demoFire': { ja: '▶ デモ発射', en: '▶ DEMO FIRE' },
  'armory.equip': { ja: '装備', en: 'EQUIP' },
  'armory.unequip': { ja: '装備解除', en: 'UNEQUIP' },
  'armory.favorite': { ja: 'お気に入り', en: 'FAVORITE' },
  'armory.favorited': { ja: '★ お気に入り済み', en: '★ FAVORITED' },
  'armory.lock': { ja: 'ロック', en: 'LOCK' },
  'armory.locked': { ja: '🔒 ロック中', en: '🔒 LOCKED' },
  'armory.rename': { ja: '✎ 名前変更', en: '✎ RENAME' },
  'armory.skin': { ja: 'スキン', en: 'SKIN' },
  'armory.forgeFinish': { ja: '鍛造仕上げ', en: 'FORGE FINISH' },
  'armory.tuning': { ja: 'チューニング', en: 'TUNING' },
  'armory.apply': { ja: '適用', en: 'APPLY' },
  'armory.undo': { ja: '取り消し', en: 'UNDO' },
  'armory.salvage': { ja: '分解 → 素材', en: 'SALVAGE → MATERIALS' },
  'armory.empty': { ja: '武器がありません。FORGE で合成するか SHOP で購入してください。', en: 'No weapons yet. Forge one or buy from the SHOP.' },
  'armory.filters.all': { ja: '全て', en: 'ALL' },
  'armory.filters.fav': { ja: '★ お気に入り', en: '★ FAVORITES' },
  'armory.sort.new': { ja: '新着順', en: 'NEWEST' },
  'armory.sort.rarity': { ja: 'レアリティ', en: 'RARITY' },
  'armory.sort.power': { ja: '総合性能', en: 'TOTAL PERF' },
  'armory.sort.recent': { ja: '最近使用', en: 'RECENTLY USED' },

  // ---- forge ----
  'armory.forge.mode': { ja: '03 — 合成モード', en: '03 — FORGE MODE' },
  'armory.forge.prediction': { ja: '合成予測', en: 'FORGE PREDICTION' },
  'armory.forge.complete': { ja: '合成完了', en: 'FORGE COMPLETE' },
  'armory.forge.start': { ja: '⟁ 合成開始', en: '⟁ START FORGE' },
  'armory.forge.again': { ja: 'もう一度合成', en: 'FORGE AGAIN' },
  'armory.forge.view': { ja: 'ガレージで見る', en: 'VIEW IN GARAGE' },
  'armory.forge.recent': { ja: '最近の合成', en: 'RECENT FORGES' },
  'armory.forge.materials': { ja: '素材', en: 'MATERIALS' },
  'armory.forge.failed': { ja: '合成失敗', en: 'FORGE FAILED' },

  // ---- shop ----
  'armory.shop.weapons': { ja: '武器', en: 'WEAPONS' },
  'armory.shop.presets': { ja: 'プリセット', en: 'PRESETS' },
  'armory.shop.materials': { ja: '素材', en: 'MATERIALS' },
  'armory.shop.gems': { ja: 'ジェム', en: 'GEMS' },
  'armory.shop.tuning': { ja: 'チューニング', en: 'TUNING' },
  'armory.shop.skins': { ja: 'スキン', en: 'SKINS' },
  'armory.shop.buy': { ja: '購入', en: 'BUY' },
  'armory.shop.owned': { ja: '所持済み', en: 'OWNED' },
  'armory.shop.equipped': { ja: '装備中', en: 'EQUIPPED' },

  // ---- capsule ----
  'armory.capsule.open': { ja: 'カプセルを開ける', en: 'OPEN CAPSULE' },
  'armory.capsule.pity': { ja: '確定まで', en: 'PITY' },
  'armory.capsule.history': { ja: '開封履歴', en: 'HISTORY' },
  'armory.capsule.dup': { ja: '重複 → クレジット補償', en: 'DUPLICATE → CREDIT COMPENSATION' },

  // ---- character ----
  'armory.char.title': { ja: 'キャラクター カスタマイズ', en: 'CHARACTER CUSTOMIZATION' },
  'armory.char.chassis': { ja: 'シャーシカラー', en: 'CHASSIS COLOR' },
  'armory.char.helmet': { ja: 'ヘルメット', en: 'HELMET' },
  'armory.char.visor': { ja: 'バイザー', en: 'VISOR' },
  'armory.char.suitAccent': { ja: 'スーツアクセント', en: 'SUIT ACCENT' },
  'armory.char.backUnit': { ja: 'バックユニット', en: 'BACK UNIT' },
  'armory.char.default': { ja: '標準', en: 'DEFAULT' },

  // ---- main navigation / screens ----
  'nav.back': { ja: '← 戻る', en: '← BACK' },
  'nav.deploy': { ja: '出撃', en: 'DEPLOY' },
  'nav.play': { ja: 'プレイ', en: 'PLAY' },
  'nav.loadout': { ja: 'ロードアウト', en: 'LOADOUT' },
  'nav.events': { ja: 'イベント', en: 'EVENTS' },
  'nav.operator': { ja: 'オペレーター', en: 'OPERATOR' },
  'nav.online': { ja: 'オンライン', en: 'ONLINE' },
  'nav.arsenal': { ja: '兵装', en: 'ARSENAL' },
  'nav.armory': { ja: '武器工房', en: 'ARMORY' },
  'nav.collection': { ja: 'コレクション', en: 'COLLECTION' },
  'nav.settings': { ja: '設定', en: 'SETTINGS' },
  'nav.help': { ja: '遊び方', en: 'HOW TO PLAY' },
  'nav.launch': { ja: '発進', en: 'LAUNCH' },
  'nav.rematch': { ja: 'リマッチ', en: 'REMATCH' },
  'nav.backToRoom': { ja: 'ルームへ戻る', en: 'BACK TO ROOM' },
  'nav.leaveToTitle': { ja: 'タイトルへ', en: 'LEAVE TO TITLE' },
  'nav.changeLoadout': { ja: '編成変更', en: 'CHANGE LOADOUT' },

  'mode.title': { ja: '出撃準備', en: 'DEPLOYMENT' },
  'mode.subtitle': { ja: 'モード / マップ / 難易度を選択', en: 'MODE / MAP / DIFFICULTY' },
  'mode.paused': { ja: '一時停止', en: 'PAUSED' },
  'mode.menu': { ja: 'メニュー', en: 'MENU' },
  'mode.step1': { ja: 'STEP 01 — MODE', en: 'STEP 01 — MODE' },
  'mode.step2': { ja: 'STEP 02 — ARENA', en: 'STEP 02 — ARENA' },
  'mode.step3': { ja: 'STEP 03 — MATCH SETTINGS', en: 'STEP 03 — MATCH SETTINGS' },
  'mode.continue': { ja: '次へ →', en: 'CONTINUE →' },
  'mode.backStep': { ja: '← 戻る', en: '← BACK' },

  // ---- play hub ----
  'play.title': { ja: 'プレイ', en: 'PLAY' },
  'play.subtitle': { ja: '対戦モードを選択', en: 'CHOOSE YOUR BATTLE' },
  'play.online': { ja: 'オンライン対戦', en: 'ONLINE MATCH' },
  'play.onlineSub': { ja: 'ルーム作成 / 参加 / クイックマッチ', en: 'Create / join / quick match' },
  'play.local': { ja: 'ローカル vs ボット', en: 'LOCAL VS BOT' },
  'play.localSub': { ja: 'CPUと対戦 — モードとマップを選択', en: 'Fight CPU — pick mode & arena' },
  'play.training': { ja: 'トレーニング', en: 'TRAINING' },
  'play.trainingSub': { ja: '的とボットで武器・移動・磁力を練習', en: 'Practice weapons, movement & magnet' },
  'play.sandbox': { ja: 'サンドボックス', en: 'SANDBOX' },
  'play.sandboxSub': { ja: 'ルールなし — 磁力と物理を自由に実験', en: 'No rules — experiment freely' },
  'play.custom': { ja: 'カスタムマッチ', en: 'CUSTOM MATCH' },
  'play.customSub': { ja: 'モード・マップ・難易度を自由に設定', en: 'Full control over mode, map & difficulty' },

  // ---- events hub ----
  'events.title': { ja: 'イベント', en: 'EVENTS' },
  'events.subtitle': { ja: '開催中の運営企画・報酬情報', en: 'ACTIVE OPERATIONS & REWARDS' },
  'events.capsule': { ja: 'カプセルイベント', en: 'CAPSULE EVENT' },
  'events.capsuleSub': { ja: '試合報酬でチケット獲得 — レアスキンを狙え', en: 'Earn tickets from matches — chase rare skins' },
  'events.forgeLog': { ja: '最近の鍛造', en: 'RECENT FORGES' },
  'events.capsuleHistory': { ja: 'カプセル開封履歴', en: 'CAPSULE HISTORY' },
  'events.none': { ja: 'まだ記録がありません', en: 'No records yet' },
  'events.tickets': { ja: 'チケット', en: 'TICKETS' },
  'events.pity': { ja: '確定まで', en: 'PITY' },
  'events.skins': { ja: 'スキン所持', en: 'SKINS OWNED' },

  // ---- loadout presets ----
  'preset.title': { ja: 'ロードアウトプリセット', en: 'LOADOUT PRESETS' },
  'preset.save': { ja: '現在の装備を保存', en: 'SAVE CURRENT' },
  'preset.empty': { ja: 'プリセットはまだありません', en: 'No presets yet' },
  'preset.delete': { ja: '削除', en: 'DELETE' },
  'preset.missing': { ja: '装備が見つかりません', en: 'EQUIPMENT MISSING' },
  'preset.applied': { ja: 'プリセットを適用しました', en: 'Preset applied' },

  'pause.resume': { ja: '再開', en: 'RESUME' },
  'pause.settings': { ja: '設定', en: 'SETTINGS' },
  'pause.restart': { ja: 'リスタート', en: 'RESTART MATCH' },
  'pause.end': { ja: 'リザルトへ', en: 'END SESSION' },
  'pause.quit': { ja: 'ロビーへ戻る', en: 'QUIT TO LOBBY' },
  'pause.leave': { ja: '退出', en: 'LEAVE ROOM' },

  'loadout.title': { ja: '兵装編成', en: 'ARSENAL' },
  'loadout.subtitle': { ja: 'ガレージの武器・タクティカル装備・アビリティ', en: 'Garage weapons · tactical gear · ability' },
  'loadout.assault': { ja: 'アサルト武器', en: 'ASSAULT' },
  'loadout.tactical': { ja: 'タクティカル装備', en: 'TACTICAL' },
  'loadout.ability': { ja: 'アビリティ', en: 'ABILITY' },

  'combatfx.title': { ja: '実戦効果', en: 'COMBAT EFFECT' },

  // ---- common ----
  'common.close': { ja: '閉じる', en: 'CLOSE' },
  'common.cancel': { ja: 'キャンセル', en: 'CANCEL' },
  'common.confirm': { ja: '決定', en: 'CONFIRM' },
  'common.loading': { ja: '読み込み中…', en: 'LOADING…' },
};

/** Resolve a UI string for the active language. Falls back to JA, then the key. */
export function t(key: string, lang: Language | undefined): string {
  const e = STRINGS[key];
  if (!e) return key;
  return lang === 'en' ? e.en : e.ja;
}

/** All keys (for tooling / future lint checks that every key has both languages). */
export const I18N_KEYS = Object.keys(STRINGS);
