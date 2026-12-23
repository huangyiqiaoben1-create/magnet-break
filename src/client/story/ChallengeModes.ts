// ---------------------------------------------------------------------------
// ZERO CURRENT — BOSS RUSH & SURVIVAL ARENA runtimes
//
// Post-campaign challenge modes built on the same StoryBoss / spawnAdds
// infrastructure as the campaign. Both run inside a normal Match.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import type { ModeHost, ModeRuntime } from '../modes/ModeLogic';
import { STORY_BOSSES, bossName } from '../../shared/story';
import { StoryBoss } from './StoryBoss';

const ja = (host: ModeHost): boolean => host.lang === 'ja';

const BOSS_ORDER = ['bolt-0', 'mulch', 'switchback', 'prism-9', 'abyssal-relay', 'kestrel-regent', 'sovereign'] as const;
const SURVIVAL_WAVES = [4, 5, 6, 7, 8, 9, 10, 12];

function arenaCenter(host: ModeHost): [number, number, number] {
  const b = host.mapResult.bounds;
  return [(b.minX + b.maxX) / 2, 3.4, (b.minZ + b.maxZ) / 2];
}

// ---------------------------------------------------------------------------
// BOSS RUSH — defeat every commander back-to-back
// ---------------------------------------------------------------------------

export class BossRushMode implements ModeRuntime {
  readonly id = 'rush' as const;
  objective = '';
  hudNote = '';

  private host: ModeHost;
  private idx = 0;
  private boss: StoryBoss | null = null;
  private breakT = 2.2;
  private defeated = 0;

  constructor(host: ModeHost) {
    this.host = host;
    this.objective = ja(host) ? 'ボスラッシュ——司令官7体を全滅させよ' : 'BOSS RUSH — defeat all 7 commanders';
    host.announce(ja(host) ? 'ボスラッシュ——7人の司令官が待つ' : 'BOSS RUSH — 7 COMMANDERS AWAIT', '#ff5d8f');
    host.say?.('NEMA', ja(host)
      ? 'ラッシュモードよ。キャンペーンの全ボスが連続で来る。撃破の合間に回復——必要になるから。'
      : 'Rush mode. Every boss from the campaign, back to back. Heal between kills — you will need it.');
  }

  private spawnNext(): void {
    const id = BOSS_ORDER[this.idx];
    const def = STORY_BOSSES[id];
    if (!def) {
      this.host.finishWithWinner?.(0);
      return;
    }
    const c = arenaCenter(this.host);
    c[0] += (this.idx % 2 === 0 ? -1 : 1) * 4;
    this.boss = new StoryBoss(this.host, def, c);
    this.host.announce(`BOSS ${this.idx + 1}/${BOSS_ORDER.length} — ${bossName(def, this.host.lang)}`, '#ff5d8f');
  }

  update(dt: number, _time: number): void {
    const host = this.host;
    if (!this.boss) {
      this.breakT -= dt;
      if (this.breakT <= 0) {
        if (this.idx >= BOSS_ORDER.length) {
          host.finishWithWinner?.(0);
          return;
        }
        this.spawnNext();
      }
      this.hudNote = ja(host)
        ? `次のボスまで ${Math.max(0, Math.ceil(this.breakT))}s · 撃破 ${this.defeated}`
        : `NEXT IN ${Math.max(0, Math.ceil(this.breakT))}s · DOWNED ${this.defeated}`;
      return;
    }
    this.boss.update(dt, host.elapsed);
    this.hudNote = `${bossName(this.boss.def, host.lang)} ${Math.round(this.boss.hpFrac * 100)}% · ${this.defeated}/${BOSS_ORDER.length}`;
    if (this.boss.defeated) {
      this.defeated++;
      this.idx++;
      this.boss.dispose();
      this.boss = null;
      this.breakT = 4.0;
      // breather: restore the Operator
      const lp = host.local;
      if (lp.alive) {
        lp.health = Math.min(lp.maxHealth, lp.health + lp.maxHealth * 0.5);
        lp.energy = Math.min(100, lp.energy + 50);
      }
      host.announce(
        this.idx >= BOSS_ORDER.length
          ? (ja(host) ? '全司令官撃破——レジェンド認定' : 'ALL COMMANDERS DOWN — LEGEND STATUS')
          : (ja(host) ? '目標無力化——次の敵が接近' : 'TARGET NEUTRALIZED — NEXT INBOUND'),
        '#7df9ff',
      );
      host.say?.('TORQ', ja(host)
        ? (this.idx >= BOSS_ORDER.length ? '信じられない。全員、倒したぞ。' : 'また一つ倒れた。再集結——次の相手はもっと強い。')
        : (this.idx >= BOSS_ORDER.length ? 'Unbelievable. Every single one of them, down.' : 'Another one bites the dust. Regroup — next signature is bigger.'));
    }
  }

