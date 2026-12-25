// ---------------------------------------------------------------------------
// CITYCORE — walkable home city hub (mode 'city', map 'citycore').
//
// The Operator spawns on the plaza and walks to any district terminal:
// MAGNET SHOP / ONLINE LOBBY / ZERO CURRENT OPS / TRAINING / STYLE STUDIO /
// WILDSHIFT GATE / CAREER. Terminals show an [E] prompt; E fires
// host.cityAction(id) which Game routes to the matching screen or session.
// Ambient NPCs (shopkeeper, concierge, handler…) transmit proximity lines.
// No combat, no timer — same shape as STORY BASE.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { ModeHost, ModeRuntime } from '../modes/ModeLogic';
import { PlayerModel, type AnimState } from '../player/PlayerModel';
import { CITY_NPCS, CITY_SPOTS, CITY_ACTION_HINTS, type CityActionId } from '../../shared/city';
import type { Player } from '../player/Player';

const isJa = (host: ModeHost): boolean => host.lang === 'ja';

const PROXIMITY = 3.6;
const NPC_PROXIMITY = 4.4;
const TALK_INTERVAL = 18;
const EMOTE_LIFE = 2.4;

/** City emotes — number-row keys free in the hub (weapon slots are 1/2). */
const EMOTES: { key: string; glyph: string; en: string; ja: string }[] = [
  { key: 'Digit3', glyph: '👋', en: 'WAVE', ja: 'wave' },
  { key: 'Digit4', glyph: '😄', en: 'HAPPY', ja: 'happy' },
  { key: 'Digit5', glyph: '⚡', en: 'ENERGIZE', ja: 'energize' },
  { key: 'Digit6', glyph: '🎵', en: 'GROOVE', ja: 'groove' },
];

interface ActiveEmote {
  sprite: THREE.Sprite;
  t: number;
}

/** Render an emote glyph into a speech-bubble canvas texture (cached per glyph). */
const emoteTextureCache = new Map<string, THREE.CanvasTexture>();
const emoteTexture = (glyph: string): THREE.CanvasTexture => {
  const hit = emoteTextureCache.get(glyph);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  // bubble
  g.fillStyle = 'rgba(10,16,30,0.92)';
  g.strokeStyle = 'rgba(120,230,255,0.9)';
  g.lineWidth = 5;
  const r = 34;
  g.beginPath();
  g.roundRect(14, 18, 100, 78, r);
  g.fill();
  g.stroke();
  // tail
  g.beginPath();
  g.moveTo(52, 94);
  g.lineTo(64, 94);
  g.lineTo(60, 116);
  g.closePath();
  g.fillStyle = 'rgba(10,16,30,0.92)';
  g.fill();
  g.font = '52px serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(glyph, 64, 60);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  emoteTextureCache.set(glyph, tex);
  return tex;
};

interface CityNpc {
  id: string;
  name: string;
  color: number;
  model: PlayerModel;
  pos: THREE.Vector3;
  home: THREE.Vector3;
  phase: number;
  lines: string[];
  lineIdx: number;
  cooldown: number;
}

export class CityHubMode implements ModeRuntime {
  readonly id = 'city' as const;
  objective = '';
  hudNote = '';

  private host: ModeHost;
  private npcs: CityNpc[] = [];
  private greeted = new Set<CityActionId>();
  private nearestSpot: { id: CityActionId; dist: number } | null = null;
  private monument: THREE.Object3D | null = null;
  private monumentRing: THREE.Object3D | null = null;
  private time = 0;
  private emotes: ActiveEmote[] = [];
  private emoteCd = 0;

  constructor(host: ModeHost) {
    this.host = host;
    const lang = isJa(host);
    this.objective = lang
      ? 'シティコア——各ターミナルへ歩いてアクセスせよ'
      : 'CITYCORE — walk to a district terminal';
    const lp = host.local;

    // ambient citizens
    for (const def of CITY_NPCS) {
      const pos = new THREE.Vector3(def.x, lp.position.y, def.z);
      const model = new PlayerModel(0, def.color);
      model.root.position.copy(pos);
      model.root.rotation.y = Math.atan2(lp.position.x - pos.x, lp.position.z - pos.z);
      host.scene.add(model.root);
      this.npcs.push({
        id: def.id,
        name: def.name,
        color: def.color,
        model,
        pos,
        home: pos.clone(),
        phase: Math.random() * Math.PI * 2,
        lines: lang && def.linesJa.length ? def.linesJa : def.lines,
        lineIdx: 0,
        cooldown: 3 + Math.random() * 5,
      });
    }

    // monument + terminal halos are tagged by the map builder
    this.monument = host.scene.getObjectByName('citycore-monument') ?? null;
    this.monumentRing = host.scene.getObjectByName('citycore-ring') ?? null;

    host.announce(lang ? 'シティコア——MAGNET BREAK の中心都市' : 'CITYCORE — THE HEART OF MAGNET BREAK', '#54e0ff');
    host.say?.('VEX', lang
      ? 'ようこそ、オペレーター。街はひとつ——ショップもロビーも物語も、全部ここから歩いて行けるわ。近づいた端末で [E] を押して。'
      : 'Welcome back, operator. One city — shop, lobby, story, all of it is a walk away. Approach a terminal and press [E].');
    this.hudNote = lang ? 'WASD 移動 · 端末に近づいて [E] · ESC でポーズ' : 'WASD MOVE · APPROACH A TERMINAL · [E] INTERACT · ESC PAUSE';
  }

  /** Nearest terminal within interact range, or null. */
  private spotNear(p: Player): { id: CityActionId; x: number; z: number; dist: number } | null {
    let best: { id: CityActionId; x: number; z: number; dist: number } | null = null;
    for (const s of CITY_SPOTS) {
      const d = Math.hypot(p.position.x - s.x, p.position.z - s.z);
      if (d < PROXIMITY && (!best || d < best.dist)) best = { id: s.id, x: s.x, z: s.z, dist: d };
    }
    return best;
  }

