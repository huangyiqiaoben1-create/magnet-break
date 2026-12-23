// ---------------------------------------------------------------------------
// ZERO CURRENT — campaign stage runtime (linear course edition)
//
// Beat-driven mission engine over the generated StageLayout: traverse /
// combat / hold / boss / goal slabs advance in order, energy gates seal each
// sector until its objective is met, and MAG-SWING anchors carry the route.
// Runs inside a normal Match as the 'story' mode.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { SpawnPoint, StoryResultPayload } from '../../shared/types';
import {
  STORY_BOSSES,
  STORY_STAGE_MAP,
  bossName,
  lineText,
  stageName,
  stageRegion,
  type CollectKind,
  type StoryStageDef,
} from '../../shared/story';
import { buildStageLayout, layoutToWorld, type StageLayout, type StageSlab } from '../../shared/storyLayout';
import type { ModeHost, ModeRuntime } from '../modes/ModeLogic';
import type { Player } from '../player/Player';
import type { MagneticObject } from '../magnet/MagneticObject';
import { StoryBoss } from './StoryBoss';
import type { StageCourse } from './StageCourse';

interface Pickup {
  obj: MagneticObject;
  kind: CollectKind;
  taken: boolean;
}

interface SlabState {
  slab: StageSlab;
  /** combat: hostiles still alive in this sector */
  remaining: number;
  /** hold: seconds left */
  timer: number;
  done: boolean;
}

const PICKUP_COLOR: Record<CollectKind, number> = {
  archive: 0x54e0ff,
  flux: 0xffc46b,
  emblem: 0xff5fd2,
};
const PICKUP_LABEL: Record<CollectKind, string> = {
  archive: 'ARCHIVE DATA',
  flux: 'FLUX FRAGMENT',
  emblem: 'HIDDEN EMBLEM',
};
const PICKUP_LABEL_JA: Record<CollectKind, string> = {
  archive: 'アーカイブデータ',
  flux: 'フラックス片',
  emblem: '隠しエンブレム',
};
const isJa = (lang?: string): boolean => lang === 'ja';
const pickupLabel = (k: CollectKind, lang?: string): string =>
  isJa(lang) ? PICKUP_LABEL_JA[k] : PICKUP_LABEL[k];

const SLAB_LABEL: Record<StageSlab['kind'], string> = {
  traverse: 'ADVANCE',
  combat: 'HOSTILES',
  hold: 'HOLD',
  boss: 'BOSS',
  goal: 'EXTRACTION',
};
const SLAB_LABEL_JA: Record<StageSlab['kind'], string> = {
  traverse: '前進',
  combat: '敵性ユニット',
  hold: '死守',
  boss: 'ボス',
  goal: '抽出',
};
const slabLabel = (k: StageSlab['kind'], lang?: string): string =>
  (isJa(lang) ? SLAB_LABEL_JA : SLAB_LABEL)[k];

export class StoryMode implements ModeRuntime {
  readonly id = 'story' as const;
  objective = '';
  hudNote = '';

  private host: ModeHost;
  private def: StoryStageDef;
  private layout!: StageLayout;
  private course: StageCourse | null = null;
  private slabs: SlabState[] = [];
  private currentSlab = -1;
  private maxSlab = -1;
  /** One-shot NPC advice keys already delivered this stage. */
  private tipsDone = new Set<string>();
  private pickups: Pickup[] = [];
  private marker: THREE.Group | null = null;
  private markerT = 0;
  private boss: StoryBoss | null = null;
  private checkpoint: SpawnPoint | null = null;
  private collected = { archive: 0, flux: 0, emblem: 0 };
  private totalCollected = 0;
  private cleared = false;
  private finishT = -1;
  private outroIdx = 0;
  private outroGap = 0;
  private introIdx = 0;
  private introT = 1.2;
  private lang: string | undefined;

