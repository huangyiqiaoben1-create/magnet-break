// ---------------------------------------------------------------------------
// ZERO CURRENT — CREW COMMS terminal data
//
// Contextual dialogue topics for NEMA / TORQ / KIRI. Topics unlock as the
// campaign progresses; each topic is a short monologue played through the
// in-game subtitle bar. Japanese text is the default (settings.language
// 'ja'); English lines are kept as fallback.
// ---------------------------------------------------------------------------

import type { StoryProgress } from './story';
import { storyCompletion } from './story';

export type CrewId = 'NEMA' | 'TORQ' | 'KIRI';

export interface CrewTopic {
  id: string;
  title: string;
  titleJp?: string;
  /** minimum stages cleared required to unlock */
  minCleared: number;
  /** extra gate: 'emblem' requires at least one emblem, 'archive' requires 3+, 'boss' requires a boss clear, 'ending' requires any ending */
  gate?: 'emblem' | 'archive' | 'ending';
  lines: string[];
  /** Japanese lines (same length as `lines`) */
  linesJa?: string[];
}

export const CREW_INFO: Record<CrewId, { role: string; roleJp?: string; color: string; desc: string; descJp?: string }> = {
  NEMA: {
    role: 'FLIGHT DIRECTOR · GRID INTELLIGENCE',
    roleJp: 'フライトディレクター · GRID情報分析',
    color: '#7df9ff',
    desc: 'Runs the uplink. Knows everything about the anomaly — and what Voss is hiding.',
    descJp: 'アップリンクを統括。異常の全てと、ヴォスが隠しているものを知っている。',
  },
  TORQ: {
    role: 'CHIEF ENGINEER · MAG-CORE SYSTEMS',
    roleJp: '主任技師 · 磁気コアシステム',
    color: '#ffa42e',
    desc: 'Built your chassis. Treats every boss like a machine with a grudge.',
    descJp: '君のシャーシを造った男。全てのボスを「恨みを持つ機械」として扱う。',
  },
  KIRI: {
    role: 'ARCHIVIST · FORMER GRID ARCHITECT',
    roleJp: 'アーキビスト · 元GRID設計者',
    color: '#ff5d8f',
    desc: 'Her design is the GRID. The archives hold what Voss erased.',
    descJp: '彼女の設計がGRIDそのもの。アーカイブにはヴォスが消したものが残る。',
  },
};

interface CrewJa { title?: string; lines?: string[] }
const T = (id: string, title: string, minCleared: number, lines: string[], gate?: CrewTopic['gate'], ja?: CrewJa): CrewTopic => ({
  id, title, minCleared, lines, gate,
  ...(ja?.title ? { titleJp: ja.title } : {}),
  ...(ja?.lines ? { linesJa: ja.lines } : {}),
});

