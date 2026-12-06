import type {
  ArthaItem,
  CreateDocumentInput,
  CreateNoteInput,
  CreateTaskInput,
  DocumentContent,
  DocumentItem,
  LinkContent,
  NoteContent,
  NoteItem,
  SaveLinkInput,
  SavedLinkItem,
  TaskContent,
  TaskItem,
  UpdateDocumentInput,
  UpdateLinkInput,
  UpdateNoteInput,
  UpdateTaskInput,
} from "./schemas";
import {
  CreateDocumentInputSchema,
  CreateNoteInputSchema,
  CreateTaskInputSchema,
  SaveLinkInputSchema,
  UpdateDocumentInputSchema,
  UpdateLinkInputSchema,
  UpdateNoteInputSchema,
  UpdateTaskInputSchema,
} from "./schemas";
import {
  classifyUrl,
  extractYouTubeInfo,
  generateUuid,
  getHostnameLabel,
  parseAndValidateHttpUrl,
  sortActiveByUpdated,
  sortActiveNotes,
  sortActiveTasks,
} from "./utils";

export type SyncStatus =
  | "not_synced"
  | "up_to_date"
  | "changes_pending"
  | "syncing"
  | "sync_failed";

export type PendingMutation = {
  mutationId: string;
  itemId: string;
  operation: "upsert" | "delete";
  baseRevision: number | null;
  payload?: Partial<ArthaItem>;
  queuedAt: string;
};

export type SyncConflict = {
  itemId: string;
  localRevision: number | null;
  remoteRevision: number;
  operation: "upsert" | "delete";
  localItem?: Partial<ArthaItem>;
  remoteItem: ArthaItem | null;
  detectedAt: string;
};

export type SyncResult = {
  pushed: number;
  pulled: number;
  conflicts: SyncConflict[];
  cursor: string | null;
  completedAt: string;
};

export type SyncMeta = {
  cursor: string | null;
  lastSyncedAt: string | null;
  deviceId: string;
};

export type SyncAdapter = {
  getPendingMutations(): Promise<PendingMutation[]>;
  pushMutations(
    mutations: PendingMutation[]
  ): Promise<{ acknowledgedMutationIds: string[]; conflicts: SyncConflict[] }>;
  pullChanges(cursor: string | null): Promise<{ items: ArthaItem[]; nextCursor: string | null }>;
  applyRemoteItems(items: ArthaItem[]): Promise<void>;
  acknowledgeMutations(ids: string[]): Promise<void>;
  saveCursor(cursor: string | null): Promise<void>;
};

export type LocalSyncStore = {
  getItems(userId: string): Promise<ArthaItem[]>;
  saveItems(userId: string, items: ArthaItem[]): Promise<void>;
  getPendingMutations(userId: string): Promise<PendingMutation[]>;
  savePendingMutations(userId: string, mutations: PendingMutation[]): Promise<void>;
  getConflicts(userId: string): Promise<SyncConflict[]>;
  saveConflicts(userId: string, conflicts: SyncConflict[]): Promise<void>;
  getSyncMeta(userId: string): Promise<SyncMeta>;
  saveSyncMeta(userId: string, meta: SyncMeta): Promise<void>;
};

export type RemoteSyncTransport = {
  pushMutation(
    userId: string,
    mutation: PendingMutation
  ): Promise<
    | { status: "acknowledged"; item?: ArthaItem }
    | { status: "conflict"; conflict: SyncConflict }
  >;
  pullChangesPage(
    userId: string,
    cursor: string | null,
    limit: number
  ): Promise<{ items: ArthaItem[]; nextCursor: string | null; hasMore: boolean }>;
  recordSyncState(
    userId: string,
    deviceId: string,
    cursor: string | null,
    syncedAt: string
  ): Promise<void>;
};

export type RetryOptions = {
  maxAttempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 250;
const PULL_PAGE_SIZE = 50;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Determine whether an error represents a transient network/server failure worth retrying. */
export function isTransientSyncError(err: unknown): boolean {
  if (!(err instanceof Error)) return true;
  const msg = err.message.toLowerCase();
  if (
    msg.includes("jwt") ||
    msg.includes("unauthorized") ||
    msg.includes("row-level security") ||
    msg.includes("permission denied") ||
    msg.includes("migration") ||
    msg.includes("column") ||
    msg.includes("violates check constraint")
  ) {
    return false;
  }
  return true;
}

/** Run an async operation with bounded exponential backoff for transient errors. */
export async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isTransientSyncError(err)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 50);
      await sleep(baseDelayMs * 2 ** (attempt - 1) + jitter);
    }
  }
  throw lastError;
}

