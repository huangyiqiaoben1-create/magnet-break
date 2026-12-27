import type { HudSnapshot, Team } from '../../shared/types';
import { ABILITIES, WEAPONS } from '../../shared/gameData';
import { REVIVAL_TIMING } from '../../shared/revival';
import type { OnlineChatMsg } from '../../shared/net';
import type { HudExtra, HudHost } from '../match/Match';

const $ = <T extends HTMLElement>(root: ParentNode, sel: string): T => root.querySelector(sel) as T;

const fmtTime = (sec: number): string => {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
};

const fmtScore = (v: number): string => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));

const CROSSHAIR_SVG = `
<svg class="hud-ch-svg" viewBox="0 0 64 64" aria-hidden="true">
  <line class="ch-line ch-top" x1="32" y1="10" x2="32" y2="22" />
  <line class="ch-line ch-bottom" x1="32" y1="42" x2="32" y2="54" />
  <line class="ch-line ch-left" x1="10" y1="32" x2="22" y2="32" />
  <line class="ch-line ch-right" x1="42" y1="32" x2="54" y2="32" />
  <circle class="ch-dot" cx="32" cy="32" r="1.6" />
  <circle class="ch-ring-bg" cx="32" cy="32" r="26" />
  <circle class="ch-ring" id="hud-ch-ring" cx="32" cy="32" r="26" />
  <g class="ch-hit" id="hud-hitmarker">
    <line x1="14" y1="14" x2="24" y2="24" /><line x1="50" y1="14" x2="40" y2="24" />
    <line x1="14" y1="50" x2="24" y2="40" /><line x1="50" y1="50" x2="40" y2="40" />
  </g>
</svg>`;

const CIRCLED = 2 * Math.PI * 26;

export class Hud {
  root: HTMLDivElement;
  private container: HTMLElement;
  private isTouch: boolean;
  private textCache = new WeakMap<Element, string>();
  private classCache = new WeakMap<Element, string>();
  private styleCache = new WeakMap<Element, string>();
  private killFeedKey = '';
  private boardKey = '';
  private boardTimer = 0;
  private dmgPool: HTMLDivElement[] = [];
  private dmgDirPool: HTMLDivElement[] = [];
  private tagPool: HTMLDivElement[] = [];
  private radarPool: HTMLDivElement[] = [];
  private chatItems: { msg: OnlineChatMsg; expires: number }[] = [];
  private chatKey = '';
  private hitMarkerEl: SVGGElement | null = null;
  private chargeRingEl: SVGCircleElement | null = null;
  private cyanTagEl: HTMLElement | null = null;
  private amberTagEl: HTMLElement | null = null;
  // Per-frame style caches: skip DOM writes when the value did not actually change.
  private lastHmOpacity = '';
  private lastHmTransform = '';
  private lastHmKill: boolean | null = null;
  private lastChargeOffset = -1;
  private lastChargeOpacity = '';
  private lastAmmoColor = '';

  private el: Record<string, HTMLElement> = {};
  /** latest match host — rail-picker buttons forward to it */
  private railMatch: HudHost | null = null;
  private railBtns: HTMLButtonElement[] = [];

