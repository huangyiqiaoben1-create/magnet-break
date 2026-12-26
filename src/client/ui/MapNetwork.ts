// ---------------------------------------------------------------------------
// MAGNET BREAK — COMMUNITY MAP NETWORK: browser UI
//
// Full-screen overlay with five sections:
//   COMMUNITY  — browse/search/paginate published maps
//   MAP CODE   — enter a code → details
//   MY STAGES  — local StageStore list + publish/update/duplicate/delete
//   DOWNLOADED — local copies with origin attribution
//   PUBLISHED  — maps this account published (versions/unpublish/delete)
//
// All remote stage payloads go through parseStage() before touching the
// editor or a match — the server data is untrusted.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { el } from './dom';
import { StageStore } from '../stage/StageStore';
import { parseStage, type CustomStageDefinition } from '../../shared/stage';
import { buildCustomStage } from '../stage/CustomMapBuilder';
import { PhysicsWorld } from '../physics/PhysicsWorld';
import { mapsApi, type PublishInput } from '../net/MapsApi';
import { accountApi } from '../net/Account';
import {
  MAP_CATEGORIES, normalizeMapCode, formatBytes, formatDate,
  type CommunityMapDetail, type CommunityMapView, type MapCategory,
  type MapRemixPermission, type MapSort, type MapVisibility,
} from '../../shared/mapnet';

export interface MapNetworkHooks {
  /** Launch a sandbox match on a stage (downloaded / previewed / edited). */
  onPlayStage(stage: CustomStageDefinition): void;
  /** Open the stage editor on a stage. */
  onEditStage(stage: CustomStageDefinition): void;
  /** Return to the previous screen. */
  onExit(): void;
  toast(msg: string): void;
}

type Tab = 'community' | 'code' | 'mine' | 'downloaded' | 'published';

const LS_PUB = 'mb_published_maps_v1';

interface PubRec { mapId: string; code: string; version: number; title: string; updatedAt: number; }

function loadPubMap(): Record<string, PubRec> {
  try { return JSON.parse(localStorage.getItem(LS_PUB) ?? '{}') as Record<string, PubRec>; }
  catch { return {}; }
}
function savePubMap(m: Record<string, PubRec>): void {
  try { localStorage.setItem(LS_PUB, JSON.stringify(m)); } catch { /* quota */ }
}

const SORTS: { id: MapSort; label: string }[] = [
  { id: 'newest', label: 'NEWEST' },
  { id: 'popular', label: 'POPULAR' },
  { id: 'downloaded', label: 'DOWNLOADED' },
  { id: 'trending', label: 'TRENDING' },
  { id: 'updated', label: 'UPDATED' },
  { id: 'remixed', label: 'REMIXED' },
];

const CSS = `
.mbnet{position:fixed;inset:0;z-index:60;pointer-events:auto;background:radial-gradient(120% 100% at 50% 0%,#0a1226 0%,#05070f 70%);color:#dfe9f5;font-family:inherit;display:flex;flex-direction:column;overflow:hidden;}
.mbnet *{box-sizing:border-box;}
.mbnet-head{display:flex;align-items:center;gap:10px;padding:10px 16px;border-bottom:1px solid rgba(47,230,255,.15);background:rgba(8,14,28,.7);flex-wrap:wrap;}
.mbnet-title{font-size:15px;letter-spacing:3px;color:#4dffa8;font-weight:700;margin-right:8px;}
.mbnet-tab{padding:7px 14px;border:1px solid rgba(120,150,190,.25);background:rgba(20,30,52,.6);color:#9fb4cf;font-size:11px;letter-spacing:1.5px;cursor:pointer;border-radius:3px;}
.mbnet-tab.on{border-color:#4dffa8;color:#4dffa8;background:rgba(77,255,168,.08);}
.mbnet-tab:hover{border-color:#4dffa8;}
.mbnet-body{flex:1;overflow-y:auto;padding:16px;}
.mbnet-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px;}
.mbnet-card{border:1px solid rgba(120,150,190,.22);background:linear-gradient(160deg,#0e1628,#0a101f);border-radius:6px;overflow:hidden;cursor:pointer;transition:border-color .15s;display:flex;flex-direction:column;}
.mbnet-card:hover{border-color:#4dffa8;}
.mbnet-thumb{width:100%;height:130px;object-fit:cover;background:#0a0f1e;display:block;}
.mbnet-thumb-ph{width:100%;height:130px;background:linear-gradient(135deg,#101a30,#0a1020);display:flex;align-items:center;justify-content:center;color:#33507a;font-size:10px;letter-spacing:2px;}
.mbnet-cbody{padding:10px 12px;display:flex;flex-direction:column;gap:5px;flex:1;}
.mbnet-cname{font-size:13px;font-weight:700;color:#eaf4ff;letter-spacing:.5px;}
.mbnet-csub{font-size:10px;color:#7d93ad;letter-spacing:1px;}
.mbnet-cmeta{font-size:10px;color:#5f7792;display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;}
.mbnet-chip{font-size:9px;padding:2px 7px;border:1px solid rgba(120,150,190,.3);border-radius:10px;color:#9fb4cf;letter-spacing:1px;}
.mbnet-chip.acc{border-color:#4dffa8;color:#4dffa8;}
.mbnet-chip.warn{border-color:#ffb347;color:#ffb347;}
.mbnet-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px;}
.mbnet-btn{padding:8px 16px;border:1px solid rgba(47,230,255,.4);background:rgba(47,230,255,.08);color:#bdf3ff;font-size:11px;letter-spacing:1.5px;cursor:pointer;border-radius:3px;}
.mbnet-btn:hover{background:rgba(47,230,255,.18);}
.mbnet-btn.pri{border-color:#4dffa8;background:rgba(77,255,168,.12);color:#4dffa8;}
.mbnet-btn.pri:hover{background:rgba(77,255,168,.22);}
.mbnet-btn.danger{border-color:#ff5f7a;color:#ff8d9a;background:rgba(255,95,122,.07);}
.mbnet-btn.ghost{border-color:rgba(120,150,190,.25);color:#7d93ad;}
.mbnet-btn:disabled{opacity:.4;cursor:default;}
.mbnet-input{background:#0a1120;border:1px solid rgba(120,150,190,.3);color:#eaf4ff;padding:9px 12px;font-size:13px;letter-spacing:1px;border-radius:3px;outline:none;}
.mbnet-input:focus{border-color:#4dffa8;}
.mbnet-input.big{font-size:22px;letter-spacing:4px;text-transform:uppercase;text-align:center;padding:14px;}
.mbnet-label{font-size:9px;color:#7d93ad;letter-spacing:1.5px;display:block;margin-bottom:4px;}
.mbnet-msg{font-size:12px;padding:10px 14px;border-radius:4px;margin:10px 0;letter-spacing:.5px;}
.mbnet-msg.err{border:1px solid rgba(255,95,122,.4);background:rgba(255,95,122,.08);color:#ffb9c4;}
.mbnet-msg.ok{border:1px solid rgba(77,255,168,.4);background:rgba(77,255,168,.08);color:#b8ffd9;}
.mbnet-msg.info{border:1px solid rgba(47,230,255,.3);background:rgba(47,230,255,.06);color:#bdf3ff;}
.mbnet-details{display:grid;grid-template-columns:minmax(280px,1.1fr) minmax(300px,1fr);gap:18px;}
@media(max-width:900px){.mbnet-details{grid-template-columns:1fr;}}
.mbnet-preview{position:relative;border:1px solid rgba(120,150,190,.25);border-radius:6px;overflow:hidden;background:#05070f;min-height:280px;}
.mbnet-preview canvas{width:100%;height:100%;display:block;}
.mbnet-pv-spin{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#4dffa8;font-size:11px;letter-spacing:2px;}
.mbnet-kv{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;font-size:11px;margin:10px 0;}
.mbnet-kv dt{color:#7d93ad;letter-spacing:1px;} .mbnet-kv dd{color:#eaf4ff;margin:0;}
.mbnet-actions{display:flex;flex-direction:column;gap:8px;margin-top:14px;}
.mbnet-dl{max-width:520px;margin:0 auto;text-align:center;padding-top:8vh;}
.mbnet-modal{position:fixed;inset:0;z-index:70;background:rgba(3,6,12,.82);display:flex;align-items:center;justify-content:center;padding:20px;}
.mbnet-modal-box{width:min(560px,100%);max-height:88vh;overflow-y:auto;background:linear-gradient(170deg,#101a30,#0a101f);border:1px solid rgba(47,230,255,.3);border-radius:8px;padding:22px;}
.mbnet-modal-title{font-size:14px;letter-spacing:3px;color:#4dffa8;margin-bottom:16px;}
.mbnet-field{margin-bottom:12px;}
.mbnet-count{font-size:9px;color:#5f7792;text-align:right;}
.mbnet-pager{display:flex;gap:10px;justify-content:center;align-items:center;margin-top:14px;font-size:11px;color:#7d93ad;}
`;

