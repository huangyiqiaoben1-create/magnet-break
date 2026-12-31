// ---------------------------------------------------------------------------
// MAGNET BREAK — Online Lobby & Room Browser UI (persistent, patch-in-place)
//
// The lobby is a long-lived view: network events (room updates, chat, room
// list, ping/status) patch only the affected DOM instead of rebuilding the
// screen. That keeps the chat log, scroll position and the message draft
// intact while the lobby refreshes in the background.
// ---------------------------------------------------------------------------

import type { Difficulty, MapId } from '../../shared/types';
import {
  ONLINE_COOP_MODES,
  ONLINE_MODE_ORDER,
  sanitizeRoomCode,
  type NetVoteMsg,
  type NetVoteOption,
  type OnlineChatMsg,
  type OnlineConfig,
  type OnlineModeId,
  type OnlinePublicRoom,
  type OnlineRoomView,
} from '../../shared/net';
import type { CustomStageDefinition } from '../../shared/stage';
import { ABILITIES, MAP_ORDER, MAPS, MODES, WEAPONS } from '../../shared/gameData';
import { DIFFICULTY_INFO } from '../../shared/constants';
import { StageStore } from '../stage/StageStore';
import { MODE_ART } from './menuArt';
import type { PanelCtx } from './UIManager';
import { el, fmtTime } from './dom';

export interface OnlineLobbyState {
  joinCodeDraft: string;
  serverUrlDraft: string;
  busy: boolean;
  error: string;
  createPublic: boolean;
  createFillBots: boolean;
  /** BATTLE ROYALE entry: pre-select this mode for the next created room. */
  presetMode?: OnlineModeId;
  /** CITYCORE entry: pre-select this map for the next created room. */
  presetMap?: MapId;
  /** BATTLE ROYALE auto-matchmaking already fired (quickJoin → join or host a BR room). */
  brAutoJoin?: boolean;
}

const CHAT_DRAFT_PREFIX = 'mb_chat_draft_';
const CHAT_SCROLL_PREFIX = 'mb_chat_scroll_';