  constructor(host: ModeHost) {
    this.host = host;
    this.lang = host.lang;
    const stageId = host.storyStage ?? 's01-calibration';
    const def = STORY_STAGE_MAP[stageId] ?? STORY_STAGE_MAP['s01-calibration'];
    this.def = def as StoryStageDef;
    this.layout = buildStageLayout(this.def, host.storyNg === true);
    this.course = host.storyCourse ?? null;

    this.slabs = this.layout.slabs.map((slab) => ({
      slab,
      remaining: slab.enemies.length,
      timer: slab.seconds ?? 0,
      done: false,
    }));

    this.objective = `${stageName(this.def, this.lang)} — ${stageRegion(this.def, this.lang)}`;
    if (host.storyNg) {
      this.host.announce(isJa(this.lang) ? 'ニューゲーム+——敵密度と装甲が上昇' : 'NEW GAME+ — HOSTILE DENSITY & ARMOR INCREASED', '#ff5d8f');
    }
    this.spawnPickups();
    this.updateObjectiveText();

    host.announce(`STAGE ${String(this.def.index).padStart(2, '0')} — ${stageName(this.def, this.lang)}`, '#54e0ff');
    this.introIdx = 0;
    this.introT = 0.8;
    const local = host.local;
    this.checkpoint = { pos: [local.position.x, Math.max(0.4, local.position.y), local.position.z], yaw: local.yaw, team: 'any' };

    // stage-1 gets the full controls briefing; later stages a short reminder
    if (def.index === 1) {
      this.sayTip('brief-swing', 'TORQ',
        'シアンのアンカーに Cキーでテザー——MAG-SWING。惰性で振り、Wで漕ぐ。高い場所の収集物もこれで取れる',
        'Press C near a cyan anchor to tether — MAG-SWING. Carry momentum, pump with W. It also reaches high collectibles');
      this.sayTip('brief-move', 'NEMA',
        'Shiftでダッシュ、Ctrlでスライド、空中ジャンプは斥力ジャンプ。敵はセクターに入ってから起きる——無理に突っ込むな',
        'Shift dash, Ctrl slide, air-jump is repulse jump. Hostiles wake when you enter their sector — do not rush in');
    } else {
      this.sayTip('brief-remind', 'NEMA',
        'シアンのアンカーにCキーでMAG-SWING——移動も高所の収集物もこれだ',
        'Cyan anchors + C = MAG-SWING — your best move for travel and high pickups');
    }
  }

  /** Fire a one-shot NPC advice line (deduped per stage). */
  private sayTip(key: string, who: string, ja: string, en: string): void {
    if (this.tipsDone.has(key)) return;
    this.tipsDone.add(key);
    this.host.say?.(who, isJa(this.lang) ? ja : en);
  }

  // ------------------------------------------------------------------ helpers

  private cur(): SlabState | null {
    return this.currentSlab >= 0 && this.currentSlab < this.slabs.length ? this.slabs[this.currentSlab] : null;
  }

  private updateObjectiveText(): void {
    const cur = this.cur();
    if (this.cleared) {
      this.objective = `${stageName(this.def, this.lang)} — ${isJa(this.lang) ? '完了' : 'COMPLETE'}`;
      return;
    }
    if (!cur) {
      this.objective = `${stageName(this.def, this.lang)} — ${isJa(this.lang) ? '進行中' : 'IN PROGRESS'}`;
      return;
    }
    const s = cur.slab;
    if (s.kind === 'combat' && cur.remaining <= 0) {
      this.objective = `${isJa(this.lang) ? '前進' : 'ADVANCE'} · ${stageName(this.def, this.lang)}`;
      return;
    }
    let extra = '';
    if (s.kind === 'combat') extra = ` ${Math.max(0, cur.remaining)}`;
    if (s.kind === 'hold') extra = ` ${Math.max(0, Math.ceil(cur.timer))}s`;
    this.objective = `${slabLabel(s.kind, this.lang)}${extra} · ${stageName(this.def, this.lang)}`;
  }

  private slabCenterWorld(i: number): THREE.Vector3 {
    if (this.course) return this.course.slabWorldCenter(i);
    const s = this.slabs[i].slab;
    const b = this.host.mapResult.bounds;
    const u = (s.u0 + s.u1) / 2;
    const v = s.v;
    const axis = this.layout.axis;
    const w = layoutToWorld(axis, axis === 'x' ? { x: u, y: 0, z: v } : { x: v, y: 0, z: u }, b);
    return new THREE.Vector3(w.x, 1, w.z);
  }

  // ------------------------------------------------------------------ pickups

