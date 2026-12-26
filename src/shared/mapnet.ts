// ---------------------------------------------------------------------------
// MAGNET BREAK — COMMUNITY MAP NETWORK: shared types + map-code helpers
// ---------------------------------------------------------------------------

import type { CustomStageDefinition } from './stage';

export type MapVisibility = 'public' | 'unlisted' | 'private';
export type MapRemixPermission = 'allow' | 'download' | 'private';
export type MapCategory =
  | 'combat' | 'exploration' | 'race' | 'parkour' | 'puzzle'
  | 'destruction' | 'sandbox' | 'survival' | 'horror' | 'party'
  | 'experimental' | 'other';
export type MapSort = 'newest' | 'updated' | 'popular' | 'downloaded' | 'trending' | 'remixed';

export const MAP_CATEGORIES: MapCategory[] = [
  'combat', 'exploration', 'race', 'parkour', 'puzzle',
  'destruction', 'sandbox', 'survival', 'horror', 'party',
  'experimental', 'other',
];

export interface MapSourceRef {
  mapId: string;
  code: string;
  author: string;
  title: string;
  version: number;
}

export interface MapVersionInfo {
  n: number;
  changeLog: string;
  createdAt: number;
  hash: string;
  current?: boolean;
}

export interface CommunityMapView {
  id: string;
  code: string;
  title: string;
  description: string;
  category: MapCategory;
  tags: string[];
  visibility: MapVisibility;
  remix: MapRemixPermission;
  creator: string;
  creatorUid: string;
  isOwn: boolean;
  version: number;
  versionCount: number;
  downloads: number;
  favorites: number;
  publishedAt: number;
  updatedAt: number;
  thumbnail: string | null;
  source: MapSourceRef | null;
  reports: number;
  objectCount: number;
  railCount: number;
  bytes: number;
}

export interface CommunityMapDetail {
  map: CommunityMapView;
  stage: CustomStageDefinition | null;
  versions: MapVersionInfo[];
}

export interface CommunityListResult {
  maps: CommunityMapView[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreatorPage {
  creator: string;
  maps: CommunityMapView[];
  remixes: number;
  totalDownloads: number;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Normalize user input to canonical `MB-XXXXXXXX` form, or null. */
export function normalizeMapCode(input: string): string | null {
  const s = String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = s.match(/^MB([A-Z2-9]{8})$/);
  if (!m) return null;
  // verify every char is in the server alphabet (rejects I/O/0/1 smuggled in)
  for (const ch of m[1]) if (!CODE_ALPHABET.includes(ch)) return null;
  return `MB-${m[1]}`;
}

/** Loose check while the user is still typing. */
export function mapCodeLooksPlausible(input: string): boolean {
  const s = String(input ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s.length <= 10 && /^MB?[A-Z2-9]{0,8}$/.test(s);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}