/**
 * Enqueue a local mutation while coalescing redundant operations on the same item.
 * Preserves the original baseRevision so server conflict detection stays accurate.
 */
export function enqueueMutation(
  queue: PendingMutation[],
  next: PendingMutation
): PendingMutation[] {
  const existingIdx = queue.findIndex((m) => m.itemId === next.itemId);
  if (existingIdx === -1) {
    return [...queue, next];
  }

  const existing = queue[existingIdx];
  const updatedQueue = queue.slice();

  // Local create never pushed + local delete => remove from outbox completely
  if (existing.operation === "upsert" && existing.baseRevision === null && next.operation === "delete") {
    updatedQueue.splice(existingIdx, 1);
    return updatedQueue;
  }

  // Coalesce while keeping the earliest baseRevision and a fresh mutationId
  updatedQueue[existingIdx] = {
    mutationId: next.mutationId,
    itemId: next.itemId,
    operation: next.operation,
    baseRevision: existing.baseRevision,
    payload:
      next.operation === "upsert"
        ? { ...existing.payload, ...next.payload }
        : next.payload,
    queuedAt: next.queuedAt,
  };

  return updatedQueue;
}

/**
 * Reconcile remote items into the local item store.
 * Never overwrites items that have pending local mutations or unresolved conflicts.
 */
export function reconcileRemoteItems(
  localItems: ArthaItem[],
  remoteItems: ArthaItem[],
  pendingMutations: PendingMutation[],
  existingConflicts: SyncConflict[]
): { items: ArthaItem[]; conflicts: SyncConflict[] } {
  const pendingByItem = new Map(pendingMutations.map((m) => [m.itemId, m]));
  const conflictMap = new Map(existingConflicts.map((c) => [c.itemId, c]));
  const itemMap = new Map(localItems.map((item) => [item.id, item]));

  for (const remote of remoteItems) {
    const pending = pendingByItem.get(remote.id);
    const existingConflict = conflictMap.get(remote.id);

    if (pending) {
      const localItem = itemMap.get(remote.id);
      if (pending.baseRevision === null || remote.revision !== pending.baseRevision) {
        conflictMap.set(remote.id, {
          itemId: remote.id,
          localRevision: pending.baseRevision,
          remoteRevision: remote.revision,
          operation: pending.operation,
          localItem: localItem ?? pending.payload,
          remoteItem: remote,
          detectedAt: new Date().toISOString(),
        });
      }
      continue;
    }

    if (existingConflict) {
      conflictMap.set(remote.id, {
        ...existingConflict,
        remoteRevision: remote.revision,
        remoteItem: remote,
      });
      continue;
    }

    itemMap.set(remote.id, remote);
  }

  return {
    items: Array.from(itemMap.values()),
    conflicts: Array.from(conflictMap.values()),
  };
}

/**
 * Resolve a sync conflict by keeping the user's local version (queued for next sync)
 * or accepting the remote server version.
 */
export function resolveConflict(
  choice: "keep_local" | "keep_remote",
  itemId: string,
  localItems: ArthaItem[],
  pendingMutations: PendingMutation[],
  conflicts: SyncConflict[]
): {
  items: ArthaItem[];
  pendingMutations: PendingMutation[];
  conflicts: SyncConflict[];
} {
  const conflict = conflicts.find((c) => c.itemId === itemId);
  if (!conflict) {
    return { items: localItems, pendingMutations, conflicts };
  }

  const remainingConflicts = conflicts.filter((c) => c.itemId !== itemId);

  if (choice === "keep_remote") {
    const nextPending = pendingMutations.filter((m) => m.itemId !== itemId);
    const nextItems = conflict.remoteItem
      ? upsertLocalItem(localItems, conflict.remoteItem)
      : localItems.filter((item) => item.id !== itemId);
    return {
      items: nextItems,
      pendingMutations: nextPending,
      conflicts: remainingConflicts,
    };
  }

  // Keep local: rebase pending mutation onto remoteRevision so next Sync Now succeeds cleanly
  const localItem = localItems.find((i) => i.id === itemId);
  const now = new Date().toISOString();
  const baseRevision = conflict.remoteItem ? conflict.remoteRevision : null;
  const operation = conflict.operation;

  const rebasedMutation: PendingMutation = {
    mutationId: generateUuid(),
    itemId,
    operation,
    baseRevision,
    payload:
      operation === "upsert"
        ? localItem ?? conflict.localItem
        : { deleted_at: localItem?.deleted_at ?? now },
    queuedAt: now,
  };

  const nextItems = localItem
    ? upsertLocalItem(localItems, {
        ...localItem,
        revision: conflict.remoteRevision,
        updated_at: now,
      })
    : localItems;

  const filteredPending = pendingMutations.filter((m) => m.itemId !== itemId);
  return {
    items: nextItems,
    pendingMutations: [...filteredPending, rebasedMutation],
    conflicts: remainingConflicts,
  };
}