  private spawnPickups(): void {
    const host = this.host;
    const n = Math.max(0, this.def.collectibles);
    if (n <= 0) return;

    // guarantee the kinds required by collect steps exist
    const need: Record<CollectKind, number> = { archive: 0, flux: 0, emblem: 0 };
    for (const st of this.def.steps) {
      if (st.type === 'collect' && st.kind) need[st.kind] += st.count ?? 1;
    }
    const kinds: CollectKind[] = [];
    (Object.keys(need) as CollectKind[]).forEach((k) => {
      for (let i = 0; i < need[k]; i++) kinds.push(k);
    });
    while (kinds.length < n) kinds.push('flux');

    const b = host.mapResult.bounds;
    for (let i = 0; i < this.layout.pickups.length; i++) {
      const spot = this.layout.pickups[i];
      const w = layoutToWorld(this.layout.axis, spot.pos, b);
      const kind = spot.kind ?? kinds[i % kinds.length];
      const color = PICKUP_COLOR[kind];
      const obj = host.magnets.addObject({
        type: 'crate',
        weight: 'light',
        position: [w.x, spot.pos.y, w.z],
        half: [0.34, 0.34, 0.34],
        mass: 8,
        response: 1.6,
        label: pickupLabel(kind, this.lang),
        color,
        breakable: false,
      });
      obj.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      this.pickups.push({ obj, kind, taken: false });
      host.effects.ring(obj.position.clone(), color, 2.2, 0.6);
    }
  }

  // ------------------------------------------------------------------ marker

  private showMarker(pos: THREE.Vector3): void {
    this.clearMarker();
    const g = new THREE.Group();
    const ringGeo = new THREE.RingGeometry(1.6, 2.0, 40);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x54e0ff,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.15;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.9, 30, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x54e0ff,
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    beam.position.y = 15;
    g.add(ring, beam);
    g.position.copy(pos);
    g.position.y = 0.1;
    this.host.scene.add(g);
    this.marker = g;
    this.markerT = 0;
  }

  private clearMarker(): void {
    if (!this.marker) return;
    this.marker.removeFromParent();
    this.marker.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    this.marker = null;
  }

  // ------------------------------------------------------------------ slab flow

  private completeSlab(i: number): void {
    const st = this.slabs[i];
    if (!st || st.done) return;
    st.done = true;
    this.host.effects.ring(this.host.local.position.clone(), 0x7df9ff, 4, 0.5);
    this.host.audio.metalImpact(0.7);
    if (i === this.currentSlab) {
      this.host.announce(isJa(this.lang) ? 'セクター制圧' : 'SECTOR CLEAR', '#7df9ff');
      this.updateObjectiveText();
    }
  }

  private finishStage(): void {
    if (this.cleared) return;
    this.cleared = true;
    this.clearMarker();
    this.boss?.dispose();
    this.boss = null;
    this.objective = `${stageName(this.def, this.lang)} — ${isJa(this.lang) ? '完了' : 'COMPLETE'}`;
    this.finishT = 2.6;
    this.outroIdx = 0;
    this.outroGap = 0.4;
    this.host.say?.('NEMA', isJa(this.lang) ? 'ステージクリア。よくやったわ、オペレーター。' : 'Stage clear. Good work, Operator.');
  }

