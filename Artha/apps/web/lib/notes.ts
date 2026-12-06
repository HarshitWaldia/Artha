import {
  NotesSyncEngine,
  createSupabaseSyncTransport,
  generateUuid,
  type ArthaItem,
  type LocalSyncStore,
  type PendingMutation,
  type SupabaseClientLike,
  type SyncConflict,
  type SyncMeta,
} from "@artha/shared";
import { supabase } from "./supabase";

const DB_NAME = "artha_local_v1";
const STORE_NAME = "sync_kv";
const DEVICE_ID_KEY = "artha_device_id";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable in this environment"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

async function idbGet<T>(key: string, fallback: T): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? fallback);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
  });
}

async function getOrCreateDeviceId(): Promise<string> {
  const existing = await idbGet<string | null>(DEVICE_ID_KEY, null);
  if (existing) return existing;
  const fresh = `web-${generateUuid()}`;
  await idbSet(DEVICE_ID_KEY, fresh);
  return fresh;
}

const webLocalStore: LocalSyncStore = {
  getItems: (userId) => idbGet<ArthaItem[]>(`items:${userId}`, []),
  saveItems: (userId, items) => idbSet(`items:${userId}`, items),
  getPendingMutations: (userId) => idbGet<PendingMutation[]>(`pending:${userId}`, []),
  savePendingMutations: (userId, mutations) => idbSet(`pending:${userId}`, mutations),
  getConflicts: (userId) => idbGet<SyncConflict[]>(`conflicts:${userId}`, []),
  saveConflicts: (userId, conflicts) => idbSet(`conflicts:${userId}`, conflicts),
  async getSyncMeta(userId) {
    const deviceId = await getOrCreateDeviceId();
    return idbGet<SyncMeta>(`meta:${userId}`, {
      cursor: null,
      lastSyncedAt: null,
      deviceId,
    });
  },
  saveSyncMeta: (userId, meta) => idbSet(`meta:${userId}`, meta),
};

const remoteTransport = createSupabaseSyncTransport(
  supabase as unknown as SupabaseClientLike
);

export const notesSyncEngine = new NotesSyncEngine(webLocalStore, remoteTransport);
