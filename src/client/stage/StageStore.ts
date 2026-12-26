// ---------------------------------------------------------------------------
// MAGNET BREAK — STAGE CREATOR: local stage storage
//
// IndexedDB `magnet-break-stages` / object store `stages`, keyed by stage id.
// Falls back to an in-memory map when IndexedDB is unavailable (private mode,
// tests). All blobs pass through parseStage() on read — corrupt entries are
// dropped, never thrown.
// ---------------------------------------------------------------------------

import {
  parseStage, stageByteSize, MAX_STAGE_BYTES, MAX_STAGE_PARTS,
  newStageId, placementsChecksum, STAGE_SCHEMA_VERSION,
  type CustomStageDefinition, type CustomStagePlacement,
} from '../../shared/stage';

const DB_NAME = 'magnet-break-stages';
const STORE = 'stages';
const LS_FALLBACK = 'mb_stage_fallback_v1';

interface StageMeta {
  id: string;
  name: string;
  author: string;
  updatedAt: number;
  placementCount: number;
  checksum?: string;
  thumbnail?: string;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memFallback = new Map<string, CustomStageDefinition>();

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return openDb().then((db) => new Promise<T | null>((resolve) => {
    if (!db) { resolve(null); return; }
    try {
      const t = db.transaction(STORE, mode);
      const req = fn(t.objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));
}

function all<T>(fn: (store: IDBObjectStore) => IDBRequest<T[]>): Promise<T[] | null> {
  return openDb().then((db) => new Promise<T[] | null>((resolve) => {
    if (!db) { resolve(null); return; }
    try {
      const t = db.transaction(STORE, 'readonly');
      const req = fn(t.objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));
}

// localStorage fallback (tiny stages only)
function lsLoad(): CustomStageDefinition[] {
  try {
    const raw = localStorage.getItem(LS_FALLBACK);
    if (!raw) return [];
    const arr = JSON.parse(raw) as unknown[];
    return arr.map(parseStage).filter((s): s is CustomStageDefinition => s !== null);
  } catch {
    return [];
  }
}
function lsSave(list: CustomStageDefinition[]): void {
  try {
    localStorage.setItem(LS_FALLBACK, JSON.stringify(list.slice(0, 40)));
  } catch { /* quota — ignore */ }
}

export class StageStore {
  /** All stages sorted by updatedAt desc. */
  static async list(): Promise<CustomStageDefinition[]> {
    const rows = await all<CustomStageDefinition>((s) => s.getAll() as IDBRequest<CustomStageDefinition[]>);
    const parsed = rows
      ? rows.map(parseStage).filter((s): s is CustomStageDefinition => s !== null)
      : [...memFallback.values(), ...lsLoad()];
    const seen = new Set<string>();
    return parsed
      .filter((s) => !seen.has(s.id) && (seen.add(s.id), true))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  static async get(id: string): Promise<CustomStageDefinition | null> {
    const row = await tx<CustomStageDefinition>('readonly', (s) => s.get(id) as IDBRequest<CustomStageDefinition>);
    const parsed = row ? parseStage(row) : null;
    if (parsed) return parsed;
    return memFallback.get(id) ?? lsLoad().find((s) => s.id === id) ?? null;
  }

  /** Metadata list for the picker (no placements). */
  static async listMeta(): Promise<StageMeta[]> {
    const stages = await StageStore.list();
    return stages.map((s) => ({
      id: s.id, name: s.name, author: s.author, updatedAt: s.updatedAt,
      placementCount: s.placements.length, checksum: s.checksum, thumbnail: s.thumbnail,
    }));
  }

  /** Create or update a stage. Stamps revision/checksum/updatedAt. */
  static async save(stage: CustomStageDefinition): Promise<CustomStageDefinition | null> {
    if (stage.placements.length + (stage.railPaths?.length ?? 0) > MAX_STAGE_PARTS) return null;
    const isNew = !stage.id || !(await StageStore.get(stage.id));
    const next: CustomStageDefinition = {
      ...stage,
      id: stage.id || newStageId(),
      schemaVersion: STAGE_SCHEMA_VERSION,
      revision: isNew ? 1 : stage.revision + 1,
      updatedAt: Date.now(),
      checksum: placementsChecksum(stage.placements, stage.railPaths),
    };
    if (stageByteSize(next) > MAX_STAGE_BYTES) return null;
    const row = await tx<CustomStageDefinition>('readwrite', (s) => s.put(next) as unknown as IDBRequest<CustomStageDefinition>);
    if (row === null) {
      memFallback.set(next.id, next);
      const ls = lsLoad().filter((s) => s.id !== next.id);
      ls.unshift(next);
      lsSave(ls);
    }
    return next;
  }

  static async remove(id: string): Promise<void> {
    memFallback.delete(id);
    const ls = lsLoad().filter((s) => s.id !== id);
    lsSave(ls);
    await tx('readwrite', (s) => s.delete(id));
  }

  static async duplicate(id: string): Promise<CustomStageDefinition | null> {
    const src = await StageStore.get(id);
    if (!src) return null;
    const copy: CustomStageDefinition = {
      ...src,
      id: newStageId(),
      name: `${src.name} COPY`.slice(0, 60),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      revision: 1,
      placements: src.placements.map((p) => ({ ...p, id: `${p.id}_c${Date.now().toString(36)}` })),
      railPaths: (src.railPaths ?? []).map((r) => ({
        ...JSON.parse(JSON.stringify(r)),
        id: `${r.id}_c${Date.now().toString(36)}`,
      })),
    };
    copy.checksum = placementsChecksum(copy.placements, copy.railPaths);
    return StageStore.save(copy);
  }

  /** Count placements helper for UI. */
  static count(stage: CustomStageDefinition): number {
    return stage.placements.length;
  }
}

export type { CustomStagePlacement };
