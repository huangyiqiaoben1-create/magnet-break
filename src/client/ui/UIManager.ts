import type { Difficulty, MapId, MatchConfig, MatchResult, ModeId, Settings } from '../../shared/types';
import {
  ABILITIES,
  ABILITY_ORDER,
  COLOR_PRESETS,
  EMBLEMS,
  MAP_ORDER,
  MAPS,
  MODE_ORDER,
  MODES,
  TIPS,
  WEAPONS,
  WEAPON_ORDER,
} from '../../shared/gameData';
import { DIFFICULTY_INFO } from '../../shared/constants';
import { DEFAULT_BINDINGS, isMobileDevice, motionReduced, type SettingsStore } from '../core/Settings';
import type { ProfileStore } from '../core/Storage';
import type { AudioManager } from '../audio/AudioManager';
import { clear, el, escapeHtml, fmtTime, hexCss, toast } from './dom';
import { renderCollection } from './LoadoutPanel';
import { renderArsenal } from './ArsenalPanel';
import { renderMagnetShop } from './MagnetShopPanel';
import type { ArmoryStore } from '../armory/ArmoryStore';
import type { ProgressionStore } from '../progression/ProgressionStore';
import { renderSettings } from './SettingsPanel';
import { renderHelp } from './HelpPanel';
import { OnlineLobbyView, type OnlineLobbyState } from './OnlineLobby';
import { BG_SLIDES, MODE_ART } from './menuArt';
import type { NetClient } from '../net/NetClient';
import { defaultOnlineServerUrl, sanitizeRoomCode, type NetLoadout } from '../../shared/net';
import { saveSystem } from '../core/SaveSystem';
import { StageStore } from '../stage/StageStore';
import { setPendingCustomStage } from '../stage/CustomMapBuilder';
import type { CustomStageDefinition } from '../../shared/stage';
import { t as i18n } from './i18n';
import { storyCompletion, STORY_BOSSES, STORY_STAGE_MAP, STORY_STAGES, mainStages, sideStages, stageUnlocked, stageName, stageChapter, stageRegion, stageHint, stageDesc, stepLabel, bossName, bossDesc, endingTitle, endingDesc, storyAtmo, type StoryStageDef } from '../../shared/story';
import { CREW_INFO, CREW_TOPICS, crewTopics, crewLine, crewTopicTitle, crewRole, crewDesc, type CrewId } from '../../shared/crew';
import { ENEMY_ARCHETYPE_ORDER, ENEMY_ARCHETYPES, enemyArchDesc } from '../../shared/enemies';
import { storyProgress } from '../story/StoryProgress';
import { wildshiftProgress } from '../wildshift/WildshiftProgress';
import { WILD_REGIONS, WILD_RIFTS, WILD_SPIRES, WILD_CREATURES, regionById, type WildshiftProgress } from '../../shared/wildshift';
import { playScreenTransition, playDeployCinematic, WildsHero, StoryHero, storyPalette, regionBackdropURL } from './WorldCinematic';
import { WildsDiorama } from './WildsDiorama';
import { StagePreviews } from './StagePreview';
import { achievementStore } from '../story/AchievementStore';
import { ACHIEVEMENTS, achievementName, achievementDesc, achievementProgress, achievementUnlocked, type AchievementCtx } from '../../shared/achievements';
import { accountApi, AccountApi, type FeedbackItem, type FriendsData, type FriendEntry, type FriendRequest, type FriendSearchResult, type FriendRelStatus, type RecentOpponent } from '../net/Account';

export interface UIActions {
  audio: AudioManager;
  settings: SettingsStore;
  profile: ProfileStore;
  net: NetClient;
  isMobile: boolean;
  isOnlineMatch: boolean;
  onlineName(): string;
  onlineLoadout(): NetLoadout;
  onStartMatch(config: MatchConfig): void;
  /** True while the local player is inside the online lobby practice range. */
  isPracticing(): boolean;
  /** Host toggles the shared lobby practice range on the currently selected arena. */
  onPracticeToggle(map: MapId): void;
  onResume(): void;
  onRestart(): void;
  onEndSession(): void;
  onToTitle(): void;
  onOnlineRematch(): void;
  onSettingsChanged(): void;
  onProfileChanged(): void;
  /** ZERO CURRENT: launch a campaign stage by StoryStageDef.id. */
  onStoryLaunch(stageId: string): void;
  /** True while inside the STORY BASE hub match. */
  isStoryBase?: boolean;
  /** True while inside the CITYCORE home-city match. */
  isCity?: boolean;
  /** Leave STORY BASE and open the campaign mission log. */
  onStoryHub?(): void;
  /** Enter STORY BASE from the campaign hub. */
  onEnterStoryBase?(): void;
  /** WILDSHIFT: enter / continue the VAELORA expedition. */
  onWildshiftLaunch?(): void;
  /** STAGE CREATOR: open the user stage editor. */
  onStageCreator?(): void;
  /** COMMUNITY MAP NETWORK: browse/publish/download/remix user stages. */
  onMapNetwork?(): void;
  /** True while inside a STAGE CREATOR test-play match. */
  isStageEditorTest?: boolean;
  /** STAGE CREATOR: leave a test-play match and reopen the editor. */
  onBackToStageEditor?(): void;
  /** CITYCORE: enter the walkable home city. */
  onEnterCity?(): void;
  /** CITYCORE: leave an overlay screen and resume the paused city match. */
  onCityReturn?(): void;
  /** CITYCORE: true while a menu overlay is parked on top of the paused city match. */
  inCityOverlay?(): boolean;
  /** CITYCORE: veto hook — return false to cancel a screen change. */
  onScreenChange?(screen: MenuScreen): boolean | void;
  /** WILDSHIFT: wipe expedition progress. */
  onWildshiftReset?(): void;
  /** True while inside the WILDSHIFT open-world session. */
  isWildshift?: boolean;
  /** Contextual "currently playing" info for the help screen (null in menus). */
  currentModeInfo?(): { name: string; jp: string; desc: string; tag?: string } | null;
  /** Live touch-controls instance (layout editor); null when touch UI is not active. */
  touchControls?(): import('../input/TouchControls').TouchControls | null;
  /** Re-zero the gyro aim baseline (settings panel). */
  calibrateGyro?(): void;
  /** Legacy armory meta layer — feature removed; always undefined. */
  armory?: ArmoryStore;
  /** Long-term progression (contracts / mastery / codex). */
  progression?: ProgressionStore;
}

export type MenuScreen = 'none' | 'title' | 'play' | 'mode' | 'loadout' | 'collection' | 'settings' | 'help' | 'online' | 'pause' | 'results' | 'story' | 'stagesel' | 'crew' | 'dossier' | 'achievements' | 'wildshift' | 'account' | 'feedback' | 'shop' | 'friends';
export type ReturnTo = 'title' | 'pause';

export interface PanelCtx {
  actions: UIActions;
  go(screen: MenuScreen, returnTo?: ReturnTo): void;
  toast(text: string, kind?: 'info' | 'warn' | 'good'): void;
}

export class UIManager {
  root: HTMLElement;
  private layer: HTMLDivElement;
  actions: UIActions;
  screen: MenuScreen = 'none';
  private returnTo: ReturnTo = 'title';
  private lastResult: MatchResult | null = null;

  // mode-select memory
  selectedMode: ModeId = 'relay';
  selectedMap: MapId = 'skyline';
  /** STAGE CREATOR: picked custom stage when selectedMap === 'custom'. */
  selectedStage: import('../../shared/stage').CustomStageDefinition | null = null;
  selectedDifficulty: Difficulty = 'normal';
  /** Deploy wizard step: 1 = mode, 2 = arena, 3 = match settings + launch. */
  deployStep = 1;

  // online lobby draft state
  onlineState: OnlineLobbyState = {
    joinCodeDraft: '',
    serverUrlDraft: defaultOnlineServerUrl(),
    busy: false,
    error: '',
    createPublic: true,
    createFillBots: true,
  };
  private onlineReturnFromLoadout = false;
  private onlineLobby: OnlineLobbyView | null = null;
  private friendsTimer: number | null = null;
  private saveWarnedAt = 0;

  private tipTimer = 0;
  private bgTimer = 0;
  private bgIndex = 0;
  private titleScreen: HTMLElement | null = null;
  private wildsHero: WildsHero | null = null;
  private wildsDiorama: WildsDiorama | null = null;
  private storyHero: StoryHero | null = null;
  private cineHandle: { dispose(): void } | null = null;
  private stageSelId: string | null = null;
  private dlgBar: HTMLElement;
  private dlgQueue: { who: string; text: string }[] = [];
  private dlgBusy = false;

  // ---- gamepad menu navigation (dpad/stick + A confirm + B back) ----
  private gpIdx = -1;
  private gpRepeat = 0;
  private gpPrevA = false;
  private gpPrevB = false;
  private gpFocusEl: HTMLElement | null = null;

  constructor(root: HTMLElement, actions: UIActions) {
    this.root = root;
    this.actions = actions;
    this.layer = el('div', { class: 'ui-menus' });
    this.root.appendChild(this.layer);
    // ZERO CURRENT dialogue bar — lives outside the menu layer so it works in-match.
    this.dlgBar = el('div', { class: 'story-dialogue', id: 'story-dialogue' },
      el('div', { class: 'sd-who', id: 'sd-who' }, ''),
      el('div', { class: 'sd-text', id: 'sd-text' }, ''),
    );
    this.root.appendChild(this.dlgBar);
    // Remember last picks + lobby entry preferences (validated/migrated by SaveSystem).
    const mem = saveSystem.readLobby();
    this.selectedMode = mem.mode;
    this.selectedMap = mem.map;
    this.selectedDifficulty = mem.diff;
    if (mem.serverUrlDraft) this.onlineState.serverUrlDraft = mem.serverUrlDraft;
    if (typeof mem.createPublic === 'boolean') this.onlineState.createPublic = mem.createPublic;
    if (typeof mem.createFillBots === 'boolean') this.onlineState.createFillBots = mem.createFillBots;
    requestAnimationFrame(this.gpTick);
  }

  // =========================================================================
  // GAMEPAD MENU NAV — dpad / left stick moves focus, A confirms, B goes back
  // =========================================================================

  private gpItems(): HTMLElement[] {
    const scope = this.layer.querySelector('.screen') ?? this.layer;
    return Array.from(
      scope.querySelectorAll<HTMLElement>(
        'button:not([disabled]), select:not([disabled]), input:not([disabled]), [role="button"]:not([disabled]), .story-card:not(.locked), .wsh-navbtn',
      ),
    ).filter((e) => e.offsetParent !== null);
  }

  private gpSetFocus(items: HTMLElement[], idx: number): void {
    if (this.gpFocusEl) this.gpFocusEl.classList.remove('gp-focus');
    this.gpIdx = ((idx % items.length) + items.length) % items.length;
    this.gpFocusEl = items[this.gpIdx];
    this.gpFocusEl.classList.add('gp-focus');
    this.gpFocusEl.scrollIntoView({ block: 'nearest' });
  }

  private gpClearFocus(): void {
    if (this.gpFocusEl) this.gpFocusEl.classList.remove('gp-focus');
    this.gpFocusEl = null;
    this.gpIdx = -1;
  }

  private gpTick = (): void => {
    requestAnimationFrame(this.gpTick);
    if (this.screen === 'none') {
      if (this.gpFocusEl) this.gpClearFocus();
      this.gpPrevA = this.gpPrevB = false;
      return;
    }
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads.find((p) => p && p.connected);
    if (!pad || document.querySelector('.wcine')) {
      if (this.gpFocusEl) this.gpClearFocus();
      return;
    }
    const items = this.gpItems();
    if (!items.length) {
      if (this.gpFocusEl) this.gpClearFocus();
      return;
    }
    // vertical navigation: dpad 12/13 or left stick Y (with repeat delay)
    const dpad = (pad.buttons[13]?.pressed ? 1 : 0) - (pad.buttons[12]?.pressed ? 1 : 0);
    const ly = pad.axes[1] ?? 0;
    const nav = dpad !== 0 ? dpad : Math.abs(ly) > 0.55 ? Math.sign(ly) : 0;
    const now = performance.now();
    if (nav !== 0) {
      if (now - this.gpRepeat > 220) {
        this.gpRepeat = now;
        const base = this.gpIdx < 0 ? (nav > 0 ? -1 : 0) : this.gpIdx;
        this.gpSetFocus(items, base + nav);
      }
    } else {
      this.gpRepeat = 0;
      if (this.gpIdx < 0 || !items.includes(this.gpFocusEl!)) this.gpSetFocus(items, 0);
    }
    // confirm (A) / back (B)
    const a = !!pad.buttons[0]?.pressed;
    const b = !!pad.buttons[1]?.pressed;
    if (a && !this.gpPrevA && this.gpFocusEl) {
      this.gpFocusEl.click();
    }
    if (b && !this.gpPrevB) {
      this.actions.audio.uiBack();
      this.back();
    }
    this.gpPrevA = a;
    this.gpPrevB = b;
  };

  get isOpen(): boolean {
    return this.screen !== 'none';
  }

  private saveLobby(): void {
    const ok = saveSystem.writeLobby({
      mode: this.selectedMode,
      map: this.selectedMap,
      diff: this.selectedDifficulty,
      serverUrlDraft: this.onlineState.serverUrlDraft,
      createPublic: this.onlineState.createPublic,
      createFillBots: this.onlineState.createFillBots,
    });
    this.noteSaveResult(ok);
  }

  /** Surface persistence failures once in a while instead of silently losing progress. */
  noteSaveResult(ok: boolean): void {
    if (ok) return;
    const now = Date.now();
    if (now - this.saveWarnedAt < 4000) return;
    this.saveWarnedAt = now;
    toast(this.root, '保存に失敗しました — ストレージの空き容量を確認してください', 'warn');
  }

  ctx(): PanelCtx {
    return {
      actions: this.actions,
      go: (screen, returnTo) => this.show(screen, returnTo),
      toast: (text, kind) => toast(this.root, text, kind),
    };
  }

  /** Escape / back navigation while a menu screen is open. */
  back(): void {
    switch (this.screen) {
      case 'settings':
      case 'help':
        this.show(this.returnTo === 'pause' ? 'pause' : 'title');
        break;
      case 'online':
        if (this.actions.net.room) {
          this.actions.net.leaveRoom();
          this.show('online');
        } else {
          this.show(this.returnTo === 'pause' ? 'pause' : 'title');
        }
        break;
      case 'loadout':
        if (this.onlineReturnFromLoadout && this.actions.net.room) {
          this.onlineReturnFromLoadout = false;
          this.actions.net.updateLoadout(this.actions.onlineName(), this.actions.onlineLoadout());
          this.show('online');
        } else {
          this.onlineReturnFromLoadout = false;
          this.show('title');
        }
        break;
      case 'pause':
        this.actions.onResume();
        break;
      case 'play':
      case 'collection':
      case 'friends':
        this.show('title');
        break;
      case 'mode':
        if (this.deployStep > 1) {
          this.deployStep--;
          this.show('mode');
        } else {
          this.show('title');
        }
        break;
      case 'story':
        this.leaveStoryHub();
        break;
      case 'stagesel':
        this.show('story');
        break;
      case 'wildshift':
        this.leaveWildshiftHub();
        break;
      default:
        break;
    }
  }

  hide(): void {
    this.clearFriendsTimer();
    if (this.screen === 'online') {
      this.saveLobby();
      this.onlineLobby?.dispose();
      this.onlineLobby = null;
    }
    this.screen = 'none';
    this.wildsHero?.stop();
    this.wildsHero = null;
    this.wildsDiorama?.stop();
    this.wildsDiorama = null;
    this.storyHero?.stop();
    this.storyHero = null;
    this.cineHandle?.dispose();
    this.cineHandle = null;
    clear(this.layer);
    this.titleScreen = null;
  }

  show(screen: MenuScreen, returnTo?: ReturnTo): void {
    // CITYCORE: the city match stays alive (paused) behind overlay screens;
    // navigating "back to title" from an overlay resumes the city instead.
    if (this.actions.onScreenChange?.(screen) === false) return;
    if (screen === 'none') {
      this.hide();
      return;
    }
    if (this.screen === 'online' && screen !== 'online') {
      this.saveLobby();
      this.onlineLobby?.dispose();
      this.onlineLobby = null;
    }
    if (returnTo) this.returnTo = returnTo;
    if (screen !== 'title' && screen !== 'mode' && screen !== 'loadout' && screen !== 'collection') {
      // keep returnTo from the previous screen only for settings/help/online
    }
    if (screen === 'settings' || screen === 'help' || screen === 'online' || screen === 'friends') {
      if (this.screen === 'title' || this.screen === 'play' || this.screen === 'mode' || this.screen === 'loadout' || this.screen === 'collection') {
        this.returnTo = 'title';
      } else if (this.screen === 'pause') {
        this.returnTo = 'pause';
      }
    }
    // Entering the deploy wizard from anywhere else always restarts at step 1.
    if (screen === 'mode' && this.screen !== 'mode') this.deployStep = 1;
    this.screen = screen;
    this.cineHandle?.dispose();
    this.cineHandle = null;
    if (screen !== 'wildshift') {
      this.wildsHero?.stop();
      this.wildsHero = null;
      this.wildsDiorama?.stop();
      this.wildsDiorama = null;
    }
    if (screen !== 'story') {
      this.storyHero?.stop();
      this.storyHero = null;
    }
    this.clearFriendsTimer();
    clear(this.layer);
    this.titleScreen = null;
    switch (screen) {
      case 'title':
        this.titleScreen = this.buildTitle();
        this.layer.appendChild(this.titleScreen);
        break;
      case 'play':
        this.layer.appendChild(this.buildPlayHub());
        break;
      case 'mode':
        this.layer.appendChild(this.buildModeSelect());
        break;
      case 'loadout':
        if (this.actions.net.room) this.onlineReturnFromLoadout = true;
        this.layer.appendChild(renderArsenal(this.ctx()));
        break;
      case 'collection':
        this.layer.appendChild(renderCollection(this.ctx()));
        break;
      case 'settings':
        this.layer.appendChild(renderSettings(this.ctx(), this.returnTo));
        break;
      case 'help':
        this.layer.appendChild(renderHelp(this.ctx(), this.returnTo));
        break;
      case 'online': {
        // Persistent lobby view: later refreshes patch it in place via refreshOnline().
        this.onlineLobby = new OnlineLobbyView(this.ctx(), this.onlineState);
        this.layer.appendChild(this.onlineLobby.root);
        this.onlineLobby.update();
        break;
      }
      case 'pause':
        this.layer.appendChild(this.buildPause());
        break;
      case 'results':
        this.layer.appendChild(this.buildResults());
        break;
      case 'story':
        this.layer.appendChild(this.buildStoryHub());
        break;
      case 'stagesel':
        this.layer.appendChild(this.buildStageSelect());
        break;
      case 'crew':
        this.layer.appendChild(this.buildCrewTerminal());
        break;
      case 'dossier':
        this.layer.appendChild(this.buildDossier());
        break;
      case 'achievements':
        this.layer.appendChild(this.buildAchievements());
        break;
      case 'wildshift':
        this.layer.appendChild(this.buildWildshiftHub());
        break;
      case 'account':
        this.layer.appendChild(this.buildAccount());
        break;
      case 'feedback':
        this.layer.appendChild(this.buildFeedback());
        break;
      case 'friends':
        this.layer.appendChild(this.buildFriends());
        break;
      case 'shop':
        this.layer.appendChild(renderMagnetShop(this.ctx()));
        break;
    }
  }

