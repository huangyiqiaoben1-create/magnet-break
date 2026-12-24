// ---------------------------------------------------------------------------
// MAGNET BREAK — Account / cloud save / feedback API client
//
// Talks to the same-origin /api/* endpoints on the online server. The account
// token lives in localStorage; the cloud save is an opaque blob of every
// `mb_*` localStorage key so ALL progression survives reinstalls / devices.
// ---------------------------------------------------------------------------

export interface AccountReward {
  id: string;
  kind: string;
  amount: number;
  label: string;
  claimed: boolean;
  createdAt: number;
}

export interface AccountInfo {
  uid: string;
  email: string;
  name: string;
  createdAt: number;
  rewards: AccountReward[];
  saveUpdatedAt: number | null;
}

export interface FeedbackItem {
  id: string;
  text: string;
  category: string;
  status: 'open' | 'adopted' | string;
  createdAt: number;
}

export interface AdminFeedbackItem extends FeedbackItem {
  name: string;
  email: string | null;
  uid: string | null;
  adoptedAt: number | null;
}

const TOKEN_KEY = 'mb_account_token';

export class AccountApi {
  token: string | null = null;
  account: AccountInfo | null = null;
  /** True when the API is unreachable (offline / plain vite dev). */
  online = true;

  constructor() {
    try {
      this.token = localStorage.getItem(TOKEN_KEY);
    } catch {
      this.token = null;
    }
  }

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    const res = await fetch(path, { ...init, headers: { ...headers, ...(init.headers as object) } });
    const body = (await res.json().catch(() => ({}))) as T & { ok?: boolean; msg?: string };
    if (!res.ok || body?.ok === false) {
      const err = new Error(body?.msg || `HTTP ${res.status}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    this.online = true;
    return body;
  }

  private setToken(token: string | null): void {
    this.token = token;
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      /* storage unavailable */
    }
  }

  async register(email: string, password: string, name: string): Promise<AccountInfo> {
    const r = await this.req<{ token: string; account: AccountInfo }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
    this.setToken(r.token);
    this.account = r.account;
    return r.account;
  }

  async login(email: string, password: string): Promise<AccountInfo> {
    const r = await this.req<{ token: string; account: AccountInfo }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    this.setToken(r.token);
    this.account = r.account;
    return r.account;
  }

  async logout(): Promise<void> {
    try {
      await this.req('/api/auth/logout', { method: 'POST' });
    } catch {
      /* offline logout still clears locally */
    }
    this.setToken(null);
    this.account = null;
  }

  /** Restore session on boot; null when logged out or server unreachable. */
  async restore(): Promise<AccountInfo | null> {
    if (!this.token) return null;
    try {
      const r = await this.req<{ account: AccountInfo }>('/api/me');
      this.account = r.account;
      return r.account;
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 401) this.setToken(null);
      this.online = false;
      return null;
    }
  }

  async refresh(): Promise<AccountInfo | null> {
    if (!this.token) return null;
    try {
      const r = await this.req<{ account: AccountInfo }>('/api/me');
      this.account = r.account;
      return r.account;
    } catch {
      return null;
    }
  }

  // ---- cloud save ----------------------------------------------------------

  /** Snapshot every `mb_*` localStorage key into one JSON blob. */
  static snapshotSave(): string {
    const out: Record<string, string> = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('mb_')) out[k] = localStorage.getItem(k) ?? '';
      }
    } catch {
      /* ignore */
    }
    return JSON.stringify(out);
  }

  /** Cloud blob → localStorage. Returns number of keys written. */
  static restoreSave(blob: string): number {
    const data = JSON.parse(blob) as Record<string, string>;
    let n = 0;
    for (const [k, v] of Object.entries(data)) {
      if (!k.startsWith('mb_') || typeof v !== 'string') continue;
      try {
        localStorage.setItem(k, v);
        n++;
      } catch {
        /* quota */
      }
    }
    return n;
  }

  async pushSave(): Promise<number | null> {
    if (!this.token) return null;
    const r = await this.req<{ updatedAt: number }>('/api/save', {
      method: 'PUT',
      body: JSON.stringify({ data: AccountApi.snapshotSave() }),
    });
    return r.updatedAt;
  }

  async pullSave(): Promise<{ data: string | null; updatedAt: number | null }> {
    return this.req('/api/save');
  }

  // ---- feedback ------------------------------------------------------------

  async sendFeedback(text: string, category: string, name: string): Promise<{ id: string }> {
    return this.req('/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ text, category, name }),
    });
  }

  async myFeedback(): Promise<FeedbackItem[]> {
    const r = await this.req<{ feedback: FeedbackItem[] }>('/api/feedback/mine');
    return r.feedback;
  }

  async claimReward(id: string): Promise<AccountReward> {
    const r = await this.req<{ reward: AccountReward }>('/api/rewards/claim', {
      method: 'POST',
      body: JSON.stringify({ id }),
    });
    return r.reward;
  }

  // ---- developer console (ADMIN_TOKEN) --------------------------------------

  private adminToken: string | null = null;

  setAdminToken(token: string | null): void {
    this.adminToken = token && token.trim() ? token.trim() : null;
    try {
      if (this.adminToken) localStorage.setItem('mb_admin_token', this.adminToken);
      else localStorage.removeItem('mb_admin_token');
    } catch {
      /* ignore */
    }
  }

  getAdminToken(): string | null {
    if (this.adminToken === null) {
      try {
        this.adminToken = localStorage.getItem('mb_admin_token');
      } catch {
        this.adminToken = null;
      }
    }
    return this.adminToken;
  }

  private async adminReq<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = this.getAdminToken();
    if (!token) throw new Error('ADMIN TOKEN REQUIRED');
    const res = await fetch(path, {
      ...init,
      headers: { 'content-type': 'application/json', 'x-admin-token': token, ...(init.headers as object) },
    });
    const body = (await res.json().catch(() => ({}))) as T & { ok?: boolean; msg?: string };
    if (!res.ok || body?.ok === false) throw new Error(body?.msg || `HTTP ${res.status}`);
    return body;
  }

  async adminFeedback(): Promise<{ feedback: AdminFeedbackItem[]; total: number }> {
    return this.adminReq('/api/admin/feedback');
  }

  async adminAdopt(id: string): Promise<{ rewarded: boolean }> {
    return this.adminReq(`/api/admin/feedback/${encodeURIComponent(id)}/adopt`, { method: 'POST' });
  }
}

export const accountApi = new AccountApi();