export const CREW_TOPICS: Record<CrewId, CrewTopic[]> = {
  NEMA: [
    T('n-orient', 'FIRST CONTACT', 0, [
      'You are live on the GRID uplink. I am NEMA — flight director, threat analyst, and the only voice you will hear out here.',
      'The polarity is failing citywide. Machines are waking up angry, and every power core they touch makes it worse.',
      'Your chassis is the last prototype with a free magnet. Use it. Everything else out there was built to be broken.',
    ], undefined, {
      title: '初接続',
      lines: [
        'GRIDアップリンクに接続したわ。私はネマ——フライトディレクター、脅威アナリスト、そしてここで君が聞く唯一の声よ。',
        '街全体で極性が崩壊している。機械が怒って目覚め、触れた電源コアのたびに悪化しているの。',
        '君のシャーシは自由な磁力を持つ最後の試作機。使いなさい。あとは全部、壊されるために造られたものばかりよ。',
      ],
    }),
    T('n-anomaly', 'THE ANOMALY', 2, [
      'I have been reading the GRID telemetry for months. The polarity drift is not random — it is coordinated.',
      'Someone is broadcasting on the magnet band. The signal signature matches an old command deck protocol. Voss\'s.',
      'Keep collecting ARCHIVE DATA. Each fragment is a piece of the original GRID design he tried to bury.',
    ], undefined, {
      title: '異常現象',
      lines: [
        '何ヶ月もGRIDのテレメトリを読み続けている。極性のずれは偶然じゃない——組織的なものよ。',
        '誰かが磁気バンドで信号を流している。信号の特徴は古い指令デッキのプロトコルと一致する。ヴォスのものよ。',
        'アーカイブデータの回収を続けて。各フラグメントは、彼が葬ろうとしたオリジナルGRID設計の一部なの。',
      ],
    }),
    T('n-bosses', 'BOSS SIGNATURES', 5, [
      'Every boss you have fought is a different chassis family. BOLT-0, MULCH, SWITCHBACK, PRISM-9 — all decommissioned units Voss kept as trophies.',
      'They are not malfunctioning. They are obeying. Someone issued them new orders, and the orders say "hold the core".',
      'Watch their windup patterns. They always telegraph. Voss built them predictable because he never expected them to fight back.',
    ], undefined, {
      title: 'ボスの特徴',
      lines: [
        '君が戦ったボスは全て別のシャーシ系統よ。ボルト-0、マルチ、スイッチバック、プリズム-9——全部ヴォスが戦利品として眠らせていた退役機。',
        '故障しているんじゃない。従っているの。誰かが新しい命令を出した——「コアを死守しろ」という命令を。',
        '溜めのパターンを見て。必ず予兆がある。ヴォスは反撃されることを想定せず、予測可能に造ったの。',
      ],
    }),
    T('n-truth', 'WHAT VOSS HID', 11, [
      'I decrypted part of the archive. Voss did not cause the polarity collapse — he tried to stop it. Alone. With a weapon.',
      'He centralized the GRID into one core to contain the anomaly, and the core itself became the problem. That is what you are fighting now.',
      'Kiri designed the distributed system that would have saved us. Voss locked her out. Do not let him lock you out too.',
    ], 'archive', {
      title: 'ヴォスが隠したもの',
      lines: [
        'アーカイブの一部を復号した。極性崩壊を起こしたのはヴォスじゃない——止めようとしたの。一人で。武器を使って。',
        '異常を封じ込めるためGRIDを一つのコアに一元化した——そしてコア自体が問題になった。君が今戦っているのはそれよ。',
        'キリは救えたはずの分散システムを設計した。ヴォスは彼女を締め出した。君も締め出されるなよ。',
      ],
    }),
    T('n-voss', 'DIRECTOR VOSS', 17, [
      'Final approach confirmed. Director Voss is in the Sovereign chassis — the apex unit he always wanted to be.',
      'He believes the GRID needs a single authority. He is not entirely wrong about the danger. He is entirely wrong about the cure.',
      'When you reach him, remember: he is not a monster. He is a man who chose control over everything else. Show him another way.',
    ], undefined, {
      title: 'ヴォス・ディレクター',
      lines: [
        '最終接近を確認。ヴォス・ディレクターはソブリン・シャーシに乗っている——彼がずっとなりたかった頂点の機体よ。',
        'GRIDには単一の権威が必要だと信じている。危険については半分正しい。でも治療法については全く間違っている。',
        '彼に会ったら覚えておいて——彼は怪物じゃない。他の全てより統制を選んだ男よ。別の道を見せてあげて。',
      ],
    }),
    T('n-after', 'AFTER THE GRID', 21, [
      'Telemetry is stabilizing. Region by region, the polarity is settling back to baseline. It is beautiful.',
      'Voss is in medical. He asked me to tell you — and I quote — "the magnet was never the problem".',
      'Whatever ending you earned, operator: the GRID is yours now. Keep it distributed. Keep it free. That is the whole point.',
    ], 'ending', {
      title: 'GRIDのその後',
      lines: [
        'テレメトリが安定化している。地域ごとに極性が基準値へ戻りつつある。美しいわ。',
        'ヴォスは医務室にいる。伝言を頼まれた——引用するわね——「磁力は決して問題じゃなかった」と。',
        'どんなエンディングを得ても、オペレーター：GRIDはもう君のもの。分散のままに。自由のままに。それが全ての意味よ。',
      ],
    }),
  ],
  TORQ: [
    T('t-orient', 'CHASSIS CHECK', 0, [
      'Torq here. I tuned your magnet coils to within a hair. If anything feels off, tell me immediately.',
      'Quick physics lesson: repulse launches you AWAY from heavy mass. Attract pulls you IN. Dash cancels both.',
      'Rule one of magnet combat: never stand between a repulsed object and a wall. Physics does not care about your feelings.',
    ], undefined, {
      title: 'シャーシ点検',
      lines: [
        'トルクだ。磁気コイルは髪の毛ほどの精度で調整済みだ。何かおかしければ即報告しろ。',
        '簡単な物理の話：反発は重い物から君を「遠ざける」。吸引は「引き寄せる」。ダッシュは両方をキャンセルする。',
        '磁力戦闘のルールその一：反発した物と壁の間に立つな。物理は君の気持ちを考慮しない。',
      ],
    }),
    T('t-tuning', 'FIELD TUNING', 3, [
      'I have been logging your fight data. Your repulse timing is improving. Your ability uptime is not.',
      'Try charging your ability between fights, not during. A ready dash saves more runs than a perfect shot.',
      'Also — the red hazard boxes. Do not stand near them when you repulse something heavy. Learned that one the hard way.',
    ], undefined, {
      title: 'フィールド調整',
      lines: [
        '君の戦闘データを記録している。反発のタイミングは上達している。アビリティの稼働率はそうでもない。',
        'アビリティは戦闘中じゃなく、合間にチャージしろ。構えたダッシュは完璧な一射より多くのランを救う。',
        'あと——赤い危険物のそばで、重い物を反発させるな。あれは痛い目で学んだんだ。',
      ],
    }),
    T('t-bosses', 'BOSS MECHANICS', 6, [
      'Every boss runs the same chassis architecture with different armor packages. Core first, plating second.',
      'PRISM-9 splits its polarity — hit it with the OPPOSITE charge to crack the mirror phase. NEMA will ping you when it shifts.',
      'Kestrel-Regent is fast. Slow it with attract pulls on the debris, then unload while it is committed to a pass.',
    ], undefined, {
      title: 'ボスのメカニズム',
      lines: [
        '全ボスは同じシャーシ構造で、装甲パッケージだけが違う。コア優先、装甲は後。',
        'プリズム-9は極性を分裂させる——「逆」のチャージで叩けばミラー位相を崩せる。位相が変わったらネマが知らせる。',
        'ケストレル・レジェントは速い。瓦礫を吸引して減速させ、突進にコミットした隙に撃ち込め。',
      ],
    }),
    T('t-abyssal', 'THE ABYSSAL', 14, [
      'The Abyssal Relay boss is different. It is not a chassis — it is a relay node grown into a body.',
      'It fires volleys in rotating patterns. The gaps are always there; you just have to be looking at the right relay head.',
      'I shielded your cockpit plating for this one. Try not to test it.',
    ], undefined, {
      title: 'アビッサル',
      lines: [
        'アビッサルリレーのボスは違う。シャーシじゃない——中継ノードが肉体に育ったものだ。',
        '回転パターンで斉射を撃つ。隙は必ずある——正しい中継ヘッドを見ていればいい。',
        'このために君のコックピット装甲を強化しておいた。試さないようにな。',
      ],
    }),
    T('t-sovereign', 'SOVEREIGN CLASS', 18, [
      'The Sovereign is Voss\'s personal unit. Best armor, best mobility, and it learns — it adapts its attack pattern to your style.',
      'If you keep rushing it, it will counter-rush you. If you keep kiting, it will charge more often. Change your rhythm mid-fight.',
      'And operator? Win or lose, that chassis is coming home with me for a full teardown. I have opinions about its paint job.',
    ], undefined, {
      title: 'ソブリンクラス',
      lines: [
        'ソブリンはヴォスの私物だ。最高の装甲、最高の機動性、そして学習する——君の戦い方に合わせて攻撃パターンを変える。',
        '突っ込み続ければ反撃され、カイトし続ければ突進が増える。戦闘の途中でリズムを変えろ。',
        'そしてオペレーター？勝っても負けても、あのシャーシは俺のところへ完全分解されに来る。塗装には文句があるんだ。',
      ],
    }),
    T('t-legend', 'LEGEND STATUS', 21, [
      'All seven commanders down, every wave survived, the whole GRID humming again. You know what that makes you?',
      'It makes you the best pilot this city has ever produced. I am not saying that to be nice. I am saying it because the telemetry says so.',
      'Now come home. I have a maintenance bay with your name on it and a long list of upgrades you have earned.',
    ], 'ending', {
      title: 'レジェンド認定',
      lines: [
        '全七司令官を撃破し、全ウェーブを生き延び、GRID全体が再び唸っている。君が何になったか分かるか？',
        'この街が生んだ最高のパイロットだ。お世辞じゃない。テレメトリがそう言っている。',
        'さあ帰ってこい。君の名を冠した整備ベイと、君が勝ち取ったアップグレードの長いリストが待っている。',
      ],
    }),
  ],
  KIRI: [
    T('k-archive', 'THE ARCHIVE', 1, [
      'You found an ARCHIVE DATA fragment. Good. Each one is a page of the original GRID design — the one Voss replaced.',
      'I wrote most of those pages. I was so proud of the distributed architecture. Six regions, one shared protocol, no single point of failure.',
      'Voss called it fragile. He was wrong. It was resilient. He just could not trust anything he did not control.',
    ], undefined, {
      title: 'アーカイブ',
      lines: [
        'アーカイブデータの欠片を見つけたのね。良いわ。各欠片はオリジナルGRID設計の一ページ——ヴォスが置き換えた設計よ。',
        'そのほとんどを書いたのは私。分散アーキテクチャを誇りに思っていた。六つの地域、一本の共有プロトコル、単一障害点なし。',
        'ヴォスはそれを脆弱だと呼んだ。間違いよ。回復力があったの。自分が制御しないものを信用できなかっただけ。',
      ],
    }),
    T('k-emblems', 'HIDDEN EMBLEMS', 4, [
      'The hidden emblems? Those are markers I left years ago — points where the original GRID nodes were buried.',
      'Finding them means you are looking where Voss does not want you to look. That is exactly right.',
      'Every emblem you recover restores a piece of my old network. I can feel it — the GRID remembers me.',
    ], 'emblem', {
      title: '隠しエンブレム',
      lines: [
        '隠しエンブレム？あれは何年も前に私が残した標——オリジナルGRIDノードが埋められた場所の印よ。',
        '見つけるということは、ヴォスに見てほしくない場所を見ているということ。それは正しいわ。',
        '回収するたびに私の古いネットワークの一部が戻る。感じるの——GRIDが私を覚えているって。',
      ],
    }),
    T('k-regions', 'SIX REGIONS', 8, [
      'Aurelia was not always one city. It was six regions — Harbor, Foundry, Spire, Underway, Bloom, and the Relay.',
      'Each region had its own node, its own culture, its own magnet signature. Voss merged them into one core to "simplify" management.',
      'What he built was a single point of failure. What I built could have healed itself. You are choosing which one survives.',
    ], undefined, {
      title: '六つの地域',
      lines: [
        'オーレリアは最初から一つの街じゃなかった。六つの地域——ハーバー、ファウンドリ、スパイア、アンダーウェイ、ブルーム、そしてリレー。',
        '各地域には独自のノード、文化、磁気シグネチャがあった。ヴォスは管理を「簡素化」するため一つのコアに統合した。',
        '彼が造ったのは単一障害点。私が造ったものは自らを癒やせた。どちらが生き残るか、あなたが選んでいるのよ。',
      ],
    }),
    T('k-voss', 'ABOUT DIRECTOR VOSS', 12, [
      'Voss and I worked together for years. He was brilliant — genuinely. He believed order was the only thing standing between us and chaos.',
      'When the polarity anomaly first appeared, he panicked. He stopped listening. He locked me out of the GRID and built his central core alone.',
      'I do not hate him. I pity him. Control is a cage, and he built the bars himself.',
    ], 'archive', {
      title: 'ヴォス・ディレクターについて',
      lines: [
        'ヴォスと私は何年も共に働いた。彼は天才だった——本当に。秩序こそが私たちと混沌の間に立つ唯一のものだと信じていた。',
        '極性異常が最初に現れた時、彼は恐慌状態になった。耳を貸さなくなった。私をGRIDから締め出し、一人で中央コアを造った。',
        '憎んではいない。哀れだと思う。統制は檻であり、彼は自ら檻を造ったの。',
      ],
    }),
    T('k-secret', 'THE HIDDEN RECORDS', 19, [
      'The deepest archive layer is unlocked. There is something I have never told anyone — not even NEMA.',
      'Voss and I designed the anomaly response together, years ago. It was meant as a safety protocol. He weaponized it without telling me.',
      'The SECRET ENDING is not just about the GRID. It is about the two of us. What we could have been, if trust had survived.',
    ], undefined, {
      title: '隠された記録',
      lines: [
        'アーカイブの最深層が解放された。誰にも話したことがないことがある——ネマにさえ。',
        'ヴォスと私は何年も前、異常対応を一緒に設計した。安全プロトコルのはずだった。彼は私に告げずにそれを兵器化した。',
        'シークレットエンドはGRIDだけの話じゃない。私たち二人の話よ。信頼が生きていたら、私たちは何になれたか。',
      ],
    }),
    T('k-free', 'OPEN CIRCUIT', 21, [
      'If you see this, you recovered every emblem and every archive. You found what I hid from Voss.',
      'The GRID is free now — distributed, self-healing, alive. Exactly as I designed it.',
      'Thank you for finishing what I started. My life\'s work lives on because you refused to let Voss centralize it.',
    ], 'ending', {
      title: 'オープン・サーキット',
      lines: [
        'これが見えているなら、全エンブレムと全アーカイブを回収したということ。ヴォスから隠したものを見つけてくれたのね。',
        'GRIDは今、自由よ——分散し、自らを癒やし、生きている。私が設計した通りに。',
        '私が始めたことを終えてくれてありがとう。私の人生の仕事は、ヴォスに一元化させなかったあなたのおかげで生き続けているわ。',
      ],
    }),
  ],
};

