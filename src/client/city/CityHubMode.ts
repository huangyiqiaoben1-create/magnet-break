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

interface CityNpc {
  id: string;
  name: string;
  color: number;
  model: PlayerModel;
  pos: THREE.Vector3;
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
      this.hudNote = lang ? 'WASD 移動 · 端末に近づいて [E]' : 'WASD MOVE · APPROACH A TERMINAL · [E]';
    }
  }

  /** Context interact (E key): activate the nearest terminal. */
  tryInteract(p: Player): boolean {
    if (!p.alive) return false;
    const spot = this.spotNear(p);
    if (!spot) return false;
    this.host.audio?.uiClick?.();
    this.host.cityAction?.(spot.id);
    return true;
  }

  dispose(): void {
    for (const n of this.npcs) {
      n.model.root.removeFromParent();
      n.model.dispose?.();
    }
    this.npcs = [];
  }
}