  /** Refresh the online lobby in place if it is currently visible (no rebuild, no scroll/input reset). */
  refreshOnline(): void {
    if (this.screen !== 'online') return;
    if (this.onlineLobby) this.onlineLobby.update();
    else this.show('online');
  }

  /** Forward an unhandled lobby relay payload (mode/stage vote) to the lobby view. */
  handleOnlineRelay(data: Record<string, unknown>, from: string): void {
    this.onlineLobby?.handleVoteRelay(data, from);
  }

  /** Rebuild the friends screen if visible (friend events / presence refresh). */
  refreshFriends(): void {
    if (this.screen !== 'friends') return;
    this.show('friends');
  }

  /** Pre-fill a room code from an invite URL (?room=XXXX). */
  setInviteCode(code: string): void {
    this.onlineState.joinCodeDraft = sanitizeRoomCode(code);
  }

  private btn(label: string, cls: string, onClick: () => void, sub?: string): HTMLButtonElement {
    return el(
      'button',
      {
        class: `btn ui-interactive ${cls}`,
        type: 'button',
        onclick: (e: Event) => {
          e.stopPropagation();
          this.actions.audio.uiClick();
          onClick();
        },
        onmouseenter: () => this.actions.audio.uiHover(),
      },
      sub ? el('span', { class: 'btn-main' }, label) : label,
      sub ? el('small', { class: 'btn-sub' }, sub) : null,
    );
  }

  // =========================================================================
  // TITLE
  // =========================================================================

  private buildTitle(): HTMLElement {
    const a = this.actions;
    const p = a.profile.data;
    const xp = a.profile.xpProgress();
    const screen = el('div', { class: 'screen screen-title', style: `--bg:${BG_SLIDES[this.bgIndex]}` });

    const top = el(
      'div',
      { class: 'title-top' },
      el(
        'div',
        { class: 'title-id' },
        el('div', { class: 'title-id-level' }, 'LV ', el('b', {}, String(p.level))),
        el(
          'div',
          { class: 'title-id-body' },
          el('div', { class: 'title-id-name' }, p.name || 'OPERATOR'),
          el(
            'div',
            { class: 'title-id-xp' },
            el('div', { class: 'xp-bar' }, el('div', { class: 'xp-bar-fill', style: `width:${Math.round(xp.ratio * 100)}%` })),
            el('span', { class: 'xp-num' }, `${xp.current} / ${xp.needed} XP`),
          ),
        ),
      ),
      el(
        'div',
        { class: 'title-top-right' },
        el('span', { class: 'chip chip-cyan' }, 'LOCAL + ONLINE'),
        el('span', { class: 'chip' }, `CREDITS ${p.credits}`),
      ),
    );

    const logo = el(
      'div',
      { class: 'title-hero' },
      el('div', { class: 'title-kicker' }, 'MAGNETIC TEAM ARENA  ·  磁力を操れ、戦場を変えろ'),
      el('h1', { class: 'title-logo' }, 'MAGNET', el('span', {}, 'BREAK')),
      el('p', { class: 'title-tagline' }, 'CONTROL THE FIELD. CHANGE THE BATTLE.'),
      el(
        'p',
        { class: 'title-jp' },
        '磁力で物体・地形・自分自身を操る 3D チームアリーナシューター。11の武器、8つのアビリティ、5つのマップ、8つのモード。',
      ),
    );

    const menu = el(
      'div',
      { class: 'title-menu title-nav' },
      this.btn('CITYCORE', 'btn-primary btn-xl', () => this.actions.onEnterCity?.(), 'HOME CITY — SHOP · LOBBY · ZERO CURRENT · WILDSHIFT'),
      this.btn(this.uiT('nav.play'), 'btn-secondary btn-xl', () => this.show('play'), '対戦・ゲームプレイ'),
      this.btn('ZERO CURRENT', 'btn-secondary btn-story', () => this.enterStoryHub(), 'STORY — ' + STORY_STAGES.length + ' STAGES · MAGNET BREAK: ZERO CURRENT'),
      this.btn('WILDSHIFT', 'btn-secondary btn-wild', () => this.enterWildshiftHub(), 'OPEN WORLD — VAELORA · THE LIVING FIELD'),
      this.btn('BATTLE ROYALE', 'btn-secondary btn-br', () => this.enterBattleRoyale(), 'ONLINE ONLY — LAST ONE STANDING · UP TO 99'),
      this.btn('STAGE CREATOR', 'btn-secondary btn-stage', () => this.actions.onStageCreator?.(), 'BUILD YOUR OWN ARENA — 80+ PARTS · ONLINE READY'),
      this.btn('MAP NETWORK', 'btn-secondary', () => this.actions.onMapNetwork?.(), 'COMMUNITY MAPS — PUBLISH · SHARE CODES · REMIX'),
      this.btn(this.uiT('nav.loadout'), 'btn-secondary', () => this.show('loadout'), 'ASSAULT / TACTICAL / ABILITY'),
      this.btn(this.uiT('nav.operator'), 'btn-ghost', () => this.show('collection'), 'カスタマイズ・実績・統計'),
      this.btn('ACCOUNT', 'btn-ghost', () => this.show('account'), 'メール連携・クラウドセーブ・特典'),
      this.btn('FRIENDS', 'btn-ghost', () => this.show('friends'), 'フレンド — オンライン状況・ルーム参加'),
      this.btn('FEEDBACK', 'btn-ghost', () => this.show('feedback'), 'ご意見・ご要望——採用で報酬'),
      this.btn(this.uiT('nav.settings'), 'btn-ghost', () => this.show('settings'), '設定'),
      this.btn(this.uiT('nav.help'), 'btn-ghost', () => this.show('help'), '遊び方'),
    );

    const feet = el(
      'div',
      { class: 'title-foot' },
      el('div', { class: 'title-feats' }, 'HOST-AUTHORITATIVE ONLINE', ' · ', 'BOTS × RAPIER PHYSICS', ' · ', 'RADAR + TOUCH + GAMEPAD'),
      el('div', { class: 'title-tip', id: 'title-tip' }, `TIP — ${TIPS[Math.floor(Math.random() * TIPS.length)]}`),
      el('div', { class: 'title-ver' }, `MAGNET BREAK v1.1.0 — ローカル対戦 & WebSocket オンライン対応${typeof __APP_BUILD__ === 'string' ? ` · build ${__APP_BUILD__.slice(0, 16).replace('T', ' ')}` : ''}`),
    );

    screen.append(top, logo, this.buildDashboard(), menu, feet);
    return screen;
  }

  // =========================================================================
  // PLAYER DASHBOARD (title screen)
  // =========================================================================

  private buildDashboard(): HTMLElement {
    const a = this.actions;
    const p = a.profile.data;
    const matches = p.matches;
    const winRate = matches > 0 ? Math.round((p.wins / matches) * 100) : 0;
    const kd = p.deaths > 0 ? (p.kills / p.deaths).toFixed(2) : p.kills > 0 ? '∞' : '0.00';
    const abilityName = ABILITIES[a.profile.loadout.ability].name;

    const stat = (k: string, v: string): HTMLElement =>
      el('div', { class: 'dash-stat' }, el('span', { class: 'ds-k' }, k), el('b', { class: 'ds-v' }, v));

    const card = (label: string, nodes: (HTMLElement | null)[]): HTMLElement =>
      el('div', { class: 'dash-card' },
        el('div', { class: 'dash-card-label' }, label),
        el('div', { class: 'dash-card-body' }, ...nodes.filter((n): n is HTMLElement => !!n)),
      );

    // Next suggested objective — always derived from real account state.
    const goals: string[] = [];
    if (matches === 0) goals.push('PLAY YOUR FIRST MATCH');
    else if (winRate < 50 && matches >= 3) goals.push('IMPROVE WIN RATE — FOCUS ON OBJECTIVE');
    if (!goals.length) goals.push('TRY A NEW MODE OR MAP');

    const grid = el('div', { class: 'dash-grid' },
      card('OPERATOR', [
        stat('LEVEL', String(p.level)),
        stat('WIN RATE', `${winRate}%`),
        stat('K / D', kd),
      ]),
      card('SERVICE RECORD', [
        stat('MATCHES', String(matches)),
        stat('KILLS', String(p.kills)),
        stat('ASSISTS', String(p.assists)),
        stat('MAGNET OPS', String(p.magnetOps)),
      ]),
      card('EQUIPMENT', [
        el('div', { class: 'dash-line' }, el('span', {}, 'ASSAULT'), el('b', {}, WEAPONS[a.profile.loadout.primary].name)),
        el('div', { class: 'dash-line' }, el('span', {}, 'TACTICAL'), el('b', {}, WEAPONS[a.profile.loadout.secondary].name)),
        el('div', { class: 'dash-line' }, el('span', {}, 'ABILITY'), el('b', {}, abilityName)),
      ]),
    );

    return el('div', { class: 'title-dash' },
      grid,
      el('div', { class: 'dash-goal' },
        el('span', { class: 'dg-label' }, 'NEXT OBJECTIVE'),
        el('span', { class: 'dg-text' }, goals[0]),
      ),
    );
  }

  // =========================================================================
  // WORLD TRANSITIONS — page-lift cinematics between mode worlds
  // =========================================================================

  /** Title → ZERO CURRENT hub: the tech screen lifts like a page into the story world. */
  private enterStoryHub(): void {
    this.actions.audio.uiClick();
    storyProgress.reload();
    const p = storyProgress.data;
    const next = STORY_STAGES.find((s) => !p.cleared[s.id] && stageUnlocked(p, s.id)) ?? STORY_STAGES[0];
    const from = this.layer.querySelector<HTMLElement>('.screen');
    const to = this.buildStoryHub();
    this.cineHandle = playScreenTransition({
      from,
      to,
      parent: this.layer,
      reduce: motionReduced(this.actions.settings.data),
      audio: this.actions.audio,
      onDone: () => {
        this.screen = 'story';
        // hub theme follows the next mission's stage index (same mapping as deploy)
        this.actions.audio.startMusic(Math.max(1, next.index));
        // warm real-map previews in the background for the stage select
        void StagePreviews.warm(STORY_STAGES);
      },
    });
  }

  /** Title → WILDSHIFT hub: the near-future screen lifts into VAELORA. */
  private enterWildshiftHub(): void {
    this.actions.audio.uiClick();
    const from = this.layer.querySelector<HTMLElement>('.screen');
    const to = this.buildWildshiftHub();
    this.cineHandle = playScreenTransition({
      from,
      to,
      parent: this.layer,
      reduce: motionReduced(this.actions.settings.data),
      audio: this.actions.audio,
      onDone: () => {
        this.screen = 'wildshift';
        this.actions.audio.startMusic(22); // GREENHEART BASIN theme
      },
    });
  }

  /** Title → BATTLE ROYALE: mode-shift page lift into the online lobby (BR preset). */
  private enterBattleRoyale(): void {
    this.actions.audio.uiClick();
    this.onlineState.presetMode = 'battleroyale';
    this.onlineState.brAutoJoin = false;
    const from = this.layer.querySelector<HTMLElement>('.screen');
    const lobby = new OnlineLobbyView(this.ctx(), this.onlineState);
    lobby.update();
    this.cineHandle = playScreenTransition({
      from,
      to: lobby.root,
      parent: this.layer,
      reduce: motionReduced(this.actions.settings.data),
      audio: this.actions.audio,
      onDone: () => {
        this.screen = 'online';
        this.onlineLobby = lobby;
        this.actions.audio.startMusic(4);
      },
    });
  }

  /** WILDSHIFT hub → title: reverse lift back into the near-future. */
  private leaveWildshiftHub(): void {
    this.actions.audio.uiBack();
    const from = this.layer.querySelector<HTMLElement>('.screen');
    const to = this.buildTitle();
    this.cineHandle = playScreenTransition({
      from,
      to,
      parent: this.layer,
      reduce: motionReduced(this.actions.settings.data),
      audio: this.actions.audio,
      onDone: () => {
        this.screen = 'title';
        this.titleScreen = to;
        this.actions.audio.startMusic(0);
      },
    });
  }

  /** ZERO CURRENT hub → title: story world lifts back to the grid. */
  private leaveStoryHub(): void {
    this.actions.audio.uiBack();
    // CITYCORE overlay: ZERO CURRENT ops was opened on top of the paused city
    // match — leaving the hub resumes the city instead of showing the title.
    if (this.actions.inCityOverlay?.()) {
      this.actions.onCityReturn?.();
      return;
    }
    const from = this.layer.querySelector<HTMLElement>('.screen');
    const to = this.buildTitle();
    this.cineHandle = playScreenTransition({
      from,
      to,
      parent: this.layer,
      reduce: motionReduced(this.actions.settings.data),
      audio: this.actions.audio,
      onDone: () => {
        this.screen = 'title';
        this.titleScreen = to;
        this.actions.audio.startMusic(0);
      },
    });
  }

  // =========================================================================
  // PLAY HUB
  // =========================================================================

  private buildPlayHub(): HTMLElement {
    const screen = el('div', { class: 'screen screen-play' });
    const header = el(
      'div',
      { class: 'panel-head' },
      this.btn(this.uiT('nav.back'), 'btn-ghost btn-sm', () => this.show('title')),
      el('div', { class: 'panel-title' }, el('h2', {}, this.uiT('play.title')), el('span', {}, this.uiT('play.subtitle'))),
      el('div', { class: 'panel-head-right' }, el('span', { class: 'chip chip-cyan' }, `${this.actions.profile.data.name || 'OPERATOR'} · LV ${this.actions.profile.data.level}`)),
    );

    const pick = (mode: ModeId): void => {
      this.actions.audio.uiClick();
      this.selectedMode = mode;
      this.saveLobby();
      this.show('mode');
    };

    const card = (icon: string, title: string, sub: string, onClick: () => void, cls = ''): HTMLElement =>
      el('button', {
        class: `play-card ui-interactive ${cls}`,
        type: 'button',
        onclick: (e: Event) => { e.stopPropagation(); onClick(); },
        onmouseenter: () => this.actions.audio.uiHover(),
      },
        el('div', { class: 'play-ico', html: icon }),
        el('div', { class: 'play-body' },
          el('div', { class: 'play-name' }, title),
          el('div', { class: 'play-sub' }, sub),
        ),
        el('div', { class: 'play-arrow' }, '→'),
      );

    const grid = el('div', { class: 'play-grid' },
      card('◉', this.uiT('play.online'), this.uiT('play.onlineSub'), () => this.show('online'), 'play-online'),
      card('⚔', this.uiT('play.local'), this.uiT('play.localSub'), () => pick(MODE_ORDER.includes(this.selectedMode) ? this.selectedMode : 'relay')),
      card('◎', this.uiT('play.training'), this.uiT('play.trainingSub'), () => pick('training')),
      card('⚙', this.uiT('play.sandbox'), this.uiT('play.sandboxSub'), () => pick('sandbox')),
      card('✦', this.uiT('play.custom'), this.uiT('play.customSub'), () => pick(this.selectedMode)),
      card('♛', 'BOSS RUSH', '7 COMMANDERS · BACK-TO-BACK GAUNTLET', () => pick('rush')),
      card('≋', 'SURVIVAL ARENA', '8 WAVES · HOSTILE MACHINES', () => pick('survival')),
      card('⏱', 'TIME TRIAL', '10 CHECKPOINTS · PURE SPEED', () => pick('trial')),
    );

    screen.append(header, el('div', { class: 'play-wrap' }, grid));
    return screen;
  }

  /** Called every frame while a menu is open (from the render loop). */
  updateAmbient(dt: number): void {
    if (this.screen !== 'title' || !this.titleScreen) return;
    this.tipTimer -= dt;
    if (this.tipTimer <= 0) {
      this.tipTimer = 7;
      const tipEl = this.titleScreen.querySelector<HTMLElement>('#title-tip');
      if (tipEl) tipEl.textContent = `TIP — ${TIPS[Math.floor(Math.random() * TIPS.length)]}`;
    }
    this.bgTimer -= dt;
    if (this.bgTimer <= 0) {
      this.bgTimer = 6;
      this.bgIndex = (this.bgIndex + 1) % BG_SLIDES.length;
      this.titleScreen.style.setProperty('--bg', BG_SLIDES[this.bgIndex]);
    }
  }

  // =========================================================================
  // MODE SELECT
  // =========================================================================

  buildConfig(): MatchConfig {
    const p = this.actions.profile;
    const l = p.loadout;
    const modeDef = MODES[this.selectedMode];
    return {
      mode: this.selectedMode,
      map: this.selectedMap,
      ...(this.selectedMap === 'custom' && this.selectedStage ? { customStage: this.selectedStage } : {}),
      weapon: l.primary,
      secondary: l.secondary,
      ability: l.ability,
      difficulty: this.selectedDifficulty,
      teamSize: modeDef.teamSize,
      name: (p.data.name || 'OPERATOR').slice(0, 14).toUpperCase(),
      aimAssist: this.actions.settings.data.aimAssist,
      primaryColor: p.data.primaryColor,
      secondaryColor: p.data.secondaryColor,
      emblem: EMBLEMS[p.data.emblem % EMBLEMS.length],
      arsenal: (l.mainItem || l.subItem || l.subGear)
        ? { main: l.mainItem ?? l.primary, sub: l.subItem ?? l.secondary, mainSkin: l.mainSkin, subSkin: l.subSkin, subGear: l.subGear }
        : undefined,
    };
  }