function upsertLocalItem(items: ArthaItem[], target: ArthaItem): ArthaItem[] {
  const idx = items.findIndex((i) => i.id === target.id);
  if (idx === -1) return [target, ...items];
  const copy = items.slice();
  copy[idx] = target;
  return copy;
}

/** Called only from the user's Sync Now action. Platform adapters must persist queue/cursor durably. */
export async function syncNow(
  adapter: SyncAdapter,
  cursor: string | null
): Promise<SyncResult> {
  const pending = await adapter.getPendingMutations();
  const push = await adapter.pushMutations(pending);
  await adapter.acknowledgeMutations(push.acknowledgedMutationIds);
  const pull = await adapter.pullChanges(cursor);
  await adapter.applyRemoteItems(pull.items);
  await adapter.saveCursor(pull.nextCursor);
  return {
    pushed: push.acknowledgedMutationIds.length,
    pulled: pull.items.length,
    conflicts: push.conflicts,
    cursor: pull.nextCursor,
    completedAt: new Date().toISOString(),
  };
}

export type SyncEngineState = {
  notes: NoteItem[];
  bookmarks: SavedLinkItem[];
  youtubeItems: SavedLinkItem[];
  documents: DocumentItem[];
  tasks: TaskItem[];
  pendingCount: number;
  conflicts: SyncConflict[];
  lastSyncedAt: string | null;
  deviceId: string;
  status: SyncStatus;
};

/**
 * Shared manual sync engine for Notes across Web and Mobile.
 * Local edits persist immediately to durable storage and queue mutations;
 * cloud synchronization happens strictly on explicit sync() calls.
 */
export class NotesSyncEngine {
  private syncInFlight: Promise<SyncResult> | null = null;

  constructor(
    private readonly store: LocalSyncStore,
    private readonly remote: RemoteSyncTransport,
    private readonly retryOptions: RetryOptions = {}
  ) {}

  async getState(userId: string): Promise<SyncEngineState> {
    const [items, pending, conflicts, meta] = await Promise.all([
      this.store.getItems(userId),
      this.store.getPendingMutations(userId),
      this.store.getConflicts(userId),
      this.store.getSyncMeta(userId),
    ]);

    const notes = sortActiveNotes(
      items.filter((i): i is NoteItem => i.type === "note")
    );
    const bookmarks = sortActiveByUpdated(
      items.filter((i): i is SavedLinkItem => i.type === "bookmark")
    );
    const youtubeItems = sortActiveByUpdated(
      items.filter((i): i is SavedLinkItem => i.type === "youtube")
    );
    const documents = sortActiveByUpdated(
      items.filter((i): i is DocumentItem => i.type === "document")
    );
    const tasks = sortActiveTasks(
      items.filter((i): i is TaskItem => i.type === "task")
    );

    const status: SyncStatus =
      pending.length > 0 || conflicts.length > 0
        ? "changes_pending"
        : meta.lastSyncedAt
          ? "up_to_date"
          : "not_synced";

    return {
      notes,
      bookmarks,
      youtubeItems,
      documents,
      tasks,
      pendingCount: pending.length,
      conflicts,
      lastSyncedAt: meta.lastSyncedAt,
      deviceId: meta.deviceId,
      status,
    };
  }

  async clearLocalWorkspace(userId: string): Promise<void> {
    const meta = await this.store.getSyncMeta(userId);
    await Promise.all([
      this.store.saveItems(userId, []),
      this.store.savePendingMutations(userId, []),
      this.store.saveConflicts(userId, []),
      this.store.saveSyncMeta(userId, {
        cursor: null,
        lastSyncedAt: null,
        deviceId: meta.deviceId,
      }),
    ]);
  }