  getChallengeResult(): number {
    return this.defeated;
  }

  dispose(): void {
    this.boss?.dispose();
    this.boss = null;
  }
}

// ---------------------------------------------------------------------------
// SURVIVAL ARENA — escalating waves of hostile machines
// ---------------------------------------------------------------------------

export class SurvivalMode implements ModeRuntime {
  readonly id = 'survival' as const;
  objective = '';
  hudNote = '';

  private host: ModeHost;
  private wave = 0; // next wave index (0-based)
  private state: 'intermission' | 'active' = 'intermission';
  private breakT = 3.0;

  constructor(host: ModeHost) {
    this.host = host;
    this.objective = ja(host) ? 'サバイバルアリーナ——8ウェーブを生き延びよ' : 'SURVIVAL ARENA — survive 8 waves';
    host.announce(ja(host) ? 'サバイバルアリーナ——8ウェーブ接近中' : 'SURVIVAL ARENA — 8 WAVES INBOUND', '#ffa42e');
    host.say?.('NEMA', ja(host)
      ? 'ウェーブ防衛プロトコルよ。波状に来るわ——薄めて、回復を取って、繰り返す。'
      : 'Wave defense protocol. They come in waves — thin them out, grab the recharge, repeat.');
  }

  private aliveHostiles(): number {
    let n = 0;
    for (const p of this.host.players) if (p.team === 1 && p.alive) n++;
    return n;
  }

  private startWave(): void {
    const count = SURVIVAL_WAVES[this.wave] ?? 10;
    this.host.spawnAdds?.(count, this.wave);
    this.state = 'active';
    this.host.announce(ja(this.host) ? `ウェーブ ${this.wave + 1}/${SURVIVAL_WAVES.length}——敵 ${count} 体` : `WAVE ${this.wave + 1}/${SURVIVAL_WAVES.length} — ${count} HOSTILES`, '#ffa42e');
    this.host.audio.countdown(false);
  }

  update(dt: number, _time: number): void {
    const host = this.host;
    if (this.state === 'intermission') {
      this.breakT -= dt;
      if (this.breakT <= 0) {
        if (this.wave >= SURVIVAL_WAVES.length) {
          host.finishWithWinner?.(0);
          return;
        }
        this.startWave();
      }
      this.hudNote = ja(host)
        ? `次のウェーブまで ${Math.max(0, Math.ceil(this.breakT))}s · 制圧 ${this.wave}/${SURVIVAL_WAVES.length}`
        : `NEXT WAVE IN ${Math.max(0, Math.ceil(this.breakT))}s · CLEARED ${this.wave}/${SURVIVAL_WAVES.length}`;
      return;
    }
    const alive = this.aliveHostiles();
    if (alive === 0) {
      this.wave++;
      this.state = 'intermission';
      this.breakT = 4.0;
      const lp = host.local;
      if (lp.alive) {
        lp.health = Math.min(lp.maxHealth, lp.health + lp.maxHealth * 0.35);
        lp.energy = Math.min(100, lp.energy + 40);
        lp.addAbility?.(25);
      }
      host.announce(
        this.wave >= SURVIVAL_WAVES.length
          ? (ja(host) ? '最終ウェーブ撃破——勝利' : 'FINAL WAVE DOWN — VICTORY')
          : (ja(host) ? `ウェーブ${this.wave}制圧——回復中` : `WAVE ${this.wave} CLEARED — RECHARGING`),
        '#7df9ff',
      );
      host.effects.ring(lp.position.clone(), 0x7df9ff, 5, 0.6);
    }
    this.hudNote = ja(host)
      ? `ウェーブ ${Math.min(this.wave + 1, SURVIVAL_WAVES.length)}/${SURVIVAL_WAVES.length} · 敵 ${alive}`
      : `WAVE ${Math.min(this.wave + 1, SURVIVAL_WAVES.length)}/${SURVIVAL_WAVES.length} · HOSTILES ${alive}`;
  }

  getChallengeResult(): number {
    return this.wave;
  }

  dispose(): void {
    /* adds are normal players; Match cleans them up */
  }
}

// ---------------------------------------------------------------------------
// TIME TRIAL — checkpoint speed run across the arena
// ---------------------------------------------------------------------------