  /** Match → mode: the Operator crossed into slab `index`. */
  onSlabEnter(index: number, enemyCount: number): void {
    if (index <= this.maxSlab && this.maxSlab >= 0) return; // no backtracking rewards
    this.maxSlab = Math.max(this.maxSlab, index);
    this.currentSlab = index;
    const st = this.slabs[index];
    if (!st) return;

    // checkpoint at the sector entrance
    if (this.course) {
      const p = this.course.slabStartPos(index);
      this.checkpoint = { pos: [p.x, p.y, p.z], yaw: this.host.local.yaw, team: 'any' };
    }

    const s = st.slab;
    // contextual NPC advice the first time each beat type appears
    if (s.kind === 'traverse') {
      this.sayTip('tip-swing', 'TORQ',
        'シアンのアンカー、CキーでMAG-SWING。敵がいない区間は速度を上げる好機だ',
        'Cyan anchors — press C for MAG-SWING. Quiet sectors are your chance to build speed');
    }
    switch (s.kind) {
      case 'traverse':
        this.host.announce(
          isJa(this.lang)
            ? `セクター ${index + 1} — MAG-SWINGで前進せよ`
            : `SECTOR ${index + 1} — ADVANCE VIA MAG-SWING`,
          '#54e0ff',
        );
        break;
      case 'combat':
        st.remaining = Math.max(1, enemyCount || st.remaining);
        this.sayTip('tip-combat', 'NEMA',
          '敵性ユニット、接近中。アーキタイプで挙動が違う——距離を取って捌け。倒すとゲートが開く',
          'Hostiles inbound. Each archetype fights differently — keep your distance and clear them to open the gate');
        this.host.announce(
          isJa(this.lang)
            ? `交戦区域 — 敵性ユニット ${st.remaining} 体を殲滅せよ`
            : `CONTACT — ELIMINATE ${st.remaining} HOSTILE UNITS`,
          '#ffd27a',
        );
        break;
      case 'hold':
        st.timer = s.seconds ?? 30;
        this.sayTip('tip-hold', 'KIRI',
          'その場死守だ。時間切れまで耐え抜け——リスポーンはこのセクター入口だから、無理に前に出るな',
          'Hold this ground until the timer ends. Respawn is at this sector entrance — do not overextend');
        this.host.announce(
          isJa(this.lang) ? `防衛区域 — ${Math.ceil(st.timer)}秒死守せよ` : `DEFEND — HOLD FOR ${Math.ceil(st.timer)}s`,
          '#ff9d5c',
        );
        break;
      case 'boss': {
        const bossId = this.def.boss;
        const bdef = bossId ? STORY_BOSSES[bossId] : null;
        if (bdef) {
          const c = this.slabCenterWorld(index);
          const ngDef = this.host.storyNg ? { ...bdef, hp: Math.round(bdef.hp * 1.5) } : bdef;
          this.boss = new StoryBoss(this.host, ngDef, [c.x, 3.2, c.z]);
          const bdesc = bdef.descJp && isJa(this.lang) ? bdef.descJp : bdef.desc;
          if (bdesc) this.sayTip('tip-boss', 'NEMA', bdesc, bdesc);
          this.host.say?.('SYSTEM', isJa(this.lang)
            ? `${bossName(bdef, this.lang)} を探知。全ユニット、武装許可。`
            : `${bdef.name} detected. All units weapons free.`);
        }
        break;
      }
      case 'goal': {
        const g = this.course ? this.course.goalPos() : this.slabCenterWorld(index);
        this.showMarker(g);
        this.sayTip('tip-goal', 'KIRI',
          '抽出ポイントはあそこ。道中のクレートは任意回収——エンブレムは高い場所に隠れてるから、スイングで取りに行け',
          'Extraction is marked. Crates are optional pickups — the emblem hides up high, go get it with MAG-SWING');
        this.host.announce(isJa(this.lang) ? '抽出ポイント到達' : 'REACH THE EXTRACTION POINT', '#7df9ff');
        break;
      }
    }
    this.updateObjectiveText();
  }

  // ------------------------------------------------------------------ ModeRuntime

  respawnSpawn(): SpawnPoint | null {
    return this.checkpoint;
  }

  onKill(killer: Player | null, victim: Player): void {
    if (victim.team !== 1) return;
    if (killer && killer.team !== 0) return;
    const cur = this.cur();
    if (!cur || cur.slab.kind !== 'combat' || cur.done) return;
    if (cur.remaining > 0) {
      cur.remaining--;
      this.host.announce(
        isJa(this.lang) ? `残敵 ${cur.remaining}` : `${cur.remaining} HOSTILES LEFT`,
        '#ffd27a',
      );
      this.updateObjectiveText();
      if (cur.remaining <= 0) this.completeSlab(this.currentSlab);
    }
  }