const sessionGet = (key: string): string | null => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};
const sessionSet = (key: string, value: string | null): void => {
  try {
    if (value == null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    /* sessionStorage unavailable: memory copy still works */
  }
};

interface EntryRefs {
  serverInput: HTMLInputElement;
  connectBtn: HTMLButtonElement;
  refreshBtn: HTMLButtonElement;
  serverError: HTMLDivElement;
  serverHint: HTMLDivElement;
  codeInput: HTMLInputElement;
  joinBtn: HTMLButtonElement;
  quickBtn: HTMLButtonElement;
  createPublicBtn: HTMLButtonElement;
  createFillBotsBtn: HTMLButtonElement;
  createBtn: HTMLButtonElement;
  roomList: HTMLDivElement;
  browserLabel: HTMLDivElement;
  roomListSig: string;
}

interface MemberRow {
  root: HTMLDivElement;
  team: HTMLDivElement;
  nameText: HTMLSpanElement;
  hostBadge: HTMLSpanElement;
  youBadge: HTMLSpanElement;
  loadout: HTMLDivElement;
  ping: HTMLDivElement;
  state: HTMLDivElement;
}

interface RoomRefs {
  code: string;
  codeBig: HTMLDivElement;
  membersLabel: HTMLDivElement;
  botsChip: HTMLSpanElement;
  roomError: HTMLDivElement;
  memberList: HTMLDivElement;
  memberRows: Map<string, MemberRow>;
  chatLog: HTMLDivElement;
  chatNewBtn: HTMLButtonElement;
  chatInput: HTMLInputElement;
  chatSendBtn: HTMLButtonElement;
  chatRows: Map<string, HTMLDivElement>;
  chatIds: string[];
  unread: number;
  modeBtns: Map<string, HTMLButtonElement>;
  mapBtns: Map<string, HTMLButtonElement>;
  diffBtns: Map<string, HTMLButtonElement>;
  publicBtn: HTMLButtonElement;
  fillBotsBtn: HTMLButtonElement;
  practiceBtn: HTMLButtonElement;
  practiceGuessHint: HTMLDivElement;
  /** BATTLE ROYALE: host-only max-players slider + auto-start countdown label. */
  sizeRow: HTMLElement;
  sizeInput: HTMLInputElement;
  sizeLabel: HTMLSpanElement;
  /** BATTLE ROYALE: host-only CPU count slider + team-battle toggle. */
  cpuRow: HTMLElement;
  cpuInput: HTMLInputElement;
  cpuLabel: HTMLSpanElement;
  brTeamsBtn: HTMLButtonElement;
  autoStart: HTMLDivElement;
  brTimer: number | null;
  loadoutPrimary: HTMLSpanElement;
  loadoutSecondary: HTMLSpanElement;
  loadoutAbility: HTMLSpanElement;
  actionBtn: HTMLButtonElement;
  actionHint: HTMLDivElement;
  /** Lobby tabs: room / chat / setup panes + their tab buttons. */
  tabPanes: Record<'room' | 'chat' | 'setup', HTMLElement>;
  tabBtns: Record<'room' | 'chat' | 'setup', HTMLButtonElement>;
  /** True while the CHAT tab is visible — scroll/unread logic only runs then. */
  chatActive: boolean;
  /** STAGE CREATOR: custom-stage cards inside the arena grid, keyed by stage id. */
  customStageBtns: Map<string, HTMLButtonElement>;
  /** PLAYERS VOTE toggle (host) + host pick wizard (vote OFF) + read-only summary. */
  voteBtn: HTMLButtonElement;
  pickWrap: HTMLElement;
  pickTabs: Record<'mode' | 'arena', HTMLButtonElement>;
  pickBody: HTMLElement;
  pickSummary: HTMLDivElement;
  voteHint: HTMLDivElement;
}

export class OnlineLobbyView {
  root: HTMLElement;
  private ctx: PanelCtx;
  private state: OnlineLobbyState;
  private refreshCb: () => void;
  private body: HTMLElement;
  private view: 'none' | 'entry' | 'room' = 'none';
  private roomCode = '';
  private chatDraftMemory: Record<string, string> = {};
  private chatScrollMemory: Record<string, number> = {};
  /** One auto-connect attempt per entry-view mount (skipped while reconnecting). */
  private autoConnectTried = false;

  private backBtn: HTMLButtonElement;
  private titleH2: HTMLHeadingElement;
  private titleSub: HTMLSpanElement;
  private connChip: HTMLSpanElement;
  private nameChip: HTMLSpanElement;
  private entry: EntryRefs | null = null;
  private room: RoomRefs | null = null;
  private roomTab: 'room' | 'chat' | 'setup' = 'room';
  /** Last non-city arena map, restored when leaving CITYCORE mode in a room. */
  private lastArenaMap: MapId = 'skyline';
  /** Vote OFF: host pick wizard step (MODE → ARENA, in that order). */
  private pickStep: 'mode' | 'arena' = 'mode';
  /** Host-side vote session (null for guests / when idle). */
  private vote: {
    phase: 'mode' | 'stage' | 'result' | 'stageResult';
    votes: Map<string, string>;
    lastMsg: NetVoteMsg;
    winMode: OnlineModeId | null;
    winStageKey: string | null;
    stageOptions: { key: string; label: string; sub?: string; art?: string; tag?: string }[] | null;
    timer: number | null;
  } | null = null;
  /** Rendered vote overlay state (shared by host & guests). */
  private voteUI: {
    overlay: HTMLElement;
    body: HTMLElement;
    msg: NetVoteMsg | null;
    phase: string;
    endsAt: number;
    tick: number | null;
    myPick: string | null;
  } | null = null;

  constructor(ctx: PanelCtx, state: OnlineLobbyState) {
    this.ctx = ctx;
    this.state = state;
    // Kept for signature compatibility with older call sites; updates are dispatched via UIManager.refreshOnline().
    this.refreshCb = () => ctx.actions.net.listRooms();
    this.root = el('div', { class: 'screen screen-online' });

    this.backBtn = el(
      'button',
      {
        class: 'btn ui-interactive btn-ghost btn-sm',
        type: 'button',
        onclick: () => {
          const a = this.ctx.actions;
          a.audio.uiBack();
          const room = a.net.room;
          if (room) {
            this.clearRoomSession(room.code);
            a.net.leaveRoom();
            this.refreshCb();
          } else {
            this.ctx.go('title');
          }
        },
      },
      '← BACK',
    ) as HTMLButtonElement;
    this.titleH2 = el('h2', {}, 'ONLINE ARENA') as HTMLHeadingElement;
    this.titleSub = el('span', {}, 'ルーム作成 / 参加 / クイックマッチ') as HTMLSpanElement;
    this.connChip = el('span', { class: 'chip' }, 'DISCONNECTED') as HTMLSpanElement;
    this.nameChip = el('span', { class: 'chip' }, 'OPERATOR · LV 1') as HTMLSpanElement;

    const header = el(
      'div',
      { class: 'panel-head' },
      this.backBtn,
      el('div', { class: 'panel-title' }, this.titleH2, this.titleSub),
      el('div', { class: 'panel-head-right' }, this.connChip, this.nameChip),
    );
    this.body = el('div', { class: 'ol-body' });
    this.root.append(header, this.body);
  }

  dispose(): void {
    if (this.room?.brTimer != null) window.clearTimeout(this.room.brTimer);
    if (this.room) this.saveChatScroll(this.room);
    this.clearVoteSession();
    this.clearVoteUI();
    this.entry = null;
    this.room = null;
    this.view = 'none';
    this.root.remove();
  }

  /** Host: drop timers/state for an in-flight vote (room left or view rebuilt). */
  private clearVoteSession(): void {
    if (this.vote?.timer != null) window.clearTimeout(this.vote.timer);
    this.vote = null;
  }

  /** Remove the vote overlay + its countdown ticker (any client). */
  private clearVoteUI(): void {
    if (this.voteUI?.tick != null) window.clearInterval(this.voteUI.tick);
    this.voteUI?.overlay.remove();
    this.voteUI = null;
  }

  private clearRoomSession(code: string): void {
    sessionSet(CHAT_DRAFT_PREFIX + code, null);
    sessionSet(CHAT_SCROLL_PREFIX + code, null);
    delete this.chatDraftMemory[code];
    delete this.chatScrollMemory[code];
  }

  private draftFor(code: string): string {
    if (code in this.chatDraftMemory) return this.chatDraftMemory[code];
    const v = sessionGet(CHAT_DRAFT_PREFIX + code) ?? '';
    this.chatDraftMemory[code] = v;
    return v;
  }

  private saveDraft(code: string, value: string): void {
    this.chatDraftMemory[code] = value;
    sessionSet(CHAT_DRAFT_PREFIX + code, value || null);
  }

  private scrollFor(code: string): number | null {
    if (code in this.chatScrollMemory) return this.chatScrollMemory[code];
    const raw = sessionGet(CHAT_SCROLL_PREFIX + code);
    if (raw == null) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  private saveChatScroll(refs: RoomRefs): void {
    const top = refs.chatLog.scrollTop;
    this.chatScrollMemory[refs.code] = top;
    sessionSet(CHAT_SCROLL_PREFIX + refs.code, String(Math.round(top)));
  }

  /** Patch the whole view in place from current NetClient state. */
  update(): void {
    const net = this.ctx.actions.net;
    const room = net.room;
    const want: 'entry' | 'room' = room ? 'room' : 'entry';
    if (want !== this.view || (room && room.code !== this.roomCode)) {
      this.switchTo(want, room);
    }
    this.updateHeader(room);
    // BATTLE ROYALE one-click matchmaking: the mode button drops straight into
    // quickJoin — the server joins an open public BR lobby (or a live match
    // with seats left) or auto-creates a 99-player room; the 60 s lobby timer
    // then starts the battle for everyone.
    if (room) {
      this.state.presetMode = undefined;
      this.state.presetMap = undefined;
    }
    if (
      !room &&
      this.state.presetMode === 'battleroyale' &&
      !this.state.brAutoJoin &&
      net.connected &&
      !this.state.busy
    ) {
      this.state.brAutoJoin = true;
      const a = this.ctx.actions;
      net.quickJoin(a.onlineName(), a.onlineLoadout(), 'battleroyale');
    }
    // AUTO-CONNECT: opening the lobby with a saved server URL kicks off one
    // connect attempt so players land in a live room browser, not a dead form.
    // Deferred a tick so invite-URL flows (which connect() right after show())
    // win the race; runs silently in the background — never touches `busy`,
    // so it can't wedge the lobby buttons if a second connect() supersedes it.
    if (
      !room &&
      want === 'entry' &&
      net.state === 'disconnected' &&
      !net.reconnecting &&
      !this.state.busy &&
      !this.autoConnectTried
    ) {
      this.autoConnectTried = true;
      const target = (this.state.serverUrlDraft || net.url).trim();
      window.setTimeout(() => {
        if (net.state === 'disconnected' && !net.reconnecting) {
          void net.connect(target || undefined).catch(() => { /* chip shows OFFLINE/ERROR */ });
        }
      }, 0);
    }
    if (room) this.updateRoom(room);
    else this.updateEntry();
  }

  private updateHeader(room: OnlineRoomView | null): void {
    const a = this.ctx.actions;
    const net = a.net;
    this.backBtn.textContent = room ? '← LEAVE ROOM' : '← BACK';
    this.titleH2.textContent = room ? `ROOM ${room.code}` : 'ONLINE ARENA';
    this.titleSub.textContent = room
      ? 'オンラインロビー — チーム・ルール・チャット'
      : 'ルーム作成 / 参加 / クイックマッチ';
    const connLabel =
      net.state === 'connected'
        ? `CONNECTED · ${net.pingMs > 0 ? `${net.pingMs}ms` : 'PING…'}`
        : net.state === 'connecting'
          ? 'CONNECTING…'
          : net.state === 'error'
            ? 'OFFLINE / ERROR'
            : 'DISCONNECTED';
    this.connChip.textContent = connLabel;
    this.connChip.className =
      net.state === 'connected' ? 'chip chip-good' : net.state === 'connecting' ? 'chip chip-cyan' : 'chip chip-warn';
    this.nameChip.textContent = `${a.profile.data.name || 'OPERATOR'} · LV ${a.profile.data.level}`;
  }

  private switchTo(view: 'entry' | 'room', room: OnlineRoomView | null): void {
    if (this.room) this.saveChatScroll(this.room);
    this.clearVoteSession();
    this.clearVoteUI();
    this.pickStep = 'mode';
    this.entry = null;
    this.room = null;
    this.view = view;
    this.roomCode = room?.code ?? '';
    if (view === 'entry') this.autoConnectTried = false;
    this.body.replaceChildren();
    if (view === 'room' && room) this.buildRoom(room);
    else this.buildEntry();
  }

  // =========================================================================
  // ENTRY VIEW (server connection, create/join, public rooms)
  // =========================================================================

  private async ensureConnected(): Promise<boolean> {
    const a = this.ctx.actions;
    const net = a.net;
    const target = (this.state.serverUrlDraft || net.url).trim();
    if (net.connected && target === net.url) return true;
    this.state.busy = true;
    this.state.error = '';
    this.update();
    try {
      await net.connect(target);
      this.state.busy = false;
      this.update();
      return true;
    } catch (err) {
      this.state.busy = false;
      this.state.error = err instanceof Error ? err.message : '接続できませんでした';
      this.update();
      return false;
    }
  }

  private buildEntry(): void {
    const a = this.ctx.actions;
    const net = a.net;
    const wrap = el('div', { class: 'online-entry' });

    const serverInput = el('input', {
      class: 'ol-input ui-interactive',
      type: 'text',
      value: this.state.serverUrlDraft || net.url,
      placeholder: 'ws://localhost:8787/ws',
      spellcheck: 'false',
      'aria-label': 'Server URL',
      oninput: (e: Event) => {
        this.state.serverUrlDraft = (e.target as HTMLInputElement).value;
      },
    }) as HTMLInputElement;

    const connectBtn = el(
      'button',
      {
        class: 'btn ui-interactive btn-secondary btn-sm',
        type: 'button',
        onclick: async () => {
          a.audio.uiClick();
          const ok = await this.ensureConnected();
          if (ok) this.ctx.toast('サーバーに接続しました', 'good');
        },
      },
      'CONNECT',
    ) as HTMLButtonElement;

    const refreshBtn = el(
      'button',
      {
        class: 'btn ui-interactive btn-ghost btn-sm',
        type: 'button',
        onclick: () => {
          a.audio.uiClick();
          net.listRooms();
        },
      },
      'REFRESH',
    ) as HTMLButtonElement;

    const serverError = el('div', { class: 'ol-error' }) as HTMLDivElement;
    serverError.hidden = true;
    const serverHint = el(
      'div',
      { class: 'ol-hint' },
      'ローカル/LAN で遊ぶときはサーバーを起動: npm run build && npm run online（既定 ws://<host>:8787/ws）',
    ) as HTMLDivElement;

    const serverCard = el(
      'div',
      { class: 'ol-card ol-server-card' },
      el('div', { class: 'section-label' }, '01 — SERVER CONNECTION'),
      el('div', { class: 'ol-row' }, serverInput, connectBtn, refreshBtn),
      serverError,
      serverHint,
    );

    // ---- Create
    const createPublicBtn = el(
      'button',
      {
        class: 'chip ui-interactive',
        type: 'button',
        onclick: () => {
          this.state.createPublic = !this.state.createPublic;
          this.update();
        },
      },
      'PUBLIC',
    ) as HTMLButtonElement;
    const createFillBotsBtn = el(
      'button',
      {
        class: 'chip ui-interactive',
        type: 'button',
        onclick: () => {
          this.state.createFillBots = !this.state.createFillBots;
          this.update();
        },
      },
      'BOT FILL',
    ) as HTMLButtonElement;
    const createBtn = el(
      'button',
      {
        class: 'btn ui-interactive btn-primary btn-wide',
        type: 'button',
        onclick: async () => {
          a.audio.uiClick();
          const ok = await this.ensureConnected();
          if (!ok) return;
          net.createRoom(a.onlineName(), a.onlineLoadout(), {
            public: this.state.createPublic,
            fillBots: this.state.createFillBots,
            ...(this.state.presetMode ? { mode: this.state.presetMode } : {}),
            ...(this.state.presetMap ? { map: this.state.presetMap } : {}),
          });
          this.state.presetMode = undefined;
          this.state.presetMap = undefined;
        },
      },
      'CREATE ROOM',
    ) as HTMLButtonElement;
    const createCard = el(
      'div',
      { class: 'ol-card' },
      el('div', { class: 'section-label' }, '02 — CREATE ROOM'),
      el('p', { class: 'ol-desc' }, '自分がホストとなって部屋を作成し、4文字コードや招待リンクで友達を呼べます。'),
      el('div', { class: 'ol-toggles' }, createPublicBtn, createFillBotsBtn),
      createBtn,
    );

    // ---- Join
    const codeInput = el('input', {
      class: 'ol-input ol-code-input ui-interactive',
      type: 'text',
      maxlength: 4,
      value: this.state.joinCodeDraft,
      placeholder: 'CODE',
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-label': 'Room code',
      oninput: (e: Event) => {
        const inp = e.target as HTMLInputElement;
        const clean = sanitizeRoomCode(inp.value);
        if (inp.value !== clean) inp.value = clean;
        this.state.joinCodeDraft = clean;
      },
      onkeydown: async (e: Event) => {
        if ((e as KeyboardEvent).key === 'Enter') {
          const ok = await this.ensureConnected();
          if (ok) net.joinRoom(this.state.joinCodeDraft, a.onlineName(), a.onlineLoadout());
        }
      },
    }) as HTMLInputElement;
    const joinBtn = el(
      'button',
      {
        class: 'btn ui-interactive btn-secondary',
        type: 'button',
        onclick: async () => {
          a.audio.uiClick();
          const ok = await this.ensureConnected();
          if (!ok) return;
          net.joinRoom(this.state.joinCodeDraft, a.onlineName(), a.onlineLoadout());
        },
      },
      'JOIN',
    ) as HTMLButtonElement;
    const quickBtn = el(
      'button',
      {
        class: 'btn ui-interactive btn-ghost btn-wide',
        type: 'button',
        onclick: async () => {
          a.audio.uiClick();
          const ok = await this.ensureConnected();
          if (!ok) return;
          net.quickJoin(a.onlineName(), a.onlineLoadout());
        },
      },
      'QUICK JOIN (PUBLIC)',
    ) as HTMLButtonElement;
    const joinCard = el(
      'div',
      { class: 'ol-card' },
      el('div', { class: 'section-label' }, '03 — JOIN BY CODE / QUICK'),
      el('p', { class: 'ol-desc' }, '4文字のルームコードで参加、または公開ルームへ即参加。'),
      el('div', { class: 'ol-row' }, codeInput, joinBtn),
      quickBtn,
    );

    const browserLabel = el('div', { class: 'section-label' }, '04 — PUBLIC ROOMS') as HTMLDivElement;
    const roomList = el('div', { class: 'ol-room-list' }) as HTMLDivElement;
    const browserCard = el('div', { class: 'ol-card ol-browser' }, browserLabel, roomList);

    wrap.append(serverCard, el('div', { class: 'ol-grid' }, createCard, joinCard), browserCard);
    this.body.appendChild(wrap);

    this.entry = {
      serverInput,
      connectBtn,
      refreshBtn,
      serverError,
      serverHint,
      codeInput,
      joinBtn,
      quickBtn,
      createPublicBtn,
      createFillBotsBtn,
      createBtn,
      roomList,
      browserLabel,
      roomListSig: '',
    };
  }

  private updateEntry(): void {
    const refs = this.entry;
    if (!refs) return;
    const a = this.ctx.actions;
    const net = a.net;
    const busy = this.state.busy;

    // Inputs: never clobber what the player is typing.
    if (document.activeElement !== refs.serverInput && refs.serverInput.value !== this.state.serverUrlDraft) {
      refs.serverInput.value = this.state.serverUrlDraft || net.url;
    }
    if (document.activeElement !== refs.codeInput && refs.codeInput.value !== this.state.joinCodeDraft) {
      refs.codeInput.value = this.state.joinCodeDraft;
    }

    refs.connectBtn.textContent = net.connected ? 'RECONNECT' : net.state === 'connecting' ? 'CONNECTING…' : 'CONNECT';
    refs.connectBtn.disabled = busy || net.state === 'connecting';
    refs.refreshBtn.hidden = !net.connected;
    refs.createBtn.disabled = busy;
    refs.joinBtn.disabled = busy;
    refs.quickBtn.disabled = busy;

    refs.createPublicBtn.textContent = this.state.createPublic ? 'PUBLIC: ON' : 'PRIVATE ROOM';
    refs.createPublicBtn.classList.toggle('active', this.state.createPublic);
    refs.createFillBotsBtn.textContent = this.state.createFillBots ? 'BOT FILL: ON' : 'HUMANS ONLY';
    refs.createFillBotsBtn.classList.toggle('active', this.state.createFillBots);

    const errText = this.state.error || net.lastError;
    refs.serverError.hidden = !errText;
    if (errText) refs.serverError.textContent = errText;
    refs.serverHint.hidden = !!errText;

    refs.browserLabel.textContent = `04 — PUBLIC ROOMS (${net.connected ? net.publicRooms.length : 0})`;
    this.updateRoomList(refs, net.connected, net.publicRooms);
  }

  private updateRoomList(refs: EntryRefs, connected: boolean, rooms: OnlinePublicRoom[]): void {
    const sig = JSON.stringify([
      connected,
      rooms.map((r) => [r.code, r.hostName, r.mode, r.map, r.fillBots, r.players, r.capacity]),
    ]);
    if (sig === refs.roomListSig) return;
    refs.roomListSig = sig;
    if (!connected) {
      refs.roomList.replaceChildren(
        el('div', { class: 'ol-empty' }, 'サーバーに接続すると公開ルーム一覧が表示されます。'),
      );
      return;
    }
    if (!rooms.length) {
      refs.roomList.replaceChildren(
        el('div', { class: 'ol-empty' }, '現在待機中の公開ルームはありません。CREATE ROOM で最初の部屋を作ろう！'),
      );
      return;
    }
    const a = this.ctx.actions;
    const rows = rooms.map((r) => {
      const full = r.players >= r.capacity;
      return el(
        'div',
        { class: 'ol-pub-row' },
        el('div', { class: 'ol-pub-code' }, r.code),
        el(
          'div',
          { class: 'ol-pub-info' },
          el('b', {}, `${MODES[r.mode]?.name ?? r.mode.toUpperCase()} · ${MAPS[r.map]?.name ?? r.map.toUpperCase()}`),
          el('span', {}, `HOST ${r.hostName}  ·  ${r.fillBots ? 'BOT FILL' : 'HUMANS ONLY'}`),
        ),
        el('span', { class: 'chip' }, `${r.players} / ${r.capacity}`),
        el(
          'button',
          {
            class: `btn ui-interactive btn-sm ${full ? 'btn-ghost' : 'btn-primary'}`,
            type: 'button',
            disabled: full,
            onclick: () => {
              a.audio.uiClick();
              a.net.joinRoom(r.code, a.onlineName(), a.onlineLoadout());
            },
          },
          full ? 'FULL' : 'JOIN',
        ),
      );
    });
    refs.roomList.replaceChildren(...rows);
  }

  // =========================================================================
  // ROOM VIEW (members, chat, config, practice, start/ready)
  // =========================================================================

  private buildRoom(room: OnlineRoomView): void {
    const a = this.ctx.actions;
    const net = a.net;
    const isHost = net.isHost;
    const isFree = room.config.mode === 'free';
    const isCoop = ONLINE_COOP_MODES.has(room.config.mode);
    this.roomTab = 'room';

    // ---- lobby tabs (ROOM / CHAT / MATCH SETUP)
    const tabBar = el('div', { class: 'ol-tabs' });
    const tabBtns = {} as Record<'room' | 'chat' | 'setup', HTMLButtonElement>;
    const tabPanes = {} as Record<'room' | 'chat' | 'setup', HTMLElement>;
    const paneWrap = el('div', { class: 'ol-tab-panes' });
    const selectTab = (tab: 'room' | 'chat' | 'setup'): void => {
      this.roomTab = tab;
      for (const t of ['room', 'chat', 'setup'] as const) {
        tabBtns[t].classList.toggle('active', t === tab);
        tabPanes[t].hidden = t !== tab;
      }
      const refs = this.room;
      if (refs) refs.chatActive = tab === 'chat';
      if (tab === 'chat') this.activateChatTab();
    };
    for (const [tab, label] of [['room', 'ROOM'], ['chat', 'CHAT'], ['setup', 'MATCH SETUP']] as const) {
      const b = el(
        'button',
        {
          class: `ol-tab ui-interactive${tab === 'room' ? ' active' : ''}`,
          type: 'button',
          onclick: () => {
            a.audio.uiClick();
            selectTab(tab);
          },
        },
        label,
      ) as HTMLButtonElement;
      tabBtns[tab] = b;
      tabBar.appendChild(b);
      const pane = el('div', { class: 'ol-tab-pane ol-lobby-col', hidden: tab !== 'room' }) as HTMLElement;
      tabPanes[tab] = pane;
      paneWrap.appendChild(pane);
    }
    const layout = el('div', { class: 'ol-lobby-tabs' }, tabBar, paneWrap);

    const copyText = (text: string, label: string): void => {
      try {
        navigator.clipboard?.writeText(text);
        this.ctx.toast(`${label} をコピーしました`, 'good');
      } catch {
        this.ctx.toast(text, 'info');
      }
    };
    const inviteUrl = (): string => {
      const u = new URL(window.location.href);
      u.searchParams.set('room', room.code);
      if (net.url) u.searchParams.set('online', net.url);
      return u.toString();
    };

    // ---- code banner
    const codeBig = el('div', { class: 'ol-code-big' }, room.code) as HTMLDivElement;
    const codeBanner = el(
      'div',
      { class: 'ol-card ol-code-banner' },
      el('div', { class: 'ol-code-left' }, el('div', { class: 'ol-code-kicker' }, 'ROOM CODE'), codeBig),
      el(
        'div',
        { class: 'ol-code-actions' },
        el(
          'button',
          {
            class: 'btn ui-interactive btn-secondary btn-sm',
            type: 'button',
            onclick: () => copyText(room.code, `コード ${room.code}`),
          },
          'COPY CODE',
        ),
        el(
          'button',
          {
            class: 'btn ui-interactive btn-ghost btn-sm',
            type: 'button',
            onclick: () => copyText(inviteUrl(), '招待リンク'),
          },
          'COPY INVITE LINK',
        ),
      ),
    );

    // ---- members (keyed rows, patched in place)
    const membersLabel = el('div', { class: 'section-label' }, '') as HTMLDivElement;
    const botsChip = el('span', { class: 'chip' }, '') as HTMLSpanElement;
    const roomError = el('div', { class: 'ol-error' }) as HTMLDivElement;
    roomError.hidden = true;
    const memberList = el('div', { class: 'ol-members' }) as HTMLDivElement;

    const teamBar = !isFree && !isCoop
      ? el(
          'div',
          { class: 'ol-team-bar' },
          el('span', { class: 'ol-mini-label' }, 'TEAM'),
          ...(['auto', 0, 1] as const).map((t) =>
            el(
              'button',
              {
                class: 'btn ui-interactive btn-sm ol-team-btn',
                type: 'button',
                'data-team': String(t),
                onclick: () => {
                  a.audio.uiClick();
                  net.setTeam(t);
                },
              },
              t === 'auto' ? 'AUTO' : t === 0 ? 'CYAN' : 'AMBER',
            ),
          ),
        )
      : null;

    const membersCard = el(
      'div',
      { class: 'ol-card' },
      el('div', { class: 'ol-card-head' }, membersLabel, botsChip),
      teamBar,
      roomError,
      memberList,
    );

    // ---- chat (log rows keyed by message id; never rebuilt on updates)
    const chatLog = el('div', { class: 'ol-chat-log', role: 'log', 'aria-live': 'polite' }) as HTMLDivElement;
    const chatNewBtn = el(
      'button',
      {
        class: 'ol-chat-new',
        type: 'button',
        onclick: (e: Event) => {
          e.preventDefault();
          e.stopPropagation();
          chatLog.scrollTop = chatLog.scrollHeight;
          if (this.room) {
            this.room.unread = 0;
            chatNewBtn.hidden = true;
            this.saveChatScroll(this.room);
          }
          chatInput.focus({ preventScroll: true });
        },
      },
      '新着メッセージ',
    ) as HTMLButtonElement;
    chatNewBtn.hidden = true;
    chatLog.addEventListener('scroll', () => {
      const refs = this.room;
      if (!refs || refs.chatLog !== chatLog) return;
      this.saveChatScroll(refs);
      if (this.isAtBottom(chatLog)) {
        refs.unread = 0;
        chatNewBtn.hidden = true;
      }
    });

    const chatInput = el('input', {
      class: 'ol-input ui-interactive',
      type: 'text',
      maxlength: 120,
      value: this.draftFor(room.code),
      placeholder: 'メッセージを入力して Enter…',
      autocomplete: 'off',
      'aria-label': 'Chat message',
      oninput: (e: Event) => {
        this.saveDraft(room.code, (e.target as HTMLInputElement).value);
      },
      onkeydown: (e: Event) => {
        if ((e as KeyboardEvent).key === 'Enter') {
          e.preventDefault();
          this.sendChatFromInput();
        }
      },
    }) as HTMLInputElement;
    const chatSendBtn = el(
      'button',
      {
        class: 'btn ui-interactive btn-secondary btn-sm',
        type: 'button',
        onclick: () => this.sendChatFromInput(),
      },
      'SEND',
    ) as HTMLButtonElement;

    const chatCard = el(
      'div',
      { class: 'ol-card ol-chat-card' },
      el('div', { class: 'section-label' }, 'ROOM CHAT'),
      el('div', { class: 'ol-chat-wrap' }, chatLog, chatNewBtn),
      el(
        'div',
        { class: 'ol-quick-chat' },
        ...["LET'S GO!", 'READY!', 'SWITCH TEAM?', 'GG!'].map((msg) =>
          el(
            'button',
            { class: 'chip ui-interactive', type: 'button', onclick: () => net.sendChat(msg) },
            msg,
          ),
        ),
      ),
      el('div', { class: 'ol-row' }, chatInput, chatSendBtn),
    );

    tabPanes.room.append(codeBanner, membersCard);
    tabPanes.chat.append(chatCard);

    // ---- host match settings (buttons are built once and toggled in place)
    const pushCfg = (patch: Partial<OnlineConfig>): void => {
      const r = net.room;
      if (!r || !net.isHost) return;
      a.audio.uiClick();
      net.updateConfig({ ...r.config, ...patch });
    };
    const makeOpt = (label: string, onPick: () => void): HTMLButtonElement =>
      el(
        'button',
        {
          class: 'ol-opt ui-interactive',
          type: 'button',
          onclick: onPick,
        },
        label,
      ) as HTMLButtonElement;

    // ---- mode / arena / difficulty pickers ---------------------------------
    // Same rich card markup as the local deploy wizard (mode-card / map-card /
    // diff-chip) so online and offline selection feel identical; clicks push
    // the config patch to the room instead of mutating local state.
    const modeBtns = new Map<string, HTMLButtonElement>();
    const modeGrid = el('div', { class: 'mode-grid' });
    for (const m of ONLINE_MODE_ORDER) {
      const md = MODES[m];
      const b = el(
        'button',
        {
          class: `mode-card ui-interactive${net.room?.config.mode === m ? ' active' : ''}`,
          type: 'button',
          onclick: () => {
            this.state.presetMode = undefined;
            this.state.presetMap = undefined;
            const patch: Partial<OnlineConfig> = { mode: m as OnlineModeId };
            const r = net.room;
            if (m === 'city') {
              // CITYCORE is pinned to its own district map; remember the arena map to restore later.
              const cur = r?.config.map;
              if (cur && cur !== 'citycore') this.lastArenaMap = cur;
              patch.map = 'citycore';
            } else if (r?.config.map === 'citycore') {
              patch.map = this.lastArenaMap;
            }
            pushCfg(patch);
          },
          onmouseenter: () => a.audio.uiHover(),
        },
        el('div', { class: 'mode-ico', html: MODE_ART[m as keyof typeof MODE_ART] ?? '' }),
        el('div', { class: 'mode-body' },
          el('div', { class: 'mode-name' }, md.name),
          el('div', { class: 'mode-jp' }, md.jp),
          el('div', { class: 'mode-desc' }, md.desc),
          el('div', { class: 'mode-meta' },
            el('span', { class: 'chip' }, md.label),
            md.scoreLimit > 0
              ? el('span', { class: 'chip' }, m === 'chase' ? `${md.teamSize}v${md.teamSize} · FIRST CATCH WINS` : `${md.teamSize}${md.teams ? 'v' + md.teamSize : ''} · ${md.scoreLimit}${m === 'circuit' || m === 'dominion' || m === 'fluxfront' ? ' PTS' : ' SCORE'}`)
              : el('span', { class: 'chip' }, (m as string) === 'sandbox' ? 'NO RULES' : 'NO TIMER'),
            md.timeLimit > 0 ? el('span', { class: 'chip' }, fmtTime(md.timeLimit)) : null,
          ),
        ),
      ) as HTMLButtonElement;
      modeBtns.set(m, b);
      modeGrid.appendChild(b);
    }

    const mapBtns = new Map<string, HTMLButtonElement>();
    const mapGrid = el('div', { class: 'map-grid' });
    for (const mp of MAP_ORDER) {
      const mm = MAPS[mp];
      const b = el(
        'button',
        {
          class: `map-card ui-interactive${net.room?.config.map === mp ? ' active' : ''}`,
          type: 'button',
          style: `--art:${mm.gradient}`,
          onclick: () => {
            if (net.room?.config.mode === 'city') return; // CITYCORE pins its district map
            pushCfg({ map: mp as MapId });
          },
          onmouseenter: () => a.audio.uiHover(),
        },
        el('div', { class: 'map-preview' }, el('span', { class: 'map-tag' }, mm.tag)),
        el('div', { class: 'map-body' },
          el('div', { class: 'map-name' }, mm.name),
          el('div', { class: 'map-jp' }, mm.jp),
          el('div', { class: 'map-desc' }, mm.desc),
        ),
      ) as HTMLButtonElement;
      mapBtns.set(mp, b);
      mapGrid.appendChild(b);
    }
    // STAGE CREATOR: saved custom stages appear as extra arena cards — same
    // treatment as the local wizard's step 2.
    const customStageBtns = new Map<string, HTMLButtonElement>();
    const customWrap = el('div', { class: 'custom-stage-wrap' });
    mapGrid.appendChild(customWrap);
    void StageStore.listMeta().then((metas) => {
      if (!customWrap.isConnected) return;
      customWrap.innerHTML = '';
      if (!metas.length) return;
      customWrap.appendChild(el('div', { class: 'section-label', style: 'grid-column:1/-1;margin-top:10px;' }, 'CUSTOM STAGES'));
      for (const meta of metas) {
        const b = el(
          'button',
          {
            class: 'map-card ui-interactive',
            type: 'button',
            style: '--art:linear-gradient(135deg,#141428,#ffc94d 55%,#2fe6ff);',
            onclick: () => {
              void (async () => {
                a.audio.uiClick();
                const full = await StageStore.get(meta.id);
                if (full) pushCfg({ map: 'custom', stage: full });
              })();
            },
            onmouseenter: () => a.audio.uiHover(),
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
        ) as HTMLButtonElement;
        customStageBtns.set(meta.id, b);
        customWrap.appendChild(b);
      }
    });

    const diffBtns = new Map<string, HTMLButtonElement>();
    const diffRow = el('div', { class: 'diff-row' });
    for (const d of ['easy', 'normal', 'hard', 'expert'] as Difficulty[]) {
      const b = el(
        'button',
        {
          class: `diff-chip ui-interactive${net.room?.config.difficulty === d ? ' active' : ''}`,
          type: 'button',
          onclick: () => pushCfg({ difficulty: d }),
        },
        DIFFICULTY_INFO[d].label,
      ) as HTMLButtonElement;
      diffBtns.set(d, b);
      diffRow.appendChild(b);
    }
    const publicBtn = makeOpt('PUBLIC ROOM', () => {
      const r = net.room;
      if (r) pushCfg({ public: r.config.public === false });
    });
    const fillBotsBtn = makeOpt('BOT FILL', () => {
      const r = net.room;
      if (r) pushCfg({ fillBots: r.config.fillBots === false });
    });

    // BATTLE ROYALE: host picks the human seat count (29..99); CPU always fills maxPlayers-9
    const sizeLabel = el('span', { class: 'ol-size-val' }, '29') as HTMLSpanElement;
    const sizeInput = el('input', {
      class: 'ol-size-range ui-interactive',
      type: 'range',
      min: '29',
      max: '99',
      step: '1',
      value: '29',
      'aria-label': 'Max players',
    }) as HTMLInputElement;
    sizeInput.addEventListener('input', () => {
      sizeLabel.textContent = sizeInput.value;
    });
    sizeInput.addEventListener('change', () => {
      const v = Math.min(99, Math.max(29, Math.round(Number(sizeInput.value) || 29)));
      pushCfg({ maxPlayers: v });
    });
    const sizeRow = el(
      'div',
      { class: 'ol-size-row', hidden: true },
      el('div', { class: 'ol-mini-label' }, 'BATTLE ROYALE — MAX PLAYERS (29–99)'),
      el('div', { class: 'ol-row' }, sizeInput, sizeLabel),
      el('div', { class: 'ol-hint' }, 'CPU は常に 最大人数−9 枠で参加。残り9枠は途中参加用に空けます。'),
    ) as HTMLElement;

    // BATTLE ROYALE: host picks roster size (29..99) and the CPU contingent.
    // Human seats = maxPlayers - cpu (default cpu = maxPlayers-9 → 9 seats).
    const cpuLabel = el('span', { class: 'ol-size-val' }, '20') as HTMLSpanElement;
    const cpuInput = el('input', {
      class: 'ol-size-range ui-interactive',
      type: 'range',
      min: '0',
      max: '98',
      step: '1',
      value: '20',
      'aria-label': 'CPU count',
    }) as HTMLInputElement;
    cpuInput.addEventListener('input', () => {
      const r = net.room;
      const maxP = Math.min(99, Math.max(29, Math.round(Number(r?.maxPlayers ?? r?.config.maxPlayers ?? 29))));
      const v = Math.min(maxP - 1, Math.max(0, Math.round(Number(cpuInput.value) || 0)));
      cpuLabel.textContent = `${v} CPU / ${maxP - v} HUMAN`;
    });
    cpuInput.addEventListener('change', () => {
      const r = net.room;
      if (!r) return;
      const maxP = Math.min(99, Math.max(29, Math.round(Number(r.maxPlayers ?? r.config.maxPlayers ?? 29))));
      const v = Math.min(maxP - 1, Math.max(0, Math.round(Number(cpuInput.value) || 0)));
      pushCfg({ cpu: v });
    });
    const cpuRow = el(
      'div',
      { class: 'ol-size-row', hidden: true },
      el('div', { class: 'ol-mini-label' }, 'BATTLE ROYALE — CPU COUNT'),
      el('div', { class: 'ol-row' }, cpuInput, cpuLabel),
      el('div', { class: 'ol-hint' }, 'CPUを減らすと人間の座席が増えます（人間席 = 総数 − CPU）。0でフル人間戦も可能。'),
    ) as HTMLElement;

    const brTeamsBtn = makeOpt('TEAM BATTLE: OFF', () => {
      const r = net.room;
      if (!r) return;
      pushCfg({ brTeams: !(r.config.brTeams === true) });
    });
    brTeamsBtn.classList.add('ol-br-teams');

    const autoStart = el('div', { class: 'ol-autostart', hidden: true }, '') as HTMLDivElement;

    // PLAYERS VOTE: when ON, START runs a room-wide mode→stage vote (5 s each,
    // big winner banner between phases) instead of using the host's picks.
    const voteBtn = makeOpt('PLAYERS VOTE: OFF', () => {
      const r = net.room;
      if (!r) return;
      pushCfg({ vote: r.config.vote !== true });
    });
    voteBtn.classList.add('ol-vote-toggle');

    // MODE & STAGE selection:
    //  - vote ON            → hidden entirely (players vote after START)
    //  - vote OFF + host    → sequential pick wizard: STEP 1 MODE → STEP 2 ARENA
    //  - vote OFF + guest   → read-only summary of the host's current picks
    const pickSummary = el('div', { class: 'ol-pick-summary' }, '') as HTMLDivElement;
    const pickStepLabel = el('div', { class: 'ol-mini-label' }, 'STEP 1 / 2 — MODE') as HTMLDivElement;
    const pickTabs = {
      mode: el(
        'button',
        {
          class: 'chip ui-interactive ol-pick-tab active',
          type: 'button',
          onclick: () => {
            a.audio.uiClick();
            this.pickStep = 'mode';
            renderPickStep();
          },
        },
        '① MODE',
      ) as HTMLButtonElement,
      arena: el(
        'button',
        {
          class: 'chip ui-interactive ol-pick-tab',
          type: 'button',
          onclick: () => {
            a.audio.uiClick();
            this.pickStep = 'arena';
            renderPickStep();
          },
        },
        '② ARENA',
      ) as HTMLButtonElement,
    };
    const pickBody = el('div', { class: 'ol-pick-body' });
    const renderPickStep = (): void => {
      pickBody.replaceChildren(this.pickStep === 'mode' ? modeGrid : mapGrid);
      pickTabs.mode.classList.toggle('active', this.pickStep === 'mode');
      pickTabs.arena.classList.toggle('active', this.pickStep === 'arena');
      pickStepLabel.textContent = this.pickStep === 'mode' ? 'STEP 1 / 2 — MODE' : 'STEP 2 / 2 — ARENA';
    };
    renderPickStep();
    const pickWrap = el(
      'div',
      { class: 'ol-pick-wrap' },
      el('div', { class: 'ol-pick-bar' }, pickStepLabel, pickTabs.mode, pickTabs.arena),
      pickBody,
      el('div', { class: 'ol-hint' }, '投票OFF: ①MODE → ②ARENA の順にホストが選択します。クリックは即ルーム全体に反映。'),
    ) as HTMLElement;
    const voteHint = el(
      'div',
      { class: 'ol-hint' },
      'PLAYERS VOTE: ON — START後に全員で ①モード投票(5秒) → 結果表示 → ②ステージ投票(5秒・カスタムステージ含む) → 結果表示 → 自動開始。',
    ) as HTMLDivElement;

    const configCard = el(
      'div',
      { class: 'ol-card' },
      el('div', { class: 'section-label' }, isHost ? 'MATCH SETTINGS (HOST)' : 'MATCH SETTINGS (READ ONLY)'),
      el('div', { class: 'ol-mini-label' }, 'BOT DIFFICULTY'),
      diffRow,
      sizeRow,
      cpuRow,
      el('div', { class: 'ol-toggles' }, publicBtn, fillBotsBtn, brTeamsBtn, voteBtn),
      pickWrap,
      pickSummary,
      voteHint,
    );

    // ---- practice range
    const practiceBtn = el(
      'button',
      {
        class: 'btn ui-interactive btn-secondary btn-wide',
        type: 'button',
        onclick: () => {
          const r = net.room;
          if (!r || !net.isHost) return;
          a.audio.uiClick();
          a.onPracticeToggle(r.config.map as MapId);
        },
      },
      'START PRACTICE RANGE',
    ) as HTMLButtonElement;
    const practiceGuessHint = el(
      'div',
      { class: 'ol-hint' },
      'ホストが PRACTICE RANGE を開始すると、自動で練習場に参加します。',
    ) as HTMLDivElement;
    if (!isHost) practiceBtn.hidden = true;
    else practiceGuessHint.hidden = true;
    const practiceCard = el(
      'div',
      { class: 'ol-card' },
      el('div', { class: 'section-label' }, 'PRACTICE RANGE (LOBBY)'),
      el(
        'p',
        { class: 'ol-desc' },
        '対戦を待つ間に、選択中のアリーナで射撃・破壊可能ターゲット・他メンバーのホログラムを使った練習ができます。',
      ),
      practiceBtn,
      practiceGuessHint,
      el(
        'div',
        { class: 'ol-hint' },
        '※ 練習中の射撃・破壊はローカル処理です。ルームメンバーにはホログラムとして位置・向きが共有されます。',
      ),
    );

    // ---- loadout + start / ready
    const loadoutPrimary = el('span', { class: 'll-item' }, '') as HTMLSpanElement;
    const loadoutSecondary = el('span', { class: 'll-item' }, '') as HTMLSpanElement;
    const loadoutAbility = el('span', { class: 'll-item' }, '') as HTMLSpanElement;
    const actionBtn = el(
      'button',
      {
        class: 'btn ui-interactive btn-primary btn-xl btn-wide',
        type: 'button',
        onclick: () => {
          const r = net.room;
          if (!r) return;
          a.audio.uiClick();
          if (net.isHost) {
            if (actionBtn.disabled || this.vote) return;
            if (r.config.vote === true && r.config.mode !== 'battleroyale') {
              this.beginVote();
            } else {
              net.startMatch();
            }
          } else {
            const myself = r.members.find((m) => m.id === net.peerId);
            net.setReady(!myself?.ready);
          }
        },
      },
      'START ONLINE MATCH',
    ) as HTMLButtonElement;
    const actionHint = el('div', { class: 'ol-hint' }, '') as HTMLDivElement;
    const startCard = el(
      'div',
      { class: 'ol-card ol-launch-card' },
      el('div', { class: 'section-label' }, 'YOUR LOADOUT'),
      el(
        'div',
        { class: 'launch-loadout' },
        loadoutPrimary,
        loadoutSecondary,
        loadoutAbility,
        el(
          'button',
          {
            class: 'btn ui-interactive btn-ghost btn-xs',
            type: 'button',
            onclick: () => this.ctx.go('loadout'),
          },
          'EDIT',
        ),
      ),
      actionBtn,
      autoStart,
      actionHint,
    );

    // MATCH SETUP pane: settings + practice on the left, loadout/launch on the right.
    const setupGrid = el('div', { class: 'ol-setup-grid' });
    const setupLeft = el('div', { class: 'ol-lobby-col' }, configCard, practiceCard);
    const setupRight = el('div', { class: 'ol-lobby-col' }, startCard);
    setupGrid.append(setupLeft, setupRight);
    tabPanes.setup.append(setupGrid);
    this.body.appendChild(layout);

    this.room = {
      code: room.code,
      codeBig,
      membersLabel,
      botsChip,
      roomError,
      memberList,
      memberRows: new Map(),
      chatLog,
      chatNewBtn,
      chatInput,
      chatSendBtn,
      chatRows: new Map(),
      chatIds: [],
      unread: 0,
      modeBtns,
      mapBtns,
      diffBtns,
      publicBtn,
      fillBotsBtn,
      practiceBtn,
      practiceGuessHint,
      loadoutPrimary,
      loadoutSecondary,
      loadoutAbility,
      actionBtn,
      actionHint,
      sizeRow,
      cpuRow,
      cpuInput,
      cpuLabel,
      brTeamsBtn,
      sizeInput,
      sizeLabel,
      autoStart,
      brTimer: null,
      tabPanes,
      tabBtns,
      chatActive: false,
      customStageBtns,
      voteBtn,
      pickWrap,
      pickTabs,
      pickBody,
      pickSummary,
      voteHint,
    };
  }

  /** CHAT tab badge: shows the unread count while another tab is active. */
  private updateChatTabBadge(): void {
    const refs = this.room;
    if (!refs) return;
    const unread = refs.unread;
    const label = unread > 0 ? `CHAT (${unread})` : 'CHAT';
    if (refs.tabBtns.chat.textContent !== label) refs.tabBtns.chat.textContent = label;
  }

  /** Restore the chat scroll position (or bottom) when the CHAT tab becomes visible. */
  private activateChatTab(): void {
    const refs = this.room;
    if (!refs) return;
    const logEl = refs.chatLog;
    logEl.dataset.laidOut = '1';
    const saved = this.scrollFor(refs.code);
    logEl.scrollTop = saved != null ? saved : logEl.scrollHeight;
    if (this.isAtBottom(logEl)) {
      refs.unread = 0;
      refs.chatNewBtn.hidden = true;
    } else if (refs.unread > 0) {
      refs.chatNewBtn.hidden = false;
      refs.chatNewBtn.textContent = `↓ 新着メッセージ ${refs.unread}件`;
    } else {
      refs.chatNewBtn.hidden = true;
    }
    this.updateChatTabBadge();
  }

  private sendChatFromInput(): void {
    const refs = this.room;
    if (!refs) return;
    const val = refs.chatInput.value.trim();
    if (!val) return;
    this.ctx.actions.net.sendChat(val);
    refs.chatInput.value = '';
    this.saveDraft(refs.code, '');
    refs.chatInput.focus({ preventScroll: true });
  }

  private isAtBottom(logEl: HTMLElement): boolean {
    return logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight <= 28;
  }

  private updateRoom(room: OnlineRoomView): void {
    const refs = this.room;
    if (!refs || refs.code !== room.code) return;
    const a = this.ctx.actions;
    const net = a.net;
    const isHost = net.isHost;
    const isFree = room.config.mode === 'free';
    const isCoop = ONLINE_COOP_MODES.has(room.config.mode);
    const me = room.members.find((m) => m.id === net.peerId) ?? null;
    const isBR = room.config.mode === 'battleroyale';
    const isCity = room.config.mode === 'city';
    // Mid-match joiner waiting for the post-match lobby (server marks us via `watch`).
    const watching = net.spectating === true;

    // BATTLE ROYALE preset: host auto-switches a fresh room into BR mode once
    if (isHost && this.state.presetMode === 'battleroyale' && !isBR && room.state === 'lobby') {
      this.state.presetMode = undefined;
      net.updateConfig({ ...room.config, mode: 'battleroyale' });
      return;
    }

    refs.codeBig.textContent = room.code;
    const brCpuCount = Math.min(99, Math.max(0, Math.round(room.config.cpu ?? (room.maxPlayers ?? 29) - 9)));
    refs.membersLabel.textContent = isBR
      ? `PILOTS (${room.members.length} / ${room.capacity} HUMAN)`
      : `PLAYERS (${room.members.length} / ${room.capacity})`;
    refs.botsChip.textContent = isBR
      ? `CPU ${brCpuCount} · ${(room.maxPlayers ?? 29) - brCpuCount} HUMAN SEATS`
      : room.config.fillBots !== false
        ? 'BOTS FILL EMPTY'
        : 'HUMANS ONLY';

    // team buttons (BR team battle also uses real teams)
    const brTeams = isBR && room.config.brTeams === true;
    const teamBar = this.root.querySelector<HTMLElement>('.ol-team-bar');
    if (teamBar) {
      teamBar.hidden = !isHost || (isBR && !brTeams);
      for (const b of [...teamBar.querySelectorAll<HTMLButtonElement>('.ol-team-btn')]) {
        const t = b.dataset.team ?? 'auto';
        const cur = String(me?.teamPref ?? 'auto');
        b.className = `btn ui-interactive btn-sm ol-team-btn ${cur === t ? 'btn-primary' : 'btn-ghost'}`;
      }
    }
    void isFree;

    // members (keyed diff)
    const seen = new Set<string>();
    for (const m of room.members) {
      let row = refs.memberRows.get(m.id);
      if (!row) {
        const team = el('div', { class: 'ol-member-team' }) as HTMLDivElement;
        const nameText = el('span', { class: 'om-name' }) as HTMLSpanElement;
        const hostBadge = el('span', { class: 'ol-badge host' }, 'HOST') as HTMLSpanElement;
        const youBadge = el('span', { class: 'ol-badge you' }, 'YOU') as HTMLSpanElement;
        const loadout = el('div', { class: 'ol-member-loadout' }) as HTMLDivElement;
        const ping = el('div', { class: 'ol-member-ping' }) as HTMLDivElement;
        const state = el('div', { class: 'ol-badge' }) as HTMLDivElement;
        const root = el(
          'div',
          { class: 'ol-member' },
          team,
          el('div', { class: 'ol-member-body' }, el('div', { class: 'ol-member-name' }, nameText, hostBadge, youBadge), loadout),
          ping,
          state,
        ) as HTMLDivElement;
        row = { root, team, nameText, hostBadge, youBadge, loadout, ping, state };
        refs.memberRows.set(m.id, row);
      }
      const you = m.id === net.peerId;
      const isFfa = isFree || (isBR && !brTeams);
      const tcls = isFfa ? 'ffa' : isCoop ? 'coop' : m.team === 0 ? 't0' : m.team === 1 ? 't1' : '';
      row.root.className = `ol-member ${tcls}${you ? ' you' : ''}`;
      row.team.textContent = isFfa ? 'FFA' : isCoop ? 'CO-OP' : m.team === 0 ? 'CYAN' : m.team === 1 ? 'AMBER' : '—';
      // HOST team control: click a member's badge to cycle their team preference
      const hostCanAssign = isHost && room.state === 'lobby' && !isFfa && !isCoop;
      row.team.classList.toggle('ol-team-assign', hostCanAssign);
      row.team.title = hostCanAssign ? 'クリックでチーム変更 (AUTO→CYAN→AMBER)' : '';
      row.team.onclick = hostCanAssign
        ? () => {
            const cur = m.teamPref;
            const next = cur === 'auto' ? 0 : cur === 0 ? 1 : 'auto';
            a.audio.uiClick();
            net.setMemberTeam(m.id, next);
          }
        : null;
      row.nameText.textContent = m.name;
      row.hostBadge.hidden = !m.isHost;
      row.youBadge.hidden = !you;
      row.loadout.textContent = `${WEAPONS[m.loadout.weapon]?.name ?? m.loadout.weapon} · ${ABILITIES[m.loadout.ability]?.name ?? m.loadout.ability}`;
      row.ping.textContent = m.ping != null ? `${m.ping}ms` : '—';
      const ready = m.isHost || m.ready;
      row.state.className = `ol-badge ${m.watching ? 'wait' : ready ? 'ready' : 'wait'}`;
      row.state.textContent = m.watching ? 'WATCH' : m.isHost ? 'HOST' : m.ready ? 'READY' : 'WAIT';
      // appendChild moves existing nodes → keeps DOM identity while ordering
      refs.memberList.appendChild(row.root);
      seen.add(m.id);
    }
    for (const [id, row] of [...refs.memberRows]) {
      if (!seen.has(id)) {
        row.root.remove();
        refs.memberRows.delete(id);
      }
    }

    // room error
    const errText = room.error || this.state.error;
    refs.roomError.hidden = !errText;
    if (errText) refs.roomError.textContent = errText;

    // config controls
    for (const [m, b] of refs.modeBtns) {
      b.classList.toggle('active', room.config.mode === m);
      b.disabled = !isHost;
    }
    for (const [mp, b] of refs.mapBtns) {
      b.classList.toggle('active', room.config.map === mp);
      b.disabled = !isHost || isBR || isCity; // BR/city arenas are fixed
    }
    const isCustomStage = room.config.map === 'custom';
    for (const [sid, b] of refs.customStageBtns) {
      b.classList.toggle('active', isCustomStage && room.config.stage?.id === sid);
      b.disabled = !isHost || isBR || isCity;
    }
    for (const [d, b] of refs.diffBtns) {
      b.classList.toggle('active', room.config.difficulty === d);
      b.disabled = !isHost || isBR || isCity;
    }

    // BATTLE ROYALE size slider + lobby auto-start countdown
    refs.sizeRow.hidden = !isBR;
    if (isBR) {
      const mp = room.maxPlayers ?? room.config.maxPlayers ?? 29;
      if (document.activeElement !== refs.sizeInput) {
        refs.sizeInput.value = String(mp);
        refs.sizeLabel.textContent = String(mp);
      }
      refs.sizeInput.disabled = !isHost;
      const endsAt = room.lobbyEndsAt;
      if (room.state === 'lobby' && typeof endsAt === 'number' && endsAt > 0) {
        const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
        refs.autoStart.hidden = false;
        refs.autoStart.textContent = `AUTO-START IN ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
        if (refs.brTimer == null) {
          refs.brTimer = window.setTimeout(() => {
            refs.brTimer = null;
            this.update();
          }, 1000);
        }
      } else {
        refs.autoStart.hidden = true;
        if (refs.brTimer != null) {
          window.clearTimeout(refs.brTimer);
          refs.brTimer = null;
        }
      }
    } else {
      refs.autoStart.hidden = true;
      if (refs.brTimer != null) {
        window.clearTimeout(refs.brTimer);
        refs.brTimer = null;
      }
    }
    // BATTLE ROYALE CPU slider + team toggle
    refs.cpuRow.hidden = !isBR;
    if (isBR) {
      const maxP = Math.min(99, Math.max(29, Math.round(room.maxPlayers ?? room.config.maxPlayers ?? 29)));
      const cpu = Math.min(maxP - 1, Math.max(0, Math.round(room.config.cpu ?? maxP - 9)));
      refs.cpuInput.max = String(Math.max(0, maxP - 1));
      if (document.activeElement !== refs.cpuInput) {
        refs.cpuInput.value = String(cpu);
        refs.cpuLabel.textContent = `${cpu} CPU / ${maxP - cpu} HUMAN`;
      }
      refs.cpuInput.disabled = !isHost;
      const teams = room.config.brTeams === true;
      refs.brTeamsBtn.textContent = teams ? 'TEAM BATTLE: ON' : 'TEAM BATTLE: OFF';
      refs.brTeamsBtn.classList.toggle('active', teams);
      refs.brTeamsBtn.disabled = !isHost;
    } else {
      refs.brTeamsBtn.disabled = !isHost;
      refs.brTeamsBtn.classList.remove('active');
    }

    const isPublic = room.config.public !== false;
    refs.publicBtn.textContent = isPublic ? 'PUBLIC ROOM' : 'PRIVATE ROOM';
    refs.publicBtn.classList.toggle('active', isPublic);
    refs.publicBtn.disabled = !isHost;
    const fill = room.config.fillBots !== false;
    refs.fillBotsBtn.textContent = fill ? 'BOT FILL: ON' : 'HUMANS ONLY (1v1 OK)';
    refs.fillBotsBtn.classList.toggle('active', fill);
    refs.fillBotsBtn.disabled = !isHost;

    // PLAYERS VOTE toggle + MODE/ARENA pick UI visibility
    const voting = room.config.vote === true;
    refs.voteBtn.textContent = voting ? 'PLAYERS VOTE: ON' : 'PLAYERS VOTE: OFF';
    refs.voteBtn.classList.toggle('active', voting);
    refs.voteBtn.disabled = !isHost || isBR; // BR keeps its fixed arena + auto-start timer
    refs.voteBtn.title = isBR ? 'BATTLE ROYALE では投票を使えません' : '';
    refs.pickWrap.hidden = voting || !isHost;
    refs.pickSummary.hidden = voting || isHost;
    refs.voteHint.hidden = !voting;
    if (!voting && !isHost) {
      const mapName =
        room.config.map === 'custom'
          ? (room.config.stage?.name ?? 'CUSTOM STAGE').toUpperCase()
          : (MAPS[room.config.map as MapId]?.name ?? String(room.config.map).toUpperCase());
      refs.pickSummary.textContent = `MODE ${MODES[room.config.mode]?.name ?? room.config.mode.toUpperCase()} · ARENA ${mapName}`;
    }

    // practice
    if (isHost) {
      refs.practiceBtn.hidden = isBR;
      refs.practiceGuessHint.hidden = true;
      refs.practiceBtn.textContent = a.isPracticing() ? 'EXIT PRACTICE RANGE' : 'START PRACTICE RANGE';
    } else {
      refs.practiceBtn.hidden = true;
      refs.practiceGuessHint.hidden = false;
    }

    // loadout
    const l = a.profile.loadout;
    refs.loadoutPrimary.textContent = WEAPONS[l.primary]?.name ?? l.primary;
    refs.loadoutSecondary.textContent = WEAPONS[l.secondary]?.name ?? l.secondary;
    refs.loadoutAbility.textContent = ABILITIES[l.ability]?.name ?? l.ability;

    // start / ready
    const waiting = !isBR && fill === false && room.members.length < 2;
    if (watching) {
      refs.actionBtn.className = 'btn ui-interactive btn-xl btn-wide btn-ghost';
      refs.actionBtn.textContent = 'MATCH IN PROGRESS';
      refs.actionBtn.disabled = true;
      refs.actionHint.textContent = '試合終了後にロビーへ自動参加します — READY UP で次の試合に参加できます。';
    } else if (isHost) {
      refs.actionBtn.className = 'btn ui-interactive btn-primary btn-xl btn-wide';
      refs.actionBtn.textContent = waiting ? 'WAITING FOR OPPONENT…' : 'START ONLINE MATCH';
      refs.actionBtn.disabled = !!room.error || waiting;
      refs.actionHint.textContent = isBR
        ? 'START で即開始。押さなくてもロビー終了時に自動開始します。'
        : voting
          ? 'START → 全員でモード→ステージを投票します（各5秒・時間制限なしの再投票は不可）。'
          : 'ホストのブラウザが物理演算を実行し、ゲストへスナップショットを配信します。';
    } else {
      refs.actionBtn.className = `btn ui-interactive btn-xl btn-wide ${me?.ready ? 'btn-secondary' : 'btn-primary'}`;
      refs.actionBtn.textContent = me?.ready ? 'READY ✓ (CANCEL)' : 'READY UP';
      refs.actionBtn.disabled = false;
      refs.actionHint.textContent = 'ホストが START を押すと試合が始まります。';
    }

    // chat (incremental)
    this.syncChat(refs, net.chatLog);
    this.updateChatTabBadge();
  }

  /** Append only new chat messages (keyed by unique id) and preserve the reader's scroll position. */
  private syncChat(refs: RoomRefs, log: OnlineChatMsg[]): void {
    const logEl = refs.chatLog;
    const rendered = new Set(refs.chatIds);
    const live = new Set(log.map((c) => c.id));

    // Anchor = first message currently kept; capture its position BEFORE touching the DOM
    // (offsetTop is relative to the positioned chat log).
    const firstId = refs.chatIds[0];
    const anchorRow = firstId ? refs.chatRows.get(firstId) ?? null : null;
    const anchorTop = anchorRow ? anchorRow.offsetTop : null;
    const wasAtBottom = logEl.childElementCount === 0 ? true : this.isAtBottom(logEl);
    const prevTop = logEl.scrollTop;

    // Detect a replaced history: remove rows whose id is no longer present.
    for (const id of [...refs.chatIds]) {
      if (!live.has(id)) {
        refs.chatRows.get(id)?.remove();
        refs.chatRows.delete(id);
      }
    }
    refs.chatIds = refs.chatIds.filter((id) => live.has(id));
    const liveAnchor = anchorRow && anchorRow.isConnected ? anchorRow : null;

    // Append only messages that have never been rendered.
    const incoming = log.filter((c) => !rendered.has(c.id));
    let addedReal = 0;
    let changed = false;
    for (const c of incoming) {
      const row = this.makeChatRow(c);
      refs.chatRows.set(c.id, row);
      refs.chatIds.push(c.id);
      logEl.appendChild(row);
      if (!c.system) addedReal++;
      changed = true;
    }
    // If the history was replaced (first render or everything dropped), rebuild once.
    if (log.length > 0 && refs.chatIds.length === 0) {
      logEl.replaceChildren();
      for (const c of log.slice(-60)) {
        const row = this.makeChatRow(c);
        refs.chatRows.set(c.id, row);
        refs.chatIds.push(c.id);
        logEl.appendChild(row);
        changed = true;
      }
    }

    if (!changed && logEl.childElementCount > 0) {
      this.finishChatLayout(refs, false, logEl.dataset.laidOut !== '1', prevTop, anchorTop, liveAnchor, 0);
      return;
    }
    const firstLayout = logEl.dataset.laidOut !== '1';
    this.finishChatLayout(refs, wasAtBottom && !firstLayout, firstLayout, prevTop, anchorTop, liveAnchor, addedReal);
  }

  private finishChatLayout(
    refs: RoomRefs,
    keepBottom: boolean,
    firstLayout: boolean,
    prevTop: number,
    anchorTop: number | null,
    anchorRow: HTMLDivElement | null,
    addedReal: number,
  ): void {
    const logEl = refs.chatLog;
    // Chat tab hidden: rows are still appended by syncChat, but scroll writes and
    // scroll-memory saves are skipped so the reader's position survives tab switches.
    if (!refs.chatActive) {
      if (addedReal > 0) refs.unread += addedReal;
      this.updateChatTabBadge();
      return;
    }
    if (firstLayout && logEl.dataset.laidOut !== '1') {
      logEl.dataset.laidOut = '1';
      const saved = this.scrollFor(refs.code);
      if (saved != null) {
        logEl.scrollTop = saved;
        if (!this.isAtBottom(logEl) && addedReal > 0) {
          refs.unread += addedReal;
          refs.chatNewBtn.hidden = false;
          refs.chatNewBtn.textContent = `↓ 新着メッセージ ${refs.unread}件`;
        }
      } else {
        logEl.scrollTop = logEl.scrollHeight;
      }
      return;
    }
    if (keepBottom) {
      logEl.scrollTop = logEl.scrollHeight;
      refs.unread = 0;
      refs.chatNewBtn.hidden = true;
      this.saveChatScroll(refs);
      return;
    }
    if (anchorRow && anchorTop != null) {
      // Anchor the first visible/oldest kept message to the same visual offset.
      const delta = anchorRow.offsetTop - anchorTop;
      if (delta !== 0) logEl.scrollTop = Math.max(0, prevTop + delta);
    }
    if (addedReal > 0) {
      refs.unread += addedReal;
      refs.chatNewBtn.hidden = false;
      refs.chatNewBtn.textContent = `↓ 新着メッセージ ${refs.unread}件`;
    }
    this.saveChatScroll(refs);
  }

  private makeChatRow(c: OnlineChatMsg): HTMLDivElement {
    const tcls = c.system ? 'sys' : c.team === 0 ? 't0' : c.team === 1 ? 't1' : '';
    return el(
      'div',
      { class: `ol-chat-row ${tcls}`, 'data-msg-id': c.id },
      el('b', {}, c.from),
      el('span', { class: 'oc-text' }, c.text),
    ) as HTMLDivElement;
  }

  // =========================================================================
  // PLAYERS VOTE — host-orchestrated mode → stage vote over room relay
  //
  // The host broadcasts `mvote` phase messages (options + live tally) to
  // guests; every member clicks an option which relays `mvotePick` back to
  // the host. 5 s per phase, then a big winner banner, then the match starts.
  // =========================================================================

  /** Host entry point: START ONLINE MATCH with PLAYERS VOTE enabled. */
  private beginVote(): void {
    const net = this.ctx.actions.net;
    const room = net.room;
    if (!room || !net.isHost || room.state !== 'lobby' || this.vote) return;
    this.vote = {
      phase: 'mode',
      votes: new Map(),
      lastMsg: { t: 'mvote', phase: 'mode', options: [], votes: {} },
      winMode: null,
      winStageKey: null,
      stageOptions: null,
      timer: null,
    };
    // Prefetch the host's custom stages so the stage phase can list them.
    void StageStore.listMeta().then((metas) => {
      const v = this.vote;
      if (!v) return;
      const opts: NonNullable<typeof v.stageOptions> = MAP_ORDER.map((mp) => {
        const mm = MAPS[mp];
        return { key: `map:${mp}`, label: mm.name, sub: `${mm.jp} · ${mm.tag}`, art: mm.gradient, tag: mm.tag };
      });
      for (const meta of metas) {
        opts.push({
          key: `stage:${meta.id}`,
          label: meta.name.toUpperCase(),
          sub: `BY ${meta.author} · ${meta.placementCount} PARTS`,
          art: 'linear-gradient(135deg,#141428,#ffc94d 55%,#2fe6ff)',
          tag: 'CUSTOM',
        });
      }
      v.stageOptions = opts;
    });
    this.startVotePhase('mode');
  }

  private modeVoteOptions(): NetVoteOption[] {
    return ONLINE_MODE_ORDER.map((m) => {
      const md = MODES[m];
      return { key: m, label: md.name, sub: `${md.jp} · ${md.label}` };
    });
  }

  private startVotePhase(phase: 'mode' | 'stage'): void {
    const net = this.ctx.actions.net;
    const v = this.vote;
    if (!v || !net.isHost) return;
    if (v.timer != null) window.clearTimeout(v.timer);
    v.phase = phase;
    v.votes = new Map();
    const dur = 5000;
    const options =
      phase === 'mode'
        ? this.modeVoteOptions()
        : (v.stageOptions ??
          MAP_ORDER.map((mp) => {
            const mm = MAPS[mp];
            return { key: `map:${mp}`, label: mm.name, sub: `${mm.jp} · ${mm.tag}`, art: mm.gradient, tag: mm.tag };
          }));
    v.lastMsg = { t: 'mvote', phase, options, votes: {}, dur };
    this.broadcastVote(v.lastMsg);
    this.applyVoteMsg(v.lastMsg);
    v.timer = window.setTimeout(() => this.finishVotePhase(phase), dur);
  }

  private broadcastVote(msg: NetVoteMsg): void {
    this.ctx.actions.net.relayTo('guests', msg);
  }

  /** Re-broadcast the current phase with refreshed tallies (after each pick). */
  private broadcastVoteState(): void {
    const net = this.ctx.actions.net;
    const v = this.vote;
    const room = net.room;
    if (!v || !room) return;
    const memberIds = new Set(room.members.map((m) => m.id));
    const counts: Record<string, number> = {};
    for (const [pid, pick] of v.votes) {
      if (!memberIds.has(pid)) continue;
      counts[pick] = (counts[pick] ?? 0) + 1;
    }
    v.lastMsg = { ...v.lastMsg, votes: counts };
    this.broadcastVote(v.lastMsg);
    if (this.voteUI) {
      this.voteUI.msg = v.lastMsg;
      this.renderVoteUI();
    }
  }

  /** Relay entry point — wired from Game via UIManager.handleOnlineRelay. */
  handleVoteRelay(data: Record<string, unknown>, from: string): void {
    const net = this.ctx.actions.net;
    const room = net.room;
    if (data.t === 'mvote') {
      if (!room || room.state !== 'lobby') {
        this.clearVoteUI();
        return;
      }
      this.applyVoteMsg(data as unknown as NetVoteMsg);
      return;
    }
    if (data.t === 'mvotePick' && net.isHost && this.vote && this.vote.phase !== 'result' && this.vote.phase !== 'stageResult') {
      const pick = (data as { pick?: unknown }).pick;
      if (typeof pick === 'string' && pick) {
        this.vote.votes.set(from, pick);
        this.broadcastVoteState();
      }
    }
  }

  private applyVoteMsg(msg: NetVoteMsg): void {
    const ui = this.ensureVoteOverlay();
    const phaseChanged = ui.phase !== msg.phase;
    ui.msg = msg;
    ui.phase = msg.phase;
    if (phaseChanged) {
      ui.myPick = null;
      const dur = msg.dur ?? (msg.phase === 'result' || msg.phase === 'stageResult' ? 0 : 5000);
      ui.endsAt = dur > 0 ? Date.now() + dur : 0;
      if (ui.tick != null) window.clearInterval(ui.tick);
      ui.tick = dur > 0 ? window.setInterval(() => this.renderVoteUI(), 100) : null;
    }
    this.renderVoteUI();
  }

  private ensureVoteOverlay(): NonNullable<OnlineLobbyView['voteUI']> {
    if (this.voteUI) return this.voteUI;
    const body = el('div', { class: 'ol-vote-body' });
    const overlay = el('div', { class: 'ol-vote-overlay' }, body);
    this.root.appendChild(overlay);
    this.voteUI = { overlay, body, msg: null, phase: '', endsAt: 0, tick: null, myPick: null };
    return this.voteUI;
  }

  private castVote(key: string): void {
    const net = this.ctx.actions.net;
    const ui = this.voteUI;
    if (!ui?.msg || (ui.msg.phase !== 'mode' && ui.msg.phase !== 'stage')) return;
    this.ctx.actions.audio.uiClick();
    ui.myPick = key;
    if (net.isHost && this.vote) {
      if (net.peerId) this.vote.votes.set(net.peerId, key);
      this.broadcastVoteState();
    } else {
      net.relayTo('host', { t: 'mvotePick', pick: key });
      this.renderVoteUI();
    }
  }

  private renderVoteUI(): void {
    const ui = this.voteUI;
    if (!ui || !ui.msg) return;
    const msg = ui.msg;
    const a = this.ctx.actions;
    ui.body.replaceChildren();

    if (msg.phase === 'result' || msg.phase === 'stageResult') {
      ui.body.appendChild(
        el(
          'div',
          { class: 'ol-vote-result' },
          el('div', { class: 'ovr-kicker' }, msg.phase === 'result' ? 'MODE DECIDED' : 'STAGE DECIDED'),
          el('div', { class: 'ovr-name' }, (msg.winnerLabel ?? msg.winner ?? '').toUpperCase()),
          el('div', { class: 'ovr-sub' }, msg.phase === 'result' ? 'STAGE VOTE NEXT…' : 'MATCH STARTING…'),
        ),
      );
      return;
    }

    const isMode = msg.phase === 'mode';
    const votes = msg.votes ?? {};
    const options = msg.options ?? [];
    const left = Math.max(0, ui.endsAt - Date.now());
    const secs = (left / 1000).toFixed(1);

    const countEl = el('div', { class: 'ovr-count' }, `${secs}s`);
    const barEl = el('div', { class: 'ovr-bar' }, el('div', { class: 'ovr-bar-fill' })) as HTMLDivElement;
    const fill = barEl.firstElementChild as HTMLElement | null;
    if (fill) fill.style.width = `${Math.max(0, Math.min(100, (left / (msg.dur ?? 5000)) * 100))}%`;

    const grid = el('div', { class: isMode ? 'mode-grid ovr-grid' : 'map-grid ovr-grid' });
    for (const opt of options) {
      const tally = votes[opt.key] ?? 0;
      const tallyChip = el('span', { class: 'chip ovr-votes' }, `${tally} VOTE${tally === 1 ? '' : 'S'}`);
      let card: HTMLButtonElement;
      if (isMode) {
        const md = MODES[opt.key as OnlineModeId];
        card = el(
          'button',
          {
            class: `mode-card ui-interactive${ui.myPick === opt.key ? ' voted' : ''}`,
            type: 'button',
            onclick: () => this.castVote(opt.key),
            onmouseenter: () => a.audio.uiHover(),
          },
          el('div', { class: 'mode-ico', html: MODE_ART[opt.key as keyof typeof MODE_ART] ?? '' }),
          el(
            'div',
            { class: 'mode-body' },
            el('div', { class: 'mode-name' }, opt.label),
            el('div', { class: 'mode-jp' }, md?.jp ?? ''),
            el('div', { class: 'mode-desc' }, md?.desc ?? opt.sub ?? ''),
            el('div', { class: 'mode-meta' }, el('span', { class: 'chip' }, md?.label ?? ''), tallyChip),
          ),
        ) as HTMLButtonElement;
      } else {
        card = el(
          'button',
          {
            class: `map-card ui-interactive${ui.myPick === opt.key ? ' voted' : ''}`,
            type: 'button',
            style: opt.art ? `--art:${opt.art}` : '',
            onclick: () => this.castVote(opt.key),
            onmouseenter: () => a.audio.uiHover(),
          },
          el('div', { class: 'map-preview' }, el('span', { class: 'map-tag' }, opt.tag ?? 'STAGE')),
          el(
            'div',
            { class: 'map-body' },
            el('div', { class: 'map-name' }, opt.label),
            el('div', { class: 'map-jp' }, opt.sub ?? ''),
            el('div', { class: 'mode-meta' }, tallyChip),
          ),
        ) as HTMLButtonElement;
      }
      grid.appendChild(card);
    }

    ui.body.appendChild(
      el(
        'div',
        { class: 'ol-vote-panel' },
        el('div', { class: 'ovr-head' },
          el('div', { class: 'ovr-kicker' }, isMode ? 'VOTE 1/2 — SELECT MODE' : 'VOTE 2/2 — SELECT STAGE'),
          countEl,
        ),
        barEl,
        el('div', { class: 'ovr-hint' }, 'CLICK TO VOTE — 5 SECONDS · RE-VOTE ALLOWED'),
        grid,
      ),
    );
  }

  /** Resolve the winning option key: plurality, ties broken randomly. */
  private voteWinner(votes: Map<string, string>, validKeys: Set<string>): string | null {
    const counts = new Map<string, number>();
    for (const pick of votes.values()) {
      if (!validKeys.has(pick)) continue;
      counts.set(pick, (counts.get(pick) ?? 0) + 1);
    }
    if (!counts.size) return null;
    let best = 0;
    for (const n of counts.values()) best = Math.max(best, n);
    const leaders = [...counts.entries()].filter(([, n]) => n === best).map(([k]) => k);
    return leaders[Math.floor(Math.random() * leaders.length)] ?? leaders[0] ?? null;
  }

  private finishVotePhase(phase: 'mode' | 'stage'): void {
    const net = this.ctx.actions.net;
    const room = net.room;
    const v = this.vote;
    if (!v || !net.isHost || !room || room.state !== 'lobby') return;
    if (v.timer != null) {
      window.clearTimeout(v.timer);
      v.timer = null;
    }
    const memberIds = new Set(room.members.map((m) => m.id));
    const validVotes = new Map<string, string>();
    for (const [pid, pick] of v.votes) if (memberIds.has(pid)) validVotes.set(pid, pick);

    if (phase === 'mode') {
      const validKeys = new Set(ONLINE_MODE_ORDER);
      const winner = this.voteWinner(validVotes, validKeys) ?? room.config.mode;
      v.winMode = winner as OnlineModeId;
      const fixedMap = winner === 'city' ? 'citycore' : winner === 'battleroyale' ? 'battleroyale' : null;
      this.showVoteResult('result', MODES[winner as OnlineModeId]?.name ?? winner.toUpperCase(), () => {
        if (fixedMap) {
          // Fixed-arena modes skip the stage vote — announce the arena briefly.
          v.winStageKey = `map:${fixedMap}`;
          this.showVoteResult('stageResult', MAPS[fixedMap as MapId]?.name ?? fixedMap.toUpperCase(), () => {
            void this.launchVotedMatch();
          });
        } else {
          this.startVotePhase('stage');
        }
      });
      return;
    }

    // stage phase
    const options = v.stageOptions ?? [];
    const validKeys = new Set(options.map((o) => o.key));
    const winnerKey = this.voteWinner(validVotes, validKeys);
    const opt = options.find((o) => o.key === winnerKey) ?? null;
    const label = winnerKey?.startsWith('map:')
      ? (MAPS[winnerKey.slice(4) as MapId]?.name ?? winnerKey)
      : (opt?.label ?? 'CUSTOM STAGE');
    v.winStageKey = winnerKey;
    this.showVoteResult('stageResult', label.toUpperCase(), () => {
      void this.launchVotedMatch();
    });
  }

  /** Broadcast + render a result banner, then run `after` once it has shown. */
  private showVoteResult(phase: 'result' | 'stageResult', label: string, after: () => void): void {
    const v = this.vote;
    if (!v) return;
    v.phase = phase;
    v.lastMsg = { t: 'mvote', phase, winner: v.winStageKey ?? v.winMode ?? undefined, winnerLabel: label, dur: 1800 };
    this.broadcastVote(v.lastMsg);
    this.applyVoteMsg(v.lastMsg);
    v.timer = window.setTimeout(() => {
      v.timer = null;
      after();
    }, 1800);
  }

  /** Host: apply the voted mode/stage to the room config and start the match. */
  private async launchVotedMatch(): Promise<void> {
    const net = this.ctx.actions.net;
    const room = net.room;
    const v = this.vote;
    if (!v || !room || !net.isHost) return;
    const mode = v.winMode ?? room.config.mode;
    const patch: Partial<OnlineConfig> = { mode };
    let stage: CustomStageDefinition | undefined;
    if (mode === 'city') {
      patch.map = 'citycore';
    } else if (mode === 'battleroyale') {
      patch.map = 'battleroyale';
    } else if (v.winStageKey?.startsWith('map:')) {
      patch.map = v.winStageKey.slice(4) as MapId;
    } else if (v.winStageKey?.startsWith('stage:')) {
      const full = await StageStore.get(v.winStageKey.slice(6));
      if (full) {
        patch.map = 'custom';
        stage = full;
      } else {
        patch.map = this.lastArenaMap;
      }
    } else {
      patch.map = room.config.map === 'citycore' ? this.lastArenaMap : room.config.map;
    }
    if (stage) patch.stage = stage;
    net.updateConfig({ ...room.config, ...patch });
    net.startMatch();
    this.clearVoteSession();
    this.clearVoteUI();
  }
}
