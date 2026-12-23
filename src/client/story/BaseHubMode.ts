// ---------------------------------------------------------------------------
// ZERO CURRENT — STORY BASE hub
//
// A walkable campaign hub inside a normal Match: the Operator explores the
// deck, crew members (NEMA / TORQ / KIRI) deliver contextual transmissions
// when approached, and a mission-log terminal points back to the campaign
// menu. No combat — timeLimit 0, solo spawn.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { ModeHost, ModeRuntime } from '../modes/ModeLogic';
import { PlayerModel, type AnimState } from '../player/PlayerModel';
import { crewTopics, type CrewId } from '../../shared/crew';
import { storyProgress } from './StoryProgress';

const isJa = (host: ModeHost): boolean => host.lang === 'ja';

interface CrewNpc {
  id: CrewId;
  name: string;
  color: number;
  model: PlayerModel;
  pos: THREE.Vector3;
  lines: string[];
  lineIdx: number;
  cooldown: number;
  greeted: boolean;
}

const CREW_DEFS: { id: CrewId; color: number; offset: [number, number] }[] = [
  { id: 'NEMA', color: 0x7df9ff, offset: [-7, -4] },
  { id: 'TORQ', color: 0xffa42e, offset: [7, -4] },
  { id: 'KIRI', color: 0xff5d8f, offset: [0, 7] },
];

const PROXIMITY = 4.2;
const TALK_INTERVAL = 16;

export class BaseHubMode implements ModeRuntime {
  readonly id = 'base' as const;
  objective = '';
  hudNote = '';

  private host: ModeHost;
  private npcs: CrewNpc[] = [];
  private terminal: THREE.Group | null = null;
  private terminalPos = new THREE.Vector3();
  private time = 0;
  private terminalGreeted = false;

