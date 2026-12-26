// ---------------------------------------------------------------------------
// MAGNET BREAK — COMMUNITY MAP NETWORK API client
//
// Same-origin /api/maps* + /api/community/maps endpoints on the online
// server. Reuses the account session token (Bearer auth). All map payloads
// are untrusted data — callers must run parseStage() before use.
// ---------------------------------------------------------------------------

import { accountApi } from './Account';
import type {
  CommunityListResult, CommunityMapDetail, CommunityMapView,
  CreatorPage, MapCategory, MapRemixPermission, MapSort, MapVisibility,
  MapVersionInfo,
} from '../../shared/mapnet';
import type { CustomStageDefinition } from '../../shared/stage';

export interface PublishInput {
  title: string;
  description: string;
  category: MapCategory;
  tags: string[];
  visibility: MapVisibility;
  remix: MapRemixPermission;
  stage: CustomStageDefinition;
  sourceCode?: string;
  sourceVersion?: number;
  changeLog?: string;
}

export interface DownloadResult {
  map: CommunityMapView;
  stage: CustomStageDefinition;
  version: number;
  attribution: { mapId: string; code: string; author: string; title: string; version: number } | null;
}

class MapsApi {
  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (accountApi.token) headers.authorization = `Bearer ${accountApi.token}`;
    const res = await fetch(path, { ...init, headers: { ...headers, ...(init.headers as object) } });
    const body = (await res.json().catch(() => ({}))) as T & { ok?: boolean; msg?: string };
    if (!res.ok || body?.ok === false) {
      const err = new Error(body?.msg || `HTTP ${res.status}`) as Error & { status?: number; code?: string };
      err.status = res.status;
      err.code = body?.msg;
      throw err;
    }
    return body;
  }

  async publish(input: PublishInput): Promise<CommunityMapView> {
    const r = await this.req<{ map: CommunityMapView }>('/api/maps', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return r.map;
  }

  async publishVersion(mapId: string, stage: CustomStageDefinition, changeLog: string): Promise<{ map: CommunityMapView; version: number }> {
    return this.req(`/api/maps/${encodeURIComponent(mapId)}/versions`, {
      method: 'POST',
      body: JSON.stringify({ stage, changeLog }),
    });
  }

  async byCode(code: string): Promise<CommunityMapDetail> {
    return this.req(`/api/maps/code/${encodeURIComponent(code)}`);
  }

  async versions(code: string): Promise<MapVersionInfo[]> {
    const r = await this.req<{ versions: MapVersionInfo[] }>(`/api/maps/code/${encodeURIComponent(code)}/versions`);
    return r.versions;
  }

  async download(code: string): Promise<DownloadResult> {
    return this.req(`/api/maps/code/${encodeURIComponent(code)}/download`);
  }

  async community(opts: { sort?: MapSort; category?: MapCategory | ''; q?: string; page?: number; pageSize?: number } = {}): Promise<CommunityListResult> {
    const p = new URLSearchParams();
    if (opts.sort) p.set('sort', opts.sort);
    if (opts.category) p.set('category', opts.category);
    if (opts.q) p.set('q', opts.q);
    if (opts.page) p.set('page', String(opts.page));
    if (opts.pageSize) p.set('pageSize', String(opts.pageSize));
    return this.req(`/api/community/maps?${p.toString()}`);
  }

  async mine(): Promise<CommunityMapView[]> {
    const r = await this.req<{ maps: CommunityMapView[] }>('/api/maps/mine');
    return r.maps;
  }

  async creator(name: string): Promise<CreatorPage> {
    return this.req(`/api/creators/${encodeURIComponent(name)}`);
  }

  async favorite(mapId: string, on: boolean): Promise<{ favorited: boolean; favorites: number }> {
    return this.req(`/api/maps/${encodeURIComponent(mapId)}/favorite`, { method: on ? 'POST' : 'DELETE' });
  }

  async report(mapId: string, reason: string): Promise<{ ok: boolean }> {
    return this.req(`/api/maps/${encodeURIComponent(mapId)}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  async unpublish(mapId: string): Promise<CommunityMapView> {
    const r = await this.req<{ map: CommunityMapView }>(`/api/maps/${encodeURIComponent(mapId)}/unpublish`, { method: 'POST' });
    return r.map;
  }

  async remove(mapId: string): Promise<void> {
    await this.req(`/api/maps/${encodeURIComponent(mapId)}/delete`, { method: 'POST' });
  }
}

export const mapsApi = new MapsApi();