  update(dt: number, time: number): void {
    void time;
    const host = this.host;
    const local = host.local;

    // ---- intro dialogue trickle
    if (this.introIdx < this.def.intro.length) {
      this.introT -= dt;
      if (this.introT <= 0) {
        const line = this.def.intro[this.introIdx++];
        host.say?.(line.who, lineText(line, this.lang));
        this.introT = 3.4;
      }
    }

    // ---- outro dialogue then finish
    if (this.cleared && this.finishT > 0) {
      this.finishT -= dt;
      this.outroGap -= dt;
      if (this.outroIdx < this.def.outro.length && this.outroGap <= 0) {
        const line = this.def.outro[this.outroIdx++];
        host.say?.(line.who, lineText(line, this.lang));
        this.outroGap = 4.2;
      }
      if (this.finishT <= 0) {
        this.finishT = -1;
        host.finishWithWinner?.(0);
      }
      this.updateHudNote();
      return;
    }

    const cur = this.cur();
    if (cur && !cur.done && this.course && local.alive) {
      const s = cur.slab;
      const u = this.course.uOf(local.position);

      if (s.kind === 'traverse') {
        // reaching the sector gate opens it
        if (u > s.u1 - 0.012) this.completeSlab(this.currentSlab);
      } else if (s.kind === 'combat') {
        // remaining hits zero via onKill; also tolerate stragglers dying late
        if (cur.remaining <= 0) this.completeSlab(this.currentSlab);
      } else if (s.kind === 'hold') {
        cur.timer -= dt;
        if (cur.timer <= 0) this.completeSlab(this.currentSlab);
      } else if (s.kind === 'boss') {
        this.boss?.update(dt, host.elapsed);
        if (this.boss) {
          this.hudNote = `${bossName(this.boss.def, this.lang)} ${Math.round(this.boss.hpFrac * 100)}%`;
          if (this.boss.defeated) {
            this.host.announce(isJa(this.lang) ? `${bossName(this.boss.def, this.lang)}撃破` : `${bossName(this.boss.def, this.lang)} DESTROYED`, '#7df9ff');
            this.boss = null;
            this.completeSlab(this.currentSlab);
          }
        }
      } else if (s.kind === 'goal') {
        const g = this.course.goalPos();
        const d = Math.hypot(local.position.x - g.x, local.position.z - g.z);
        if (d < 4.5 && Math.abs(local.position.y - g.y) < 5) this.finishStage();
      }
    }

    // ---- pickups (optional collectibles, always live)
    for (const pk of this.pickups) {
      if (pk.taken || !local.alive) continue;
      const d = pk.obj.position.distanceTo(local.position);
      if (d < 1.9) {
        pk.taken = true;
        this.totalCollected++;
        this.collected[pk.kind]++;
        host.magnets.removeObject(pk.obj);
        host.effects.burst(pk.obj.position.clone(), PICKUP_COLOR[pk.kind], { count: 22, speed: 7, size: 0.13, life: 0.55, gravity: -2 });
        host.effects.ring(pk.obj.position.clone(), PICKUP_COLOR[pk.kind], 3, 0.4);
        host.audio.metalImpact(0.9);
        host.announce(isJa(this.lang) ? `${pickupLabel(pk.kind, this.lang)}を回収` : `${pickupLabel(pk.kind, this.lang)} RECOVERED`, '#ffc46b');
      }
    }

    // ---- marker pulse
    if (this.marker) {
      this.markerT += dt;
      const pulse = 1 + Math.sin(this.markerT * 4) * 0.12;
      this.marker.scale.setScalar(pulse);
      this.marker.rotation.y += dt * 0.8;
    }

    this.updateHudNote();
  }

  private updateHudNote(): void {
    const cur = this.cur();
    if (this.cleared || !cur) {
      this.hudNote = `${stageName(this.def, this.lang)} — ${isJa(this.lang) ? 'クリア' : 'CLEAR'} · ${Math.floor(this.host.elapsed)}s`;
      return;
    }
    const s = cur.slab;
    let extra = '';
    if (s.kind === 'combat') extra = ` · ${Math.max(0, cur.remaining)}`;
    if (s.kind === 'hold') extra = ` · ${Math.max(0, Math.ceil(cur.timer))}s`;
    const pickups = this.totalCollected;
    this.hudNote = `SECTOR ${this.currentSlab + 1}/${this.slabs.length} · ${stageRegion(this.def, this.lang)}${extra} · ◈${pickups}`;
  }

  /** End-of-stage payload consumed by buildResult. */
  getStoryResult(): StoryResultPayload {
    const time = Math.max(1, Math.round(this.host.elapsed));
    let rank: 'S' | 'A' | 'B' | 'C' = 'C';
    if (this.cleared) {
      const allPickups = this.totalCollected >= this.def.collectibles;
      const fast = time <= this.def.timeLimit * 0.55;
      if (allPickups && fast) rank = 'S';
      else if (allPickups || fast) rank = 'A';
      else rank = 'B';
    }
    return {
      stage: this.def.id,
      clear: this.cleared,
      time,
      rank,
      collectibles: this.totalCollected,
      pickups: { ...this.collected, emblem: this.collected.emblem > 0 },
    };
  }

  getCollectibleCount(): number {
    return this.totalCollected;
  }

  dispose(): void {
    this.clearMarker();
    this.boss?.dispose();
    this.boss = null;
    for (const pk of this.pickups) {
      if (!pk.taken) this.host.magnets.removeObject(pk.obj);
    }
    this.pickups = [];
  }
}