  constructor(host: ModeHost) {
    this.host = host;
    const lang = isJa(host);
    this.objective = lang ? 'ストーリーベース——クルーと会い、ミッションログを確認せよ' : 'STORY BASE — meet the crew, check the mission log';
    const lp = host.local;

    // crew stand in a loose arc around the Operator's spawn
    for (const def of CREW_DEFS) {
      const pos = new THREE.Vector3(lp.position.x + def.offset[0], lp.position.y, lp.position.z + def.offset[1]);
      const topics = crewTopics(def.id, storyProgress.data);
      const lines = topics.flatMap((t) => (lang && t.linesJa ? t.linesJa : t.lines));
      const model = new PlayerModel(0, def.color);
      model.root.position.copy(pos);
      model.root.rotation.y = Math.atan2(lp.position.x - pos.x, lp.position.z - pos.z);
      host.scene.add(model.root);
      this.npcs.push({
        id: def.id,
        name: def.id,
        color: def.color,
        model,
        pos,
        lines: lines.length ? lines : [lang ? `${def.id}だ。通信はまだない——ステージをクリアしてこい。` : `${def.id} here. Nothing new on the wire yet — go clear some stages.`],
        lineIdx: 0,
        cooldown: 2 + Math.random() * 4,
        greeted: false,
      });
    }

    // mission-log terminal: glowing pylon near the Operator spawn
    const tp = new THREE.Vector3(lp.position.x + 4, lp.position.y, lp.position.z + 4);
    this.terminalPos.copy(tp);
    const g = new THREE.Group();
    const pylon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 0.55, 3.4, 8),
      new THREE.MeshStandardMaterial({ color: 0x0c2c42, emissive: 0x2fe6ff, emissiveIntensity: 1.4, metalness: 0.6, roughness: 0.3 }),
    );
    pylon.position.y = 1.7;
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.9, 0.06, 8, 40),
      new THREE.MeshBasicMaterial({ color: 0x7df9ff, transparent: true, opacity: 0.8, toneMapped: false }),
    );
    halo.position.y = 3.6;
    halo.rotation.x = Math.PI / 2;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.6, 26, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x7df9ff, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
    );
    beam.position.y = 13;
    g.add(pylon, halo, beam);
    g.position.copy(tp);
    host.scene.add(g);
    this.terminal = g;

    host.announce(lang ? 'ストーリーベース——クルーが待っている' : 'STORY BASE — THE CREW IS WAITING', '#7df9ff');
    host.say?.('NEMA', lang
      ? 'ベースへおかえり、オペレーター。誰にでも近づいて——話すわ。スポーン横のミッションログ端末から作戦を開始できるわよ。'
      : 'Welcome back to the base, operator. Walk up to any of us — we will talk. The mission log terminal by your spawn launches operations.');
    this.hudNote = lang ? 'WASD 移動 · クルーに近づくと通信 · ESC でミッションログ' : 'WASD MOVE · APPROACH CREW TO COMMS · ESC FOR MISSION LOG';
  }

  update(dt: number, _time: number): void {
    this.time += dt;
    const lp = this.host.local;
    let nearest: CrewNpc | null = null;
    let nd = Infinity;
    for (const n of this.npcs) {
      n.cooldown -= dt;
      // face the player when close
      const dx = lp.position.x - n.pos.x;
      const dz = lp.position.z - n.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 7) n.model.root.rotation.y = Math.atan2(dx, dz);
      if (d < nd) {
        nd = d;
        nearest = n;
      }
      // idle animation
      const s: AnimState = {
        speed: 0, grounded: true, vy: 0, sliding: false, aim: 0, pitch: 0,
        dead: false, firing: 0, reloading: 0, time: this.time + n.pos.x,
      };
      n.model.update(dt, s);
      if (lp.alive && d < PROXIMITY && n.cooldown <= 0) {
        n.cooldown = TALK_INTERVAL;
        const line = n.lines[n.lineIdx % n.lines.length];
        n.lineIdx++;
        this.host.say?.(n.id, line);
        this.host.effects.ring(n.pos.clone().setY(1), n.color, 3, 0.4);
      }
    }

    // mission terminal proximity
    const tdx = lp.position.x - this.terminalPos.x;
    const tdz = lp.position.z - this.terminalPos.z;
    const td = Math.hypot(tdx, tdz);
    if (this.terminal) {
      this.terminal.rotation.y += dt * 0.8;
      const halo = this.terminal.children[1] as THREE.Mesh;
      halo.position.y = 3.6 + Math.sin(this.time * 2.2) * 0.15;
    }
    if (lp.alive && td < PROXIMITY && !this.terminalGreeted) {
      this.terminalGreeted = true;
      this.host.say?.('NEMA', isJa(this.host)
        ? 'ミッションログ端末オンラインよ。ポーズメニューから「STORY MISSION LOG」を開いてステージを出撃させて。'
        : 'Mission log terminal online. Open the pause menu and hit STORY MISSION LOG to deploy a stage.');
    }
    if (td < PROXIMITY) {
      this.hudNote = isJa(this.host) ? 'ミッションログ端末——ESC → STORY MISSION LOG' : 'MISSION LOG TERMINAL — ESC → STORY MISSION LOG';
    } else if (nearest && nd < PROXIMITY + 1.5) {
      this.hudNote = isJa(this.host)
        ? `${nearest.id}——接近中 · ${TALK_INTERVAL}秒ごとに通信`
        : `${nearest.id} — IN RANGE · COMMS EVERY ${TALK_INTERVAL}s`;
    } else {
      this.hudNote = isJa(this.host) ? 'WASD 移動 · クルーに近づくと通信 · ESC でミッションログ' : 'WASD MOVE · APPROACH CREW TO COMMS · ESC FOR MISSION LOG';
    }
  }

  dispose(): void {
    for (const n of this.npcs) {
      n.model.root.removeFromParent();
      n.model.dispose?.();
    }
    this.npcs = [];
    if (this.terminal) {
      this.terminal.removeFromParent();
      this.terminal = null;
    }
  }
}