export class MapNetwork {
  private root: HTMLDivElement;
  private body: HTMLDivElement;
  private tab: Tab = 'community';
  private sort: MapSort = 'newest';
  private category: MapCategory | '' = '';
  private query = '';
  private page = 1;
  private totalPages = 1;
  private detail: CommunityMapDetail | null = null;
  private preview: StagePreview | null = null;
  private raf = 0;
  private disposed = false;

  constructor(private uiRoot: HTMLElement, private hooks: MapNetworkHooks) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root = el('div', { class: 'mbnet' });
    const head = el('div', { class: 'mbnet-head' },
      el('span', { class: 'mbnet-title' }, 'MAP NETWORK'),
    );
    const tabs: { id: Tab; label: string }[] = [
      { id: 'community', label: 'COMMUNITY' },
      { id: 'code', label: 'MAP CODE' },
      { id: 'mine', label: 'MY STAGES' },
      { id: 'downloaded', label: 'DOWNLOADED' },
      { id: 'published', label: 'PUBLISHED' },
    ];
    for (const t of tabs) {
      const b = el('button', { class: 'mbnet-tab', type: 'button' }, t.label);
      b.addEventListener('click', () => { this.tab = t.id; this.render(); });
      (b as any)._tabId = t.id;
      head.appendChild(b);
    }
    head.appendChild(el('span', { style: 'flex:1' }));
    const close = el('button', { class: 'mbnet-btn ghost', type: 'button' }, 'CLOSE');
    close.addEventListener('click', () => this.dispose());
    head.appendChild(close);
    this.body = el('div', { class: 'mbnet-body' });
    this.root.append(head, this.body);
    uiRoot.appendChild(this.root);
    this.render();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.preview?.dispose();
    this.root.remove();
    this.hooks.onExit();
  }

  // ============================================================ rendering ==

  private render(): void {
    if (this.disposed) return;
    // tab active state
    this.root.querySelectorAll('.mbnet-tab').forEach((b) => {
      b.classList.toggle('on', (b as any)._tabId === this.tab);
    });
    this.body.innerHTML = '';
    switch (this.tab) {
      case 'community': void this.renderCommunity(); break;
      case 'code': this.renderCodeTab(); break;
      case 'mine': void this.renderMine(); break;
      case 'downloaded': void this.renderDownloaded(); break;
      case 'published': void this.renderPublished(); break;
    }
  }

  private msg(kind: 'err' | 'ok' | 'info', text: string): HTMLElement {
    return el('div', { class: `mbnet-msg ${kind}` }, text);
  }

  // ------------------------------------------------------------- community --

  private async renderCommunity(): Promise<void> {
    const wrap = el('div');
    // controls row
    const search = el('input', { class: 'mbnet-input', type: 'search', placeholder: 'SEARCH NAME / CREATOR / CODE / TAG…', value: this.query, style: 'min-width:220px;flex:1;' }) as HTMLInputElement;
    let deb: any = null;
    search.addEventListener('input', () => {
      clearTimeout(deb);
      deb = setTimeout(() => { this.query = search.value.trim(); this.page = 1; void this.renderCommunity(); }, 400);
    });
    const catSel = el('select', { class: 'mbnet-input' },
      el('option', { value: '' }, 'ALL CATEGORIES'),
      ...MAP_CATEGORIES.map((c) => el('option', { value: c, selected: this.category === c ? '' : undefined }, c.toUpperCase())),
    ) as HTMLSelectElement;
    catSel.value = this.category;
    catSel.addEventListener('change', () => { this.category = catSel.value as MapCategory | ''; this.page = 1; void this.renderCommunity(); });
    const sortRow = el('div', { class: 'mbnet-row' });
    for (const s of SORTS) {
      const b = el('button', { class: `mbnet-btn${this.sort === s.id ? ' pri' : ' ghost'}`, type: 'button' }, s.label);
      b.addEventListener('click', () => { this.sort = s.id; this.page = 1; void this.renderCommunity(); });
      sortRow.appendChild(b);
    }
    wrap.append(el('div', { class: 'mbnet-row' }, search, catSel), sortRow);
    const grid = el('div', { class: 'mbnet-grid' });
    const pager = el('div', { class: 'mbnet-pager' });
    wrap.append(grid, pager);
    this.body.appendChild(wrap);
    grid.appendChild(el('div', { class: 'mbnet-msg info' }, 'LOADING COMMUNITY MAPS…'));
    try {
      const r = await mapsApi.community({ sort: this.sort, category: this.category, q: this.query, page: this.page, pageSize: 12 });
      if (this.disposed || this.tab !== 'community') return;
      grid.innerHTML = '';
      this.totalPages = Math.max(1, Math.ceil(r.total / r.pageSize));
      if (!r.maps.length) {
        grid.appendChild(el('div', { class: 'mbnet-msg info' }, 'NO MAPS FOUND — BE THE FIRST TO PUBLISH!'));
      }
      for (const m of r.maps) grid.appendChild(this.card(m));
      pager.innerHTML = '';
      const prev = el('button', { class: 'mbnet-btn ghost', type: 'button', disabled: this.page <= 1 ? '' : undefined }, '← PREV');
      prev.addEventListener('click', () => { this.page--; void this.renderCommunity(); });
      const next = el('button', { class: 'mbnet-btn ghost', type: 'button', disabled: this.page >= this.totalPages ? '' : undefined }, 'NEXT →');
      next.addEventListener('click', () => { this.page++; void this.renderCommunity(); });
      pager.append(prev, el('span', {}, `PAGE ${this.page} / ${this.totalPages} · ${r.total} MAPS`), next);
    } catch (err) {
      if (this.disposed) return;
      grid.innerHTML = '';
      grid.appendChild(this.msg('err', `SERVER UNREACHABLE — ${(err as Error).message}`));
    }
  }

  private card(m: CommunityMapView): HTMLElement {
    return el('div', { class: 'mbnet-card', onclick: () => void this.openDetails(m.code) },
      m.thumbnail
        ? el('img', { class: 'mbnet-thumb', src: m.thumbnail, alt: m.title })
        : el('div', { class: 'mbnet-thumb-ph' }, 'NO THUMBNAIL'),
      el('div', { class: 'mbnet-cbody' },
        el('div', { class: 'mbnet-cname' }, m.title.toUpperCase()),
        el('div', { class: 'mbnet-csub' }, `BY ${m.creator} · ${m.code}`),
        el('div', { class: 'mbnet-cmeta' },
          el('span', { class: 'mbnet-chip' }, m.category.toUpperCase()),
          el('span', { class: 'mbnet-chip acc' }, `v${m.version}`),
          el('span', { class: 'mbnet-chip' }, `⬇ ${m.downloads}`),
          el('span', { class: 'mbnet-chip' }, `♥ ${m.favorites}`),
          m.source ? el('span', { class: 'mbnet-chip warn' }, 'REMIX') : null,
          m.visibility !== 'public' ? el('span', { class: 'mbnet-chip warn' }, m.visibility.toUpperCase()) : null,
        ),
      ),
    );
  }

  // ------------------------------------------------------------- map code --

  private renderCodeTab(): void {
    const wrap = el('div', { class: 'mbnet-dl' });
    wrap.appendChild(el('div', { style: 'font-size:15px;letter-spacing:4px;color:#4dffa8;margin-bottom:6px;' }, 'ENTER MAP CODE'));
    wrap.appendChild(el('div', { style: 'font-size:10px;color:#7d93ad;letter-spacing:1px;margin-bottom:18px;' }, '例: MB-7K4P9X2Q — コードを知っている人だけが見つけられる UNLISTED マップもあります'));
    const input = el('input', { class: 'mbnet-input big', type: 'text', maxlength: '12', placeholder: 'MB-XXXXXXXX', autocomplete: 'off' }) as HTMLInputElement;
    const status = el('div');
    const search = async () => {
      const code = normalizeMapCode(input.value);
      if (!code) {
        status.innerHTML = '';
        status.appendChild(this.msg('err', 'INVALID CODE FORMAT — MB-XXXXXXXX (例: MB-7K4P9X2Q)'));
        return;
      }
      status.innerHTML = '';
      status.appendChild(this.msg('info', `SEARCHING ${code}…`));
      try {
        await this.openDetails(code);
      } catch (err) {
        status.innerHTML = '';
        const e = err as Error & { code?: string; status?: number };
        if (e.code === 'MAP CODE NOT FOUND' || e.code === 'INVALID MAP CODE') {
          status.appendChild(this.msg('err', 'このマップコードは見つかりませんでした。'));
        } else if (e.code === 'ACCESS DENIED' || e.status === 403) {
          status.appendChild(this.msg('err', 'このマップにはアクセスできません。'));
        } else {
          status.appendChild(this.msg('err', 'サーバーに接続できません。接続を確認して再試行してください。'));
        }
      }
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') void search(); });
    wrap.append(
      input,
      el('div', { class: 'mbnet-actions', style: 'align-items:center;' },
        el('button', { class: 'mbnet-btn pri', type: 'button', style: 'min-width:200px;', onclick: () => void search() }, 'SEARCH MAP'),
        el('div', { class: 'mbnet-row', style: 'justify-content:center;margin:0;' },
          el('button', { class: 'mbnet-btn ghost', type: 'button', onclick: () => { void navigator.clipboard?.readText().then((t) => { input.value = t.trim(); }).catch(() => { /* clipboard denied */ }); } }, 'PASTE CODE'),
          el('button', { class: 'mbnet-btn ghost', type: 'button', onclick: () => { input.value = ''; input.focus(); } }, 'CLEAR'),
        ),
      ),
      status,
    );
    this.body.appendChild(wrap);
  }

  // ------------------------------------------------------------- details ---

  private async openDetails(code: string): Promise<void> {
    const d = await mapsApi.byCode(code);
    if (this.disposed) return;
    this.detail = d;
    this.tab = 'community'; // details overlays whatever tab was active
    this.renderDetails();
  }

  private renderDetails(): void {
    const d = this.detail;
    if (!d) return;
    const m = d.map;
    this.body.innerHTML = '';
    const left = el('div');
    // 3D preview pane
    const pv = el('div', { class: 'mbnet-preview' }, el('div', { class: 'mbnet-pv-spin' }, 'BUILDING 3D PREVIEW…'));
    left.appendChild(pv);
    if (d.stage?.thumbnail) {
      left.appendChild(el('img', { src: d.stage.thumbnail, style: 'width:100%;margin-top:10px;border-radius:4px;display:none;', class: 'mbnet-detail-thumb' }));
    }
    // right: meta + actions
    const right = el('div');
    right.appendChild(el('div', { style: 'font-size:18px;font-weight:700;color:#eaf4ff;letter-spacing:1px;' }, m.title.toUpperCase()));
    right.appendChild(el('div', { style: 'font-size:11px;color:#7d93ad;margin:4px 0 10px;' },
      `BY ${m.creator} · ${m.code} · v${m.version}${m.versionCount > 1 ? ` (${m.versionCount} VERSIONS)` : ''}`));
    const chips = el('div', { class: 'mbnet-row', style: 'margin:0 0 10px;' });
    chips.append(
      el('span', { class: 'mbnet-chip' }, m.category.toUpperCase()),
      el('span', { class: 'mbnet-chip acc' }, `v${m.version}`),
      el('span', { class: 'mbnet-chip' }, `⬇ ${m.downloads}`),
      el('span', { class: 'mbnet-chip' }, `♥ ${m.favorites}`),
      el('span', { class: 'mbnet-chip' }, formatBytes(m.bytes)),
      el('span', { class: 'mbnet-chip' }, `${m.objectCount} OBJ${m.railCount ? ` · ${m.railCount} RAIL` : ''}`),
      el('span', { class: 'mbnet-chip' }, m.visibility.toUpperCase()),
      el('span', { class: 'mbnet-chip warn' }, `REMIX: ${m.remix.toUpperCase()}`),
    );
    right.appendChild(chips);
    if (m.source) {
      right.appendChild(el('div', { class: 'mbnet-msg info', style: 'margin:0 0 10px;' },
        `BASED ON: ${m.source.title.toUpperCase()} — BY ${m.source.author} · ${m.source.code} · v${m.source.version}`));
    }
    if (m.description) {
      right.appendChild(el('div', { style: 'font-size:12px;color:#b8c9de;line-height:1.6;margin-bottom:10px;white-space:pre-wrap;' }, m.description));
    }
    const kv = el('dl', { class: 'mbnet-kv' });
    kv.append(
      el('dt', {}, 'PUBLISHED'), el('dd', {}, formatDate(m.publishedAt)),
      el('dt', {}, 'UPDATED'), el('dd', {}, formatDate(m.updatedAt)),
      el('dt', {}, 'MODES'), el('dd', {}, (d.stage?.modes ?? []).join(', ') || 'sandbox'),
    );
    right.appendChild(kv);
    if (m.tags.length) {
      right.appendChild(el('div', { class: 'mbnet-row', style: 'margin:0;' },
        ...m.tags.map((t) => el('span', { class: 'mbnet-chip' }, `#${t}`))));
    }
    // versions
    if (d.versions.length > 1) {
      const vl = el('div', { style: 'margin-top:12px;font-size:10px;color:#7d93ad;letter-spacing:1px;' }, 'VERSIONS');
      for (const v of d.versions.slice(0, 6)) {
        vl.appendChild(el('div', { style: 'padding:3px 0;' },
          `v${v.n}${v.current ? ' ★' : ''} — ${v.changeLog || '—'} · ${formatDate(v.createdAt)}`));
      }
      right.appendChild(vl);
    }
    // actions
    const acts = el('div', { class: 'mbnet-actions' });
    const stage = d.stage;
    const parsed = stage ? parseStage(stage) : null;
    if (parsed) {
      const play = el('button', { class: 'mbnet-btn pri', type: 'button' }, '▶ PLAY PREVIEW');
      play.addEventListener('click', () => { this.dispose(); this.hooks.onPlayStage(parsed); });
      acts.appendChild(play);
      const dl = el('button', { class: 'mbnet-btn', type: 'button' }, '⬇ DOWNLOAD');
      dl.addEventListener('click', () => void this.confirmDownload(d, false));
      acts.appendChild(dl);
      if (m.remix === 'allow' || (m.remix === 'private' && m.visibility !== 'public')) {
        const rx = el('button', { class: 'mbnet-btn', type: 'button' }, '⬇ DOWNLOAD & REMIX');
        rx.addEventListener('click', () => void this.confirmDownload(d, true));
        acts.appendChild(rx);
      }
    } else {
      acts.appendChild(this.msg('err', 'STAGE DATA FAILED VALIDATION — CANNOT PLAY OR DOWNLOAD'));
    }
    const row2 = el('div', { class: 'mbnet-row' });
    const fav = el('button', { class: 'mbnet-btn ghost', type: 'button' }, `♥ FAVORITE (${m.favorites})`);
    fav.addEventListener('click', () => void this.toggleFavorite(m));
    const copy = el('button', { class: 'mbnet-btn ghost', type: 'button' }, 'COPY MAP CODE');
    copy.addEventListener('click', () => { void navigator.clipboard?.writeText(m.code).then(() => this.hooks.toast(`CODE COPIED: ${m.code}`)).catch(() => this.hooks.toast(m.code)); });
    const link = el('button', { class: 'mbnet-btn ghost', type: 'button' }, 'COPY SHARE LINK');
    link.addEventListener('click', () => {
      const u = `${location.origin}${location.pathname}#map=${m.code}`;
      void navigator.clipboard?.writeText(u).then(() => this.hooks.toast('SHARE LINK COPIED')).catch(() => this.hooks.toast(u));
    });
    const rep = el('button', { class: 'mbnet-btn danger', type: 'button' }, 'REPORT MAP');
    rep.addEventListener('click', () => void this.doReport(m));
    row2.append(fav, copy, link, rep);
    acts.appendChild(row2);
    const back = el('button', { class: 'mbnet-btn ghost', type: 'button' }, '← BACK');
    back.addEventListener('click', () => { this.preview?.dispose(); this.preview = null; this.detail = null; this.render(); });
    acts.appendChild(back);
    right.appendChild(acts);
    this.body.appendChild(el('div', { class: 'mbnet-details' }, left, right));
    // start the 3D preview once mounted
    if (parsed) {
      this.raf = requestAnimationFrame(() => {
        if (this.disposed || !pv.isConnected) return;
        pv.querySelector('.mbnet-pv-spin')?.remove();
        this.preview?.dispose();
        this.preview = new StagePreview(pv, parsed);
      });
    } else {
      pv.querySelector('.mbnet-pv-spin')!.textContent = 'NO PREVIEW AVAILABLE';
    }
  }

  private async confirmDownload(d: CommunityMapDetail, remix: boolean): Promise<void> {
    const m = d.map;
    const parsed = d.stage ? parseStage(d.stage) : null;
    if (!parsed) { this.hooks.toast('STAGE DATA INVALID'); return; }
    const modal = this.modal(`DOWNLOAD MAP — ${m.title.toUpperCase()}`);
    const info = el('div', { class: 'mbnet-kv' });
    info.append(
      el('dt', {}, 'MAP'), el('dd', {}, `${m.title} (${m.code})`),
      el('dt', {}, 'AUTHOR'), el('dd', {}, m.creator),
      el('dt', {}, 'VERSION'), el('dd', {}, `v${m.version}`),
      el('dt', {}, 'SIZE'), el('dd', {}, formatBytes(m.bytes)),
      el('dt', {}, 'SAVE TO'), el('dd', {}, 'MY STAGES (LOCAL ONLY — NEVER OVERWRITES THE ORIGINAL)'),
    );
    const msg = el('div');
    const ok = el('button', { class: 'mbnet-btn pri', type: 'button' }, remix ? 'DOWNLOAD & REMIX' : 'DOWNLOAD');
    ok.addEventListener('click', async () => {
      ok.setAttribute('disabled', '');
      msg.innerHTML = '';
      msg.appendChild(this.msg('info', 'DOWNLOADING…'));
      try {
        const r = await mapsApi.download(m.code);
        const fresh = parseStage(r.stage);
        if (!fresh) throw new Error('INVALID STAGE DATA');
        const copy: CustomStageDefinition = {
          ...fresh,
          id: `dl_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
          name: remix ? `${fresh.name} REMIX`.slice(0, 60) : fresh.name,
          author: accountApi.account?.name ?? fresh.author,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          revision: 1,
          origin: {
            mapId: r.map.id, code: r.map.code, author: r.map.creator,
            title: r.map.title, version: r.version, downloadedAt: Date.now(),
            localModified: false,
          },
        };
        const saved = await StageStore.save(copy);
        if (!saved) throw new Error('LOCAL SAVE FAILED (QUOTA?)');
        msg.innerHTML = '';
        msg.appendChild(this.msg('ok', `SAVED TO MY STAGES — ${saved.name}`));
        setTimeout(() => {
          modal.remove();
          if (remix) {
            this.dispose();
            this.hooks.onEditStage(saved);
          } else {
            this.hooks.toast(`DOWNLOADED: ${saved.name}`);
            this.tab = 'downloaded';
            this.render();
          }
        }, 700);
      } catch (err) {
        ok.removeAttribute('disabled');
        msg.innerHTML = '';
        msg.appendChild(this.msg('err', `DOWNLOAD FAILED — ${(err as Error).message}`));
      }
    });
    const cancel = el('button', { class: 'mbnet-btn ghost', type: 'button' }, 'CANCEL');
    cancel.addEventListener('click', () => modal.remove());
    modal.querySelector('.mbnet-modal-box')!.append(info, msg, el('div', { class: 'mbnet-actions', style: 'flex-direction:row;justify-content:center;' }, ok, cancel));
  }

  private async toggleFavorite(m: CommunityMapView): Promise<void> {
    try {
      const r = await mapsApi.favorite(m.id, true);
      m.favorites = r.favorites;
      this.hooks.toast(`FAVORITED (${r.favorites})`);
      this.renderDetails();
    } catch (err) {
      this.hooks.toast(`FAVORITE FAILED — ${(err as Error).message}`);
    }
  }

  private async doReport(m: CommunityMapView): Promise<void> {
    const reasons = ['INAPPROPRIATE CONTENT', 'SPAM / ABUSE', 'CORRUPT MAP DATA', 'UNAUTHORIZED REUPLOAD', 'OTHER'];
    const modal = this.modal(`REPORT MAP — ${m.code}`);
    const box = modal.querySelector('.mbnet-modal-box') as HTMLElement;
    const sel = el('select', { class: 'mbnet-input' }, ...reasons.map((r) => el('option', {}, r)));
    const note = el('input', { class: 'mbnet-input', placeholder: 'DETAILS (OPTIONAL)', maxlength: '200' });
    const msg = el('div');
    const ok = el('button', { class: 'mbnet-btn danger', type: 'button' }, 'SUBMIT REPORT');
    ok.addEventListener('click', async () => {
      try {
        await mapsApi.report(m.id, `${sel.value} — ${note.value}`.slice(0, 200));
        msg.innerHTML = '';
        msg.appendChild(this.msg('ok', 'REPORT SUBMITTED — THANK YOU'));
        ok.setAttribute('disabled', '');
      } catch (err) {
        msg.innerHTML = '';
        msg.appendChild(this.msg('err', `REPORT FAILED — ${(err as Error).message}`));
      }
    });
    box.append(sel, note, msg, el('div', { class: 'mbnet-actions', style: 'flex-direction:row;justify-content:center;' }, ok));
  }

  private modal(title: string): HTMLElement {
    const box = el('div', { class: 'mbnet-modal-box' }, el('div', { class: 'mbnet-modal-title' }, title));
    const modal = el('div', { class: 'mbnet-modal' }, box);
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
    this.root.appendChild(modal);
    return modal;
  }

  // ------------------------------------------------------------- MY STAGES --

  private async renderMine(): Promise<void> {
    const stages = await StageStore.list();
    if (this.disposed || this.tab !== 'mine') return;
    const wrap = el('div');
    const pub = loadPubMap();
    wrap.appendChild(el('div', { class: 'mbnet-row' },
      el('span', { style: 'font-size:11px;color:#7d93ad;letter-spacing:1px;' }, `${stages.length} LOCAL STAGE${stages.length === 1 ? '' : 'S'}`),
      el('span', { style: 'flex:1' }),
      el('button', { class: 'mbnet-btn ghost', type: 'button', onclick: () => { this.tab = 'community'; this.render(); } }, 'BROWSE COMMUNITY →'),
    ));
    const grid = el('div', { class: 'mbnet-grid' });
    wrap.appendChild(grid);
    if (!stages.length) {
      grid.appendChild(el('div', { class: 'mbnet-msg info' }, 'NO STAGES YET — OPEN STAGE CREATOR AND BUILD ONE!'));
      this.body.appendChild(wrap);
      return;
    }
    for (const s of stages) {
      const rec = pub[s.id];
      const card = el('div', { class: 'mbnet-card' },
        s.thumbnail
          ? el('img', { class: 'mbnet-thumb', src: s.thumbnail })
          : el('div', { class: 'mbnet-thumb-ph' }, 'NO THUMBNAIL'),
        el('div', { class: 'mbnet-cbody' },
          el('div', { class: 'mbnet-cname' }, s.name.toUpperCase()),
          el('div', { class: 'mbnet-csub' }, `REV ${s.revision} · ${s.placements.length + (s.railPaths?.length ?? 0)} PARTS · ${formatDate(s.updatedAt)}`),
          el('div', { class: 'mbnet-cmeta' },
            s.origin ? el('span', { class: 'mbnet-chip warn' }, `REMIX OF ${s.origin.code}`) : null,
            rec ? el('span', { class: 'mbnet-chip acc' }, `PUB ${rec.code}`) : null,
            rec && rec.version < (s.revision) ? el('span', { class: 'mbnet-chip warn' }, 'UNPUBLISHED CHANGES') : null,
          ),
        ),
      );
      // action row
      const acts = el('div', { class: 'mbnet-row', style: 'padding:0 12px 10px;margin:0;gap:6px;' });
      const mkBtn = (label: string, cls: string, fn: () => void) => {
        const b = el('button', { class: `mbnet-btn ${cls}`, type: 'button', style: 'padding:5px 10px;font-size:10px;' }, label);
        b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
        return b;
      };
      acts.append(
        mkBtn('EDIT', 'pri', () => { this.dispose(); this.hooks.onEditStage(s); }),
        mkBtn('PLAY', '', () => { this.dispose(); this.hooks.onPlayStage(s); }),
        mkBtn(rec ? 'UPDATE' : 'PUBLISH', rec ? '' : 'pri', () => void this.publishDialog(s, rec ?? null)),
        mkBtn('DUP', 'ghost', () => void StageStore.duplicate(s.id).then(() => this.render())),
        mkBtn('DEL', 'danger', () => {
          if (confirm(`DELETE "${s.name}"?`)) void StageStore.remove(s.id).then(() => this.render());
        }),
      );
      (card as HTMLElement).appendChild(acts);
      grid.appendChild(card);
    }
    this.body.appendChild(wrap);
  }

  // --------------------------------------------------------- publish flow --

  private publishDialog(stage: CustomStageDefinition, existing: PubRec | null): void {
    if (!accountApi.account) {
      this.hooks.toast('LOGIN REQUIRED — OPEN ACCOUNT SCREEN FIRST');
      return;
    }
    const isUpdate = !!existing;
    const modal = this.modal(isUpdate ? `UPDATE ${existing!.code}` : 'PUBLISH MAP');
    const box = modal.querySelector('.mbnet-modal-box') as HTMLElement;
    const nameIn = el('input', { class: 'mbnet-input', maxlength: '60', value: stage.name }) as HTMLInputElement;
    const descIn = el('textarea', { class: 'mbnet-input', maxlength: '400', rows: 3, placeholder: 'DESCRIPTION…', style: 'resize:vertical;width:100%;' }) as HTMLTextAreaElement;
    descIn.value = stage.description ?? '';
    const descCount = el('div', { class: 'mbnet-count' }, `${descIn.value.length}/400`);
    descIn.addEventListener('input', () => { descCount.textContent = `${descIn.value.length}/400`; });
    const catSel = el('select', { class: 'mbnet-input' }, ...MAP_CATEGORIES.map((c) => el('option', { value: c }, c.toUpperCase()))) as HTMLSelectElement;
    const tagIn = el('input', { class: 'mbnet-input', placeholder: 'TAGS (COMMA SEPARATED, MAX 8)' }) as HTMLInputElement;
    const visSel = el('select', { class: 'mbnet-input' },
      el('option', { value: 'public' }, 'PUBLIC — LISTED IN COMMUNITY'),
      el('option', { value: 'unlisted' }, 'UNLISTED — CODE HOLDERS ONLY'),
      el('option', { value: 'private' }, 'PRIVATE — OWNER ONLY'),
    ) as HTMLSelectElement;
    const remixSel = el('select', { class: 'mbnet-input' },
      el('option', { value: 'allow' }, 'REMIX ALLOWED'),
      el('option', { value: 'download' }, 'DOWNLOAD ONLY'),
      el('option', { value: 'private' }, 'PRIVATE USE ONLY'),
    ) as HTMLSelectElement;
    const chLog = isUpdate ? el('input', { class: 'mbnet-input', maxlength: '200', placeholder: 'CHANGELOG (OPTIONAL)' }) as HTMLInputElement : null;
    const msg = el('div');
    const go = el('button', { class: 'mbnet-btn pri', type: 'button' }, isUpdate ? 'PUBLISH NEW VERSION' : 'PUBLISH');
    go.addEventListener('click', async () => {
      msg.innerHTML = '';
      const title = nameIn.value.trim();
      if (!title) { msg.appendChild(this.msg('err', 'MAP NAME REQUIRED')); return; }
      const tags = tagIn.value.split(',').map((t) => t.trim()).filter(Boolean).slice(0, 8);
      go.setAttribute('disabled', '');
      msg.appendChild(this.msg('info', isUpdate ? 'UPLOADING NEW VERSION…' : 'PUBLISHING…'));
      try {
        const stageOut: CustomStageDefinition = {
          ...stage,
          name: title,
          description: descIn.value.trim(),
          author: accountApi.account?.name ?? stage.author,
        };
        if (isUpdate && existing) {
          const r = await mapsApi.publishVersion(existing.mapId, stageOut, chLog?.value ?? '');
          const pub = loadPubMap();
          pub[stage.id] = { ...existing, version: r.version, title, updatedAt: Date.now() };
          savePubMap(pub);
          modal.remove();
          this.hooks.toast(`VERSION v${r.version} PUBLISHED — ${existing.code}`);
          this.tab = 'published';
          this.render();
        } else {
          // derivative publish keeps the origin chain server-side via sourceCode
          const srcCode = stage.origin?.code;
          const input: PublishInput = {
            title, description: descIn.value.trim(),
            category: catSel.value as MapCategory, tags,
            visibility: visSel.value as MapVisibility,
            remix: remixSel.value as MapRemixPermission,
            stage: stageOut,
            sourceCode: srcCode,
            changeLog: 'INITIAL RELEASE',
          };
          const m = await mapsApi.publish(input);
          const pub = loadPubMap();
          pub[stage.id] = { mapId: m.id, code: m.code, version: m.version, title: m.title, updatedAt: Date.now() };
          savePubMap(pub);
          modal.remove();
          this.hooks.toast(`PUBLISHED — MAP CODE ${m.code}`);
          this.tab = 'published';
          this.render();
        }
      } catch (err) {
        go.removeAttribute('disabled');
        msg.innerHTML = '';
        const e = err as Error;
        msg.appendChild(this.msg('err', `PUBLISH FAILED — ${e.message}`));
      }
    });
    const cancel = el('button', { class: 'mbnet-btn ghost', type: 'button' }, 'CANCEL');
    cancel.addEventListener('click', () => modal.remove());
    box.append(
      el('div', { class: 'mbnet-field' }, el('span', { class: 'mbnet-label' }, 'MAP NAME'), nameIn),
      el('div', { class: 'mbnet-field' }, el('span', { class: 'mbnet-label' }, 'DESCRIPTION'), descIn, descCount),
      el('div', { class: 'mbnet-field' }, el('span', { class: 'mbnet-label' }, 'CATEGORY'), catSel),
      el('div', { class: 'mbnet-field' }, el('span', { class: 'mbnet-label' }, 'TAGS'), tagIn),
      ...(isUpdate ? [el('div', { class: 'mbnet-field' }, el('span', { class: 'mbnet-label' }, 'CHANGELOG'), chLog!)] : []),
      el('div', { class: 'mbnet-field' }, el('span', { class: 'mbnet-label' }, 'VISIBILITY'), visSel),
      ...(isUpdate ? [] : [el('div', { class: 'mbnet-field' }, el('span', { class: 'mbnet-label' }, 'REMIX PERMISSION'), remixSel)]),
      ...(stage.origin ? [el('div', { class: 'mbnet-msg info', style: 'margin:0 0 10px;' }, `DERIVATIVE OF ${stage.origin.title} (${stage.origin.code}) — CREDIT IS PRESERVED`)] : []),
      msg,
      el('div', { class: 'mbnet-actions', style: 'flex-direction:row;justify-content:center;' }, go, cancel),
    );
  }

  // ----------------------------------------------------------- DOWNLOADED --

  private async renderDownloaded(): Promise<void> {
    const stages = (await StageStore.list()).filter((s) => s.origin);
    if (this.disposed || this.tab !== 'downloaded') return;
    const wrap = el('div');
    wrap.appendChild(el('div', { class: 'mbnet-row' },
      el('span', { style: 'font-size:11px;color:#7d93ad;letter-spacing:1px;' }, `${stages.length} DOWNLOADED MAP${stages.length === 1 ? '' : 'S'}`)));
    const grid = el('div', { class: 'mbnet-grid' });
    wrap.appendChild(grid);
    if (!stages.length) {
      grid.appendChild(el('div', { class: 'mbnet-msg info' }, 'NO DOWNLOADED MAPS — USE MAP CODE OR COMMUNITY TO FIND SOME!'));
    }
    for (const s of stages) {
      const o = s.origin!;
      const card = el('div', { class: 'mbnet-card' },
        s.thumbnail ? el('img', { class: 'mbnet-thumb', src: s.thumbnail }) : el('div', { class: 'mbnet-thumb-ph' }, 'NO THUMBNAIL'),
        el('div', { class: 'mbnet-cbody' },
          el('div', { class: 'mbnet-cname' }, s.name.toUpperCase()),
          el('div', { class: 'mbnet-csub' }, `BASED ON ${o.title} — ${o.author} · ${o.code} v${o.version}`),
          el('div', { class: 'mbnet-cmeta' },
            el('span', { class: 'mbnet-chip' }, `DL ${formatDate(o.downloadedAt)}`),
            o.localModified ? el('span', { class: 'mbnet-chip warn' }, 'LOCALLY EDITED') : el('span', { class: 'mbnet-chip acc' }, 'CLEAN COPY'),
          ),
        ),
      );
      const acts = el('div', { class: 'mbnet-row', style: 'padding:0 12px 10px;margin:0;gap:6px;' });
      const mkBtn = (label: string, cls: string, fn: () => void) => {
        const b = el('button', { class: `mbnet-btn ${cls}`, type: 'button', style: 'padding:5px 10px;font-size:10px;' }, label);
        b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
        return b;
      };
      acts.append(
        mkBtn('PLAY', 'pri', () => { this.dispose(); this.hooks.onPlayStage(s); }),
        mkBtn('EDIT', '', () => { this.dispose(); this.hooks.onEditStage(s); }),
        mkBtn('SOURCE', 'ghost', () => void this.openDetails(o.code).catch(() => this.hooks.toast('SOURCE MAP UNAVAILABLE'))),
        mkBtn('CHECK UPDATE', 'ghost', () => void this.checkUpdate(s)),
        mkBtn('DEL COPY', 'danger', () => {
          if (confirm(`DELETE LOCAL COPY OF "${s.name}"? (THE PUBLISHED ORIGINAL IS NOT AFFECTED)`)) {
            void StageStore.remove(s.id).then(() => this.render());
          }
        }),
      );
      (card as HTMLElement).appendChild(acts);
      grid.appendChild(card);
    }
    this.body.appendChild(wrap);
  }

  private async checkUpdate(stage: CustomStageDefinition): Promise<void> {
    const o = stage.origin;
    if (!o) return;
    try {
      const d = await mapsApi.byCode(o.code);
      if (d.map.version > o.version) {
        this.hooks.toast(`NEW VERSION AVAILABLE: v${o.version} → v${d.map.version} — YOUR LOCAL COPY IS SAFE`);
      } else {
        this.hooks.toast(`UP TO DATE (v${o.version})`);
      }
    } catch {
      this.hooks.toast('COULD NOT CHECK FOR UPDATES');
    }
  }

  // ------------------------------------------------------------- PUBLISHED --

  private async renderPublished(): Promise<void> {
    const wrap = el('div');
    const grid = el('div', { class: 'mbnet-grid' });
    wrap.appendChild(grid);
    this.body.appendChild(wrap);
    grid.appendChild(el('div', { class: 'mbnet-msg info' }, 'LOADING PUBLISHED MAPS…'));
    try {
      const maps = await mapsApi.mine();
      if (this.disposed || this.tab !== 'published') return;
      grid.innerHTML = '';
      if (!maps.length) {
        grid.appendChild(el('div', { class: 'mbnet-msg info' }, 'YOU HAVE NOT PUBLISHED ANY MAPS YET'));
        return;
      }
      const pub = loadPubMap();
      for (const m of maps) {
        const localStage = Object.entries(pub).find(([, r]) => r.mapId === m.id);
        const card = el('div', { class: 'mbnet-card', onclick: () => void this.openDetails(m.code).catch(() => {}) },
          m.thumbnail ? el('img', { class: 'mbnet-thumb', src: m.thumbnail }) : el('div', { class: 'mbnet-thumb-ph' }, 'NO THUMBNAIL'),
          el('div', { class: 'mbnet-cbody' },
            el('div', { class: 'mbnet-cname' }, m.title.toUpperCase()),
            el('div', { class: 'mbnet-csub' }, `${m.code} · v${m.version} · ${m.visibility.toUpperCase()}`),
            el('div', { class: 'mbnet-cmeta' },
              el('span', { class: 'mbnet-chip' }, `⬇ ${m.downloads}`),
              el('span', { class: 'mbnet-chip' }, `♥ ${m.favorites}`),
              el('span', { class: 'mbnet-chip acc' }, `${m.versionCount} VER`),
              m.source ? el('span', { class: 'mbnet-chip warn' }, 'REMIX') : null,
            ),
          ),
        );
        const acts = el('div', { class: 'mbnet-row', style: 'padding:0 12px 10px;margin:0;gap:6px;' });
        const mkBtn = (label: string, cls: string, fn: (e: Event) => void) => {
          const b = el('button', { class: `mbnet-btn ${cls}`, type: 'button', style: 'padding:5px 10px;font-size:10px;' }, label);
          b.addEventListener('click', (e) => { e.stopPropagation(); fn(e); });
          return b;
        };
        acts.append(
          mkBtn('DETAILS', '', () => void this.openDetails(m.code).catch(() => {})),
          localStage ? mkBtn('UPDATE', 'pri', () => {
            const stageId = localStage[0];
            void StageStore.get(stageId).then((s) => { if (s) this.publishDialog(s, { mapId: m.id, code: m.code, version: m.version, title: m.title, updatedAt: m.updatedAt }); });
          }) : el('span', { style: 'font-size:9px;color:#5f7792;padding:5px;' }, 'NO LOCAL COPY TO UPDATE'),
          mkBtn('UNPUBLISH', 'ghost', async () => {
            try { await mapsApi.unpublish(m.id); this.hooks.toast('UNPUBLISHED — MAP IS NOW PRIVATE'); this.render(); }
            catch (err) { this.hooks.toast(`FAILED — ${(err as Error).message}`); }
          }),
          mkBtn('DELETE', 'danger', async () => {
            if (!confirm(`DELETE "${m.title}" PERMANENTLY?\n(USERS' LOCAL COPIES ARE NOT AFFECTED)`)) return;
            try { await mapsApi.remove(m.id); this.hooks.toast('MAP DELETED'); this.render(); }
            catch (err) { this.hooks.toast(`FAILED — ${(err as Error).message}`); }
          }),
        );
        (card as HTMLElement).appendChild(acts);
        grid.appendChild(card);
      }
    } catch (err) {
      if (this.disposed) return;
      grid.innerHTML = '';
      grid.appendChild(this.msg('err', `SERVER UNREACHABLE — ${(err as Error).message}`));
    }
  }
}