  constructor(container: HTMLElement, isTouch: boolean) {
    this.container = container;
    this.isTouch = isTouch;
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.id = 'hud';
    this.root.innerHTML = `
      <div class="hud-vignette" data-el="vignette"></div>
      <div class="hud-speedlines" data-el="speedlines"></div>

      <div class="hud-top">
        <div class="hud-score">
          <div class="hud-team hud-team-cyan">
            <span class="hud-team-tag">CYAN</span>
            <span class="hud-team-score" data-el="score0">0</span>
          </div>
          <div class="hud-timer" data-el="timerBox">
            <span class="hud-time" data-el="time">5:00</span>
            <span class="hud-mode" data-el="mode">FLUX RELAY</span>
          </div>
          <div class="hud-team hud-team-amber">
            <span class="hud-team-score" data-el="score1">0</span>
            <span class="hud-team-tag">AMBER</span>
          </div>
        </div>
        <div class="hud-objective">
          <span data-el="objective"></span>
          <span class="hud-note" data-el="hudNote"></span>
        </div>
      </div>

      <div class="hud-announce" data-el="announce"></div>
      <div class="hud-spectate" data-el="spectate"></div>
      <div class="hud-countdown" data-el="countdown"></div>

      <div class="hud-killfeed" data-el="killfeed"></div>

      <div class="hud-crosshair" data-el="crosshair">
        ${CROSSHAIR_SVG}
        <div class="hud-charge-label" data-el="chargeLabel"></div>
      </div>

      <div class="hud-magnet" data-el="magnet">
        <div class="hud-mag-head">
          <span class="hud-mag-key">MAGNET</span>
          <span class="hud-mag-mode" data-el="magMode">ATTRACT</span>
        </div>
        <div class="hud-mag-target" data-el="magTarget">NO TARGET</div>
        <div class="hud-mag-hint" data-el="magHint"></div>
      </div>

      <div class="hud-vitals">
        <div class="hud-vital-row">
          <span class="hud-vital-label">HP</span>
          <div class="hud-bar hp"><div class="hud-bar-fill" data-el="hpFill"></div></div>
          <span class="hud-vital-num" data-el="hpNum">100</span>
        </div>
        <div class="hud-vital-row">
          <span class="hud-vital-label">MAG</span>
          <div class="hud-bar energy"><div class="hud-bar-fill" data-el="energyFill"></div></div>
          <span class="hud-vital-num" data-el="energyNum">100</span>
        </div>
      </div>

      <div class="hud-weapon">
        <div class="hud-weapon-name" data-el="weaponName">COIL BLASTER</div>
        <div class="hud-ammo-row">
          <span class="hud-ammo" data-el="ammo">24</span>
          <span class="hud-maxammo" data-el="maxAmmo">/ 24</span>
          <span class="hud-reload" data-el="reload">RELOADING</span>
        </div>
        <div class="hud-heat"><div class="hud-heat-fill" data-el="heatFill"></div></div>
        <div class="hud-weapon-sub" data-el="weaponSub">[2] MAG HAMMER</div>
      </div>

      <div class="hud-ability" data-el="ability">
        <div class="hud-ability-ring" data-el="abilityRing">
          <span class="hud-ability-icon" data-el="abilityIcon">◉</span>
        </div>
        <div class="hud-ability-info">
          <span class="hud-ability-name" data-el="abilityName">OVERLOAD</span>
          <span class="hud-ability-status" data-el="abilityStatus">CHARGING</span>
        </div>
      </div>

      <div class="hud-statusline" data-el="statusline"></div>
      <div class="hud-fps" data-el="fps"></div>
      <div class="hud-help" data-el="help"></div>

      <div class="hud-dmg-layer" data-el="dmgLayer"></div>
      <div class="hud-dmgdirs" data-el="dmgDirs"></div>
      <div class="hud-nametags" data-el="nametags"></div>

      <div class="hud-radar" data-el="radar" aria-hidden="true">
        <div class="hud-radar-ring r1"></div>
        <div class="hud-radar-ring r2"></div>
        <div class="hud-radar-cone"></div>
        <div class="hud-radar-blips" data-el="radarBlips"></div>
        <div class="hud-radar-self"></div>
      </div>

      <div class="hud-streak" data-el="streak"></div>
      <div class="hud-chat" data-el="chat"></div>

      <div class="hud-respawn" data-el="respawn">
        <div class="hud-respawn-title" data-el="respawnTitle">SIGNAL LOST</div>
        <div class="hud-respawn-time" data-el="respawnTime">4.0</div>
        <div class="hud-respawn-sub" data-el="respawnSub">MAG-CORE REBOOTING…</div>
      </div>

      <div class="hud-killcam" data-el="killcam">
        <div class="hud-kc-bar hud-kc-top"></div>
        <div class="hud-kc-bar hud-kc-bottom"></div>
        <div class="hud-kc-tag"><span class="hud-kc-name" data-el="kcName"></span><span class="hud-kc-sub" data-el="kcSub">ELIMINATED YOU</span></div>
      </div>

      <div class="hud-revival" data-el="revival">
        <div class="hud-revival-title" data-el="revivalTitle">ROUTE SELECT</div>
        <div class="hud-revival-rails">
          <button type="button" class="hud-rail ui-interactive" data-rail="0"><span class="hud-rail-key">1</span><span class="hud-rail-name">UPPER</span></button>
          <button type="button" class="hud-rail ui-interactive" data-rail="1"><span class="hud-rail-key">2</span><span class="hud-rail-name">CENTER</span></button>
          <button type="button" class="hud-rail ui-interactive" data-rail="2"><span class="hud-rail-key">3</span><span class="hud-rail-name">LOWER</span></button>
        </div>
        <div class="hud-revival-hint" data-el="revivalHint">[SPACE] LAUNCH · [Q] CYCLE · [1-3] PICK</div>
        <div class="hud-revival-auto"><div class="hud-revival-auto-fill" data-el="revivalAuto"></div></div>
      </div>

      <div class="hud-scoreboard" data-el="scoreboard">
        <div class="hud-sb-title">TACTICAL OVERVIEW</div>
        <div class="hud-sb-body" data-el="sbBody"></div>
        <div class="hud-sb-foot">HOLD [TAB] TO VIEW</div>
      </div>

      <canvas class="hud-minimap" data-el="minimap" width="208" height="208"></canvas>

      <div class="hud-brbar" data-el="brbar">
        <div class="hud-brslot"><span class="brslot-key">1</span><span class="brslot-name" data-el="brW1">—</span></div>
        <div class="hud-brslot"><span class="brslot-key">2</span><span class="brslot-name" data-el="brW2">—</span></div>
        <div class="hud-brslot item"><span class="brslot-key">3</span><span class="brslot-name" data-el="brI1">—</span><span class="brslot-count" data-el="brI1n"></span></div>
        <div class="hud-brslot item"><span class="brslot-key">4</span><span class="brslot-name" data-el="brI2">—</span><span class="brslot-count" data-el="brI2n"></span></div>
      </div>

      <div class="hud-brprompt" data-el="brPrompt"></div>

      <div class="hud-brinv" data-el="brInv">
        <div class="hud-brinv-title">INVENTORY</div>
        <div class="hud-brinv-meta"><span data-el="brRes"></span><span data-el="brShield"></span></div>
        <div class="hud-brinv-slots">
          <div class="brinv-row" data-el="brInv0"></div>
          <div class="brinv-row" data-el="brInv1"></div>
        </div>
        <div class="hud-brinv-hint">[3]/[4] USE · CLICK DROP · [I] CLOSE</div>
      </div>
    `;
    container.appendChild(this.root);
    this.root.querySelectorAll<HTMLElement>('[data-el]').forEach((node) => {
      const key = node.dataset.el;
      if (key) this.el[key] = node;
    });
    // damage number pool
    for (let i = 0; i < 14; i++) {
      const d = document.createElement('div');
      d.className = 'dmg-num';
      d.style.display = 'none';
      this.el.dmgLayer.appendChild(d);
      this.dmgPool.push(d);
    }
    // damage-direction indicator pool (edge-of-screen threat ticks)
    for (let i = 0; i < 8; i++) {
      const t = document.createElement('div');
      t.className = 'dmgdir-tick';
      t.style.display = 'none';
      this.el.dmgDirs.appendChild(t);
      this.dmgDirPool.push(t);
    }
    // nametag pool
    for (let i = 0; i < 14; i++) {
      const t = document.createElement('div');
      t.className = 'hud-tag';
      t.style.display = 'none';
      this.el.nametags.appendChild(t);
      this.tagPool.push(t);
    }
    // radar blip pool
    for (let i = 0; i < 16; i++) {
      const b = document.createElement('div');
      b.className = 'radar-blip';
      b.style.display = 'none';
      this.el.radarBlips.appendChild(b);
      this.radarPool.push(b);
    }
    // REVIVAL RAIL: rail-picker buttons (touch / mouse fallback for keyboard play)
    this.railBtns = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.hud-rail'));
    for (const btn of this.railBtns) {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.rail);
        if (Number.isFinite(i)) this.railMatch?.railSelect?.(i);
      });
    }
    // BATTLE ROYALE inventory panel: delegated USE / DROP buttons
    this.el['brInv']?.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const btn = t.closest<HTMLElement>('[data-bract]');
      if (!btn || !this.railMatch) return;
      const slot = Number(btn.dataset.brslot);
      if (btn.dataset.bract === 'use') this.railMatch.brUseItem?.(slot);
      else if (btn.dataset.bract === 'drop') this.railMatch.brDropItem?.(slot);
    });
    // Cache the few SVG / tag nodes touched every frame instead of querying the DOM in update().
    this.hitMarkerEl = this.root.querySelector<SVGGElement>('#hud-hitmarker');
    this.chargeRingEl = this.root.querySelector<SVGCircleElement>('#hud-ch-ring');
    this.cyanTagEl = this.el['score0']?.parentElement?.querySelector<HTMLElement>('.hud-team-tag') ?? null;
    this.amberTagEl = this.el['score1']?.parentElement?.querySelector<HTMLElement>('.hud-team-tag') ?? null;
    const ring = this.el['ring'] as unknown as SVGCircleElement | undefined;
    const chRing = this.chargeRingEl;
    if (chRing) {
      chRing.style.strokeDasharray = `${CIRCLED}`;
      chRing.style.strokeDashoffset = `${CIRCLED}`;
    }
    void ring;
  }

  /** Switch the hint texts between keyboard/mouse and touch wording (mobile mode can be toggled live). */
  setTouch(v: boolean): void {
    this.isTouch = v;
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('visible', v);
    this.root.style.display = v ? '' : 'none';
    void this.container;
  }

  private setText(key: string, text: string): void {
    const node = this.el[key];
    if (!node) return;
    if (this.textCache.get(node) !== text) {
      this.textCache.set(node, text);
      node.textContent = text;
    }
  }

  private setClass(key: string, cls: string): void {
    const node = this.el[key];
    if (!node) return;
    if (this.classCache.get(node) !== cls) {
      this.classCache.set(node, cls);
      node.className = cls;
    }
  }

  private setStyle(key: string, style: string): void {
    const node = this.el[key];
    if (!node) return;
    if (this.styleCache.get(node) !== style) {
      this.styleCache.set(node, style);
      node.style.cssText = style;
    }
  }

  pushChat(msg: OnlineChatMsg): void {
    this.chatItems.push({ msg, expires: performance.now() + 7500 });
    if (this.chatItems.length > 5) this.chatItems.shift();
  }

  clearChat(): void {
    this.chatItems = [];
    this.chatKey = '';
    if (this.el['chat']) this.el['chat'].innerHTML = '';
  }

  update(s: HudSnapshot, x: HudExtra, match: HudHost, dt: number): void {
    const isEndless = s.modeLabel === 'TRAINING' || s.modeLabel === 'SANDBOX';
    const isFree = s.modeLabel === 'FREE FOR ALL';

    // ---- scores & timer
    this.setText('score0', fmtScore(s.score[0]));
    this.setText('score1', fmtScore(s.score[1]));
    this.setText('time', isEndless ? '∞' : fmtTime(s.timeLeft));
    this.setText('mode', s.modeLabel);
    this.setClass('timerBox', `hud-timer${s.overtime ? ' overtime' : ''}${!isEndless && s.timeLeft <= 30 && !s.overtime ? ' urgent' : ''}`);
    const cyanTag = this.cyanTagEl;
    const amberTag = this.amberTagEl;
    if (cyanTag && cyanTag.textContent !== (isFree ? 'YOU' : 'CYAN')) cyanTag.textContent = isFree ? 'YOU' : 'CYAN';
    if (amberTag && amberTag.textContent !== (isFree ? 'BEST' : 'AMBER')) amberTag.textContent = isFree ? 'BEST' : 'AMBER';

    this.setText('objective', s.objective);
    this.setText('hudNote', x.hudNote || '');

    // ---- spectate label (death cam watching a living player)
    const spec = x.spectate ?? null;
    this.setText('spectate', spec ? `SPECTATING — ${spec.toUpperCase()}` : '');
    this.setStyle('spectate', spec ? 'opacity:1' : 'opacity:0');

    // ---- announcement & countdown
    if (x.announcement) {
      this.setText('announce', x.announcement.text);
      this.setStyle('announce', `color:${x.announcement.css};text-shadow:0 0 18px ${x.announcement.css};opacity:1;transform:translate(-50%,0) scale(1)`);
    } else {
      this.setStyle('announce', 'opacity:0;transform:translate(-50%,-8px) scale(0.96)');
    }
    if (x.countdown > 0 && x.countdown <= 3.2) {
      const n = Math.ceil(x.countdown);
      const label = x.countdown > 0.25 ? String(n) : 'GO';
      this.setText('countdown', label);
      this.setStyle('countdown', 'opacity:1;transform:translate(-50%,-50%) scale(1)');
    } else {
      this.setStyle('countdown', 'opacity:0;transform:translate(-50%,-50%) scale(1.5)');
    }

    // ---- crosshair & hitmarker
    const wdef = WEAPONS[s.weapon];
    this.setStyle('crosshair', `--ch-color:${s.view === 'first' ? 'var(--ch-c)' : 'var(--ch-c)'};opacity:${s.alive ? 1 : 0.25}`);
    const chargeStage = s.charge >= 0.7 ? 2 : s.charge >= 0.35 ? 1 : 0;
    this.setClass('crosshair', `hud-crosshair${s.view === 'first' ? ' first' : ''}${s.charge > 0.05 ? ' charging' : ''}${chargeStage > 0 ? ` ch-${chargeStage}` : ''}`);
    const hm = this.hitMarkerEl;
    if (hm) {
      const k = Math.max(0, Math.min(1, x.hitMarker));
      const opacity = k.toFixed(3);
      const transform = `scale(${(1.25 - k * 0.25).toFixed(4)})`;
      if (opacity !== this.lastHmOpacity) {
        this.lastHmOpacity = opacity;
        hm.style.opacity = opacity;
      }
      if (transform !== this.lastHmTransform) {
        this.lastHmTransform = transform;
        hm.style.transform = transform;
      }
      const killCls = x.hitMarkerKill && k > 0.2;
      if (killCls !== this.lastHmKill) {
        this.lastHmKill = killCls;
        hm.classList.toggle('kill', killCls);
      }
    }
    const chRing = this.chargeRingEl;
    if (chRing) {
      const charge = Math.max(0, Math.min(1, s.charge));
      const offset = CIRCLED * (1 - charge);
      const rounded = Math.round(offset * 100) / 100;
      if (rounded !== this.lastChargeOffset) {
        this.lastChargeOffset = rounded;
        chRing.style.strokeDashoffset = String(rounded);
      }
      const op = charge > 0.02 ? '1' : '0';
      if (op !== this.lastChargeOpacity) {
        this.lastChargeOpacity = op;
        chRing.style.opacity = op;
      }
    }
    this.setText(
      'chargeLabel',
      s.charge > 0.93 ? 'MAX CHARGE' : chargeStage === 2 ? 'HIGH CHARGE' : chargeStage === 1 ? 'CHARGING' : '',
    );

    // ---- magnet panel
    const magModeLabel = s.magnetMode.toUpperCase();
    this.setText('magMode', magModeLabel);
    this.setClass('magnet', `hud-magnet mode-${s.magnetMode}${s.targetName ? ' has-target' : ''}${s.canCombine ? ' can-combine' : ''}`);
    if (s.targetName && s.targetWeight) {
      this.setText('magTarget', `${s.targetName} · ${s.targetWeight.toUpperCase()} · ${s.targetDist.toFixed(1)}m`);
    } else {
      this.setText('magTarget', 'NO TARGET');
    }
    let hint: string;
    if (this.isTouch) {
      hint = s.canCombine ? 'USE: COMBINE · MAG 長押し: 操作 · MODE: 極性' : 'MAG 長押し: 引き寄せ / 操作 · MODE: 極性切替';
    } else if (s.canCombine) {
      hint = '[F] COMBINE AT ANCHOR  ·  [E] HOLD TO ACT  ·  [Q] MODE';
    } else if (s.targetName) {
      hint = '[E] HOLD TO ACT  ·  [F] ANCHOR / RELEASE  ·  [Q] MODE  ·  WHEEL ROTATE';
    } else {
      hint = '[E] HOLD AIM AT OBJECT TO MAGNETIZE  ·  [Q] SWITCH POLARITY';
    }
    this.setText('magHint', hint);

    // ---- vitals
    const hpPct = Math.max(0, Math.min(100, (s.hp / s.maxHp) * 100));
    this.setStyle('hpFill', `width:${hpPct}%`);
    this.setText('hpNum', String(s.hp));
    this.setClass('hpFill', `hud-bar-fill${hpPct < 30 ? ' low' : hpPct < 60 ? ' mid' : ''}`);
    this.setStyle('energyFill', `width:${Math.max(0, Math.min(100, s.energy))}%`);
    this.setText('energyNum', String(s.energy));

    // ---- weapon block
    this.setText('weaponName', s.weaponLabel ?? wdef.name);
    if (wdef.magSize <= 0) {
      // melee / ammo-less weapons: no magazine concept
      this.setText('ammo', '—');
      this.setText('maxAmmo', '');
      this.setStyle('heatFill', 'width:0%');
      this.setClass('reload', 'hud-reload');
    } else if (wdef.id === 'pulse') {
      this.setText('ammo', '∞');
      this.setText('maxAmmo', '');
      this.setStyle('heatFill', `width:${Math.max(0, Math.min(100, s.heat))}%;background:${s.overheated ? '#ff3b55' : s.heat > 70 ? '#ffa42e' : '#ffe14d'}`);
      this.setClass('reload', `hud-reload${s.overheated ? ' overheat show' : ' overheat'}`);
      this.setText('reload', s.overheated ? 'OVERHEAT — VENT [RMB]' : 'HEAT');
    } else {
      this.setText('ammo', String(s.ammo));
      this.setText('maxAmmo', `/ ${s.maxAmmo}`);
      const reloading = s.reloadProgress < 0.999 && s.ammo < s.maxAmmo && wdef.id !== 'tether';
      this.setStyle('heatFill', `width:${reloading ? Math.round(s.reloadProgress * 100) : 0}%;background:#2fe6ff`);
      this.setClass('reload', `hud-reload${reloading ? ' show' : ''}`);
      this.setText('reload', `RELOADING ${Math.round(s.reloadProgress * 100)}%`);
      if (wdef.magSize > 0 && s.ammo <= Math.max(1, Math.floor(s.maxAmmo * 0.2)) && wdef.magSize < 100) {
        this.el['ammo'].classList.add('low');
      } else {
        this.el['ammo'].classList.remove('low');
      }
    }
    this.setText('weaponSub', `[2] ${s.subLabel ?? WEAPONS[s.secondary].name}`);
    const ammoColor = s.ammo === 0 && wdef.id !== 'pulse' && wdef.magSize > 0 ? '#ff3b55' : '';
    if (ammoColor !== this.lastAmmoColor) {
      this.lastAmmoColor = ammoColor;
      this.el['ammo'].style.color = ammoColor;
    }

    // ---- ability
    const ab = ABILITIES[wdef ? (match.local.abilityId ?? 'overload') : 'overload'];
    const abReady = s.ability >= 100;
    this.setText('abilityIcon', ab.icon);
    this.setText('abilityName', ab.name);
    this.setText('abilityStatus', s.abilityActive > 0.05 ? `ACTIVE ${s.abilityActive.toFixed(1)}s` : abReady ? 'READY' : `${Math.floor(s.ability)}%`);
    this.setClass('ability', `hud-ability${abReady ? ' ready' : ''}${s.abilityActive > 0.05 ? ' active' : ''}`);
    this.setStyle(
      'abilityRing',
      `--ab-pct:${Math.max(0, Math.min(100, s.ability))};--ab-color:#${ab.color.toString(16).padStart(6, '0')};background:conic-gradient(var(--ab-color) ${Math.max(0, Math.min(100, s.ability)) * 3.6}deg, rgba(120,170,200,0.16) 0deg);`,
    );

    // ---- status / fps / help
    const bits: string[] = [];
    bits.push(s.view === 'first' ? 'FIRST PERSON' : 'THIRD PERSON');
    bits.push(`MAG ${s.magnetMode.toUpperCase()}`);
    if (s.overtime) bits.push('OVERTIME');
    if (x.arenaEvent) bits.push(`${x.arenaEvent.name} ${Math.ceil(x.arenaEvent.left)}s`);
    if (s.invuln > 0.05) bits.push(`SHIELD ${s.invuln.toFixed(1)}s`);
    if (!s.alive) bits.push('DOWN');
    this.setText('statusline', bits.join('  ·  '));
    this.setStyle('fps', match.settings?.showFps || x.isOnline ? '' : 'display:none');
    const netLabel = x.isOnline ? `ONLINE · ${x.ping ?? s.ping}ms` : 'LOCAL';
    this.setText('fps', match.settings?.showFps ? `${netLabel}  ·  ${s.fps} FPS` : netLabel);
    this.setStyle('help', x.matchElapsed < 16 && s.alive ? '' : 'opacity:0');
    if (this.isTouch) {
      this.setText('help', '左スティック移動 · 右ドラッグ視点 · MAG 長押し · MODE 極性 · USE 接続 · ULT アビリティ');
    } else {
      this.setText(
        'help',
        x.isOnline
          ? 'WASD MOVE · SPACE JUMP · SHIFT DASH · E MAGNET · Q MODE · F ANCHOR · G ABILITY · V VIEW · TAB BOARD · T CALLOUT'
          : 'WASD MOVE · SPACE JUMP / REPULSE · SHIFT DASH / MAG-DASH · CTRL SLIDE · E MAGNET · Q MODE · F ANCHOR · G ABILITY · V VIEW · RMB ALT',
      );
    }

    // ---- vignette (damage + low hp)
    const lowHp = s.hp / s.maxHp < 0.35 && s.alive ? (0.35 - s.hp / s.maxHp) * 1.6 : 0;
    const vig = Math.max(x.damageFlash * 0.9, lowHp);
    this.setStyle('vignette', `opacity:${vig.toFixed(3)}`);

    // ---- REVIVAL RAIL: route picker during the select phase
    this.railMatch = match;
    const rv = s.revival ?? null;
    const rvPhase = rv?.phase ?? 0;
    const selecting = rvPhase === 2;
    this.setClass('revival', `hud-revival${selecting ? ' show' : ''}`);
    if (selecting && rv) {
      const sel = rv.select;
      for (const btn of this.railBtns) {
        btn.classList.toggle('sel', Number(btn.dataset.rail) === sel);
      }
      const ja = match.settings?.language === 'ja';
      this.setText('revivalTitle', ja ? 'ルート選択' : 'ROUTE SELECT');
      this.setText('revivalHint', ja ? '[SPACE] 発進 · [Q] 切替 · [1-3] 選択' : '[SPACE] LAUNCH · [Q] CYCLE · [1-3] PICK');
      this.setStyle(
        'revivalAuto',
        rv.autoLeft > 0 ? `width:${(Math.max(0, Math.min(1, rv.autoLeft / REVIVAL_TIMING.select)) * 100).toFixed(1)}%` : 'display:none',
      );
    }

    // ---- respawn overlay (shows the revival phase label while in the pipeline)
    // Hidden during the opening countdown: the initial deploy is not a death.
    const inRevival = rv != null && rvPhase > 0;
    this.setClass('respawn', `hud-respawn${!s.alive && !isEndless && x.countdown <= 0 ? ' show' : ''}`);
    if (!s.alive) {
      const ja = match.settings?.language === 'ja';
      this.setText('respawnTitle', inRevival ? (ja ? '復活プロトコル' : 'REVIVAL PROTOCOL') : (ja ? 'シグナル喪失' : 'SIGNAL LOST'));
      if (inRevival) {
        if (rvPhase <= 4) {
          const labels = ['', 'ENERGY FORMING', 'ROUTE SELECT', 'RAIL TRANSIT', 'DESCENDING'];
          this.setText('respawnTime', labels[rvPhase] ?? '');
          this.setText('respawnSub', ja ? '復活ポイントへ帰還中' : 'RETURNING TO REVIVAL POINT');
        } else {
          this.setText('respawnTime', 'MATERIALIZING');
          this.setText('respawnSub', ja ? '人型フレーム復元中' : 'RESTORING HUMANOID FRAME');
        }
      } else {
        this.setText('respawnTime', x.respawnEnabled ? Math.max(0, s.respawn).toFixed(1) : '—');
        this.setText('respawnSub', 'MAG-CORE REBOOTING…');
      }
    }

    // ---- killer cam letterbox + killer name
    const kc = x.killcam;
    this.setClass('killcam', `hud-killcam${kc ? ' show' : ''}`);
    if (kc) {
      this.setText('kcName', kc.name);
      this.setText('kcSub', `ELIMINATED YOU${kc.weapon ? ` · ${kc.weapon}` : ''}${kc.place ? ` · #${kc.place}` : ''}`);
    }

    // ---- speed lines
    const spd = Math.hypot(match.local.velocity.x, match.local.velocity.z);
    const speedy = Math.max(0, Math.min(1, (spd - 11) / 10));
    this.setStyle('speedlines', `opacity:${(speedy * 0.75).toFixed(3)}`);

    // ---- kill feed
    const recent = x.killFeed.filter((k) => x.simTime - k.t < 7).slice(-5);
    const key = recent.map((k) => `${k.t.toFixed(1)}:${k.killer}>${k.victim}:${k.weapon}`).join('|');
    if (key !== this.killFeedKey) {
      this.killFeedKey = key;
      const kf = this.el['killfeed'];
      kf.innerHTML = '';
      for (const k of recent) {
        const row = document.createElement('div');
        row.className = 'kf-row';
        const kcol = k.killerTeam === 0 ? 'cyan' : 'amber';
        const vcol = k.victimTeam === 0 ? 'cyan' : 'amber';
        row.innerHTML = `<span class="kf-k ${kcol}">${escapeHtml(k.killer)}</span><span class="kf-w">${escapeHtml(k.weapon)}</span><span class="kf-v ${vcol}">${escapeHtml(k.victim)}</span>`;
        kf.appendChild(row);
      }
    }

    // ---- damage numbers
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (let i = 0; i < this.dmgPool.length; i++) {
      const el = this.dmgPool[i];
      const dn = match.damageNumbers[i];
      if (!dn) {
        if (el.style.display !== 'none') el.style.display = 'none';
        continue;
      }
      const p = match.projectToScreen(dn.pos, w, h);
      if (!p.visible) {
        el.style.display = 'none';
        continue;
      }
      const t = Math.min(1, dn.age / 0.9);
      el.style.display = 'block';
      el.style.left = `${p.x.toFixed(1)}px`;
      el.style.top = `${(p.y - t * 26).toFixed(1)}px`;
      el.style.opacity = String(Math.max(0, 1 - t * t));
      el.style.transform = `translate(-50%,-50%) scale(${(dn.crit ? 1.3 : 1) + (1 - t) * 0.25})`;
      el.className = `dmg-num${dn.crit ? ' crit' : ''}${dn.kill ? ' kill' : ''}`;
      const txt = dn.kill ? `${dn.amount} ✕` : String(dn.amount);
      if (el.textContent !== txt) el.textContent = txt;
    }

    // ---- damage-direction indicators (threat ticks around the crosshair)
    const dirs = x.damageDirs;
    const rad = Math.min(w, h) * 0.3;
    for (let i = 0; i < this.dmgDirPool.length; i++) {
      const el = this.dmgDirPool[i];
      const d = dirs?.[i];
      if (!d) {
        if (el.style.display !== 'none') el.style.display = 'none';
        continue;
      }
      const a = (-d.rel * 180) / Math.PI;
      el.style.display = 'block';
      el.style.opacity = String(Math.min(1, Math.max(0, d.t * 1.8)));
      el.style.transform = `translate(-50%,-50%) rotate(${a.toFixed(1)}deg) translateY(${-rad.toFixed(0)}px)`;
    }

    // ---- kill streak badge
    const streak = x.streak ?? 0;
    if (streak >= 2 && s.alive) {
      this.setText('streak', `STREAK ×${streak}`);
      this.setClass('streak', `hud-streak show${streak >= 5 ? ' hot' : ''}`);
    } else {
      this.setClass('streak', 'hud-streak');
    }

    // ---- tactical radar
    const blips = x.radar ?? [];
    const yaw = match.cameraCtrl?.yaw ?? match.yaw ?? 0;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const range = 36;
    const radPx = 50;
    for (let i = 0; i < this.radarPool.length; i++) {
      const node = this.radarPool[i];
      const b = blips[i];
      if (!b) {
        if (node.style.display !== 'none') node.style.display = 'none';
        continue;
      }
      // Rotate world offset into player-facing coordinates (-Z = up on radar)
      const rx = b.dx * cosY - b.dz * sinY;
      const rz = b.dx * sinY + b.dz * cosY;
      let px = (rx / range) * radPx;
      let py = (rz / range) * radPx;
      const len = Math.hypot(px, py);
      if (len > radPx - 5) {
        px = (px / len) * (radPx - 5);
        py = (py / len) * (radPx - 5);
      }
      node.style.display = 'block';
      node.style.left = `${(56 + px).toFixed(1)}px`;
      node.style.top = `${(56 + py).toFixed(1)}px`;
      const cls = b.kind === 'core' ? 'radar-blip core' : b.kind === 'enemy' ? 'radar-blip enemy' : `radar-blip ally t${b.team ?? 0}`;
      if (node.className !== cls) node.className = cls;
    }

    // ---- world nametags & core marker
    const tags = x.nametags ?? [];
    for (let i = 0; i < this.tagPool.length; i++) {
      const node = this.tagPool[i];
      const tg = tags[i];
      if (!tg) {
        if (node.style.display !== 'none') node.style.display = 'none';
        continue;
      }
      node.style.display = 'flex';
      node.style.left = `${tg.x.toFixed(1)}px`;
      node.style.top = `${tg.y.toFixed(1)}px`;
      const cls = tg.isCore ? 'hud-tag core' : `hud-tag${tg.isEnemy ? ' enemy' : ' ally'} t${tg.team}`;
      if (node.className !== cls) node.className = cls;
      const key = `${tg.name}|${Math.round(tg.hpPct * 100)}|${tg.isCore ? 1 : 0}`;
      if (this.textCache.get(node) !== key) {
        this.textCache.set(node, key);
        node.innerHTML = tg.isCore
          ? `<span class="ht-name">◆ CORE</span>`
          : `<span class="ht-name">${escapeHtml(tg.name)}</span><span class="ht-hp"><i style="width:${Math.round(tg.hpPct * 100)}%"></i></span>`;
      }
    }

    // ---- in-match quick chat
    const nowMs = performance.now();
    this.chatItems = this.chatItems.filter((c) => c.expires > nowMs);
    const ck = this.chatItems.map((c) => c.msg.id).join(',');
    if (ck !== this.chatKey) {
      this.chatKey = ck;
      const box = this.el['chat'];
      box.innerHTML = this.chatItems
        .map(({ msg }) => {
          const tcls = msg.system ? 'sys' : msg.team === 0 ? 't0' : msg.team === 1 ? 't1' : '';
          return `<div class="hc-row ${tcls}"><b>${escapeHtml(msg.from)}</b><span>${escapeHtml(msg.text)}</span></div>`;
        })
        .join('');
    }

    // ---- BATTLE ROYALE: 4-slot bar, loot prompt, inventory panel, minimap
    this.updateBr(x, s);

    // ---- scoreboard (while Tab held)
    if (x.showScoreboard) {
      this.boardTimer -= dt;
      const bkey = `${x.scoreboard.length}:${x.scoreboard.map((e) => `${e.kills}/${e.deaths}/${e.assists}/${e.score}`).join(',')}`;
      if (bkey !== this.boardKey || this.boardTimer <= 0) {
        this.boardKey = bkey;
        this.boardTimer = 0.25;
        this.renderScoreboard(x.scoreboard, s.myTeam, isFree);
      }
      this.setClass('scoreboard', 'hud-scoreboard show');
    } else {
      this.setClass('scoreboard', 'hud-scoreboard');
    }
  }

  /** BATTLE ROYALE HUD block: bottom-right 4 slots, pickup prompt, inventory panel, tactical minimap. */
  private updateBr(x: HudExtra, s: HudSnapshot): void {
    const br = x.br;
    const isBr = !!br;
    this.setClass('brbar', `hud-brbar${isBr ? ' show' : ''}`);
    this.setClass('brPrompt', `hud-brprompt${br?.prompt ? ' show' : ''}`);
    this.setClass('brInv', `hud-brinv${br?.invOpen ? ' show' : ''}`);
    const mm = this.el['minimap'] as HTMLCanvasElement | undefined;
    if (mm) mm.style.display = isBr && br?.map ? '' : 'none';
    if (!isBr || !br) return;

    // ---- 4 slots: 2 weapons + 2 item slots
    this.setText('brW1', s.weaponLabel ?? WEAPONS[s.weapon]?.name ?? '—');
    this.setText('brW2', s.subLabel ?? WEAPONS[s.secondary]?.name ?? '—');
    const ITEM_LABEL: Record<string, string> = { medkit: 'MEDKIT', shield: 'SHIELD', bomb: 'BOMB' };
    for (let i = 0; i < 2; i++) {
      const it = br.items[i];
      this.setText(`brI${i + 1}`, it ? ITEM_LABEL[it.k] ?? it.k.toUpperCase() : '—');
      this.setText(`brI${i + 1}n`, it && it.n > 1 ? `×${it.n}` : '');
      const slotEl = this.root.querySelector<HTMLElement>(`.hud-brslot.item:nth-of-type(${i + 3})`);
      slotEl?.classList.toggle('empty', !it);
    }

    // ---- pickup prompt
    this.setText('brPrompt', br.prompt ? (br.prompt.startsWith('[') ? br.prompt : `[E] ${br.prompt}`) : '');

    // ---- inventory panel
    this.setText('brRes', `RES ${br.res}`);
    this.setText('brShield', `SHIELD ${br.shield}`);
    const invKey = `${br.invOpen}|${br.items.map((i) => (i ? `${i.k}:${i.n}` : '-')).join(',')}|${br.res}|${br.shield}`;
    if (invKey !== this.brInvKey) {
      this.brInvKey = invKey;
      for (let i = 0; i < 2; i++) {
        const row = this.el[`brInv${i}`];
        if (!row) continue;
        const it = br.items[i];
        row.innerHTML = it
          ? `<span class="brinv-name">${escapeHtml(ITEM_LABEL[it.k] ?? it.k.toUpperCase())}${it.n > 1 ? ` ×${it.n}` : ''}</span>
             <button type="button" class="ui-interactive brinv-btn" data-bract="use" data-brslot="${i}">USE</button>
             <button type="button" class="ui-interactive brinv-btn drop" data-bract="drop" data-brslot="${i}">DROP</button>`
          : `<span class="brinv-name empty">EMPTY</span>`;
      }
    }

    // ---- tactical minimap
    if (mm && br.map) this.drawBrMap(mm, br.map);
  }

  private brInvKey = '';
  private brMapCtx: CanvasRenderingContext2D | null = null;

  private drawBrMap(cv: HTMLCanvasElement, map: NonNullable<NonNullable<HudExtra['br']>['map']>): void {
    const ctx = (this.brMapCtx ??= cv.getContext('2d'));
    if (!ctx) return;
    const S = cv.width;
    const c = S / 2;
    const scale = (S / 2 - 8) / Math.max(1, map.wr);
    const px = (x: number) => c + (x - map.sx) * scale;
    const pz = (z: number) => c + (z - map.sz) * scale;
    ctx.clearRect(0, 0, S, S);
    // island disc
    ctx.beginPath();
    ctx.arc(c, c, map.wr * scale, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10,26,44,0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(90,200,255,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // safe zone
    ctx.beginPath();
    ctx.arc(px(map.cx), pz(map.cz), map.r * scale, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(84,224,160,0.10)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(84,224,160,0.75)';
    ctx.lineWidth = 2;
    ctx.stroke();
    // outside-zone dim
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, S, S);
    ctx.arc(px(map.cx), pz(map.cz), map.r * scale, 0, Math.PI * 2, true);
    ctx.fillStyle = 'rgba(255,60,60,0.16)';
    ctx.fill();
    ctx.restore();
    // pings
    for (const p of map.pings) {
      const x = px(p.x);
      const y = pz(p.z);
      if (x < -6 || y < -6 || x > S + 6 || y > S + 6) continue;
      ctx.fillStyle = '#ffd24d';
      ctx.beginPath();
      ctx.moveTo(x, y - 4);
      ctx.lineTo(x + 4, y);
      ctx.lineTo(x, y + 4);
      ctx.lineTo(x - 4, y);
      ctx.closePath();
      ctx.fill();
    }
    // players
    for (const d of map.dots) {
      const x = px(d.x);
      const y = pz(d.z);
      if (x < -4 || y < -4 || x > S + 4 || y > S + 4) continue;
      ctx.fillStyle = d.ally ? '#54e0a0' : d.alive ? '#ff6b7a' : 'rgba(255,107,122,0.35)';
      ctx.beginPath();
      ctx.arc(x, y, d.self ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
      if (d.self) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
    // self marker (center)
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(c, c - 6);
    ctx.lineTo(c + 5, c + 5);
    ctx.lineTo(c - 5, c + 5);
    ctx.closePath();
    ctx.fill();
  }

  private renderScoreboard(board: HudExtra['scoreboard'], myTeam: Team, isFree: boolean): void {
    const body = this.el['sbBody'];
    const head = `<div class="hud-sb-row head"><span class="sb-name">OPERATOR</span><span>LV</span><span>K</span><span>D</span><span>A</span><span>SCORE</span></div>`;
    let html = head;
    if (isFree) {
      html += board
        .map(
          (e) =>
            `<div class="hud-sb-row${e.isSelf ? ' self' : ''} t${e.team}"><span class="sb-name">${escapeHtml(e.name)}</span><span class="sb-status">${e.alive ? '—' : 'DOWN'}</span><span>${e.kills}</span><span>${e.deaths}</span><span>${e.assists}</span><span>${e.score}</span></div>`,
        )
        .join('');
    } else {
      for (const team of [myTeam, (1 - myTeam) as Team]) {
        const rows = board.filter((e) => e.team === team);
        html += `<div class="hud-sb-team t${team}">${team === 0 ? 'CYAN CIRCUIT' : 'AMBER VECTOR'}</div>`;
        html += rows
          .map(
            (e) =>
              `<div class="hud-sb-row${e.isSelf ? ' self' : ''} t${team}"><span class="sb-name">${escapeHtml(e.name)}</span><span class="sb-status">${e.alive ? '—' : 'DOWN'}</span><span>${e.kills}</span><span>${e.deaths}</span><span>${e.assists}</span><span>${e.score}</span></div>`,
          )
          .join('');
      }
    }
    body.innerHTML = html;
  }

  dispose(): void {
    this.root.remove();
  }
}

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'));