  async createLocalNote(userId: string, rawInput: CreateNoteInput): Promise<NoteItem> {
    const input = CreateNoteInputSchema.parse(rawInput);
    const now = new Date().toISOString();
    const id = generateUuid();
    const content: NoteContent = {
      body: input.body,
      is_pinned: input.is_pinned,
    };

    const note: NoteItem = {
      id,
      user_id: userId,
      type: "note",
      title: input.title,
      description: input.body.slice(0, 200),
      url: null,
      storage_path: null,
      content,
      tags: input.tags,
      revision: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await this.persistLocalUpsert(userId, note, null);

    return note;
  }

  async updateLocalNote(
    userId: string,
    id: string,
    rawInput: UpdateNoteInput
  ): Promise<NoteItem> {
    const input = UpdateNoteInputSchema.parse(rawInput);
    const items = await this.store.getItems(userId);

    const existing = items.find((i) => i.id === id && i.type === "note");
    if (!existing) {
      throw new Error("Note not found locally");
    }

    const now = new Date().toISOString();
    const prevContent = (existing.content || {}) as NoteContent;
    const nextContent: NoteContent = {
      ...prevContent,
      ...(input.body !== undefined ? { body: input.body } : {}),
      ...(input.is_pinned !== undefined ? { is_pinned: input.is_pinned } : {}),
    };

    const updatedNote: NoteItem = {
      ...(existing as NoteItem),
      title: input.title !== undefined ? input.title : existing.title,
      description:
        input.body !== undefined ? input.body.slice(0, 200) : existing.description,
      tags: input.tags !== undefined ? input.tags : existing.tags,
      content: nextContent,
      updated_at: now,
    };

    const baseRevision = existing.revision > 0 ? existing.revision : null;
    await this.persistLocalUpsert(userId, updatedNote, baseRevision);

    return updatedNote;
  }

  async deleteLocalNote(userId: string, id: string): Promise<void> {
    return this.deleteLocalItem(userId, id);
  }

  async createLocalLink(userId: string, rawInput: SaveLinkInput): Promise<SavedLinkItem> {
    const input = SaveLinkInputSchema.parse(rawInput);
    const validUrl = parseAndValidateHttpUrl(input.url);
    if (!validUrl) {
      throw new Error("Please enter a valid http:// or https:// URL");
    }

    const detected = classifyUrl(validUrl);
    const kind =
      input.kind === "auto"
        ? detected === "youtube"
          ? "youtube"
          : "bookmark"
        : input.kind;

    if (kind === "youtube") {
      const yt = extractYouTubeInfo(validUrl);
      if (!yt) {
        throw new Error("Could not recognize a valid YouTube video URL");
      }
      const now = new Date().toISOString();
      const id = generateUuid();
      const content: LinkContent = {
        collection: input.collection || undefined,
        video_id: yt.videoId,
        embed_url: yt.embedUrl,
        thumbnail_url: input.thumbnail_url ?? yt.thumbnailUrl,
        channel_name: input.channel_name || undefined,
      };
      const item: SavedLinkItem = {
        id,
        user_id: userId,
        type: "youtube",
        title: input.title?.trim() || `YouTube Video (${yt.videoId})`,
        description: input.description?.trim() || null,
        url: yt.normalizedUrl,
        storage_path: null,
        content,
        tags: input.tags,
        revision: 0,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      await this.persistLocalUpsert(userId, item, null);
      return item;
    }

    const now = new Date().toISOString();
    const id = generateUuid();
    const fallbackTitle = getHostnameLabel(validUrl) || "Saved bookmark";
    const content: LinkContent = {
      collection: input.collection || undefined,
      thumbnail_url: input.thumbnail_url ?? undefined,
    };
    const item: SavedLinkItem = {
      id,
      user_id: userId,
      type: "bookmark",
      title: input.title?.trim() || fallbackTitle,
      description: input.description?.trim() || null,
      url: validUrl,
      storage_path: null,
      content,
      tags: input.tags,
      revision: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };
    await this.persistLocalUpsert(userId, item, null);
    return item;
  }

  async updateLocalLink(
    userId: string,
    id: string,
    rawInput: UpdateLinkInput
  ): Promise<SavedLinkItem> {
    const input = UpdateLinkInputSchema.parse(rawInput);
    const items = await this.store.getItems(userId);
    const existing = items.find(
      (i) => i.id === id && (i.type === "bookmark" || i.type === "youtube")
    ) as SavedLinkItem | undefined;

    if (!existing) {
      throw new Error("Saved link not found locally");
    }

    const now = new Date().toISOString();
    let nextUrl = existing.url ?? "";
    const prevContent = (existing.content || {}) as LinkContent;
    let nextContent: LinkContent = { ...prevContent };

    if (input.url !== undefined) {
      const valid = parseAndValidateHttpUrl(input.url);
      if (!valid) throw new Error("Please enter a valid http:// or https:// URL");
      if (existing.type === "youtube") {
        const yt = extractYouTubeInfo(valid);
        if (!yt) throw new Error("Could not recognize a valid YouTube video URL");
        nextUrl = yt.normalizedUrl;
        nextContent.video_id = yt.videoId;
        nextContent.embed_url = yt.embedUrl;
        if (!input.thumbnail_url) {
          nextContent.thumbnail_url = yt.thumbnailUrl;
        }
      } else {
        nextUrl = valid;
      }
    }

    if (input.collection !== undefined) {
      nextContent.collection = input.collection || undefined;
    }
    if (input.thumbnail_url !== undefined) {
      nextContent.thumbnail_url = input.thumbnail_url ?? undefined;
    }
    if (input.channel_name !== undefined) {
      nextContent.channel_name = input.channel_name || undefined;
    }

    const updatedItem: SavedLinkItem = {
      ...existing,
      title: input.title !== undefined ? input.title : existing.title,
      description:
        input.description !== undefined ? input.description : existing.description,
      url: nextUrl,
      tags: input.tags !== undefined ? input.tags : existing.tags,
      content: nextContent,
      updated_at: now,
    };

    const baseRevision = existing.revision > 0 ? existing.revision : null;
    await this.persistLocalUpsert(userId, updatedItem, baseRevision);
    return updatedItem;
  }

  async createLocalDocument(
    userId: string,
    rawInput: CreateDocumentInput
  ): Promise<DocumentItem> {
    const input = CreateDocumentInputSchema.parse(rawInput);
    const now = new Date().toISOString();
    const id = input.id ?? generateUuid();
    const content: DocumentContent = {
      storage_provider: input.storage_provider,
      original_file_name: input.original_file_name,
      mime_type: input.mime_type,
      file_size: input.file_size,
      collection: input.collection || undefined,
    };

    const doc: DocumentItem = {
      id,
      user_id: userId,
      type: "document",
      title: input.title,
      description: input.description?.trim() || null,
      url: null,
      storage_path: input.storage_path,
      content,
      tags: input.tags,
      revision: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await this.persistLocalUpsert(userId, doc, null);
    return doc;
  }

  async updateLocalDocument(
    userId: string,
    id: string,
    rawInput: UpdateDocumentInput
  ): Promise<DocumentItem> {
    const input = UpdateDocumentInputSchema.parse(rawInput);
    const items = await this.store.getItems(userId);
    const existing = items.find(
      (i) => i.id === id && i.type === "document"
    ) as DocumentItem | undefined;

    if (!existing) {
      throw new Error("Document not found locally");
    }

    const now = new Date().toISOString();
    const prevContent = (existing.content || {}) as DocumentContent;
    const nextContent: DocumentContent = {
      ...prevContent,
      ...(input.collection !== undefined
        ? { collection: input.collection || undefined }
        : {}),
      ...(input.reading_page !== undefined
        ? { reading_page: input.reading_page ?? undefined }
        : {}),
      ...(input.total_pages !== undefined
        ? { total_pages: input.total_pages ?? undefined }
        : {}),
      ...(input.reading_progress_pct !== undefined
        ? { reading_progress_pct: input.reading_progress_pct ?? undefined }
        : {}),
      ...(input.reading_note !== undefined
        ? { reading_note: input.reading_note || undefined }
        : {}),
      ...(input.reading_bookmarks !== undefined
        ? { reading_bookmarks: input.reading_bookmarks }
        : {}),
    };

    if (
      nextContent.reading_page &&
      nextContent.total_pages &&
      nextContent.total_pages > 0 &&
      input.reading_progress_pct === undefined
    ) {
      nextContent.reading_progress_pct = Math.min(
        100,
        Math.round((nextContent.reading_page / nextContent.total_pages) * 100)
      );
    }

    const updatedDoc: DocumentItem = {
      ...existing,
      title: input.title !== undefined ? input.title : existing.title,
      description:
        input.description !== undefined ? input.description : existing.description,
      tags: input.tags !== undefined ? input.tags : existing.tags,
      content: nextContent,
      updated_at: now,
    };

    const baseRevision = existing.revision > 0 ? existing.revision : null;
    await this.persistLocalUpsert(userId, updatedDoc, baseRevision);
    return updatedDoc;
  }

  async createLocalTask(
    userId: string,
    rawInput: CreateTaskInput
  ): Promise<TaskItem> {
    const input = CreateTaskInputSchema.parse(rawInput);
    const now = new Date().toISOString();
    const id = generateUuid();
    const content: TaskContent = {
      completed: input.completed,
      due_date: input.due_date || null,
      sort_order: input.sort_order,
      checklist: input.checklist,
    };

    const task: TaskItem = {
      id,
      user_id: userId,
      type: "task",
      title: input.title,
      description: input.details?.trim() || null,
      url: null,
      storage_path: null,
      content,
      tags: input.tags,
      revision: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await this.persistLocalUpsert(userId, task, null);
    return task;
  }

  async updateLocalTask(
    userId: string,
    id: string,
    rawInput: UpdateTaskInput
  ): Promise<TaskItem> {
    const input = UpdateTaskInputSchema.parse(rawInput);
    const items = await this.store.getItems(userId);
    const existing = items.find(
      (i) => i.id === id && i.type === "task"
    ) as TaskItem | undefined;

    if (!existing) {
      throw new Error("Task not found locally");
    }

    const now = new Date().toISOString();
    const prevContent = (existing.content || {}) as TaskContent;
    const nextContent: TaskContent = {
      ...prevContent,
      ...(input.completed !== undefined ? { completed: input.completed } : {}),
      ...(input.due_date !== undefined ? { due_date: input.due_date || null } : {}),
      ...(input.sort_order !== undefined ? { sort_order: input.sort_order } : {}),
      ...(input.checklist !== undefined ? { checklist: input.checklist } : {}),
    };

    const updatedTask: TaskItem = {
      ...existing,
      title: input.title !== undefined ? input.title : existing.title,
      description:
        input.details !== undefined ? input.details : existing.description,
      tags: input.tags !== undefined ? input.tags : existing.tags,
      content: nextContent,
      updated_at: now,
    };

    const baseRevision = existing.revision > 0 ? existing.revision : null;
    await this.persistLocalUpsert(userId, updatedTask, baseRevision);
    return updatedTask;
  }

  async deleteLocalItem(userId: string, id: string): Promise<void> {
    const [items, pending] = await Promise.all([
      this.store.getItems(userId),
      this.store.getPendingMutations(userId),
    ]);

    const existing = items.find((i) => i.id === id);
    if (!existing) return;

    const now = new Date().toISOString();
    const tombstoned: ArthaItem = {
      ...existing,
      deleted_at: now,
      updated_at: now,
    };

    const nextItems =
      existing.revision === 0
        ? items.filter((i) => i.id !== id)
        : upsertLocalItem(items, tombstoned);

    const baseRevision = existing.revision > 0 ? existing.revision : null;
    const nextPending = enqueueMutation(pending, {
      mutationId: generateUuid(),
      itemId: id,
      operation: "delete",
      baseRevision,
      payload: { deleted_at: now },
      queuedAt: now,
    });

    await Promise.all([
      this.store.saveItems(userId, nextItems),
      this.store.savePendingMutations(userId, nextPending),
    ]);
  }

  private async persistLocalUpsert(
    userId: string,
    item: ArthaItem,
    baseRevision: number | null
  ): Promise<void> {
    const [items, pending] = await Promise.all([
      this.store.getItems(userId),
      this.store.getPendingMutations(userId),
    ]);

    const nextItems = upsertLocalItem(items, item);
    const nextPending = enqueueMutation(pending, {
      mutationId: generateUuid(),
      itemId: item.id,
      operation: "upsert",
      baseRevision,
      payload: item,
      queuedAt: item.updated_at,
    });

    await Promise.all([
      this.store.saveItems(userId, nextItems),
      this.store.savePendingMutations(userId, nextPending),
    ]);
  }

  async resolveConflictChoice(
    userId: string,
    itemId: string,
    choice: "keep_local" | "keep_remote"
  ): Promise<SyncEngineState> {
    const [items, pending, conflicts] = await Promise.all([
      this.store.getItems(userId),
      this.store.getPendingMutations(userId),
      this.store.getConflicts(userId),
    ]);

    const resolved = resolveConflict(choice, itemId, items, pending, conflicts);

    await Promise.all([
      this.store.saveItems(userId, resolved.items),
      this.store.savePendingMutations(userId, resolved.pendingMutations),
      this.store.saveConflicts(userId, resolved.conflicts),
    ]);

    return this.getState(userId);
  }

  /** Execute a user-initiated manual sync. Prevents concurrent sync runs on the same client. */
  async sync(userId: string): Promise<SyncResult> {
    if (this.syncInFlight) {
      return this.syncInFlight;
    }

    this.syncInFlight = this.executeSync(userId).finally(() => {
      this.syncInFlight = null;
    });

    return this.syncInFlight;
  }

  private async executeSync(userId: string): Promise<SyncResult> {
    const meta = await this.store.getSyncMeta(userId);
    const pending = await this.store.getPendingMutations(userId);

    const acknowledgedIds: string[] = [];
    const newConflicts: SyncConflict[] = [];
    let currentItems = await this.store.getItems(userId);

    for (const mutation of pending) {
      const outcome = await retryWithBackoff(
        () => this.remote.pushMutation(userId, mutation),
        this.retryOptions
      );

      if (outcome.status === "acknowledged") {
        acknowledgedIds.push(mutation.mutationId);
        if (outcome.item) {
          currentItems = upsertLocalItem(currentItems, outcome.item);
        }
      } else {
        // Move conflicted mutation out of active queue into unresolved conflicts
        acknowledgedIds.push(mutation.mutationId);
        newConflicts.push(outcome.conflict);
      }
    }

    if (acknowledgedIds.length > 0) {
      const ackSet = new Set(acknowledgedIds);
      const remainingPending = (await this.store.getPendingMutations(userId)).filter(
        (m) => !ackSet.has(m.mutationId)
      );
      await this.store.saveItems(userId, currentItems);
      await this.store.savePendingMutations(userId, remainingPending);
    }

    if (newConflicts.length > 0) {
      const existingConflicts = await this.store.getConflicts(userId);
      const merged = new Map(existingConflicts.map((c) => [c.itemId, c]));
      for (const c of newConflicts) {
        merged.set(c.itemId, c);
      }
      await this.store.saveConflicts(userId, Array.from(merged.values()));
    }

    // Paginated pull using deterministic cursor
    let cursor = meta.cursor;
    const pulledItems: ArthaItem[] = [];
    let hasMore = true;

    while (hasMore) {
      const page = await retryWithBackoff(
        () => this.remote.pullChangesPage(userId, cursor, PULL_PAGE_SIZE),
        this.retryOptions
      );
      pulledItems.push(...page.items);
      if (page.nextCursor !== null) {
        cursor = page.nextCursor;
      }
      hasMore = page.hasMore;
    }

    const [latestItems, latestPending, latestConflicts] = await Promise.all([
      this.store.getItems(userId),
      this.store.getPendingMutations(userId),
      this.store.getConflicts(userId),
    ]);

    const reconciled = reconcileRemoteItems(
      latestItems,
      pulledItems,
      latestPending,
      latestConflicts
    );

    const completedAt = new Date().toISOString();
    await Promise.all([
      this.store.saveItems(userId, reconciled.items),
      this.store.saveConflicts(userId, reconciled.conflicts),
      this.store.saveSyncMeta(userId, {
        ...meta,
        cursor,
        lastSyncedAt: completedAt,
      }),
    ]);

    // Best-effort remote sync_state update after local persistence succeeds
    await retryWithBackoff(
      () => this.remote.recordSyncState(userId, meta.deviceId, cursor, completedAt),
      this.retryOptions
    );

    return {
      pushed: acknowledgedIds.length - newConflicts.length,
      pulled: pulledItems.length,
      conflicts: reconciled.conflicts,
      cursor,
      completedAt,
    };
  }
}