  /** Localized UI string for the active settings language. */
  private uiT(key: string): string {
    return i18n(key, this.actions.settings.data.language);
  }

  private buildModeSelect(): HTMLElement {
    const screen = el('div', { class: 'screen screen-mode' });
    const modeDef = MODES[this.selectedMode];
    const step = Math.min(3, Math.max(1, this.deployStep));

    const repaint = (): void => this.show('mode');
    const header = el(
      'div',
      { class: 'panel-head' },
      this.btn(step > 1 ? this.uiT('mode.backStep') : this.uiT('nav.back'), 'btn-ghost btn-sm', () => {
        if (step > 1) {
          this.deployStep = step - 1;
          repaint();
        } else {
          this.show('title');
        }
      }),
      el('div', { class: 'panel-title' }, el('h2', {}, this.uiT('mode.title')), el('span', {}, this.uiT('mode.subtitle'))),
      el('div', { class: 'panel-head-right' },
        (() => {
          const steps = el('div', { class: 'deploy-steps' });
          for (const n of [1, 2, 3]) steps.appendChild(el('span', { class: `deploy-step${n === step ? ' active' : n < step ? ' done' : ''}` }, String(n)));
          return steps;
        })(),
        el('span', { class: 'chip chip-cyan' }, `${this.actions.profile.data.name || 'OPERATOR'} · LV ${this.actions.profile.data.level}`),
      ),
    );

    // ---- STEP 01: mode select
    if (step === 1) {
      const modeGrid = el('div', { class: 'mode-grid' });
      for (const id of MODE_ORDER) {
        const m = MODES[id];
        const active = id === this.selectedMode;
        modeGrid.appendChild(el(
          'button',
          {
            class: `mode-card ui-interactive${active ? ' active' : ''}`,
            type: 'button',
            onclick: () => {
              this.actions.audio.uiClick();
              this.selectedMode = id;
              this.saveLobby();
              repaint();
            },
            onmouseenter: () => this.actions.audio.uiHover(),
          },
          el('div', { class: 'mode-ico', html: MODE_ART[id] }),
          el('div', { class: 'mode-body' },
            el('div', { class: 'mode-name' }, m.name),
            el('div', { class: 'mode-jp' }, m.jp),
            el('div', { class: 'mode-desc' }, m.desc),
            el('div', { class: 'mode-meta' },
              el('span', { class: 'chip' }, m.label),
              m.scoreLimit > 0
                ? el('span', { class: 'chip' }, id === 'chase' ? `${m.teamSize}v${m.teamSize} · FIRST CATCH WINS` : `${m.teamSize}${m.teams ? 'v' + m.teamSize : ''} · ${m.scoreLimit}${id === 'circuit' || id === 'dominion' || id === 'fluxfront' ? ' PTS' : ' SCORE'}`)
                : el('span', { class: 'chip' }, id === 'sandbox' ? 'NO RULES' : 'NO TIMER'),
              m.timeLimit > 0 ? el('span', { class: 'chip' }, fmtTime(m.timeLimit)) : null,
            ),
          ),
        ));
      }
      screen.append(
        header,
        el('div', { class: 'deploy-pane' },
          el('div', { class: 'section-label' }, this.uiT('mode.step1')),
          modeGrid,
          el('div', { class: 'deploy-nav' },
            el('span', { class: 'deploy-pick' }, `${modeDef.name} — ${modeDef.jp}`),
            this.btn(this.uiT('mode.continue'), 'btn-primary', () => { this.actions.audio.uiClick(); this.deployStep = 2; repaint(); }),
          ),
        ),
      );
      return screen;
    }

    // ---- STEP 02: arena select
    if (step === 2) {
      const mapGrid = el('div', { class: 'map-grid map-grid-large' });
      for (const id of MAP_ORDER) {
        const m = MAPS[id];
        const active = id === this.selectedMap;
        mapGrid.appendChild(el(
          'button',
          {
            class: `map-card ui-interactive${active ? ' active' : ''}`,
            type: 'button',
            style: `--art:${m.gradient}`,
            onclick: () => {
              this.actions.audio.uiClick();
              this.selectedMap = id;
              this.selectedStage = null;
              setPendingCustomStage(null);
              this.saveLobby();
              this.deployStep = 3;
              repaint();
            },
            onmouseenter: () => this.actions.audio.uiHover(),
          },
          el('div', { class: 'map-preview' }, el('span', { class: 'map-tag' }, m.tag)),
          el('div', { class: 'map-body' },
            el('div', { class: 'map-name' }, m.name),
            el('div', { class: 'map-jp' }, m.jp),
            el('div', { class: 'map-desc' }, m.desc),
          ),
        ));
      }
      // STAGE CREATOR: saved custom stages appear as extra arena cards.
      const customWrap = el('div', { class: 'custom-stage-wrap' });
      mapGrid.appendChild(customWrap);
      void StageStore.listMeta().then((metas) => {
        if (this.screen !== 'mode' || !customWrap.isConnected) return;
        customWrap.innerHTML = '';
        if (!metas.length) return;
        const label = el('div', { class: 'section-label', style: 'grid-column:1/-1;margin-top:10px;' }, 'CUSTOM STAGES');
        customWrap.appendChild(label);
        for (const meta of metas) {
          const active = this.selectedMap === 'custom' && this.selectedStage?.id === meta.id;
          customWrap.appendChild(el(
            'button',
            {
              class: `map-card ui-interactive${active ? ' active' : ''}`,
              type: 'button',
              style: `--art:linear-gradient(135deg,#141428,#ffc94d 55%,#2fe6ff);`,
              onclick: () => {
                this.actions.audio.uiClick();
                void StageStore.get(meta.id).then((full) => {
                  if (!full) return;
                  this.selectedMap = 'custom';
                  this.selectedStage = full;
                  setPendingCustomStage(full);
                  this.saveLobby();
                  this.deployStep = 3;
                  repaint();
                });
              },
              onmouseenter: () => this.actions.audio.uiHover(),
            },
            el('div', { class: 'map-preview' },
              meta.thumbnail
                ? el('img', { src: meta.thumbnail, style: 'width:100%;height:100%;object-fit:cover;' })
                : el('span', { class: 'map-tag' }, 'USER'),
            ),
            el('div', { class: 'map-body' },
              el('div', { class: 'map-name' }, meta.name.toUpperCase()),
              el('div', { class: 'map-jp' }, `BY ${meta.author} · REV ${meta.checksum?.slice(0, 6) ?? '—'}`),
              el('div', { class: 'map-desc' }, `${meta.placementCount} PARTS · CUSTOM STAGE`),
            ),
          ));
        }
      });
      screen.append(
        header,
        el('div', { class: 'deploy-pane' },
          el('div', { class: 'section-label' }, this.uiT('mode.step2')),
          mapGrid,
          el('div', { class: 'deploy-nav' },
            this.btn(this.uiT('mode.backStep'), 'btn-ghost', () => { this.deployStep = 1; repaint(); }),
            el('span', { class: 'deploy-pick' }, this.selectedMap === 'custom' && this.selectedStage ? this.selectedStage.name.toUpperCase() : MAPS[this.selectedMap].name),
          ),
        ),
      );
      return screen;
    }

    // ---- STEP 03: match settings + launch
    const diffRow = el('div', { class: 'diff-row' });
    for (const d of ['easy', 'normal', 'hard', 'expert'] as Difficulty[]) {
      const info = DIFFICULTY_INFO[d];
      diffRow.appendChild(
        el(
          'button',
          {
            class: `diff-chip ui-interactive${d === this.selectedDifficulty ? ' active' : ''}`,
            type: 'button',
            onclick: () => {
              this.actions.audio.uiClick();
              this.selectedDifficulty = d;
              this.saveLobby();
              repaint();
            },
          },
          info.label,
        ),
      );
    }

    const loadout = this.actions.profile.loadout;
    const launch = this.btn(
      this.uiT('nav.deploy'),
      'btn-primary btn-launch',
      () => {
        const cfg = this.buildConfig();
        this.hide();
        this.actions.onStartMatch(cfg);
      },
      `${modeDef.name}  ·  ${MAPS[this.selectedMap].name}  ·  DIFFICULTY ${DIFFICULTY_INFO[this.selectedDifficulty].label}`,
    );

    const summary = el(
      'div',
      { class: 'launch-bar' },
      el('div', { class: 'launch-loadout' },
        el('span', { class: 'll-label' }, 'LOADOUT'),
        el('span', { class: 'll-item' }, WEAPONS[loadout.primary].name),
        el('span', { class: 'll-item' }, WEAPONS[loadout.secondary].name),
        el('span', { class: 'll-item' }, ABILITIES[loadout.ability].name),
        this.btn('EDIT', 'btn-ghost btn-xs', () => this.show('loadout')),
      ),
      launch,
    );

    screen.append(
      header,
      el('div', { class: 'deploy-pane' },
        el('div', { class: 'section-label' }, this.uiT('mode.step3')),
        el('div', { class: 'deploy-settings' },
          el('div', { class: 'deploy-set-block' },
            el('div', { class: 'deploy-set-label' }, 'BOT DIFFICULTY'),
            diffRow,
          ),
          el('div', { class: 'deploy-set-block' },
            el('div', { class: 'deploy-set-label' }, 'COMBATANTS'),
            el('div', { class: 'chip-row' },
              el('span', { class: 'chip chip-cyan' }, `${modeDef.teamSize}${modeDef.teams ? 'v' + modeDef.teamSize : ''}`),
              modeDef.timeLimit > 0 ? el('span', { class: 'chip' }, fmtTime(modeDef.timeLimit)) : el('span', { class: 'chip' }, 'NO TIMER'),
              el('span', { class: 'chip' }, modeDef.label),
            ),
          ),
        ),
        summary,
        el('div', { class: 'deploy-nav' },
          this.btn(this.uiT('mode.backStep'), 'btn-ghost', () => { this.deployStep = 2; repaint(); }),
        ),
      ),
    );
    return screen;
  }

  // =========================================================================
  // PAUSE
  // =========================================================================

  private buildPause(): HTMLElement {
    const online = this.actions.isOnlineMatch;
    const wild = !!this.actions.isWildshift;
    const city = !!this.actions.isCity;
    const screen = el('div', { class: 'screen screen-pause' });
    const card = el(
      'div',
      { class: 'pause-card' },
      el('div', { class: 'dialog-kicker' }, online ? 'ONLINE MENU (LIVE MATCH)' : wild ? 'WILDSHIFT — EXPEDITION PAUSED' : 'SESSION PAUSED'),
      el('h2', { class: 'pause-title' }, online ? this.uiT('mode.menu') : this.uiT('mode.paused')),
      el(
        'p',
        { class: 'dialog-lead' },
        online
          ? 'オンライン対戦中のため試合は裏で進行しています。再開すると操作に戻ります。'
          : wild
            ? '遠征を一時停止中 — VAELORA はそのまま息づいています。'
            : '一時停止中 — 再開するとマウスが再キャプチャされます。',
      ),
      el('div', { class: 'pause-actions' },
        this.btn(this.uiT('pause.resume'), 'btn-primary btn-wide', () => this.actions.onResume(), '再開'),
        this.btn(this.uiT('nav.settings'), 'btn-secondary btn-wide', () => this.show('settings', 'pause'), '設定'),
        this.btn(this.uiT('nav.help'), 'btn-ghost btn-wide', () => this.show('help', 'pause'), '操作説明'),
        online || city ? null : this.btn(this.uiT('pause.restart'), 'btn-ghost btn-wide', () => this.actions.onRestart(), wild ? '遠征を再開する' : '同じ設定でやり直す'),
        online || wild || city ? null : this.btn(this.uiT('pause.end'), 'btn-ghost btn-wide', () => this.actions.onEndSession(), 'リザルト画面へ'),
        this.actions.isStoryBase ? this.btn(this.actions.settings.data.language === 'ja' ? 'ミッションログ' : 'STORY MISSION LOG', 'btn-secondary btn-wide', () => this.actions.onStoryHub?.(), 'ZERO CURRENT — ステージ選択へ') : null,
        this.actions.isStageEditorTest ? this.btn('STAGE CREATOR', 'btn-secondary btn-wide', () => this.actions.onBackToStageEditor?.(), 'テストをやめてエディタに戻る') : null,
        wild
          ? this.btn('EXPEDITION LOG ▸', 'btn-secondary btn-wide', () => this.actions.onEndSession(), 'VAELORA ハブへ戻る')
          : null,
        this.btn(online ? this.uiT('pause.leave') : this.uiT('pause.quit'), 'btn-ghost btn-wide', () => this.actions.onToTitle(), online ? '退出してタイトルへ' : 'ロビーへ戻る'),
      ),
      el('div', { class: 'pause-note' }, 'ESC でも再開できます。'),
    );
    screen.appendChild(card);
    return screen;
  }

  // =========================================================================
  // RESULTS
  // =========================================================================

  showResults(result: MatchResult): void {
    this.lastResult = result;
    this.show('results');
  }

  // =========================================================================
  // ZERO CURRENT — campaign hub + dialogue
  // =========================================================================

  /** Queue a campaign dialogue line (speaker + text). Safe to call anytime. */
  say(who: string, text: string): void {
    this.dlgQueue.push({ who, text });
    if (!this.dlgBusy) this.nextDialogue();
  }

  private nextDialogue(): void {
    const line = this.dlgQueue.shift();
    if (!line) {
      this.dlgBusy = false;
      this.dlgBar.classList.remove('show');
      return;
    }
    this.dlgBusy = true;
    const whoEl = this.dlgBar.querySelector<HTMLElement>('#sd-who');
    const textEl = this.dlgBar.querySelector<HTMLElement>('#sd-text');
    if (whoEl) whoEl.textContent = line.who;
    if (textEl) textEl.textContent = line.text;
    this.dlgBar.classList.add('show');
    window.setTimeout(() => this.nextDialogue(), 4200);
  }

  clearDialogue(): void {
    this.dlgQueue = [];
    this.dlgBar.classList.remove('show');
  }

  /** ZERO CURRENT — letterboxed stage intro card. Auto-dismisses; click skips. */
  showStageCard(info: { kicker: string; title: string; sub: string; boss?: string; ng?: boolean }): void {
    this.root.querySelector('.stage-intro')?.remove();
    const card = el('div', { class: 'stage-intro' },
      el('div', { class: 'si-bars' }),
      el('div', { class: 'si-card' },
        el('div', { class: 'si-kicker' }, info.kicker),
        el('div', { class: 'si-title' }, info.title),
        el('div', { class: 'si-sub' }, info.sub),
        info.boss ? el('div', { class: 'si-boss' }, `${this.actions.settings.data.language === 'ja' ? 'セクター司令官' : 'SECTOR COMMANDER'} — ${info.boss}`) : null,
        info.ng ? el('div', { class: 'si-ng' }, this.actions.settings.data.language === 'ja' ? '▲ ニューゲーム+発動中 ▲' : '▲ NEW GAME+ ACTIVE ▲') : null,
      ),
      el('div', { class: 'si-hint' }, this.actions.settings.data.language === 'ja' ? 'クリックでスキップ' : 'CLICK TO SKIP'),
    );
    this.root.appendChild(card);
    const kill = (): void => {
      card.classList.add('out');
      window.setTimeout(() => card.remove(), 450);
    };
    window.setTimeout(kill, 3600);
    card.addEventListener('click', kill, { once: true });
    const skip = (): void => kill();
    window.addEventListener('keydown', skip, { once: true });
    window.addEventListener('mousedown', skip, { once: true });
    window.setTimeout(() => {
      window.removeEventListener('keydown', skip);
      window.removeEventListener('mousedown', skip);
    }, 3700);
  }