// ---------------------------------------------------------------------------
// Lightweight 3D stage preview (orbit camera, no gameplay sim)
// ---------------------------------------------------------------------------

class StagePreview {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private built: ReturnType<typeof buildCustomStage> | null = null;
  private raf = 0;
  private ang = 0.6;
  private distK = 1;
  private dragging = false;
  private px = 0;
  private py = 0;
  private cx: number;
  private cz: number;
  private baseY: number;
  private span: number;
  private last = performance.now();
  private physics: PhysicsWorld;

  constructor(host: HTMLElement, stage: CustomStageDefinition) {
    this.physics = new PhysicsWorld();
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    const W = Math.max(320, host.clientWidth || 480), H = Math.max(240, host.clientHeight || 300);
    this.renderer.setSize(W, H, false);
    host.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(stage.skyTop ?? 0x0a1830);
    this.scene.fog = new THREE.Fog(stage.fogColor ?? 0x0a1830, 60, 240);
    this.scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x1a2438, 1.0));
    const sun = new THREE.DirectionalLight(0xfff0d8, 1.6);
    sun.position.set(-30, 60, 25);
    this.scene.add(sun);
    this.camera = new THREE.PerspectiveCamera(55, W / H, 0.1, 800);
    const b = stage.bounds;
    this.cx = (b.minX + b.maxX) / 2;
    this.cz = (b.minZ + b.maxZ) / 2;
    this.baseY = stage.floorY;
    this.span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ, 20);
    this.place();
    const dom = this.renderer.domElement;
    dom.style.cursor = 'grab';
    dom.addEventListener('pointerdown', (e) => { this.dragging = true; this.px = e.clientX; this.py = e.clientY; dom.setPointerCapture(e.pointerId); });
    dom.addEventListener('pointerup', () => { this.dragging = false; });
    dom.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      this.ang += (e.clientX - this.px) * 0.008;
      this.distK = Math.min(2.2, Math.max(0.45, this.distK + (e.clientY - this.py) * 0.004));
      this.px = e.clientX; this.py = e.clientY;
      this.place();
    });
    dom.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.distK = Math.min(2.2, Math.max(0.45, this.distK + e.deltaY * 0.001));
      this.place();
    }, { passive: false });
    void this.physics.init().then(() => {
      try {
        this.built = buildCustomStage(stage, this.scene, this.physics);
      } catch (err) {
        console.warn('[mapnet] preview build failed', err);
      }
      this.loop();
    });
  }

  private place(): void {
    this.camera.position.set(
      this.cx + Math.sin(this.ang) * this.span * 0.75 * this.distK,
      this.baseY + this.span * 0.55 * this.distK,
      this.cz + Math.cos(this.ang) * this.span * 0.75 * this.distK,
    );
    this.camera.lookAt(this.cx, this.baseY + 1, this.cz);
  }

  private loop = (): void => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.dragging) this.ang += dt * 0.12;
    this.place();
    this.built?.result.update?.(dt, now / 1000);
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.loop);
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    try { this.built?.dispose(); } catch { /* not built yet */ }
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