const TRIAL_CHECKPOINTS = 10;
const TRIAL_RADIUS = 3.6;

export class TrialMode implements ModeRuntime {
  readonly id = 'trial' as const;
  objective = '';
  hudNote = '';

  private host: ModeHost;
  private cps: THREE.Vector3[] = [];
  private idx = 0;
  private marker: THREE.Group | null = null;
  private markerT = 0;
  private finished = false;

  constructor(host: ModeHost) {
    this.host = host;
    const b = host.mapResult.bounds;
    const spanX = Math.max(10, b.maxX - b.minX);
    const spanZ = Math.max(10, b.maxZ - b.minZ);
    // deterministic spread: jittered grid across the arena
    for (let i = 0; i < TRIAL_CHECKPOINTS; i++) {
      const gx = (i % 5) / 4;
      const x = b.minX + spanX * (0.12 + gx * 0.76) + (Math.sin(i * 12.9898) * 0.5) * spanX * 0.12;
      const z = b.minZ + spanZ * (0.15 + ((i * 7) % 5) / 4 * 0.7) + (Math.cos(i * 78.233) * 0.5) * spanZ * 0.1;
      this.cps.push(new THREE.Vector3(x, 0.1, z));
    }
    // start near the Operator spawn, end back near centre
    const lp = host.local;
    this.cps[0].set(lp.position.x + 6, 0.1, lp.position.z + 6);
    this.cps[TRIAL_CHECKPOINTS - 1].set((b.minX + b.maxX) / 2, 0.1, (b.minZ + b.maxZ) / 2);
    this.objective = ja(host) ? 'タイムトライアル——全チェックポイントを踏破せよ' : 'TIME TRIAL — hit every checkpoint';
    host.announce(ja(host) ? `タイムトライアル——チェックポイント ${TRIAL_CHECKPOINTS} 箇所` : `TIME TRIAL — ${TRIAL_CHECKPOINTS} CHECKPOINTS`, '#ffd27a');
    host.say?.('NEMA', ja(host)
      ? 'タイムトライアルよ。純粋な速さ——敵はいない、君と時計だけ。全チェックポイントが記録される。'
      : 'Time trial. Pure speed — no hostiles, just you and the clock. Every checkpoint counts.');
    this.showMarker();
  }

  private showMarker(): void {
    this.clearMarker();
    const cp = this.cps[this.idx];
    if (!cp) return;
    const g = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(2.6, 3.1, 40),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.15;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.4, 0.8, 30, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
    );
    beam.position.y = 15;
    g.add(ring, beam);
    g.position.copy(cp);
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

  update(dt: number, _time: number): void {
    if (this.finished) return;
    const host = this.host;
    const lp = host.local;
    const cp = this.cps[this.idx];
    if (cp && lp.alive) {
      const dx = lp.position.x - cp.x;
      const dz = lp.position.z - cp.z;
      if (dx * dx + dz * dz < TRIAL_RADIUS * TRIAL_RADIUS && Math.abs(lp.position.y - cp.y) < 5) {
        this.idx++;
        host.effects.ring(cp.clone(), 0xffd27a, 4, 0.5);
        host.audio.countdown(false);
        if (this.idx >= this.cps.length) {
          this.finished = true;
          this.clearMarker();
          const t = Math.round(host.elapsed);
          host.announce(ja(host) ? `フィニッシュ——${t}秒` : `FINISH — ${t}s`, '#7df9ff');
          host.say?.('TORQ', ja(host)
            ? `時計は${t}秒を指している。初挑戦にしては悪くない——あとは削るだけだ。`
            : `Clock says ${t} seconds. Not bad for a first run — now shave it.`);
          host.finishWithWinner?.(0);
          return;
        }
        this.showMarker();
        host.announce(ja(host) ? `チェックポイント ${this.idx + 1}/${this.cps.length}` : `CHECKPOINT ${this.idx + 1}/${this.cps.length}`, '#ffd27a');
      }
    }
    if (this.marker) {
      this.markerT += dt;
      this.marker.scale.setScalar(1 + Math.sin(this.markerT * 4) * 0.12);
      this.marker.rotation.y += dt * 0.8;
    }
    this.hudNote = `CP ${Math.min(this.idx + 1, this.cps.length)}/${this.cps.length} · ${Math.floor(host.elapsed)}s`;
  }

  getChallengeResult(): number {
    return Math.round(this.host.elapsed);
  }

  dispose(): void {
    this.clearMarker();
  }
}