  private buildStoryHub(): HTMLElement {
    storyProgress.reload();
    const p = storyProgress.data;
    const comp = storyCompletion(p);
    const lang = this.actions.settings.data.language;
    const ja = lang === 'ja';
    const screen = el('div', { class: 'screen screen-story' });

    // ---- animated region backdrop (next mission's theatre) ----
    const nextForHero = STORY_STAGES.find((s) => !p.cleared[s.id] && stageUnlocked(p, s.id)) ?? STORY_STAGES[0];
    const scene = el('div', { class: 'story-scene' });
    const heroCanvas = document.createElement('canvas');
    heroCanvas.className = 'story-canvas';
    scene.append(heroCanvas, el('div', { class: 'story-veil' }));
    screen.appendChild(scene);
    const hero = new StoryHero(heroCanvas, nextForHero.region, storyPalette(storyAtmo(nextForHero)), !motionReduced(this.actions.settings.data));
    hero.start();
    this.storyHero = hero;

    const header = el(
      'div',
      { class: 'panel-head' },
      this.btn(this.uiT('nav.back'), 'btn-ghost btn-sm', () => this.leaveStoryHub()),
      el('div', { class: 'panel-title' },
        el('h2', {}, 'ZERO CURRENT'),
        el('span', {}, ja ? '磁極崩壊——世界は極性を失いつつある' : 'MAGNET BREAK: ZERO CURRENT — THE WORLD IS LOSING ITS POLARITY')),
      el('div', { class: 'panel-head-right' },
        this.btn(ja ? '図鑑 ▸' : 'DOSSIER ▸', 'btn-ghost btn-sm', () => { this.actions.audio.uiClick(); this.show('dossier'); }, ja ? '敵機シグネチャー' : 'HOSTILE SIGNATURES'),
        this.btn(ja ? 'トロフィー ▸' : 'TROPHIES ▸', 'btn-ghost btn-sm', () => { this.actions.audio.uiClick(); this.show('achievements'); }, ja ? 'オペレーターレコード' : 'OPERATOR RECORD'),
        p.ending !== 'none' ? el('span', { class: 'chip chip-cyan' }, endingTitle(p.ending, lang)) : null,
        el('span', { class: 'chip chip-cyan' }, `${comp.cleared}/${comp.total} ${ja ? 'ステージ' : 'STAGES'}`),
        el('span', { class: 'chip' }, `${comp.pct}%`),
      ),
    );

    // progress strip
    const prog = el('div', { class: 'story-progress' },
      el('div', { class: 'sp-row' },
        el('span', { class: 'sp-k' }, ja ? 'アーカイブ' : 'ARCHIVE DATA'), el('b', {}, String(p.archive)),
        el('span', { class: 'sp-k' }, 'FLUX'), el('b', {}, String(p.flux)),
        el('span', { class: 'sp-k' }, ja ? 'エンブレム' : 'EMBLEMS'), el('b', {}, `${p.emblems.length}`),
        el('span', { class: 'sp-k' }, ja ? 'サバイバル' : 'SURVIVAL'), el('b', {}, `W${p.survivalBest}`),
        el('span', { class: 'sp-k' }, ja ? 'ラッシュ' : 'RUSH'), el('b', {}, `${p.rushBest}/7`),
        el('span', { class: 'sp-k' }, ja ? 'トライアル' : 'TRIAL'), el('b', {}, p.trialBest ? fmtTime(p.trialBest) : '—'),
        el('span', { class: 'sp-k' }, ja ? 'プレイ時間' : 'PLAY TIME'), el('b', {}, fmtTime(p.totalPlayTime)),
      ),
      el('div', { class: 'xp-bar big' }, el('div', { class: 'xp-bar-fill', style: `width:${comp.pct}%` })),
    );

    // next mission card
    const nextStage = STORY_STAGES.find((s) => !p.cleared[s.id] && stageUnlocked(p, s.id)) ?? STORY_STAGES[0];
    const nextBossDef = nextStage.boss ? STORY_BOSSES[nextStage.boss] : null;
    const nextCard = el('div', { class: 'story-next' },
      el('div', { class: 'sn-label' }, ja ? '次のミッション' : 'NEXT MISSION'),
      el('div', { class: 'sn-name' }, `STAGE ${String(nextStage.index).padStart(2, '0')} — ${stageName(nextStage, this.actions.settings.data.language)}`),
      el('div', { class: 'sn-sub' }, `${stageChapter(nextStage, this.actions.settings.data.language)} · ${stageRegion(nextStage, this.actions.settings.data.language)} · ${MAPS[nextStage.map].name}`),
      stageHint(nextStage, this.actions.settings.data.language) ? el('div', { class: 'sn-hint' }, `▸ ${stageHint(nextStage, this.actions.settings.data.language)}`) : null,
      nextBossDef
        ? el('div', { class: 'sn-boss' }, `${ja ? 'ボス' : 'BOSS'}: ${bossName(nextBossDef, lang)}`)
        : null,
      this.btn('DEPLOY ▸', 'btn-primary', () => {
        this.actions.audio.uiClick();
        this.deployStoryStage(nextStage.id);
      }),
      this.btn(lang === 'ja' ? 'ストーリーベース ▸' : 'STORY BASE ▸', 'btn-ghost', () => {
        this.actions.audio.uiClick();
        this.actions.onEnterStoryBase?.();
      }, 'クルーと会話できるキャンペーンハブ'),
    );

    // epilogue — shown once an ending has been earned
    const epLang = this.actions.settings.data.language;
    const epilogue = p.ending !== 'none'
      ? el('div', { class: 'story-epilogue' },
          el('div', { class: 'se-title' }, `${ja ? 'エピローグ' : 'EPILOGUE'} — ${endingTitle(p.ending, epLang)}`),
          el('div', { class: 'se-desc' }, endingDesc(p.ending, epLang)),
          el('div', { class: 'se-stats' },
            `${ja ? 'アーカイブ' : 'ARCHIVE'} ${p.archive} · FLUX ${p.flux} · ${ja ? 'エンブレム' : 'EMBLEMS'} ${p.emblems.length}/${STORY_STAGES.length} · ${ja ? 'プレイ時間' : 'PLAY TIME'} ${fmtTime(p.totalPlayTime)}`,
          ),
        )
      : null;

    // stage list grouped by chapter
    // difficulty selector (STORY / NORMAL / CHALLENGE)
    const diffRow = el('div', { class: 'story-diff' },
      el('span', { class: 'sdiff-label' }, ja ? '難易度' : 'DIFFICULTY'),
      ...(['easy', 'normal', 'hard'] as const).map((d) => {
        const label = d === 'easy' ? 'STORY' : d === 'normal' ? 'NORMAL' : 'CHALLENGE';
        const active = p.difficulty === d;
        return el('button', {
          class: `sdiff-btn ui-interactive${active ? ' active' : ''}`,
          type: 'button',
          onclick: () => {
            p.difficulty = d;
            storyProgress.save();
            this.actions.audio.uiClick();
            this.show('story');
          },
        }, label);
      }),
      storyProgress.ngUnlocked()
        ? el('button', {
            class: `sdiff-btn ng${p.ng ? ' active' : ''}`,
            type: 'button',
            title: ja ? 'ニューゲーム+——敵+2体・ボス装甲150%' : 'NEW GAME+ — +2 hostiles per stage, bosses at 150% armor',
            onclick: () => {
              p.ng = !p.ng;
              storyProgress.save();
              this.actions.audio.uiClick();
              this.show('story');
            },
          }, 'NG+')
        : null,
    );

    // crew terminals — click a character for a contextual status report
    const talk = (who: string, lines: string[]): void => {
      this.actions.audio.uiClick();
      for (const t of lines) this.say(who, t);
    };
    const clearedN = comp.cleared;
    const crewLine = ja
      ? comp.mainCleared >= comp.mainTotal ? 'GRIDは癒えつつある。やり遂げたわ、オペレーター。' :
        clearedN >= 14 ? 'ハートラインが見えてきた。ヴォスが待っている。' :
        clearedN >= 7 ? 'GRIDの半分は我々のもの。押し続けて。' :
        clearedN >= 3 ? '異常は本物よ。全てのデータコアが必要。' :
        '街は崩壊しつつある。トルクについていって——近くにいなさい。'
      : comp.mainCleared >= comp.mainTotal ? 'THE GRID IS HEALING. WE DID IT, OPERATOR.' :
        clearedN >= 14 ? 'The heartline is in sight. Voss is waiting.' :
        clearedN >= 7 ? 'Half the GRID is ours. Keep pushing.' :
        clearedN >= 3 ? 'The anomaly is real. We need every data core.' :
        'The city is failing. Follow TORQ — stay close.';
    const crew = el('div', { class: 'story-crew' },
      el('div', { class: 'sc-head' }, ja ? 'クルーアップリンク——クリックで通信' : 'CREW UPLINK — CLICK TO COMMS',
        this.btn(ja ? 'クルー通信 ▸' : 'CREW COMMS ▸', 'btn-ghost btn-sm', () => { this.actions.audio.uiClick(); this.show('crew'); })),
      el('button', {
        class: 'sc-line ui-interactive', type: 'button',
        onclick: () => talk('NEMA', ja ? [
          clearedN === 0 ? '新米オペレーターね。ルールその一：磁力は道具よ、おもちゃじゃない。その二：ボスの真正面に立つな。' :
          comp.mainCleared >= comp.mainTotal ? 'オーレリアの全ての光が静かに戻ったわ。全コイルを私が調整したの。やりがいがあった。' :
          comp.mainCleared < comp.mainTotal ? `次はステージ${comp.mainCleared + 1}よ。${crewLine}` : crewLine,
          clearedN >= 11 ? 'キリの古いノートを掘り起こしたわ——分散型GRIDについて、彼女はずっと正しかった。' : '磁力チャージの具合は良いわ。その調子を保って。',
        ] : [
          clearedN === 0 ? 'Fresh operator, hmm? Rule one: the magnet is a tool, not a toy. Rule two: never stand in front of a boss.' :
          comp.mainCleared >= comp.mainTotal ? 'Every light in Aurelia is steady again. I tuned every coil myself. Worth it.' :
          comp.mainCleared < comp.mainTotal ? `Stage ${comp.mainCleared + 1} is next. ${crewLine}` : crewLine,
          clearedN >= 11 ? 'I pulled Kiri\'s old notes — she was right about the distributed grid all along.' : 'Your magnet charge looks good. Try to keep it that way.',
        ]),
      }, `NEMA — ${ja ? (clearedN === 0 ? '磁力チャージを見て。赤い箱に触れるな。' : crewLine) : (clearedN === 0 ? 'Watch the magnet charge. Do not touch the red boxes.' : crewLine)}`),
      el('button', {
        class: 'sc-line ui-interactive', type: 'button',
        onclick: () => talk('TORQ', ja ? [
          clearedN >= 7 ? 'ボスのパターンは繰り返す。予兆を覚えろ——全ての溜めは約束だ。' : '速く動け。もっと速く考えろ。GRIDは待たない。',
          clearedN >= 14 ? 'ヴォスは一つの事故を防ぐため全てを一元化した。もっと大きな事故を起こした。統制って皮肉なもんだ。' : '先の敵はまだ工場の論理で動いている。臨機応変にはなれない。君にはできる。',
        ] : [
          clearedN >= 7 ? 'Boss patterns repeat. Learn the tells — every windup is a promise.' : 'Move fast. Think faster. The GRID does not wait.',
          clearedN >= 14 ? 'Voss centralized everything to prevent one accident. He caused a bigger one. Funny how control works.' : 'Hostiles ahead are still running factory logic. They cannot improvise. You can.',
        ]),
      }, `TORQ — ${ja ? (clearedN >= 7 ? 'ボスのパターンは繰り返す。予兆を覚えろ。' : '速く動け。もっと速く考えろ。') : (clearedN >= 7 ? 'Boss patterns repeat. Learn the tells.' : 'Move fast. Think faster.')}`),
      clearedN >= 11
        ? el('button', {
            class: 'sc-line ui-interactive', type: 'button',
            onclick: () => talk('KIRI', ja ? [
              clearedN >= 14 ? 'オリジナル設計が見えてきたわ。六つの地域、一本のプロトコル。美しかった——ヴォスに説得されて手放してしまったけど。' :
              'アーカイブには答えがある。私についての答えを、あなたが受け止められるといいわ。',
              'ヴォスは危険については間違っていない。間違っているのは治療法。そこには違いがあるの。',
            ] : [
              clearedN >= 14 ? 'I can see the original design now. Six regions, one protocol. It was beautiful — and I let Voss talk me out of it.' :
              'The archive holds answers. I hope you are ready for what they say about me.',
              'Voss was not wrong about the danger. He was wrong about the cure. There is a difference.',
            ]),
          }, `KIRI — ${ja ? (clearedN >= 14 ? 'オリジナル設計が見えてきたわ。美しかった。' : 'アーカイブには答えがある。') : (clearedN >= 14 ? 'I can see the original design now. It was beautiful.' : 'The archive holds answers. I hope you are ready.')}`)
        : null,
    );

    const wrap = el('div', { class: 'story-wrap' }, prog, diffRow, epilogue, crew, nextCard,
      el('div', { class: 'story-select-row' },
        this.btn(ja ? 'ステージ選択 ▸' : 'STAGE SELECT ▸', 'btn-secondary btn-wide', () => {
          this.actions.audio.uiClick();
          this.stageSelId = null;
          this.show('stagesel');
        }, ja ? `キャンペーン ${comp.mainCleared}/${comp.mainTotal} · サイド ${comp.sideCleared}/${comp.sideTotal}` : `CAMPAIGN ${comp.mainCleared}/${comp.mainTotal} · SIDE OPS ${comp.sideCleared}/${comp.sideTotal}`),
      ),
    );

    screen.append(header, wrap);
    return screen;
  }

  // =========================================================================
  // ZERO CURRENT — stage select (chapter nav / hero preview / mission info)
  // =========================================================================

  /** Ordered chapter groups for the stage-select left rail. */
  private stageChapters(): { key: string; label: string; stages: StoryStageDef[] }[] {
    const lang = this.actions.settings.data.language;
    const groups: { key: string; label: string; stages: StoryStageDef[] }[] = [];
    const byKey = new Map<string, StoryStageDef[]>();
    for (const s of STORY_STAGES) {
      const key = s.category === 'side' ? '__side__' : s.chapter;
      const arr = byKey.get(key) ?? [];
      arr.push(s);
      byKey.set(key, arr);
    }
    for (const [key, stages] of byKey) {
      groups.push({
        key,
        label: key === '__side__'
          ? (lang === 'ja' ? 'サイドオペレーション' : 'SIDE OPERATIONS')
          : stageChapter(stages[0], lang),
        stages,
      });
    }
    // keep SIDE OPS last regardless of insertion order
    groups.sort((a, b) => (a.key === '__side__' ? 1 : 0) - (b.key === '__side__' ? 1 : 0));
    return groups;
  }

  private buildStageSelect(): HTMLElement {
    storyProgress.reload();
    const p = storyProgress.data;
    const lang = this.actions.settings.data.language;
    const ja = lang === 'ja';
    const screen = el('div', { class: 'screen screen-stagesel' });

    // default selection: current mission, else first unlocked
    if (!this.stageSelId || !STORY_STAGE_MAP[this.stageSelId]) {
      this.stageSelId = (STORY_STAGES.find((s) => !p.cleared[s.id] && stageUnlocked(p, s.id)) ?? STORY_STAGES[0]).id;
    }

    const header = el(
      'div',
      { class: 'panel-head' },
      this.btn(this.uiT('nav.back'), 'btn-ghost btn-sm', () => this.show('story')),
      el('div', { class: 'panel-title' },
        el('h2', {}, ja ? 'ステージ選択' : 'STAGE SELECT'),
        el('span', {}, 'ZERO CURRENT — THE LIVING CAMPAIGN'),
      ),
      el('div', { class: 'panel-head-right' },
        el('span', { class: 'chip chip-cyan' }, `${storyCompletion(p).cleared}/${storyCompletion(p).total}`),
      ),
    );

    // ---- left rail: chapter → stage chips ----
    const rail = el('div', { class: 'ssel-rail' });
    const groups = this.stageChapters();
    for (const g of groups) {
      const clearedIn = g.stages.filter((s) => p.cleared[s.id]).length;
      rail.appendChild(el('div', { class: 'ssel-chapter' },
        el('span', { class: 'ssel-ch-name' }, g.label),
        el('span', { class: 'ssel-ch-count' }, `${clearedIn}/${g.stages.length}`),
      ));
      for (const s of g.stages) {
        const rec = p.cleared[s.id];
        const unlocked = stageUnlocked(p, s.id);
        const chip = el('button', {
          class: `ssel-chip ui-interactive${this.stageSelId === s.id ? ' active' : ''}${rec ? ' cleared' : ''}${!unlocked ? ' locked' : ''}`,
          type: 'button',
          'data-stage': s.id,
          disabled: !unlocked && !rec,
          onclick: () => {
            this.actions.audio.uiClick();
            this.stageSelId = s.id;
            this.refreshStageSelect(screen);
          },
          onmouseenter: () => this.actions.audio.uiHover(),
        },
          el('span', { class: 'ssel-chip-no' }, s.category === 'side' ? 'SIDE' : String(s.index).padStart(2, '0')),
          el('span', { class: 'ssel-chip-name' }, stageName(s, lang)),
          rec ? el('span', { class: `chip rank-${rec.rank.toLowerCase()}` }, rec.rank) : null,
        );
        rail.appendChild(chip);
      }
    }

    // ---- center: hero preview ----
    const preview = el('div', { class: 'ssel-preview' });
    const previewImg = el('img', { class: 'ssel-preview-img', alt: '' });
    previewImg.draggable = false;
    const previewFallback = el('div', { class: 'ssel-preview-fallback' });
    preview.append(previewImg, previewFallback,
      el('div', { class: 'ssel-preview-scan' }),
    );

    // ---- right: mission info ----
    const info = el('div', { class: 'ssel-info' });

    const main = el('div', { class: 'ssel-main' }, preview, info);
    screen.append(header, el('div', { class: 'ssel-body' }, rail, main));
    this.refreshStageSelect(screen);
    return screen;
  }

  /** Repaint preview + info panes for the current stageSelId (no full rebuild). */
  private refreshStageSelect(screen: HTMLElement): void {
    const stage = STORY_STAGE_MAP[this.stageSelId ?? ''];
    if (!stage) return;
    const p = storyProgress.data;
    const lang = this.actions.settings.data.language;
    const ja = lang === 'ja';
    const rec = p.cleared[stage.id];
    const unlocked = stageUnlocked(p, stage.id);
    const boss = stage.boss ? STORY_BOSSES[stage.boss] : null;
    const isSide = stage.category === 'side';

    // mark active chip
    screen.querySelectorAll('.ssel-chip').forEach((c) => {
      c.classList.toggle('active', (c as HTMLElement).dataset.stage === stage.id);
    });

    // preview image: real map render when ready, region backdrop meanwhile
    const img = screen.querySelector<HTMLImageElement>('.ssel-preview-img');
    const fb = screen.querySelector<HTMLElement>('.ssel-preview-fallback');
    const pal = storyPalette(storyAtmo(stage));
    const setFallback = (): void => {
      if (fb) fb.style.backgroundImage = `url(${regionBackdropURL(480, 270, stage.region, pal, 9)})`;
    };
    setFallback();
    const cached = StagePreviews.peek(stage.id);
    if (cached && img) {
      img.src = cached;
      img.classList.add('ready');
    } else {
      img?.removeAttribute('src');
      img?.classList.remove('ready');
      void StagePreviews.get(stage).then((url) => {
        if (this.screen !== 'stagesel' || this.stageSelId !== stage.id) return;
        if (img) {
          img.src = url;
          img.classList.add('ready');
        }
      }).catch(() => undefined);
    }

    // info pane rebuild
    const info = screen.querySelector<HTMLElement>('.ssel-info');
    if (!info) return;
    clear(info);

    // requirement line for locked side ops
    const reqStage = isSide && stage.requires ? STORY_STAGE_MAP[stage.requires] : null;

    const nodes: (Node | null)[] = [
      el('div', { class: 'ssel-kicker' },
        isSide ? `SIDE OP — ${stageRegion(stage, lang)}` : `STAGE ${String(stage.index).padStart(2, '0')} — ${stageChapter(stage, lang)}`),
      el('div', { class: 'ssel-title' }, stageName(stage, lang)),
      el('div', { class: 'ssel-sub' }, `${stageRegion(stage, lang)} · ${MAPS[stage.map].name} · ${fmtTime(stage.timeLimit)}`),
      stageDesc(stage, lang) ? el('div', { class: 'ssel-desc' }, stageDesc(stage, lang)) : null,
      stageHint(stage, lang) ? el('div', { class: 'ssel-hint' }, `▸ ${stageHint(stage, lang)}`) : null,
      boss ? el('div', { class: 'ssel-boss' }, `${ja ? 'ボス' : 'BOSS'} — ${bossName(boss, lang)}`) : null,
      rec ? el('div', { class: 'ssel-rec' }, `${ja ? 'ベスト' : 'BEST'} — ${rec.rank} · ${fmtTime(rec.time)} · ◈${rec.collectibles}`) : null,
      !unlocked && reqStage
        ? el('div', { class: 'ssel-lock' }, ja
            ? `ロック中——「${stageName(reqStage, lang)}」をクリアで解放`
            : `LOCKED — CLEAR "${stageName(reqStage, lang)}" TO UNLOCK`)
        : null,
      el('div', { class: 'ssel-steps' },
        ...stage.steps.map((st) => el('div', { class: 'ssel-step' },
          el('span', { class: 'ssel-step-ico' }, st.type === 'boss' ? '♛' : st.type === 'survive' ? '◷' : st.type === 'collect' ? '◈' : st.type === 'reach' ? '◎' : '✦'),
          el('span', {}, stepLabel(st, lang) ?? st.type.toUpperCase()),
        )),
      ),
      el('div', { class: 'ssel-actions' },
        this.btn(ja ? '◂ ミッションログ' : '◂ MISSION LOG', 'btn-ghost', () => this.show('story')),
        this.btn(unlocked ? 'BRIEFING ▸' : (ja ? '未解放' : 'LOCKED'), unlocked ? 'btn-primary' : 'btn-ghost', () => {
          if (!unlocked) return;
          this.actions.audio.uiClick();
          this.showStageDetail(stage);
        }),
      ),
    ];
    for (const n of nodes) if (n) info.appendChild(n);
  }