/** All topics unlocked for a crew member given campaign progress. */
export function crewTopics(id: CrewId, p: StoryProgress): CrewTopic[] {
  const cleared = storyCompletion(p).cleared;
  return CREW_TOPICS[id].filter((t) => {
    if (cleared < t.minCleared) return false;
    if (t.gate === 'emblem' && p.emblems.length === 0) return false;
    if (t.gate === 'archive' && p.archive < 3) return false;
    if (t.gate === 'ending' && p.ending === 'none') return false;
    return true;
  });
}

/** Resolve a crew line for the active language (index-aligned linesJa). */
export function crewLine(t: CrewTopic, i: number, lang?: string): string {
  if (lang === 'ja' && t.linesJa?.[i]) return t.linesJa[i];
  return t.lines[i] ?? '';
}

export const crewTopicTitle = (t: CrewTopic, lang?: string): string =>
  (lang === 'ja' && t.titleJp) ? t.titleJp : t.title;

export const crewRole = (id: CrewId, lang?: string): string =>
  (lang === 'ja' && CREW_INFO[id].roleJp) ? CREW_INFO[id].roleJp : CREW_INFO[id].role;

export const crewDesc = (id: CrewId, lang?: string): string =>
  (lang === 'ja' && CREW_INFO[id].descJp) ? CREW_INFO[id].descJp : CREW_INFO[id].desc;
