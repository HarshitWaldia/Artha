import AsyncStorage from "@react-native-async-storage/async-storage";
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

const DEVICE_ID_KEY = "artha:device_id";

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson<T>(key: string, value: T): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

async function getOrCreateDeviceId(): Promise<string> {
  const existing = await AsyncStorage.getItem(DEVICE_ID_KEY);
  if (existing) return existing;
  const fresh = `mobile-${generateUuid()}`;
  await AsyncStorage.setItem(DEVICE_ID_KEY, fresh);
  return fresh;
}

const mobileLocalStore: LocalSyncStore = {
  getItems: (userId) => readJson<ArthaItem[]>(`artha:items:${userId}`, []),
  saveItems: (userId, items) => writeJson(`artha:items:${userId}`, items),
  getPendingMutations: (userId) => readJson<PendingMutation[]>(`artha:pending:${userId}`, []),
  savePendingMutations: (userId, mutations) => writeJson(`artha:pending:${userId}`, mutations),
  getConflicts: (userId) => readJson<SyncConflict[]>(`artha:conflicts:${userId}`, []),
  saveConflicts: (userId, conflicts) => writeJson(`artha:conflicts:${userId}`, conflicts),
  async getSyncMeta(userId) {
    const deviceId = await getOrCreateDeviceId();
    return readJson<SyncMeta>(`artha:meta:${userId}`, {
      cursor: null,
      lastSyncedAt: null,
      deviceId,
    });
  },
  saveSyncMeta: (userId, meta) => writeJson(`artha:meta:${userId}`, meta),
};

const remoteTransport = createSupabaseSyncTransport(
  supabase as unknown as SupabaseClientLike
);

export const notesSyncEngine = new NotesSyncEngine(mobileLocalStore, remoteTransport);