  // =========================================================================
  // ZERO CURRENT — stage detail + deploy cinematic
  // =========================================================================

  /** Stage briefing: mission dossier with real-map preview + DEPLOY. */
  private showStageDetail(stage: StoryStageDef): void {
    const lang = this.actions.settings.data.language;
    const ja = lang === 'ja';
    const p = storyProgress.data;
    const rec = p.cleared[stage.id];
    const boss = stage.boss ? STORY_BOSSES[stage.boss] : null;
    const isSide = stage.category === 'side';
    const reqStage = isSide && stage.requires ? STORY_STAGE_MAP[stage.requires] : null;
    const unlocked = stageUnlocked(p, stage.id);
    const ov = el('div', { class: 'ws-overlay story-detail-ov' });
    const pal = storyPalette(storyAtmo(stage));

    const hero = el('div', { class: 'sd-hero' });
    const img = el('img', { class: 'sd-hero-img', alt: '' });
    img.draggable = false;
    const fb = el('div', { class: 'sd-hero-fallback' });
    fb.style.backgroundImage = `url(${regionBackdropURL(640, 360, stage.region, pal, 11)})`;
    hero.append(img, fb, el('div', { class: 'sd-hero-veil' }));
    const cached = StagePreviews.peek(stage.id);
    if (cached) {
      img.src = cached;
      img.classList.add('ready');
    } else {
      void StagePreviews.get(stage).then((url) => {
        if (img.isConnected) {
          img.src = url;
          img.classList.add('ready');
        }
      }).catch(() => undefined);
    }

    const card = el('div', { class: 'story-detail' },
      el('div', { class: 'sd-kicker' },
        isSide ? `SIDE OP — ${stageRegion(stage, lang)}` : `STAGE ${String(stage.index).padStart(2, '0')} — ${stageChapter(stage, lang)}`),
      el('div', { class: 'sd-title' }, stageName(stage, lang)),
      el('div', { class: 'sd-sub' }, `${stageRegion(stage, lang)} · ${MAPS[stage.map].name} · ${fmtTime(stage.timeLimit)}`),
      stageDesc(stage, lang) ? el('div', { class: 'sd-desc' }, stageDesc(stage, lang)) : null,
      stageHint(stage, lang) ? el('div', { class: 'sd-hint' }, `▸ ${stageHint(stage, lang)}`) : null,
      boss ? el('div', { class: 'sd-boss' }, `${ja ? 'ボス' : 'BOSS'} — ${bossName(boss, lang)}`) : null,
      rec ? el('div', { class: 'sd-rec' }, `${ja ? 'ベスト' : 'BEST'} — ${rec.rank} · ${fmtTime(rec.time)} · ◈${rec.collectibles}`) : null,
      !unlocked && reqStage
        ? el('div', { class: 'sd-lock' }, ja
            ? `ロック中——「${stageName(reqStage, lang)}」をクリアで解放`
            : `LOCKED — CLEAR "${stageName(reqStage, lang)}" TO UNLOCK`)
        : null,
      el('div', { class: 'sd-steps' },
        ...stage.steps.map((st) => el('div', { class: 'sd-step' },
          el('span', { class: 'sd-step-ico' }, st.type === 'boss' ? '♛' : st.type === 'survive' ? '◷' : st.type === 'collect' ? '◈' : st.type === 'reach' ? '◎' : '✦'),
          el('span', {}, stepLabel(st, lang) ?? st.type.toUpperCase()),
        )),
      ),
      hero,
      el('div', { class: 'sd-btns' },
        this.btn(ja ? '◂ 戻る' : '◂ BACK', 'btn-ghost', () => ov.remove()),
        this.btn(unlocked ? 'DEPLOY ▸' : (ja ? '未解放' : 'LOCKED'), unlocked ? 'btn-primary' : 'btn-ghost', () => {
          if (!unlocked) return;
          ov.remove();
          this.deployStoryStage(stage.id);
        }),
      ),
    );
    ov.appendChild(card);
    ov.addEventListener('click', (e: Event) => { if (e.target === ov) ov.remove(); });
    (this.layer.querySelector('.screen-story, .screen-stagesel') ?? this.layer).appendChild(ov);
  }

  /** DEPLOY → cinematic launch sequence → onStoryLaunch. */
  private deployStoryStage(stageId: string): void {
    const stage = STORY_STAGE_MAP[stageId];
    if (!stage) return;
    const lang = this.actions.settings.data.language;
    const boss = stage.boss ? STORY_BOSSES[stage.boss] : null;
    const isSide = stage.category === 'side';
    const launch = (preview?: string): void => {
      playDeployCinematic({
        kicker: isSide
          ? `SIDE OP — ${stageRegion(stage, lang)}`
          : `STAGE ${String(stage.index).padStart(2, '0')} — ${stageChapter(stage, lang)}`,
        title: stageName(stage, lang),
        sub: `${stageRegion(stage, lang)} · ${MAPS[stage.map].name}`,
        stageNo: isSide ? 'SIDE OP' : `STAGE ${String(stage.index).padStart(2, '0')}`,
        region: stageRegion(stage, lang),
        boss: boss ? bossName(boss, lang) : undefined,
        variant: stage.region,
        pal: storyPalette(storyAtmo(stage)),
        preview,
      }, () => this.actions.onStoryLaunch(stageId), this.actions.audio, motionReduced(this.actions.settings.data));
    };
    // prefer the real-map preview for visual continuity; never block long
    const cached = StagePreviews.peek(stage.id);
    if (cached) {
      launch(cached);
      return;
    }
    let done = false;
    const fallback = window.setTimeout(() => {
      if (!done) {
        done = true;
        launch();
      }
    }, 350);
    void StagePreviews.get(stage).then((url) => {
      if (done) return;
      done = true;
      window.clearTimeout(fallback);
      launch(url);
    }).catch(() => {
      if (done) return;
      done = true;
      window.clearTimeout(fallback);
      launch();
    });
  }

  // =========================================================================
  // WILDSHIFT — VAELORA expedition hub
  // =========================================================================

  private buildWildshiftHub(): HTMLElement {
    wildshiftProgress.reload();
    const p = wildshiftProgress.data;
    const sum = wildshiftProgress.summary();
    const ja = this.actions.settings.data.language === 'ja';
    const hasSave = !!p.lastPos;
    const screen = el('div', { class: 'screen screen-wsh' });

    // ---- living backdrop: real VAELORA terrain diorama (2D painter fallback) ----
    const scene = el('div', { class: 'wsh-scene' });
    const canvas = document.createElement('canvas');
    canvas.className = 'wsh-canvas';
    scene.append(canvas, el('div', { class: 'wsh-veil' }));
    screen.appendChild(scene);
    const animated = !motionReduced(this.actions.settings.data);
    let diorama: WildsDiorama | null = null;
    try {
      diorama = new WildsDiorama(canvas, animated);
    } catch {
      diorama = null;
    }
    if (diorama) {
      diorama.start();
      this.wildsDiorama = diorama;
    } else {
      const hero = new WildsHero(canvas, animated);
      hero.start();
      this.wildsHero = hero;
    }

    // ---- top bar ----
    const top = el('div', { class: 'wsh-top' },
      this.btn(this.uiT('nav.back'), 'btn-ghost btn-sm', () => this.leaveWildshiftHub()),
      el('div', { class: 'wsh-title' },
        el('h2', {}, 'WILDSHIFT'),
        el('span', {}, ja ? 'THE LIVING FIELD — 世界 VAELORA' : 'THE LIVING FIELD · EXPLORE VAELORA')),
      el('div', { class: 'wsh-top-right' },
        el('span', { class: 'chip chip-wild' }, `${sum.regions}/${WILD_SPIRES.length} ${ja ? '地域' : 'REGIONS'}`),
        el('span', { class: 'chip chip-wild' }, `⬡ ${sum.shards}`),
        el('span', { class: 'chip' }, fmtTime(Math.floor(p.playTime))),
    ));

    // ---- next objective (derived from real progress) ----
    const nextSpire = WILD_SPIRES.find((s) => !p.regions[s.region]);
    const riftsLeft = WILD_RIFTS.filter((r) => !p.rifts[r.id]).length;
    const objective = !hasSave
      ? (ja ? '最初の一歩——GREENHEART SPIRE を共鳴させ、盆地を記録せよ' : 'FIRST STEP — RESONATE THE GREENHEART SPIRE TO CHART THE BASIN')
      : nextSpire
        ? (ja ? `${WILD_REGIONS.find((r) => r.id === nextSpire.region)?.name ?? nextSpire.name} の尖塔を共鳴させよ` : `RESONATE — ${nextSpire.name}`)
        : riftsLeft > 0
          ? (ja ? `残り ${riftsLeft} のヴェイルリフトが VAELORA を引き裂いている` : `${riftsLeft} VEIL RIFT${riftsLeft > 1 ? 'S' : ''} STILL TEAR AT VAELORA`)
          : (ja ? 'VAELORA は完全に記録された——野生は記憶される' : 'VAELORA FULLY CHARTED — THE WILD IS REMEMBERED');

    // ---- left column: expedition actions ----
    const detail = (this.actions.settings.data.wildDetail ?? 'full') === 'near' ? 'NEAR' : 'FULL';
    const left = el('div', { class: 'wsh-col wsh-left' },
      el('div', { class: 'wsh-card wsh-expedition' },
        el('div', { class: 'wsh-card-label' }, ja ? '遠征' : 'EXPEDITION'),
        el('div', { class: 'wsh-exp-name' }, hasSave ? (ja ? 'VAELORA へ帰還' : 'RETURN TO VAELORA') : (ja ? 'VAELORA へ旅立つ' : 'SET OUT FOR VAELORA')),
        el('div', { class: 'wsh-exp-sub' }, ja
          ? '5つの気候帯が溶け合う大陸。スパイアを共鳴させ、ヴェイルリフトを越え、生態系を記録せよ。'
          : 'Five climate zones bleed into one living continent. Resonate the spires, survive the veil rifts, record the wildlife.'),
        this.btn(hasSave ? (ja ? '遠征を続ける ▸' : 'CONTINUE EXPEDITION ▸') : (ja ? '遠征を開始 ▸' : 'BEGIN EXPEDITION ▸'), 'btn-primary btn-wild-launch', () => {
          this.actions.audio.uiClick();
          this.actions.onWildshiftLaunch?.();
        }),
        el('div', { class: 'wsh-exp-tools' },
          this.btn(`WORLD DETAIL: ${detail} ▸`, 'btn-ghost btn-sm', () => {
            this.actions.audio.uiClick();
            const s = this.actions.settings.data;
            s.wildDetail = (s.wildDetail ?? 'full') === 'near' ? 'full' : 'near';
            this.actions.onSettingsChanged();
            this.show('wildshift');
          }, detail === 'NEAR' ? (ja ? '周囲のみ読込（軽量）' : 'surroundings only (lightweight)') : (ja ? '全チャンク読込（高精細）' : 'full chunk streaming (high detail)')),
          hasSave ? this.btn(ja ? '新しい遠征（リセット）' : 'NEW EXPEDITION', 'btn-ghost btn-sm', () => {
            this.actions.audio.uiClick();
            if (window.confirm(ja ? 'WILDSHIFT の進行データをすべて消去しますか？' : 'Erase ALL WILDSHIFT progress?')) {
              this.actions.onWildshiftReset?.();
              this.actions.onWildshiftLaunch?.();
            }
          }) : null,
        ),
      ),
      el('div', { class: 'wsh-card wsh-navcard' },
        el('div', { class: 'wsh-card-label' }, ja ? 'フィールドノート' : 'FIELD NOTES'),
        this.wshNavBtn(ja ? '気候帯 — 5 REGION' : 'REGIONS', ja, () => this.showWshRegionsPanel()),
        this.wshNavBtn(ja ? 'ヴェイルリフト — RIFTS' : 'RIFTS', ja, () => this.showWshRiftsPanel()),
        this.wshNavBtn(ja ? '生物図鑑 — CREATURES' : 'CREATURES', ja, () => this.showWshCreaturesPanel()),
      ),
      el('div', { class: 'wsh-card wsh-controls' },
        el('div', { class: 'wsh-card-label' }, ja ? '操作' : 'CONTROLS'),
        el('div', { class: 'wsh-keys' },
          ja
            ? '移動 WASD · ジャンプ SPACE · ダッシュ SHIFT · スイング Q/E · グライド: 空中でジャンプ長押し · 射撃 クリック · 地図 M · 図鑑 J · ファストトラベル: ウェイストーン'
            : 'Move WASD · Jump SPACE · Dash SHIFT · Swing Q/E · Glide: hold JUMP while falling · Fire LMB · Map M · Journal J · Fast travel at waystones'),
      ),
    );

    // ---- right column: adventure log ----
    const regionCards = el('div', { class: 'wsh-regions' });
    for (const r of WILD_REGIONS) {
      const unlocked = !!p.regions[r.id] || p.landmarks.includes(`spire:${r.id}`);
      regionCards.append(el('div', { class: `ws-region-card${unlocked ? ' ws-unlocked' : ''}` },
        el('div', { class: 'wsrc-name' }, unlocked ? r.name : 'UNDISCOVERED REGION'),
        el('div', { class: 'wsrc-sub' }, unlocked && r.nameJp ? r.nameJp : (unlocked ? `${r.fauna.length} ${ja ? '種の生息地' : 'species'}` : '···')),
        el('div', { class: 'wsrc-meta' }, unlocked
          ? `${p.creatures.filter((c) => WILD_CREATURES.find((d) => d.id === c)?.region === r.id).length}/${r.fauna.length} ${ja ? '記録' : 'sighted'}`
          : '—'),
      ));
    }

    const riftRows = el('div', { class: 'wsh-rifts' });
    for (const r of WILD_RIFTS) {
      const cleared = p.rifts[r.id];
      riftRows.append(el('div', { class: `wsh-rift${cleared ? ' wsh-rift-cleared' : ''}` },
        el('span', { class: 'wsh-rift-name' }, r.nameJp ?? r.name),
        el('span', { class: 'wsh-rift-type' }, `${r.type.toUpperCase()} · T${r.tier}`),
        el('span', { class: `wsh-rift-state${cleared ? ' cleared' : ''}` }, cleared ? (ja ? '封印済' : 'SEALED') : (ja ? '未攻略' : 'OPEN')),
      ));
    }

    const creaturePct = Math.round((sum.creatures / Math.max(1, WILD_CREATURES.length)) * 100);
    const right = el('div', { class: 'wsh-col wsh-right' },
      el('div', { class: 'wsh-card wsh-log' },
        el('div', { class: 'wsh-card-label' }, ja ? '冒険ログ' : 'ADVENTURE LOG'),
        el('div', { class: 'wsh-objective' }, objective),
        el('div', { class: 'xp-bar big' }, el('div', { class: 'xp-bar-fill wsh-xp', style: `width:${creaturePct}%` })),
        el('div', { class: 'wsh-log-meta' },
          el('span', {}, `${sum.regions}/${WILD_SPIRES.length} SPIRES`),
          el('span', {}, `${Object.keys(p.rifts).length}/${WILD_RIFTS.length} RIFTS`),
          el('span', {}, `${sum.creatures}/${WILD_CREATURES.length} CREATURES`),
          el('span', {}, `⬡ ${sum.shards}`),
        ),
      ),
      el('div', { class: 'wsh-sec', id: 'wsh-sec-regions' },
        el('div', { class: 'wsh-sec-label' }, ja ? '気候帯' : 'REGIONS OF VAELORA'),
        regionCards),
      el('div', { class: 'wsh-sec', id: 'wsh-sec-rifts' },
        el('div', { class: 'wsh-sec-label' }, 'VEIL RIFTS'),
        riftRows),
      el('div', { class: 'wsh-sec', id: 'wsh-sec-creatures' },
        el('div', { class: 'wsh-sec-label' }, `FIELD JOURNAL — ${sum.creatures}/${WILD_CREATURES.length}`),
        el('div', { class: 'wsh-creature-note' }, ja
          ? '野生生物は地域の気候と共に目覚める。図鑑は遠征中に自動記録される。'
          : 'Wildlife wakes with the regional climate. The journal records itself during expeditions.')),
    );

    const main = el('div', { class: 'wsh-main' }, left, right);
    screen.append(top, main);
    return screen;
  }

  /** FIELD NOTES nav button — opens a dedicated expedition dossier overlay. */
  private wshNavBtn(label: string, ja: boolean, open: () => void): HTMLButtonElement {
    return el('button', {
      class: 'wsh-navbtn ui-interactive',
      type: 'button',
      onclick: () => {
        this.actions.audio.uiClick();
        open();
      },
      onmouseenter: () => this.actions.audio.uiHover(),
    }, `${label} ▸`);
  }

