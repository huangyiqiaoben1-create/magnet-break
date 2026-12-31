// ---------------------------------------------------------------------------
// MAGNET BREAK — WebSocket online client
// ---------------------------------------------------------------------------

import type {
  NetInputMsg,
  NetLoadout,
  NetPracticeMsg,
  NetPracticePose,
  NetSeatInfo,
  NetSnapshot,
  OnlineChatMsg,
  OnlineConfig,
  OnlinePublicRoom,
  OnlineRoomView,
  OnlineStartMsg,
} from '../../shared/net';
import { defaultOnlineServerUrl, quantizeSnapshot, sanitizeRoomCode } from '../../shared/net';
import { saveSystem } from '../core/SaveSystem';
import { accountApi } from './Account';

export type NetConnState = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface NetCallbacks {
  onState?(state: NetConnState, detail?: string): void;
  onHello?(id: string): void;
  onRoom?(room: OnlineRoomView): void;
  onRooms?(rooms: OnlinePublicRoom[]): void;
  onStart?(msg: OnlineStartMsg & { you: string }): void;
  onSnapshot?(snap: NetSnapshot): void;
  onRemoteInput?(peerId: string, msg: NetInputMsg): void;
  onPeerLeft?(peerId: string, name: string): void;
  onClosed?(reason: string): void;
  onLeft?(): void;
  onChat?(msg: OnlineChatMsg): void;
  onPing?(ms: number): void;
  onError?(msg: string, code?: string): void;
  onPracticePose?(peerId: string, pose: NetPracticePose): void;
  onPractice?(msg: NetPracticeMsg, from: string): void;
  /** BATTLE ROYALE: a guest dropped into a running match (host spawns their avatar). */
  onSeatJoin?(seat: NetSeatInfo): void;
  /** Lobby-only relay payloads the client doesn't specifically handle
   *  (mode/stage vote: `mvote` / `mvotePick`). */
  onRelay?(data: Record<string, unknown>, from: string): void;
  /** Server-pushed account event (friend request / accepted). */
  onFriendEvent?(kind: string, from: { uid: string; name: string }): void;
  /** Joined a room mid-match: live match config + seats for the spectate view. */
  onSpectate?(start: OnlineStartMsg & { you: string }): void;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private pingTimer: number | null = null;
  private connectTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private static readonly MAX_RECONNECT = 6;
  private urlValue: string;
  private cb: NetCallbacks = {};

  state: NetConnState = 'disconnected';
  peerId: string | null = null;
  room: OnlineRoomView | null = null;
  /** True after joining a room mid-match: waiting for the post-match lobby. */
  spectating = false;
  /** Account uid bound via the `auth` message (null when logged out). */
  authUid: string | null = null;
  publicRooms: OnlinePublicRoom[] = [];
  chatLog: OnlineChatMsg[] = [];
  pingMs = 0;
  lastError = '';

  constructor(url?: string) {
    this.urlValue = url || defaultOnlineServerUrl();
  }

  get url(): string {
    return this.urlValue;
  }

  setUrl(url: string): void {
    const clean = url.trim() || defaultOnlineServerUrl();
    this.urlValue = clean;
    // Persisted through the versioned save layer (verified write + backup, payload stays a raw URL).
    saveSystem.writeOnlineUrl(clean);
  }

  get connected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN && this.state === 'connected';
  }

  get isHost(): boolean {
    return !!this.room && !!this.peerId && this.room.hostId === this.peerId;
  }

  /** True while an automatic reconnect attempt is scheduled or in flight. */
  get reconnecting(): boolean {
    return this.reconnectTimer !== null || this.state === 'connecting';
  }

  setCallbacks(cb: NetCallbacks): void {
    this.cb = cb;
  }

  private setState(state: NetConnState, detail?: string): void {
    this.state = state;
    if (detail) this.lastError = detail;
    this.cb.onState?.(state, detail);
  }

  connect(url?: string): Promise<string> {
    if (url) this.setUrl(url);
    if (this.connected && this.peerId) return Promise.resolve(this.peerId);
    this.disconnect(false);
    this.lastError = '';
    this.setState('connecting');

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const fail = (reason: string): void => {
        if (settled) return;
        settled = true;
        this.clearTimers();
        this.setState('error', reason);
        this.cb.onError?.(reason, 'CONNECT');
        reject(new Error(reason));
      };

      let ws: WebSocket;
      try {
        ws = new WebSocket(this.urlValue);
      } catch (err) {
        fail(`無効なURLです: ${this.urlValue}`);
        void err;
        return;
      }
      this.ws = ws;

      this.connectTimer = window.setTimeout(() => {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        fail(`サーバーに接続できませんでした (${this.urlValue})`);
      }, 6500);

      ws.onopen = () => {
        this.startPingLoop();
      };

      ws.onmessage = (ev) => {
        if (typeof ev.data !== 'string') return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(ev.data) as Record<string, unknown>;
        } catch {
          return;
        }
        const t = msg.t;
        if (typeof t !== 'string') return;

        if (t === 'hello' && typeof msg.id === 'string') {
          if (this.connectTimer !== null) {
            clearTimeout(this.connectTimer);
            this.connectTimer = null;
          }
          this.peerId = msg.id;
          this.reconnectAttempts = 0;
          this.setState('connected');
          this.cb.onHello?.(msg.id);
          // Bind the session to the logged-in account (friends / presence).
          if (accountApi.token) this.sendRaw({ t: 'auth', token: accountApi.token });
          this.sendRaw({ t: 'ping', ts: performance.now() });
          this.listRooms();
          if (!settled) {
            settled = true;
            resolve(msg.id);
          }
          return;
        }

        this.handleMessage(t, msg);
      };

      ws.onerror = () => {
        if (!settled) fail(`接続エラー — サーバーが起動しているか確認してください (${this.urlValue})`);
      };

      ws.onclose = () => {
        const wasConnected = this.state === 'connected';
        this.clearTimers();
        this.ws = null;
        this.room = null;
        if (!settled) {
          fail(`サーバーとの接続が切断されました (${this.urlValue})`);
          return;
        }
        if (wasConnected) {
          this.setState('disconnected', 'サーバーから切断されました');
          this.cb.onClosed?.('DISCONNECTED');
          this.scheduleReconnect();
        }
      };
    });
  }

  /** Auto-reconnect with linear backoff after an unexpected drop. The room is
   *  gone either way — this only restores server connectivity so the lobby is
   *  usable again without a manual CONNECT. Stops after MAX_RECONNECT tries or
   *  on any explicit disconnect()/connect() call. */
  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= NetClient.MAX_RECONNECT) return;
    this.reconnectAttempts++;
    const delay = Math.min(8000, 1000 * this.reconnectAttempts);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.state === 'connected' || this.state === 'connecting') return;
      this.setState('connecting', `RECONNECTING… (${this.reconnectAttempts}/${NetClient.MAX_RECONNECT})`);
      void this.connect().catch(() => {
        if (this.state === 'error' || this.state === 'disconnected') this.scheduleReconnect();
      });
    }, delay);
  }

  disconnect(notify = true): void {
    this.clearTimers();
    const ws = this.ws;
    this.ws = null;
    this.room = null;
    this.spectating = false;
    this.authUid = null;
    this.peerId = null;
    this.pingMs = 0;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
    if (notify) this.setState('disconnected');
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private startPingLoop(): void {
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.sendRaw({ t: 'ping', ts: performance.now(), rtt: this.pingMs || undefined });
      }
    }, 2000);
  }

  private handleMessage(t: string, msg: Record<string, unknown>): void {
    switch (t) {
      case 'pong': {
        const ts = typeof msg.ts === 'number' ? msg.ts : 0;
        if (ts > 0) {
          const rtt = Math.max(0, Math.round(performance.now() - ts));
          this.pingMs = this.pingMs > 0 ? Math.round(this.pingMs * 0.6 + rtt * 0.4) : rtt;
          this.cb.onPing?.(this.pingMs);
        }
        return;
      }
      case 'joined': {
        const room = msg.room as OnlineRoomView | undefined;
        if (typeof msg.you === 'string') this.peerId = msg.you;
        this.chatLog = [];
        this.spectating = msg.watch === true;
        if (room) {
          this.room = room;
          this.cb.onRoom?.(room);
        }
        return;
      }
      case 'room': {
        const room = msg.room as OnlineRoomView | undefined;
        if (room) {
          // Back in the lobby (rematch / next match cycle) — stop spectating.
          if (room.state === 'lobby') this.spectating = false;
          this.room = room;
          this.cb.onRoom?.(room);
        }
        return;
      }
      case 'spectate': {
        // Mid-match joiner: server hands over the live match description.
        const config = msg.config as OnlineStartMsg['config'] | undefined;
        const seats = Array.isArray(msg.seats) ? (msg.seats as OnlineStartMsg['seats']) : null;
        if (config && seats && this.peerId) {
          this.cb.onSpectate?.({ config, seats, you: this.peerId } as OnlineStartMsg & { you: string });
        }
        return;
      }
      case 'authOk': {
        this.authUid = typeof msg.uid === 'string' ? msg.uid : null;
        return;
      }
      case 'authFail': {
        this.authUid = null;
        return;
      }
      case 'friendEvent': {
        const from = msg.from as { uid?: string; name?: string } | undefined;
        if (from && typeof from.uid === 'string') {
          this.cb.onFriendEvent?.(typeof msg.kind === 'string' ? msg.kind : 'request', {
            uid: from.uid,
            name: typeof from.name === 'string' ? from.name : 'PILOT',
          });
        }
        return;
      }
      case 'rooms': {
        const rooms = Array.isArray(msg.rooms) ? (msg.rooms as OnlinePublicRoom[]) : [];
        this.publicRooms = rooms;
        this.cb.onRooms?.(rooms);
        return;
      }
      case 'left': {
        this.room = null;
        this.spectating = false;
        this.chatLog = [];
        this.cb.onLeft?.();
        return;
      }
      case 'closed': {
        this.room = null;
        this.spectating = false;
        this.chatLog = [];
        const reason = typeof msg.reason === 'string' ? msg.reason : 'CLOSED';
        this.cb.onClosed?.(reason);
        return;
      }
      case 'chat': {
        const c = msg.msg as OnlineChatMsg | undefined;
        if (c && typeof c.text === 'string') {
          this.chatLog.push(c);
          if (this.chatLog.length > 60) this.chatLog.shift();
          this.cb.onChat?.(c);
        }
        return;
      }
      case 'start': {
        const start = msg as unknown as OnlineStartMsg & { you: string };
        if (typeof start.you === 'string') this.peerId = start.you;
        this.spectating = false;
        if (this.room) this.room.state = 'playing';
        this.cb.onStart?.(start);
        return;
      }
      case 'relay': {
        const from = typeof msg.from === 'string' ? msg.from : '';
        const data = msg.data as Record<string, unknown> | undefined;
        if (!data || typeof data.t !== 'string') return;
        if (data.t === 'snap') {
          this.cb.onSnapshot?.(data as unknown as NetSnapshot);
        } else if (data.t === 'in') {
          this.cb.onRemoteInput?.(from, data as unknown as NetInputMsg);
        } else if (data.t === 'peerLeft' && typeof data.peerId === 'string') {
          this.cb.onPeerLeft?.(data.peerId, typeof data.name === 'string' ? data.name : 'GUEST');
        } else if (data.t === 'pose') {
          this.cb.onPracticePose?.(from, data as unknown as NetPracticePose);
        } else if (data.t === 'practice') {
          this.cb.onPractice?.(data as unknown as NetPracticeMsg, from);
        } else if (data.t === 'seatJoin') {
          const seat = data.seat as NetSeatInfo | undefined;
          if (seat && typeof seat.peerId === 'string') this.cb.onSeatJoin?.(seat);
        } else {
          this.cb.onRelay?.(data, from);
        }
        return;
      }
      case 'error': {
        const text = typeof msg.msg === 'string' ? msg.msg : 'ONLINE ERROR';
        this.lastError = text;
        this.cb.onError?.(text, typeof msg.code === 'string' ? msg.code : undefined);
        return;
      }
      default:
        return;
    }
  }

  private sendRaw(obj: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(obj));
    } catch {
      /* socket closing */
    }
  }

  /** (Re)bind this connection to the logged-in account — call after login
   *  while already connected, or the next reconnect sends it automatically. */
  authAccount(): void {
    if (accountApi.token) this.sendRaw({ t: 'auth', token: accountApi.token });
  }

  // ---- lobby & room commands ----------------------------------------------

  listRooms(): void {
    this.sendRaw({ t: 'list' });
  }

  createRoom(name: string, loadout: NetLoadout, config?: Partial<OnlineConfig>): void {
    this.sendRaw({ t: 'create', name, loadout, config });
  }

  joinRoom(code: string, name: string, loadout: NetLoadout): void {
    const clean = sanitizeRoomCode(code);
    if (clean.length !== 4) {
      this.cb.onError?.('4文字のルームコードを入力してください', 'CODE');
      return;
    }
    this.sendRaw({ t: 'join', code: clean, name, loadout });
  }

  quickJoin(name: string, loadout: NetLoadout, mode?: string): void {
    this.sendRaw(mode ? { t: 'quickJoin', name, loadout, mode } : { t: 'quickJoin', name, loadout });
  }

  leaveRoom(): void {
    this.sendRaw({ t: 'leave' });
    this.room = null;
    this.chatLog = [];
  }

  setTeam(team: 'auto' | 0 | 1): void {
    this.sendRaw({ t: 'team', team });
  }

  /** HOST ONLY: assign any member's team preference from the lobby. */
  setMemberTeam(peerId: string, team: 'auto' | 0 | 1): void {
    this.sendRaw({ t: 'teamSet', peer: peerId, team });
  }

  setReady(ready: boolean): void {
    this.sendRaw({ t: 'ready', ready });
  }

  updateLoadout(name: string, loadout: NetLoadout): void {
    this.sendRaw({ t: 'loadout', name, loadout });
  }

  updateConfig(config: Partial<OnlineConfig>): void {
    this.sendRaw({ t: 'config', config });
  }

  startMatch(): void {
    this.sendRaw({ t: 'start' });
  }

  rematch(): void {
    this.sendRaw({ t: 'rematch' });
  }

  sendChat(text: string): void {
    const clean = text.trim().slice(0, 120);
    if (!clean) return;
    this.sendRaw({ t: 'chat', text: clean });
  }

  // ---- match relay --------------------------------------------------------

  sendInput(msg: NetInputMsg): void {
    this.sendRaw({ t: 'relay', to: 'host', data: msg });
  }

  sendSnapshot(snap: NetSnapshot): void {
    quantizeSnapshot(snap);
    this.sendRaw({ t: 'relay', to: 'guests', data: snap });
  }

  /** Broadcast a lobby practice-range pose to everyone else in the room. */
  sendPracticePose(pose: NetPracticePose): void {
    this.sendRaw({ t: 'relay', to: '*', data: pose });
  }

  /** Broadcast lobby practice-range state (host toggles, everyone follows). */
  sendPracticeState(msg: NetPracticeMsg): void {
    this.sendRaw({ t: 'relay', to: '*', data: msg });
  }

  /** Generic lobby relay (mode/stage vote picks & phase broadcasts). */
  relayTo(to: 'host' | 'guests' | '*' | string, data: unknown): void {
    this.sendRaw({ t: 'relay', to, data });
  }
}