  update(dt: number, _time: number): void {
    this.time += dt;
    const lp = this.host.local;
    const lang = isJa(this.host);

    // monument ambience
    if (this.monument) this.monument.rotation.y += dt * 0.25;
    if (this.monumentRing) this.monumentRing.rotation.z += dt * 0.4;

    // NPC idle + proximity comms
    let npcNear: CityNpc | null = null;
    let nd = Infinity;
    for (const n of this.npcs) {
      n.cooldown -= dt;
      // slow ambient wander around the home post (visual only, stays inside rooms)
      n.pos.set(
        n.home.x + Math.sin(this.time * 0.32 + n.phase) * 1.1,
        n.home.y,
        n.home.z + Math.cos(this.time * 0.23 + n.phase * 1.7) * 0.85,
      );
      n.model.root.position.copy(n.pos);
      const dx = lp.position.x - n.pos.x;
      const dz = lp.position.z - n.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 8) n.model.root.rotation.y = Math.atan2(dx, dz);
      if (d < nd) {
        nd = d;
        npcNear = n;
      }
      const s: AnimState = {
        speed: 0, grounded: true, vy: 0, sliding: false, aim: 0, pitch: 0,
        dead: false, firing: 0, reloading: 0, time: this.time + n.pos.x,
      };
      n.model.update(dt, s);
      if (lp.alive && d < NPC_PROXIMITY && n.cooldown <= 0) {
        n.cooldown = TALK_INTERVAL;
        const line = n.lines[n.lineIdx % n.lines.length];
        n.lineIdx++;
        this.host.say?.(n.name, line);
        this.host.effects.ring(n.pos.clone().setY(1), n.color, 2.5, 0.4);
        // citizens acknowledge you with a small wave bubble overhead
        if (Math.random() < 0.6) this.spawnEmote(n.model.root, '👋');
      }
    }

    // emotes — number-row hotkeys (3–6) bubble above the Operator's head.
    // Cooldown absorbs multi-substep frames that still see the same key edge.
    this.emoteCd -= dt;
    const inp = this.host.input;
    if (inp && lp.alive && this.emoteCd <= 0) {
      for (const e of EMOTES) {
        if (inp.wasKeyPressed(e.key)) {
          this.triggerEmote(e);
          this.emoteCd = 0.6;
          break;
        }
      }
    }
    for (let i = this.emotes.length - 1; i >= 0; i--) {
      const em = this.emotes[i];
      em.t += dt;
      const k = em.t / EMOTE_LIFE;
      (em.sprite.material as THREE.SpriteMaterial).opacity = k < 0.7 ? 1 : Math.max(0, 1 - (k - 0.7) / 0.3);
      if (em.t >= EMOTE_LIFE) {
        em.sprite.removeFromParent();
        em.sprite.material.dispose();
        this.emotes.splice(i, 1);
      }
    }

    // terminal proximity
    const spot = lp.alive ? this.spotNear(lp) : null;
    this.nearestSpot = spot ? { id: spot.id, dist: spot.dist } : null;
    if (spot && !this.greeted.has(spot.id)) {
      this.greeted.add(spot.id);
      const hint = CITY_ACTION_HINTS[spot.id];
      this.host.say?.('CITYCORE', lang ? hint.ja : hint.en);
    }

    if (spot) {
      const s = CITY_SPOTS.find((c) => c.id === spot.id);
      this.hudNote = lang
        ? `[E] ${s?.label ?? spot.id} — 入場`
        : `[E] ${s?.label ?? spot.id} — ENTER`;
    } else if (npcNear && nd < NPC_PROXIMITY + 1) {
      this.hudNote = lang ? `${npcNear.name}——接近中` : `${npcNear.name} — IN RANGE`;
    } else {
      this.hudNote = lang ? 'WASD 移動 · 端末に近づいて [E] · [3-6] エモート' : 'WASD MOVE · APPROACH A TERMINAL · [E] · [3-6] EMOTES';
    }
  }

  /** Pop an emote bubble over the local Operator (city-scoped, host-visible). */
  private triggerEmote(e: (typeof EMOTES)[number]): void {
    const lp = this.host.local;
    this.spawnEmote(lp.model.root, e.glyph, 1.15);
    this.host.audio?.uiClick?.();
    const lang = isJa(this.host);
    this.host.say?.(lp.name || 'YOU', `${e.glyph} ${lang ? e.ja : e.en}`);
  }

  /** Attach a fading emote bubble to any model root (player or NPC). */
  private spawnEmote(root: THREE.Object3D, glyph: string, scale = 0.85): void {
    const mat = new THREE.SpriteMaterial({
      map: emoteTexture(glyph),
      transparent: true,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(scale, scale, 1);
    sprite.position.set(0, 2.3, 0);
    root.add(sprite);
    this.emotes.push({ sprite, t: 0 });
  }

  /** Context interact (E key): activate the nearest terminal. Local player only —
   *  remote guests' E presses reach the host but city systems are host-operated. */
  tryInteract(p: Player): boolean {
    if (!p.isLocal || !p.alive) return false;
    const spot = this.spotNear(p);
    if (!spot) return false;
    this.host.audio?.uiClick?.();
    this.host.cityAction?.(spot.id);
    return true;
  }

  dispose(): void {
    for (const em of this.emotes) {
      em.sprite.removeFromParent();
      em.sprite.material.dispose();
    }
    this.emotes = [];
    for (const n of this.npcs) {
      n.model.root.removeFromParent();
      n.model.dispose?.();
    }
    this.npcs = [];
  }
}