  /** Modal dossier overlay hosted inside the WILDSHIFT hub screen. */
  private showWshOverlay(title: string, body: HTMLElement): void {
    const screen = this.layer.querySelector<HTMLElement>('.screen-wsh');
    if (!screen) return;
    const ov = el('div', { class: 'wsh-panel-ov' });
    const close = (): void => {
      ov.remove();
      window.removeEventListener('keydown', onKey);
    };
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') close(); };
    const card = el('div', { class: 'wsh-panel' },
      el('div', { class: 'wsh-panel-head' },
        el('div', { class: 'wsh-panel-title' }, title),
        this.btn('✕', 'btn-ghost btn-sm', close)),
      body,
      el('div', { class: 'wsh-panel-hint' }, 'ESC / ✕ — CLOSE'),
    );
    ov.appendChild(card);
    ov.addEventListener('click', (e: Event) => { if (e.target === ov) close(); });
    window.addEventListener('keydown', onKey);
    screen.appendChild(ov);
  }

  private wshDiscovered(r: (typeof WILD_REGIONS)[number], p: WildshiftProgress): boolean {
    return !!p.regions[r.id] || p.landmarks.includes(`region:${r.id}`) || p.landmarks.includes(`spire:${r.id}`);
  }

  private showWshRegionsPanel(): void {
    const p = wildshiftProgress.data;
    const ja = this.actions.settings.data.language === 'ja';
    const grid = el('div', { class: 'wsh-reggrid' });
    for (const r of WILD_REGIONS) {
      const known = this.wshDiscovered(r, p);
      const consort = r.fauna.filter((id) => p.creatures.includes(id)).length;
      const spire = WILD_SPIRES.find((s) => s.region === r.id);
      const spireDone = spire ? !!p.regions[r.id] : false;
      grid.append(el('div', { class: `wsh-regcard${known ? ' known' : ''}`, style: `--ra:${'#' + r.accent.toString(16).padStart(6, '0')}` },
        el('div', { class: 'wsh-regcard-head' },
          el('span', { class: 'wsh-regcard-dot' }),
          el('span', { class: 'wsh-regcard-name' }, known ? r.name : 'UNDISCOVERED REGION'),
        ),
        known ? el('div', { class: 'wsh-regcard-jp' }, r.nameJp ?? '') : null,
        known ? el('div', { class: 'wsh-regcard-desc' }, ja
          ? `標高変化 ×${r.relief.toFixed(1)} · 植生 ${Math.round(r.flora * 100)}% · 生息 ${consort}/${r.fauna.length}種記録`
          : `RELIEF ×${r.relief.toFixed(1)} · FLORA ${Math.round(r.flora * 100)}% · FAUNA ${consort}/${r.fauna.length} RECORDED`) : null,
        known && spire ? el('div', { class: `wsh-regcard-spire${spireDone ? ' done' : ''}` },
          `${spire.name} — ${spireDone ? (ja ? '共鳴済' : 'RESONATED') : (ja ? '未共鳴' : 'UNRESONATED')}`) : null,
      ));
    }
    this.showWshOverlay(ja ? '気候帯 — VAELORA の五つの顔' : 'REGIONS OF VAELORA', grid);
  }

  private showWshRiftsPanel(): void {
    const p = wildshiftProgress.data;
    const ja = this.actions.settings.data.language === 'ja';
    const list = el('div', { class: 'wsh-riftlist' });
    for (const r of WILD_RIFTS) {
      const cleared = !!p.rifts[r.id];
      const regionKnown = this.wshDiscovered(regionById(r.region), p);
      const typeLabel: Record<string, string> = { hunt: 'HUNT', rush: 'RUSH', traverse: 'TRAVERSE', guardian: 'GUARDIAN', defense: 'DEFENSE', puzzle: 'PUZZLE', gauntlet: 'GAUNTLET' };
      list.append(el('div', { class: `wsh-riftrow${cleared ? ' cleared' : ''}${!regionKnown ? ' dim' : ''}` },
        el('div', { class: 'wsh-riftrow-main' },
          el('div', { class: 'wsh-riftrow-name' }, regionKnown ? (r.nameJp ?? r.name) : '？？？'),
          el('div', { class: 'wsh-riftrow-sub' }, regionKnown
            ? `${WILD_REGIONS.find((g) => g.id === r.region)?.name ?? ''} · ${typeLabel[r.type] ?? r.type.toUpperCase()} · TIER ${r.tier}`
            : (ja ? '未踏の地——踏破すれば姿を現す' : 'UNCHARTED WILD — IT REVEALS ITSELF TO THE BOLD')),
        ),
        el('span', { class: `wsh-rift-state${cleared ? ' cleared' : ''}` }, cleared ? (ja ? '封印済' : 'SEALED') : (ja ? '開放中' : 'OPEN')),
      ));
    }
    this.showWshOverlay('VEIL RIFTS — 世界を裂く傷', list);
  }

  private showWshCreaturesPanel(): void {
    const p = wildshiftProgress.data;
    const ja = this.actions.settings.data.language === 'ja';
    const list = el('div', { class: 'wsh-journal' });
    for (const r of WILD_REGIONS) {
      const fauna = WILD_CREATURES.filter((c) => c.region === r.id);
      if (!fauna.length) continue;
      const regionKnown = this.wshDiscovered(r, p);
      list.append(el('div', { class: 'wsh-journal-region' }, regionKnown ? `${r.name} — ${r.nameJp ?? ''}` : 'UNDISCOVERED REGION'));
      for (const c of fauna) {
        const seen = p.creatures.includes(c.id);
        list.append(el('div', { class: `wsh-creature${seen ? '' : ' unseen'}` },
          el('div', { class: 'wsh-creature-head' },
            el('span', { class: 'wsh-creature-name' }, seen ? c.name : '？？？'),
            el('span', { class: `wsh-creature-tag${c.hostile ? ' hostile' : ''}` }, c.hostile ? 'HOSTILE' : 'PASSIVE')),
          seen ? el('div', { class: 'wsh-creature-desc' }, c.descJp ? `${c.desc} — ${c.descJp}` : c.desc) : null,
          seen ? el('div', { class: 'wsh-creature-meta' }, `${c.diet.toUpperCase()} · ${c.active === 1 ? 'NOCTURNAL' : c.active === 0 ? 'DIURNAL' : 'ALL-DAY'}`) : null,
        ));
      }
    }
    this.showWshOverlay(`FIELD JOURNAL — ${wildshiftProgress.summary().creatures}/${WILD_CREATURES.length}`, list);
  }

  /** Session transcript per crew member for the CREW COMMS terminal. */
  private crewTranscript: Partial<Record<CrewId, string[]>> = {};
  private crewMember: CrewId = 'NEMA';

  private buildCrewTerminal(): HTMLElement {
    storyProgress.reload();
    const p = storyProgress.data;
    const comp = storyCompletion(p);
    const member: CrewId = this.crewMember;
    const lang = this.actions.settings.data.language;
    const screen = el('div', { class: 'screen screen-crew' });

    const header = el(
      'div',
      { class: 'panel-head' },
      this.btn(this.uiT('nav.back'), 'btn-ghost btn-sm', () => this.show('story')),
      el('div', { class: 'panel-title' },
        el('h2', {}, lang === 'ja' ? 'クルー通信' : 'CREW COMMS'),
        el('span', {}, 'SECURE UPLINK — NEMA // TORQ // KIRI'),
      ),
      el('div', { class: 'panel-head-right' },
        el('span', { class: 'chip chip-cyan' }, `${comp.cleared}/${comp.total} ${lang === 'ja' ? 'ステージ' : 'STAGES'}`),
      ),
    );

    const transcriptEl = el('div', { class: 'crew-transcript' });
    const renderTranscript = (): void => {
      clear(transcriptEl, false);
      const lines = this.crewTranscript[member] ?? [];
      if (!lines.length) {
        transcriptEl.appendChild(el('div', { class: 'crew-empty' }, lang === 'ja' ? 'まだ通信記録がありません——ログを選んで回線を開いてください。' : 'NO TRANSMISSIONS YET — SELECT A LOG ENTRY TO OPEN THE CHANNEL.'));
        return;
      }
      for (const t of lines) transcriptEl.appendChild(el('div', { class: 'crew-tx' }, t));
      transcriptEl.scrollTop = transcriptEl.scrollHeight;
    };

    const topicList = el('div', { class: 'crew-topics' });
    const renderTopics = (): void => {
      clear(topicList);
      const unlocked = new Set(crewTopics(member, p).map((t) => t.id));
      for (const t of CREW_TOPICS[member]) {
        const isUnlocked = unlocked.has(t.id);
        const btn = el('button', {
          class: `crew-topic ui-interactive${isUnlocked ? '' : ' locked'}`,
          type: 'button',
          disabled: !isUnlocked,
          onclick: () => {
            if (!isUnlocked) return;
            this.actions.audio.uiClick();
            const log = (this.crewTranscript[member] ??= []);
            const title = crewTopicTitle(t, lang);
            log.push(`▸ ${title}`);
            t.lines.forEach((line, i) => {
              const text = crewLine(t, i, lang);
              log.push(`${member}: ${text}`);
              this.say(member, text);
            });
            renderTranscript();
            renderTopics();
          },
        },
          el('div', { class: 'ct-title' }, crewTopicTitle(t, lang)),
          el('div', { class: 'ct-sub' }, isUnlocked
            ? `${t.lines.length} ${lang === 'ja' ? 'セリフ' : 'LINES'} · ${crewRole(member, lang).split('·')[0].trim()}`
            : (lang === 'ja' ? `ロック中——${t.minCleared}ステージクリアで解放` : `LOCKED — CLEAR ${t.minCleared} STAGES`)),
        );
        topicList.appendChild(btn);
      }
    };

    const memberRow = el('div', { class: 'crew-members' },
      ...(['NEMA', 'TORQ', 'KIRI'] as CrewId[]).map((id) =>
        el('button', {
          class: `crew-member ui-interactive${member === id ? ' active' : ''}`,
          type: 'button',
          onclick: () => {
            if (this.crewMember === id) return;
            this.actions.audio.uiClick();
            this.crewMember = id;
            this.show('crew');
          },
          style: `--cm-color:${CREW_INFO[id].color}`,
        },
          el('div', { class: 'cm-name' }, id),
          el('div', { class: 'cm-role' }, crewRole(id, lang).split('·')[0].trim()),
        ),
      ),
    );

    const info = el('div', { class: 'crew-info' },
      el('div', { class: 'ci-role' }, crewRole(member, lang)),
      el('div', { class: 'ci-desc' }, crewDesc(member, lang)),
    );

    // member switching re-renders via this.show('crew'); render once for current member
    renderTopics();
    renderTranscript();

    const body = el('div', { class: 'crew-body' },
      el('div', { class: 'crew-left' }, memberRow, info),
      el('div', { class: 'crew-right' }, topicList, transcriptEl),
    );
    screen.append(header, body);
    return screen;
  }

  // =========================================================================
  // ZERO CURRENT — HOSTILE DOSSIER (boss + archetype bestiary)
  // =========================================================================

  private buildDossier(): HTMLElement {
    storyProgress.reload();
    const p = storyProgress.data;
    const comp = storyCompletion(p);
    const lang = this.actions.settings.data.language;
    const screen = el('div', { class: 'screen screen-dossier' });

    const header = el(
      'div',
      { class: 'panel-head' },
      this.btn(this.uiT('nav.back'), 'btn-ghost btn-sm', () => this.show('story')),
      el('div', { class: 'panel-title' },
        el('h2', {}, lang === 'ja' ? '敵機図鑑' : 'HOSTILE DOSSIER'),
        el('span', {}, lang === 'ja' ? 'ZERO CURRENT——既知の機械シグネチャー' : 'ZERO CURRENT — KNOWN MACHINE SIGNATURES'),
      ),
      el('div', { class: 'panel-head-right' },
        el('span', { class: 'chip chip-cyan' }, `${comp.cleared}/${comp.total} ${lang === 'ja' ? 'ステージ' : 'STAGES'}`),
      ),
    );

    const wrap = el('div', { class: 'dossier-wrap' });

    // ---- boss section
    wrap.appendChild(el('div', { class: 'story-chapter' }, lang === 'ja' ? 'セクター司令官——7体のボス' : 'SECTOR COMMANDERS — 7 BOSSES'));
    const bossGrid = el('div', { class: 'dossier-grid' });
    const bossStage = new Map<string, (typeof STORY_STAGES)[number]>();
    for (const s of STORY_STAGES) if (s.boss) bossStage.set(s.boss, s);
    for (const [id, b] of Object.entries(STORY_BOSSES)) {
      const stage = bossStage.get(id);
      const unlocked = stage ? stageUnlocked(p, stage.id) : true;
      const rec = stage ? p.cleared[stage.id] : undefined;
      const atkKind = (k: string) => (lang === 'ja' ? (k === 'slam' ? 'スラム' : k === 'charge' ? 'チャージ' : '斉射') : (k === 'slam' ? 'SLAM' : k === 'charge' ? 'CHARGE' : 'VOLLEY'));
      const atk = b.attacks
        .map((a) => `${atkKind(a.kind)} ${a.dmg}·${a.windup}s`)
        .join('  ·  ');
      bossGrid.appendChild(el('div', { class: `dossier-card${unlocked ? '' : ' locked'}` },
        el('div', { class: 'dc-head' },
          el('span', { class: 'dc-name', style: `color:#${b.accent.toString(16).padStart(6, '0')}` }, bossName(b, lang)),
          rec ? el('span', { class: `chip rank-${rec.rank.toLowerCase()}` }, rec.rank) : unlocked ? el('span', { class: 'chip chip-cyan' }, lang === 'ja' ? '敵性' : 'HOSTILE') : el('span', { class: 'chip' }, lang === 'ja' ? '未解放' : 'LOCKED'),
        ),
        el('div', { class: 'dc-sub' },
          stage ? `STAGE ${String(stage.index).padStart(2, '0')} — ${stageName(stage, lang)}` : '',
        ),
        ...(unlocked
          ? [
              el('div', { class: 'dc-stats' }, `HP ${b.hp} · SPD ${b.speed} · ${lang === 'ja' ? 'エンレージ' : 'ENRAGE'} ${(b.enrageAt * 100) | 0}%`),
              el('div', { class: 'dc-atk' }, atk),
              el('div', { class: 'dc-desc' }, bossDesc(b, lang) ?? ''),
            ]
          : [el('div', { class: 'dc-desc locked' }, lang === 'ja' ? `ステージ${String(stage?.index ?? 0).padStart(2, '0')}をクリアするとこのシグネチャが記録される。` : `Clear STAGE ${String(stage?.index ?? 0).padStart(2, '0')} to add this signature to the dossier.`)]),
      ));
    }
    wrap.appendChild(bossGrid);

    // ---- archetype section
    wrap.appendChild(el('div', { class: 'story-chapter' }, lang === 'ja' ? '敵機クラス——12種' : 'HOSTILE MACHINE CLASSES — 12 ARCHETYPES'));
    const archGrid = el('div', { class: 'dossier-grid arch' });
    for (const a of ENEMY_ARCHETYPE_ORDER) {
      const info = ENEMY_ARCHETYPES[a];
      archGrid.appendChild(el('div', { class: 'dossier-card arch' },
        el('div', { class: 'dc-head' },
          el('span', { class: 'dc-name' }, info.label),
          el('span', { class: 'chip' }, `RNG ${info.prefMin}–${info.prefMax}m`),
        ),
        el('div', { class: 'dc-desc' }, enemyArchDesc(a, lang)),
        el('div', { class: 'dc-stats' },
          `SPD ×${info.speed} · STRAFE ×${info.strafe} · ${info.charge ? (lang === 'ja' ? '突撃' : 'CHARGE') : info.patrol ? (lang === 'ja' ? '巡回' : 'PATROL') : (lang === 'ja' ? '間接' : 'STAND-OFF')}${info.holdFire ? (lang === 'ja' ? ' · 制圧' : ' · SUPPRESS') : ''}`,
        ),
      ));
    }
    wrap.appendChild(archGrid);

    screen.append(header, wrap);
    return screen;
  }

  // =========================================================================
  // ZERO CURRENT — TROPHIES (achievements)
  // =========================================================================

  private buildAchievements(): HTMLElement {
    // Catch up unlocks from non-match sources and
    // surface them as toasts before rendering.
    try {
      for (const a of achievementStore.sync(this.actions.progression)) {
        const ja = this.actions.settings.data.language === 'ja';
        toast(this.root, ja ? `トロフィー獲得——${achievementName(a, 'ja')}` : `TROPHY UNLOCKED — ${a.name}`, 'good');
      }
    } catch { /* ignore */ }
    achievementStore.reload();
    const ctx: AchievementCtx = achievementStore.buildCtx(this.actions.progression);
    const unlockedCount = ACHIEVEMENTS.filter((a) => achievementStore.isUnlocked(a.id)).length;
    const lang = this.actions.settings.data.language;
    const ja = lang === 'ja';

    const a = this.actions;
    const screen = el('div', { class: 'screen screen-achievements' });
    const header = el(
      'div',
      { class: 'panel-head' },
      this.btn(this.uiT('nav.back'), 'btn-ghost btn-sm', () => {
        // Opened from the CITYCORE career terminal? Back means "back to the
        // street" — not the ZERO CURRENT hub the trophy case normally lives in.
        if (a.inCityOverlay?.()) a.onCityReturn?.();
        else this.show('story');
      }),
      el('div', { class: 'panel-title' },
        el('h2', {}, ja ? 'オペレータートロフィー' : 'OPERATOR TROPHIES'),
        el('span', {}, ja ? 'ZERO CURRENT——功績記録' : 'ZERO CURRENT — SERVICE RECORD'),
      ),
      el('div', { class: 'panel-head-right' },
        el('span', { class: 'chip chip-cyan' }, `${unlockedCount}/${ACHIEVEMENTS.length} ${ja ? '獲得' : 'UNLOCKED'}`),
      ),
    );

    const wrap = el('div', { class: 'dossier-wrap ach-wrap' });
    const groups: { id: 'campaign' | 'challenge' | 'operator'; label: string }[] = [
      { id: 'campaign', label: ja ? 'キャンペーン——ZERO CURRENT' : 'CAMPAIGN — ZERO CURRENT' },
      { id: 'challenge', label: ja ? 'チャレンジモード' : 'CHALLENGE MODES' },
      { id: 'operator', label: ja ? 'オペレーター／アリーナ' : 'OPERATOR / ARENA' },
    ];
    for (const g of groups) {
      const defs = ACHIEVEMENTS.filter((a) => a.group === g.id);
      if (!defs.length) continue;
      wrap.appendChild(el('div', { class: 'story-chapter' }, g.label));
      const grid = el('div', { class: 'dossier-grid ach-grid' });
      for (const def of defs) {
        const unlocked = achievementUnlocked(def, ctx) || achievementStore.isUnlocked(def.id);
        const prog = achievementProgress(def, ctx);
        const pct = prog ? Math.min(100, Math.round((prog[0] / prog[1]) * 100)) : unlocked ? 100 : 0;
        grid.appendChild(el('div', { class: `dossier-card ach-card${unlocked ? ' unlocked' : ''}` },
          el('div', { class: 'dc-head' },
            el('span', { class: 'ach-icon' }, unlocked ? def.icon : '?'),
            el('span', { class: 'dc-name' }, unlocked ? achievementName(def, lang) : '???'),
            unlocked ? el('span', { class: 'chip chip-cyan' }, ja ? '獲得済み' : 'EARNED') : null,
          ),
          el('div', { class: 'dc-desc' }, unlocked ? achievementDesc(def, lang) : (ja ? '条件未達成。' : 'Condition not yet met.')),
          prog ? el('div', { class: 'ach-prog' },
            el('div', { class: 'ach-prog-bar' }, el('div', { class: 'ach-prog-fill', style: `width:${pct}%` })),
            el('span', { class: 'ach-prog-num' }, `${Math.min(prog[0], prog[1])}/${prog[1]}`),
          ) : null,
        ));
      }
      wrap.appendChild(grid);
    }

    screen.append(header, wrap);
    return screen;
  }

  // =========================================================================
  // ACCOUNT — email link, cloud save, rewards
  // =========================================================================

  private buildAccount(): HTMLElement {
    const a = this.actions;
    const ja = a.settings.data.language === 'ja';
    // kick off session restore in the background, then repaint once known
    if (accountApi.token && !accountApi.account) {
      void accountApi.restore().then(() => {
        if (this.screen === 'account') this.show('account');
      });
    }
    const acc = accountApi.account;
    const screen = el('div', { class: 'screen screen-account' });
    const header = el(
      'div',
      { class: 'panel-head' },
      this.btn(this.uiT('nav.back'), 'btn-ghost btn-sm', () => this.show('title')),
      el('div', { class: 'panel-title' },
        el('h2', {}, ja ? 'アカウント' : 'ACCOUNT'),
        el('span', {}, ja ? 'メール連携・クラウドセーブ・特典' : 'EMAIL LINK · CLOUD SAVE · PERKS'),
      ),
      el('div', { class: 'panel-head-right' },
        el('span', { class: `chip ${acc ? 'chip-cyan' : ''}` }, acc ? (ja ? '連携済み' : 'LINKED') : (ja ? '未連携' : 'GUEST')),
      ),
    );
    const wrap = el('div', { class: 'account-wrap' });

    if (!acc) {
      // ---- guest: login / register ----
      wrap.appendChild(el('div', { class: 'account-card' },
        el('div', { class: 'dash-card-label' }, ja ? 'メールアドレス連携' : 'EMAIL LINK'),
        el('p', { class: 'account-note' },
          ja
            ? 'アカウント連携でもらえる特典：登録時クレジット +2,000、クラウドセーブ（機種変更・再インストールでも進行を引き継ぎ）、フィードバック採用報酬の受け取り。'
            : 'Link your email for perks: +2,000 credits on signup, cloud save (progress survives reinstalls / new devices), and feedback adoption rewards.'),
        el('input', { class: 'ui-input', type: 'email', placeholder: 'pilot@example.com', id: 'acc-email' }),
        el('input', { class: 'ui-input', type: 'password', placeholder: ja ? 'パスワード（6文字以上）' : 'Password (6+ chars)', id: 'acc-pass' }),
        el('input', { class: 'ui-input', type: 'text', placeholder: ja ? 'パイロット名（任意）' : 'Pilot name (optional)', id: 'acc-name' }),
        el('div', { class: 'account-btns' },
          this.btn(ja ? 'ログイン' : 'LOG IN', 'btn-primary', () => {
            const email = (wrap.querySelector('#acc-email') as HTMLInputElement).value.trim();
            const password = (wrap.querySelector('#acc-pass') as HTMLInputElement).value;
            void accountApi.login(email, password)
              .then(async () => {
                a.net.authAccount();
                // Auto-merge: newer of local/cloud save wins. Cloud restore
                // needs a reload to take effect.
                const sync = await accountApi.autoSyncSave().catch(() => 'none' as const);
                if (sync === 'cloud') {
                  toast(this.root, ja ? 'クラウドセーブが新しいため復元しました——再読み込みします' : 'Cloud save was newer — restored, reloading', 'good');
                  setTimeout(() => location.reload(), 800);
                  return;
                }
                toast(this.root, ja ? 'ログインしました' : 'Logged in', 'good');
                this.show('account');
              })
              .catch((e) => toast(this.root, String(e?.message || e), 'warn'));
          }),
          this.btn(ja ? '新規登録' : 'REGISTER', 'btn-secondary', () => {
            const email = (wrap.querySelector('#acc-email') as HTMLInputElement).value.trim();
            const password = (wrap.querySelector('#acc-pass') as HTMLInputElement).value;
            const name = (wrap.querySelector('#acc-name') as HTMLInputElement).value.trim();
            void accountApi.register(email, password, name || a.profile.data.name || 'PILOT')
              .then(async () => {
                a.net.authAccount();
                await accountApi.autoSyncSave().catch(() => 'none' as const);
                toast(this.root, ja ? '登録完了！特典を受け取りました' : 'Registered — perk granted!', 'good');
                this.show('account');
              })
              .catch((e) => toast(this.root, String(e?.message || e), 'warn'));
          }),
        ),
        el('div', { class: 'account-status', id: 'acc-status' },
          accountApi.online ? '' : (ja ? 'サーバーに接続できません（オフライン？）' : 'Server unreachable (offline?)')),
      ));
    } else {
      // ---- linked account ----
      wrap.appendChild(el('div', { class: 'account-card' },
        el('div', { class: 'dash-card-label' }, ja ? '連携中のアカウント' : 'LINKED ACCOUNT'),
        el('div', { class: 'account-id' },
          el('b', {}, acc.name || acc.email),
          el('span', {}, acc.email),
        ),
        el('div', { class: 'account-meta' },
          ja ? `登録日 ${new Date(acc.createdAt).toLocaleDateString()}` : `Member since ${new Date(acc.createdAt).toLocaleDateString()}`,
          acc.saveUpdatedAt ? (ja ? ` · クラウドセーブ ${new Date(acc.saveUpdatedAt).toLocaleString()}` : ` · cloud save ${new Date(acc.saveUpdatedAt).toLocaleString()}`) : '',
        ),
      ));

      // rewards
      const rewards = acc.rewards ?? [];
      wrap.appendChild(el('div', { class: 'account-card' },
        el('div', { class: 'dash-card-label' }, ja ? `特典・報酬（${rewards.filter((r) => !r.claimed).length}件未受取）` : `REWARDS (${rewards.filter((r) => !r.claimed).length} unclaimed)`),
        rewards.length
          ? el('div', { class: 'account-rewards' },
              ...rewards.map((r) => el('div', { class: `account-reward${r.claimed ? ' claimed' : ''}` },
                el('div', { class: 'ar-info' },
                  el('b', {}, `+${r.amount.toLocaleString()} ${ja ? 'クレジット' : 'CREDITS'}`),
                  el('span', {}, r.label),
                ),
                r.claimed
                  ? el('span', { class: 'chip' }, ja ? '受取済み' : 'CLAIMED')
                  : this.btn(ja ? '受け取る' : 'CLAIM', 'btn-secondary btn-xs', () => {
                      void accountApi.claimReward(r.id).then((rw) => {
                        a.profile.data.credits += rw.amount;
                        a.profile.save();
                        a.onProfileChanged?.();
                        toast(this.root, `+${rw.amount.toLocaleString()} ${ja ? 'クレジット獲得！' : 'credits!'}`, 'good');
                        void accountApi.refresh().then(() => { if (this.screen === 'account') this.show('account'); });
                      }).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
                    }),
              )),
            )
          : el('p', { class: 'account-note' }, ja ? 'まだ特典はありません。フィードバックが採用されると報酬が届きます。' : 'No rewards yet — adopted feedback grants credits.'),
      ));

      // cloud save
      wrap.appendChild(el('div', { class: 'account-card' },
        el('div', { class: 'dash-card-label' }, ja ? 'クラウドセーブ' : 'CLOUD SAVE'),
        el('p', { class: 'account-note' },
          ja
            ? '進行データ全体をサーバーに保存します。機種変更・再インストール後に復元できます。'
            : 'Backs up your entire save (profile, loadouts, progression) to the server for new devices / reinstalls.'),
        el('div', { class: 'account-btns' },
          this.btn(ja ? '今すぐクラウドに保存' : 'SAVE TO CLOUD', 'btn-secondary', () => {
            void accountApi.pushSave()
              .then((t) => { toast(this.root, ja ? 'クラウドに保存しました' : 'Saved to cloud', 'good'); void accountApi.refresh().then(() => { if (this.screen === 'account') this.show('account'); }); })
              .catch((e) => toast(this.root, String(e?.message || e), 'warn'));
          }),
          this.btn(ja ? 'クラウドから復元' : 'RESTORE CLOUD', 'btn-ghost', () => {
            void accountApi.pullSave().then((r) => {
              if (!r.data) { toast(this.root, ja ? 'クラウドセーブはまだありません' : 'No cloud save yet', 'warn'); return; }
              if (!window.confirm(ja ? 'ローカルの進行データをクラウドの内容で上書きします。よろしいですか？' : 'Overwrite local progress with the cloud save?')) return;
              AccountApi.restoreSave(r.data);
              toast(this.root, ja ? '復元しました——再読み込みします' : 'Restored — reloading', 'good');
              setTimeout(() => location.reload(), 600);
            }).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
          }),
        ),
      ));

      wrap.appendChild(el('div', { class: 'account-card account-actions' },
        this.btn('FEEDBACK ▸', 'btn-secondary btn-wide', () => this.show('feedback'), ja ? 'ご意見・ご要望を送る' : 'Send feedback'),
        this.btn(ja ? 'ログアウト' : 'LOG OUT', 'btn-ghost btn-wide', () => {
          void accountApi.logout().then(() => this.show('account'));
        }),
      ));
    }

    screen.append(header, wrap);
    return screen;
  }

  // =========================================================================
  // FRIENDS — requests, recent opponents, presence, join-friend rooms
  // =========================================================================

  private clearFriendsTimer(): void {
    if (this.friendsTimer != null) {
      window.clearInterval(this.friendsTimer);
      this.friendsTimer = null;
    }
  }

  private buildFriends(): HTMLElement {
    const a = this.actions;
    const ja = a.settings.data.language === 'ja';
    const acc = accountApi.account;
    const screen = el('div', { class: 'screen screen-friends' });
    const header = el(
      'div',
      { class: 'panel-head' },
      this.btn(this.uiT('nav.back'), 'btn-ghost btn-sm', () => this.show('title')),
      el('div', { class: 'panel-title' },
        el('h2', {}, ja ? 'フレンド' : 'FRIENDS'),
        el('span', {}, ja ? 'オンライン状況・ルーム参加・申請管理' : 'PRESENCE · JOIN ROOMS · REQUESTS'),
      ),
      el('div', { class: 'panel-head-right' },
        el('span', { class: `chip ${acc ? 'chip-cyan' : ''}` }, acc ? (ja ? '連携済み' : 'LINKED') : (ja ? '未連携' : 'GUEST')),
      ),
    );
    const wrap = el('div', { class: 'friends-wrap' });

    if (!acc) {
      wrap.appendChild(el('div', { class: 'account-card' },
        el('div', { class: 'dash-card-label' }, ja ? 'アカウント連携が必要です' : 'ACCOUNT LINK REQUIRED'),
        el('p', { class: 'account-note' },
          ja
            ? 'フレンド機能を使うにはメールアドレス連携が必要です。'
            : 'Link your email account to use the friends system.'),
        this.btn(ja ? 'アカウント連携へ' : 'LINK ACCOUNT', 'btn-primary btn-wide', () => this.show('account')),
      ));
      screen.append(header, wrap);
      return screen;
    }

    const body = el('div', { class: 'friends-body' });
    wrap.appendChild(body);

    const statusChip = (online: boolean, roomCode: string | null, roomState: string | null): HTMLElement => {
      if (!online) return el('span', { class: 'chip' }, ja ? 'オフライン' : 'OFFLINE');
      if (roomCode && roomState === 'playing') return el('span', { class: 'chip chip-warn' }, `${ja ? '試合中' : 'IN MATCH'} · ${roomCode}`);
      if (roomCode) return el('span', { class: 'chip chip-cyan' }, `${ja ? 'ルーム' : 'IN ROOM'} ${roomCode}`);
      return el('span', { class: 'chip chip-good' }, ja ? 'オンライン' : 'ONLINE');
    };

    const relChip = (status: FriendRelStatus): HTMLElement | null => {
      switch (status) {
        case 'friend': return el('span', { class: 'chip chip-good' }, 'FRIEND');
        case 'pending_out': return el('span', { class: 'chip' }, ja ? '申請中' : 'SENT');
        case 'pending_in': return el('span', { class: 'chip chip-cyan' }, ja ? '申請あり' : 'REQUEST');
        default: return null;
      }
    };

    const addBtn = (uid: string, status: FriendRelStatus, onDone: () => void): HTMLElement | null => {
      if (status === 'friend') return relChip(status);
      if (status === 'self') return el('span', { class: 'chip' }, ja ? '自分' : 'YOU');
      if (status === 'pending_out') return relChip(status);
      if (status === 'pending_in') {
        return el('span', { class: 'friend-actions' },
          this.btn(ja ? '承認' : 'ACCEPT', 'btn-secondary btn-xs', () => {
            void accountApi.friendRespond(uid, true).then(onDone).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
          }),
          this.btn(ja ? '拒否' : 'DECLINE', 'btn-ghost btn-xs', () => {
            void accountApi.friendRespond(uid, false).then(onDone).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
          }),
        );
      }
      return this.btn(ja ? '追加' : 'ADD', 'btn-secondary btn-xs', () => {
        void accountApi.friendRequest(uid).then((becameFriends) => {
          toast(this.root, becameFriends ? (ja ? 'フレンドになりました！' : 'Now friends!') : (ja ? 'フレンド申請を送りました' : 'Friend request sent'), becameFriends ? 'good' : 'info');
          onDone();
        }).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
      });
    };

    const personRow = (name: string, chip: HTMLElement, actions: (HTMLElement | null)[]): HTMLElement =>
      el('div', { class: 'friend-row' },
        el('div', { class: 'friend-who' }, el('b', {}, name), chip),
        el('div', { class: 'friend-actions' }, ...actions.filter((n): n is HTMLElement => !!n)),
      );

    const joinRoom = (code: string | null | undefined): void => {
      if (!code) return;
      const net = a.net;
      const go = (): void => {
        net.joinRoom(code, a.onlineName(), a.onlineLoadout());
        this.show('online');
      };
      if (net.connected) go();
      else void net.connect().then(go).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
    };

    const card = (label: string, children: (HTMLElement | null)[]): HTMLElement =>
      el('div', { class: 'account-card' },
        el('div', { class: 'dash-card-label' }, label),
        ...children.filter((n): n is HTMLElement => !!n),
      );

    const render = (data: FriendsData): void => {
      const nodes: (HTMLElement | null)[] = [];

      // ---- incoming requests ----
      if (data.requests.length > 0) {
        nodes.push(card(`${ja ? 'フレンド申請' : 'FRIEND REQUESTS'} (${data.requests.length})`,
          data.requests.map((r: FriendRequest) => personRow(r.name, el('span', { class: 'chip chip-cyan' }, ja ? '申請あり' : 'REQUEST'), [
            this.btn(ja ? '承認' : 'ACCEPT', 'btn-secondary btn-xs', () => {
              void accountApi.friendRespond(r.uid, true).then(() => { toast(this.root, ja ? `${r.name} とフレンドになりました` : `Now friends with ${r.name}`, 'good'); load(); }).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
            }),
            this.btn(ja ? '拒否' : 'DECLINE', 'btn-ghost btn-xs', () => {
              void accountApi.friendRespond(r.uid, false).then(load).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
            }),
          ])),
        ));
      }

      // ---- friends ----
      nodes.push(card(`${ja ? 'フレンド' : 'FRIENDS'} (${data.friends.length})`,
        data.friends.length
          ? data.friends.map((f: FriendEntry) => personRow(f.name, statusChip(f.online, f.roomCode, f.roomState), [
              f.roomCode ? this.btn(
                f.roomState === 'playing' ? (ja ? '試合後に参加' : 'JOIN AFTER MATCH') : (ja ? 'ルームに参加' : 'JOIN ROOM'),
                'btn-primary btn-xs',
                () => joinRoom(f.roomCode),
              ) : null,
              this.btn(ja ? '解除' : 'REMOVE', 'btn-ghost btn-xs', () => {
                if (!window.confirm(ja ? `${f.name} をフレンドから外しますか？` : `Remove ${f.name} from friends?`)) return;
                void accountApi.friendRemove(f.uid).then(load).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
              }),
            ]))
          : [el('p', { class: 'account-note' }, ja ? 'まだフレンドがいません。下の「最近の対戦相手」や検索から追加しましょう。' : 'No friends yet — add recent opponents or search below.')],
      ));

      // ---- recent opponents ----
      nodes.push(card(ja ? '最近の対戦相手' : 'RECENT OPPONENTS',
        data.recent.length
          ? data.recent.map((r: RecentOpponent) => personRow(r.name, relChip(r.status) ?? el('span', { class: 'chip' }, ja ? '対戦済み' : 'MET'), [
              addBtn(r.uid, r.status, load),
            ]))
          : [el('p', { class: 'account-note' }, ja ? 'オンライン対戦をすると、ここに対戦相手が表示されます。' : 'Online opponents will appear here after battles.')],
      ));

      // ---- search ----
      const searchInput = el('input', { class: 'ui-input', type: 'text', placeholder: ja ? 'パイロット名で検索…' : 'Search pilot name…', id: 'fr-search' }) as HTMLInputElement;
      const searchOut = el('div', { class: 'friends-search-out' });
      const doSearch = (): void => {
        const q = searchInput.value.trim();
        if (q.length < 2) { searchOut.replaceChildren(el('p', { class: 'account-note' }, ja ? '2文字以上で検索' : 'Type 2+ characters')); return; }
        void accountApi.friendSearch(q).then((results: FriendSearchResult[]) => {
          searchOut.replaceChildren(
            results.length
              ? el('div', {}, ...results.map((r) => personRow(r.name, statusChip(r.online, r.roomCode, r.roomState), [addBtn(r.uid, r.status, load)])))
              : el('p', { class: 'account-note' }, ja ? '見つかりませんでした' : 'No pilots found'),
          );
        }).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
      };
      nodes.push(card(ja ? 'パイロット検索' : 'PILOT SEARCH', [
        el('div', { class: 'friend-search-row' },
          searchInput,
          this.btn(ja ? '検索' : 'SEARCH', 'btn-secondary btn-sm', doSearch),
        ),
        searchOut,
      ]));

      // ---- outgoing pending ----
      if (data.outgoing.length > 0) {
        nodes.push(card(ja ? '送信済みの申請' : 'PENDING SENT',
          data.outgoing.map((r: FriendRequest) => personRow(r.name, el('span', { class: 'chip' }, ja ? '申請中' : 'SENT'), [
            this.btn(ja ? '取消' : 'CANCEL', 'btn-ghost btn-xs', () => {
              void accountApi.friendRemove(r.uid).then(load).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
            }),
          ])),
        ));
      }

      body.replaceChildren(...nodes.filter((n): n is HTMLElement => !!n));
    };

    const load = (): void => {
      body.replaceChildren(el('p', { class: 'account-note' }, ja ? '読み込み中…' : 'Loading…'));
      void accountApi.friends()
        .then(render)
        .catch((e) => {
          body.replaceChildren(el('p', { class: 'account-note' }, `${ja ? '取得失敗' : 'Failed to load'}: ${String(e?.message || e)}`));
        });
    };
    load();
    // Presence changes while the screen is open — refresh periodically.
    this.friendsTimer = window.setInterval(() => {
      if (this.screen === 'friends' && document.visibilityState !== 'hidden') load();
    }, 20000);

    screen.append(header, wrap);
    return screen;
  }

  // =========================================================================
  // FEEDBACK — suggestions & bug reports; adopted ideas grant rewards
  // =========================================================================

  private buildFeedback(): HTMLElement {
    const a = this.actions;
    const ja = a.settings.data.language === 'ja';
    const screen = el('div', { class: 'screen screen-feedback' });
    const header = el(
      'div',
      { class: 'panel-head' },
      this.btn(this.uiT('nav.back'), 'btn-ghost btn-sm', () => this.show(accountApi.account ? 'account' : 'title')),
      el('div', { class: 'panel-title' },
        el('h2', {}, ja ? 'フィードバック' : 'FEEDBACK'),
        el('span', {}, ja ? 'ご意見・不具合報告——採用で報酬' : 'SUGGESTIONS & BUGS — REWARDS FOR ADOPTED IDEAS'),
      ),
      el('div', { class: 'panel-head-right' },
        accountApi.account ? el('span', { class: 'chip chip-cyan' }, accountApi.account.email) : null,
      ),
    );
    const wrap = el('div', { class: 'account-wrap' });

    wrap.appendChild(el('div', { class: 'account-card' },
      el('div', { class: 'dash-card-label' }, ja ? 'メッセージを送る' : 'SEND A MESSAGE'),
      el('p', { class: 'account-note' },
        ja
          ? '採用されたアイデアにはクレジット報酬が届きます（アカウント連携が必要）。不具合報告も歓迎です。'
          : 'Adopted ideas earn credit rewards (account link required). Bug reports welcome too.'),
      el('select', { class: 'ui-input', id: 'fb-cat' },
        el('option', { value: 'IDEA' }, ja ? 'アイデア・要望' : 'IDEA / SUGGESTION'),
        el('option', { value: 'BUG' }, ja ? '不具合報告' : 'BUG REPORT'),
        el('option', { value: 'OTHER' }, ja ? 'その他' : 'OTHER'),
      ),
      el('textarea', {
        class: 'ui-input fb-text', id: 'fb-text', rows: '5', maxlength: '2000',
        placeholder: ja ? '詳しく教えてください（再現手順・期待する動作など）' : 'Tell us more (steps to reproduce, expected behavior...)',
      }),
      el('div', { class: 'account-btns' },
        this.btn(ja ? '送信する' : 'SUBMIT', 'btn-primary', () => {
          const text = (wrap.querySelector('#fb-text') as HTMLTextAreaElement).value.trim();
          const category = (wrap.querySelector('#fb-cat') as HTMLSelectElement).value;
          if (text.length < 5) { toast(this.root, ja ? 'もう少し詳しく入力してください' : 'Please write a bit more', 'warn'); return; }
          void accountApi.sendFeedback(text, category, a.profile.data.name || 'PILOT')
            .then(() => {
              toast(this.root, ja ? '送信しました——ありがとうございます！' : 'Sent — thank you!', 'good');
              (wrap.querySelector('#fb-text') as HTMLTextAreaElement).value = '';
              if (accountApi.account) void accountApi.myFeedback().then((list) => { if (this.screen === 'feedback') this.show('feedback'); });
            })
            .catch((e) => toast(this.root, String(e?.message || e), 'warn'));
        }),
        !accountApi.account
          ? this.btn(ja ? 'アカウント連携で報酬対象に' : 'LINK ACCOUNT FOR REWARDS', 'btn-ghost', () => this.show('account'))
          : null,
      ),
    ));

    if (accountApi.account) {
      const listBox = el('div', { class: 'account-card', id: 'fb-list' },
        el('div', { class: 'dash-card-label' }, ja ? 'あなたのフィードバック' : 'YOUR FEEDBACK'),
        el('p', { class: 'account-note' }, ja ? '読み込み中…' : 'Loading…'),
      );
      wrap.appendChild(listBox);
      void accountApi.myFeedback().then((list) => {
        if (this.screen !== 'feedback') return;
        clear(listBox);
        listBox.appendChild(el('div', { class: 'dash-card-label' }, ja ? 'あなたのフィードバック' : 'YOUR FEEDBACK'));
        if (!list.length) {
          listBox.appendChild(el('p', { class: 'account-note' }, ja ? 'まだ送信はありません。' : 'Nothing submitted yet.'));
          return;
        }
        for (const f of list as FeedbackItem[]) {
          const adopted = f.status === 'adopted';
          listBox.appendChild(el('div', { class: `fb-item${adopted ? ' adopted' : ''}` },
            el('div', { class: 'fb-item-head' },
              el('span', { class: `chip ${adopted ? 'chip-cyan' : ''}` }, f.category),
              el('span', { class: 'fb-date' }, new Date(f.createdAt).toLocaleDateString()),
              adopted ? el('span', { class: 'chip chip-cyan' }, ja ? '採用！報酬あり' : 'ADOPTED — REWARD!') : el('span', { class: 'chip' }, ja ? '検討中' : 'UNDER REVIEW'),
            ),
            el('div', { class: 'fb-item-text' }, f.text),
            adopted ? el('div', { class: 'account-note' }, ja ? '報酬はアカウント画面の「特典・報酬」から受け取れます。' : 'Claim your reward under ACCOUNT → REWARDS.') : null,
          ));
        }
      });
    }

    // ---- developer console: the dev enters ADMIN_TOKEN once, then reviews
    // every submission and marks adopted ideas (which grants the reward).
    const devCard = el('div', { class: 'account-card dev-console' },
      el('div', { class: 'dash-card-label' }, 'DEV CONSOLE'),
      el('p', { class: 'account-note' }, '開発者用：管理トークン（ADMIN_TOKEN）を入力すると全フィードバックを確認・採用できます。'),
      el('div', { class: 'account-btns' },
        el('input', { class: 'ui-input', type: 'password', placeholder: 'ADMIN_TOKEN', id: 'dev-token', value: accountApi.getAdminToken() ?? '' }),
        this.btn(ja ? '一覧を読み込む' : 'LOAD ALL', 'btn-secondary', () => {
          const t = (devCard.querySelector('#dev-token') as HTMLInputElement).value;
          accountApi.setAdminToken(t);
          void accountApi.adminFeedback()
            .then((r) => {
              const box = devCard.querySelector('#dev-list');
              if (!box) return;
              clear(box);
              if (!r.feedback.length) { box.appendChild(el('p', { class: 'account-note' }, 'no feedback yet')); return; }
              for (const f of r.feedback) {
                const adopted = f.status === 'adopted';
                box.appendChild(el('div', { class: `fb-item${adopted ? ' adopted' : ''}` },
                  el('div', { class: 'fb-item-head' },
                    el('span', { class: `chip ${adopted ? 'chip-cyan' : ''}` }, f.category),
                    el('span', { class: 'fb-who' }, `${f.name}${f.email ? ' <' + f.email + '>' : ''}`),
                    el('span', { class: 'fb-date' }, new Date(f.createdAt).toLocaleString()),
                    adopted ? el('span', { class: 'chip chip-cyan' }, 'ADOPTED') : null,
                    !adopted ? this.btn(ja ? '採用' : 'ADOPT', 'btn-primary btn-xs', () => {
                      void accountApi.adminAdopt(f.id).then(() => {
                        toast(this.root, ja ? '採用しました——報酬を付与' : 'Adopted — reward granted', 'good');
                        (devCard.querySelector('#dev-load') as HTMLButtonElement)?.click();
                      }).catch((e) => toast(this.root, String(e?.message || e), 'warn'));
                    }) : null,
                  ),
                  el('div', { class: 'fb-item-text' }, f.text),
                ));
              }
            })
            .catch((e) => toast(this.root, String(e?.message || e), 'warn'));
        }),
      ),
      el('div', { class: 'account-card-nested', id: 'dev-list' }),
    );
    // give the load button an id for reload-after-adopt
    const loadBtn = devCard.querySelector('.btn') as HTMLButtonElement | null;
    if (loadBtn) loadBtn.id = 'dev-load';
    wrap.appendChild(devCard);

    screen.append(header, wrap);
    return screen;
  }

  private buildResults(): HTMLElement {
    const r = this.lastResult;
    const screen = el('div', { class: 'screen screen-results' });
    if (!r) return screen;
    const win = r.win && !r.draw;
    const draw = r.draw;
    const headline = draw ? 'DRAW' : win ? 'VICTORY' : 'DEFEAT';
    const sub = draw ? '引き分け' : win ? '勝利 — 磁場を制した' : '敗北 — 次は奪い返せ';
    const cls = draw ? 'draw' : win ? 'win' : 'lose';
    const p = this.actions.profile.data;
    const xp = this.actions.profile.xpProgress();
    const modeDef = MODES[r.mode];
    const mapDef = MAPS[r.map];
    const isFFA = r.mode === 'free';
    const isEndless = r.mode === 'training' || r.mode === 'sandbox';
    const leveled = r.levelAfter > r.levelBefore;

    const scoreLine = isEndless
      ? el('div', { class: 'res-score' }, el('span', { class: 'rs-label' }, 'SESSION SCORE'), el('span', { class: 'rs-big' }, String(r.score[0])))
      : isFFA
        ? el('div', { class: 'res-score' },
            el('span', { class: 'rs-side cyan' }, 'YOU'), el('span', { class: 'rs-num' }, String(r.score[0])),
            el('span', { class: 'rs-dash' }, ':'),
            el('span', { class: 'rs-num' }, String(r.score[1])), el('span', { class: 'rs-side amber' }, 'RIVAL BEST'))
        : el('div', { class: 'res-score' },
            el('span', { class: 'rs-side cyan' }, 'CYAN'), el('span', { class: 'rs-num' }, String(r.score[0])),
            el('span', { class: 'rs-dash' }, ':'),
            el('span', { class: 'rs-num' }, String(r.score[1])), el('span', { class: 'rs-side amber' }, 'AMBER'));

    const stats: [string, string][] = [
      ['KILLS', String(r.kills)],
      ['DEATHS', String(r.deaths)],
      ['ASSISTS', String(r.assists)],
      ['OBJECTIVE', String(r.objective)],
      ['MAGNET OPS', String(r.magnetOps)],
      ['DURATION', fmtTime(r.duration)],
    ];
    const statGrid = el('div', { class: 'res-stats' });
    for (const [k, v] of stats) statGrid.appendChild(el('div', { class: 'res-stat' }, el('span', { class: 'rs-k' }, k), el('span', { class: 'rs-v' }, v)));

    const reward = el('div', { class: 'res-reward' },
      el('div', { class: 'rr-row' }, el('span', {}, 'XP EARNED'), el('b', {}, `+${r.xpGained}`)),
      el('div', { class: 'rr-row' }, el('span', {}, 'CREDITS'), el('b', {}, `+${r.creditsGained}`)),
      el('div', { class: 'rr-row' }, el('span', {}, 'LEVEL'), el('b', {}, leveled ? `${r.levelBefore} → ${r.levelAfter}` : String(r.levelAfter))),
      el('div', { class: 'xp-bar big' }, el('div', { class: 'xp-bar-fill', style: `width:${Math.round(xp.ratio * 100)}%` })),
      el('div', { class: 'rr-xp' }, `${xp.current} / ${xp.needed} XP  ·  ${p.name || 'OPERATOR'}`),
      r.unlocked.length
        ? el('div', { class: 'res-unlocks' },
            el('div', { class: 'ru-title' }, 'NEW UNLOCKS'),
            ...r.unlocked.map((u) => el('span', { class: 'ru-item' }, u)),
          )
        : null,
    );

    // scoreboard
    const groups: [string, typeof r.scoreboard][] = [];
    if (isFFA || isEndless) {
      groups.push([isEndless ? 'SESSION' : 'FREE FOR ALL', r.scoreboard]);
    } else {
      for (const team of [0, 1] as const) {
        groups.push([team === 0 ? 'CYAN CIRCUIT' : 'AMBER VECTOR', r.scoreboard.filter((e) => e.team === team)]);
      }
    }
    const board = el('div', { class: 'res-board' });
    for (const [name, rows] of groups) {
      const tbl = el('div', { class: 'res-table' });
      tbl.appendChild(
        el('div', { class: 'res-tr head' },
          el('span', { class: 'rt-name' }, name),
          el('span', {}, 'K'), el('span', {}, 'D'), el('span', {}, 'A'), el('span', {}, 'SCORE'),
        ),
      );
      for (const e of rows) {
        tbl.appendChild(
          el('div', { class: `res-tr${e.isSelf ? ' self' : ''}` },
            el('span', { class: 'rt-name' }, e.name, e.isSelf ? el('i', { class: 'rt-you' }, 'YOU') : null),
            el('span', {}, String(e.kills)), el('span', {}, String(e.deaths)), el('span', {}, String(e.assists)), el('span', {}, String(e.score)),
          ),
        );
      }
      board.appendChild(tbl);
    }

    const online = this.actions.isOnlineMatch;
    const actions = el('div', { class: 'res-actions' },
      online
        ? this.btn(this.uiT('nav.backToRoom'), 'btn-primary', () => this.actions.onOnlineRematch(), 'ルームに戻ってリマッチ')
        : this.btn(this.uiT('nav.rematch'), 'btn-primary', () => this.actions.onRestart(), '同じ設定でもう一度'),
      this.btn(online ? this.uiT('nav.leaveToTitle') : this.uiT('nav.changeLoadout'), 'btn-secondary', () => this.actions.onToTitle(), 'ロビーへ戻る'),
    );

    screen.append(
      el('div', { class: `results-card ${cls}` },
        el('div', { class: 'res-head' },
          el('div', { class: 'res-headline' }, headline),
          el('div', { class: 'res-sub' }, sub),
          el('div', { class: 'res-meta' },
            `${modeDef.name}  ·  ${mapDef.name}  ·  MVP ${r.mvp}`,
            r.challenge !== undefined
              ? `  ·  ${r.mode === 'survival' ? `WAVE ${r.challenge}/8` : r.mode === 'rush' ? `${r.challenge}/7 BOSSES` : `TIME ${fmtTime(r.challenge)}`}`
              : '',
          ),
          r.story
            ? el('div', { class: `story-result-banner ${r.story.clear ? 'clear' : 'fail'}` },
                el('div', { class: 'srb-rank' }, r.story.clear ? r.story.rank : '—'),
                el('div', { class: 'srb-info' },
                  el('div', {}, `${r.story.clear ? (this.actions.settings.data.language === 'ja' ? 'ステージクリア' : 'STAGE CLEAR') : (this.actions.settings.data.language === 'ja' ? 'ステージ失敗' : 'STAGE FAILED')} — ${STORY_STAGE_MAP[r.story.stage] ? stageName(STORY_STAGE_MAP[r.story.stage], this.actions.settings.data.language) : r.story.stage}`),
                  el('div', { class: 'srb-sub' }, `${this.actions.settings.data.language === 'ja' ? 'タイム' : 'TIME'} ${fmtTime(r.story.time)} · ${this.actions.settings.data.language === 'ja' ? '収集物' : 'COLLECTIBLES'} ${r.story.collectibles}${r.story.pickups.emblem ? (this.actions.settings.data.language === 'ja' ? ' · エンブレム' : ' · EMBLEM') : ''}`),
                  r.story.clear && r.story.stage === mainStages()[mainStages().length - 1]?.id && storyProgress.data.ending !== 'none'
                    ? el('div', { class: 'srb-ending' }, endingTitle(storyProgress.data.ending, this.actions.settings.data.language))
                    : null,
                ),
              )
            : null,
          achievementStore.lastFresh.length
            ? el('div', { class: 'res-trophies' },
                el('span', { class: 'rt-label' }, this.actions.settings.data.language === 'ja' ? 'トロフィー' : 'TROPHIES'),
                ...achievementStore.lastFresh.map((a) => el('span', { class: 'ru-item trophy' }, `${a.icon} ${a.name}`)),
              )
            : null,
          scoreLine,
        ),
        el('div', { class: 'res-body' },
          el('div', { class: 'res-col' }, el('div', { class: 'section-label' }, 'PERFORMANCE'), statGrid, reward),
          el('div', { class: 'res-col' }, el('div', { class: 'section-label' }, 'SCOREBOARD'), board),
        ),
        actions,
      ),
    );
    return screen;
  }
}

// mode-select keeps a reference to ctx only for future extension
