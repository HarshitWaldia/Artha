import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NotesSyncEngine,
  buildUserStoragePath,
  classifyUrl,
  collectWorkspaceTags,
  createSupabaseSyncTransport,
  enqueueMutation,
  extractYouTubeInfo,
  fetchUserProfile,
  formatFileSize,
  getPrivateDocumentUrl,
  parseAndValidateHttpUrl,
  reconcileRemoteItems,
  resolveConflict,
  retryWithBackoff,
  sanitizeFileName,
  saveUserDisplayName,
  searchWorkspaceItems,
  validateDocumentFile,
  type ArthaItem,
  type LocalSyncStore,
  type PendingMutation,
  type RemoteSyncTransport,
  type SupabaseClientLike,
  type SupabaseStorageClientLike,
  type SyncConflict,
  type SyncMeta,
} from "../src/index";

function createMemoryStore(initialDeviceId = "test-device"): LocalSyncStore {
  const items = new Map<string, ArthaItem[]>();
  const pending = new Map<string, PendingMutation[]>();
  const conflicts = new Map<string, SyncConflict[]>();
  const meta = new Map<string, SyncMeta>();

  return {
    async getItems(userId) {
      return (items.get(userId) ?? []).map((x) => ({ ...x }));
    },
    async saveItems(userId, next) {
      items.set(userId, next.map((x) => ({ ...x })));
    },
    async getPendingMutations(userId) {
      return (pending.get(userId) ?? []).map((x) => ({ ...x }));
    },
    async savePendingMutations(userId, next) {
      pending.set(userId, next.map((x) => ({ ...x })));
    },
    async getConflicts(userId) {
      return (conflicts.get(userId) ?? []).map((x) => ({ ...x }));
    },
    async saveConflicts(userId, next) {
      conflicts.set(userId, next.map((x) => ({ ...x })));
    },
    async getSyncMeta(userId) {
      return (
        meta.get(userId) ?? {
          cursor: null,
          lastSyncedAt: null,
          deviceId: initialDeviceId,
        }
      );
    },
    async saveSyncMeta(userId, next) {
      meta.set(userId, { ...next });
    },
  };
}

class MockRemoteServer {
  rows = new Map<string, ArthaItem>();
  syncStates = new Map<string, { cursor: string | null; syncedAt: string }>();
  seq = 0;
  pushCallCount = 0;
  pullCallCount = 0;
  failNextPush = false;

  createTransport(): RemoteSyncTransport {
    const server = this;
    return {
      async pushMutation(userId, mutation) {
        server.pushCallCount++;
        if (server.failNextPush) {
          server.failNextPush = false;
          throw new Error("Network timeout");
        }

        const existing = server.rows.get(mutation.itemId);
        const now = new Date().toISOString();

        if (mutation.baseRevision === null) {
          if (existing) {
            if (existing.last_mutation_id === mutation.mutationId) {
              return { status: "acknowledged", item: existing };
            }
            return {
              status: "conflict",
              conflict: {
                itemId: mutation.itemId,
                localRevision: null,
                remoteRevision: existing.revision,
                operation: mutation.operation,
                localItem: mutation.payload,
                remoteItem: existing,
                detectedAt: now,
              },
            };
          }

          if (mutation.operation === "delete") {
            return { status: "acknowledged" };
          }

          server.seq++;
          const created: ArthaItem = {
            id: mutation.itemId,
            user_id: userId,
            type: mutation.payload?.type ?? "note",
            title: mutation.payload?.title ?? "",
            description: mutation.payload?.description ?? "",
            url: mutation.payload?.url ?? null,
            storage_path: mutation.payload?.storage_path ?? null,
            content: mutation.payload?.content ?? {},
            tags: mutation.payload?.tags ?? [],
            revision: 1,
            sync_seq: server.seq,
            last_mutation_id: mutation.mutationId,
            created_at: now,
            updated_at: now,
            deleted_at: null,
          };
          server.rows.set(created.id, created);
          return { status: "acknowledged", item: created };
        }

        if (!existing || existing.user_id !== userId) {
          if (mutation.operation === "delete") return { status: "acknowledged" };
          return {
            status: "conflict",
            conflict: {
              itemId: mutation.itemId,
              localRevision: mutation.baseRevision,
              remoteRevision: 0,
              operation: mutation.operation,
              localItem: mutation.payload,
              remoteItem: null,
              detectedAt: now,
            },
          };
        }

        if (existing.last_mutation_id === mutation.mutationId) {
          return { status: "acknowledged", item: existing };
        }

        if (existing.revision !== mutation.baseRevision) {
          return {
            status: "conflict",
            conflict: {
              itemId: mutation.itemId,
              localRevision: mutation.baseRevision,
              remoteRevision: existing.revision,
              operation: mutation.operation,
              localItem: mutation.payload,
              remoteItem: existing,
              detectedAt: now,
            },
          };
        }

        server.seq++;
        const updated: ArthaItem = {
          ...existing,
          title:
            mutation.operation === "delete"
              ? existing.title
              : (mutation.payload?.title ?? existing.title),
          description:
            mutation.operation === "delete"
              ? existing.description
              : (mutation.payload?.description ?? existing.description),
          url:
            mutation.operation === "delete"
              ? existing.url
              : (mutation.payload?.url ?? existing.url),
          storage_path:
            mutation.operation === "delete"
              ? existing.storage_path
              : (mutation.payload?.storage_path ?? existing.storage_path),
          content:
            mutation.operation === "delete"
              ? existing.content
              : (mutation.payload?.content ?? existing.content),
          tags:
            mutation.operation === "delete"
              ? existing.tags
              : (mutation.payload?.tags ?? existing.tags),
          deleted_at:
            mutation.operation === "delete"
              ? (mutation.payload?.deleted_at ?? now)
              : null,
          revision: existing.revision + 1,
          sync_seq: server.seq,
          last_mutation_id: mutation.mutationId,
          updated_at: now,
        };
        server.rows.set(updated.id, updated);
        return { status: "acknowledged", item: updated };
      },

      async pullChangesPage(userId, cursor, limit) {
        server.pullCallCount++;
        const afterSeq = cursor ? Number(cursor) : 0;
        const matching = Array.from(server.rows.values())
          .filter((r) => r.user_id === userId && (r.sync_seq ?? 0) > afterSeq)
          .sort((a, b) => (a.sync_seq ?? 0) - (b.sync_seq ?? 0));

        const page = matching.slice(0, limit);
        const lastSeq = page.length > 0 ? page[page.length - 1].sync_seq : undefined;
        return {
          items: page,
          nextCursor: lastSeq !== undefined ? String(lastSeq) : cursor,
          hasMore: matching.length > limit,
        };
      },

      async recordSyncState(userId, deviceId, cursor, syncedAt) {
        server.syncStates.set(`${userId}:${deviceId}`, { cursor, syncedAt });
      },
    };
  }
}

test("classifyUrl validates schemes and identifies YouTube domains", () => {
  assert.equal(classifyUrl("https://www.youtube.com/watch?v=abc"), "youtube");
  assert.equal(classifyUrl("https://youtu.be/abc"), "youtube");
  assert.equal(classifyUrl("https://supabase.com/docs"), "bookmark");
  assert.equal(classifyUrl("javascript:alert(1)"), "invalid");
  assert.equal(classifyUrl("not-a-url"), "invalid");
});

test("enqueueMutation coalesces local edits and preserves earliest baseRevision", () => {
  const itemId = "11111111-1111-4111-8111-111111111111";
  let q: PendingMutation[] = [];

  q = enqueueMutation(q, {
    mutationId: "m1",
    itemId,
    operation: "upsert",
    baseRevision: null,
    payload: { title: "Draft 1" },
    queuedAt: "2026-01-01T00:00:00.000Z",
  });
  q = enqueueMutation(q, {
    mutationId: "m2",
    itemId,
    operation: "upsert",
    baseRevision: null,
    payload: { title: "Draft 2" },
    queuedAt: "2026-01-01T00:01:00.000Z",
  });

  assert.equal(q.length, 1);
  assert.equal(q[0].baseRevision, null);
  assert.equal(q[0].payload?.title, "Draft 2");

  // Deleting an unsynced create cancels out completely
  q = enqueueMutation(q, {
    mutationId: "m3",
    itemId,
    operation: "delete",
    baseRevision: null,
    queuedAt: "2026-01-01T00:02:00.000Z",
  });
  assert.equal(q.length, 0);

  // Synced edit followed by delete keeps baseRevision = 2
  q = enqueueMutation(q, {
    mutationId: "m4",
    itemId,
    operation: "upsert",
    baseRevision: 2,
    payload: { title: "Edited" },
    queuedAt: "2026-01-01T00:03:00.000Z",
  });
  q = enqueueMutation(q, {
    mutationId: "m5",
    itemId,
    operation: "delete",
    baseRevision: 2,
    queuedAt: "2026-01-01T00:04:00.000Z",
  });
  assert.equal(q.length, 1);
  assert.equal(q[0].operation, "delete");
  assert.equal(q[0].baseRevision, 2);
});

test("manual sync pushes local notes only on sync(), syncs to second device, and propagates tombstones", async () => {
  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const server = new MockRemoteServer();
  const engineA = new NotesSyncEngine(createMemoryStore("dev-a"), server.createTransport(), {
    baseDelayMs: 1,
  });
  const engineB = new NotesSyncEngine(createMemoryStore("dev-b"), server.createTransport(), {
    baseDelayMs: 1,
  });

  const note = await engineA.createLocalNote(userId, {
    title: "Manual sync test",
    body: "Stored locally first",
    tags: ["sync"],
    is_pinned: true,
  });

  // No automatic background sync happened
  assert.equal(server.pushCallCount, 0);
  const preSyncState = await engineA.getState(userId);
  assert.equal(preSyncState.status, "changes_pending");
  assert.equal(preSyncState.pendingCount, 1);
  assert.equal(preSyncState.notes.length, 1);

  // User presses Sync Now on Device A
  const resA = await engineA.sync(userId);
  assert.equal(resA.pushed, 1);
  assert.equal(resA.conflicts.length, 0);

  const postSyncA = await engineA.getState(userId);
  assert.equal(postSyncA.status, "up_to_date");
  assert.equal(postSyncA.notes[0].revision, 1);

  // Device B presses Sync Now and receives the note
  const resB = await engineB.sync(userId);
  assert.equal(resB.pulled, 1);
  const stateB = await engineB.getState(userId);
  assert.equal(stateB.notes.length, 1);
  assert.equal(stateB.notes[0].title, "Manual sync test");

  // Device A deletes note and syncs -> tombstone propagates to Device B
  await engineA.deleteLocalNote(userId, note.id);
  await engineA.sync(userId);
  await engineB.sync(userId);

  const finalB = await engineB.getState(userId);
  assert.equal(finalB.notes.length, 0);
});

test("concurrent edits trigger conflict without overwriting local draft and resolve cleanly", async () => {
  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const server = new MockRemoteServer();
  const engineA = new NotesSyncEngine(createMemoryStore("dev-a"), server.createTransport(), {
    baseDelayMs: 1,
  });
  const engineB = new NotesSyncEngine(createMemoryStore("dev-b"), server.createTransport(), {
    baseDelayMs: 1,
  });

  const created = await engineA.createLocalNote(userId, {
    title: "Initial",
    body: "Shared body",
    tags: [],
    is_pinned: false,
  });
  await engineA.sync(userId);
  await engineB.sync(userId);

  // Both devices edit concurrently
  await engineA.updateLocalNote(userId, created.id, { title: "Device A edit" });
  await engineA.sync(userId);

  await engineB.updateLocalNote(userId, created.id, { title: "Device B local edit" });
  const conflictSync = await engineB.sync(userId);

  assert.equal(conflictSync.conflicts.length, 1);
  const stateB = await engineB.getState(userId);
  assert.equal(stateB.conflicts.length, 1);
  // Local edit is preserved, never silently overwritten
  assert.equal(stateB.notes[0].title, "Device B local edit");

  // Resolve by keeping local -> re-queued against rev 2 -> next sync succeeds
  await engineB.resolveConflictChoice(userId, created.id, "keep_local");
  const afterResolve = await engineB.getState(userId);
  assert.equal(afterResolve.conflicts.length, 0);
  assert.equal(afterResolve.status, "changes_pending");

  const finalSync = await engineB.sync(userId);
  assert.equal(finalSync.pushed, 1);
  assert.equal(finalSync.conflicts.length, 0);

  await engineA.sync(userId);
  const finalA = await engineA.getState(userId);
  assert.equal(finalA.notes[0].title, "Device B local edit");
  assert.equal(finalA.notes[0].revision, 3);
});

test("resolveConflict keep_remote applies server version and clears pending mutation", () => {
  const itemId = "22222222-2222-4222-8222-222222222222";
  const local: ArthaItem = {
    id: itemId,
    user_id: "u1",
    type: "note",
    title: "Local",
    content: { body: "L" },
    tags: [],
    revision: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:01:00Z",
    deleted_at: null,
  };
  const remote: ArthaItem = {
    ...local,
    title: "Server",
    content: { body: "S" },
    revision: 2,
  };
  const conflict: SyncConflict = {
    itemId,
    localRevision: 1,
    remoteRevision: 2,
    operation: "upsert",
    localItem: local,
    remoteItem: remote,
    detectedAt: "2026-01-01T00:02:00Z",
  };

  const res = resolveConflict("keep_remote", itemId, [local], [], [conflict]);
  assert.equal(res.conflicts.length, 0);
  assert.equal(res.pendingMutations.length, 0);
  assert.equal(res.items[0].title, "Server");
  assert.equal(res.items[0].revision, 2);
});

test("reconcileRemoteItems never overwrites items with pending local edits", () => {
  const itemId = "33333333-3333-4333-8333-333333333333";
  const local: ArthaItem = {
    id: itemId,
    user_id: "u1",
    type: "note",
    title: "Pending local",
    content: {},
    tags: [],
    revision: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:01:00Z",
    deleted_at: null,
  };
  const remote: ArthaItem = { ...local, title: "Remote newer", revision: 2 };
  const pending: PendingMutation[] = [
    {
      mutationId: "m1",
      itemId,
      operation: "upsert",
      baseRevision: 1,
      payload: local,
      queuedAt: "2026-01-01T00:01:00Z",
    },
  ];

  const out = reconcileRemoteItems([local], [remote], pending, []);
  assert.equal(out.items[0].title, "Pending local");
  assert.equal(out.conflicts.length, 1);
  assert.equal(out.conflicts[0].remoteRevision, 2);
});

test("retryWithBackoff retries transient failures and stops on permanent errors", async () => {
  let attempts = 0;
  const result = await retryWithBackoff(
    async () => {
      attempts++;
      if (attempts < 3) throw new Error("Network reset");
      return "ok";
    },
    { maxAttempts: 3, baseDelayMs: 1, sleep: async () => {} }
  );
  assert.equal(result, "ok");
  assert.equal(attempts, 3);

  let permAttempts = 0;
  await assert.rejects(
    retryWithBackoff(
      async () => {
        permAttempts++;
        throw new Error("new row violates row-level security policy");
      },
      { maxAttempts: 3, baseDelayMs: 1, sleep: async () => {} }
    ),
    /row-level security/
  );
  assert.equal(permAttempts, 1);
});

test("NotesSyncEngine prevents concurrent sync runs and recovers after transient push failure", async () => {
  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const server = new MockRemoteServer();
  const engine = new NotesSyncEngine(createMemoryStore("dev-a"), server.createTransport(), {
    maxAttempts: 2,
    baseDelayMs: 1,
    sleep: async () => {},
  });

  await engine.createLocalNote(userId, {
    title: "Resilient note",
    body: "",
    tags: [],
    is_pinned: false,
  });

  server.failNextPush = true;
  const [r1, r2] = await Promise.all([engine.sync(userId), engine.sync(userId)]);
  assert.equal(r1.pushed, 1);
  assert.equal(r2.pushed, 1);
  assert.equal(server.pullCallCount, 1);
});

test("createSupabaseSyncTransport handles idempotent retry on duplicate insert", async () => {
  const mutationId = "mut-123";
  const existingRow: ArthaItem = {
    id: "44444444-4444-4444-8444-444444444444",
    user_id: "u1",
    type: "note",
    title: "Already inserted",
    content: {},
    tags: [],
    revision: 1,
    last_mutation_id: mutationId,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    deleted_at: null,
  };

  const mockClient: SupabaseClientLike = {
    from() {
      let mode: "insert" | "select" = "select";
      const builder = {
        select() {
          return builder;
        },
        insert() {
          mode = "insert";
          return builder;
        },
        update() {
          return builder;
        },
        upsert: async () => ({ data: null, error: null }),
        eq() {
          return builder;
        },
        gt() {
          return builder;
        },
        order() {
          return builder;
        },
        limit: async () => ({ data: [], error: null }),
        single: async () => {
          if (mode === "insert") {
            return {
              data: null,
              error: { message: "duplicate key value violates unique constraint", code: "23505" },
            };
          }
          return { data: existingRow, error: null };
        },
        maybeSingle: async () => ({ data: existingRow, error: null }),
      };
      return builder;
    },
  };

  const transport = createSupabaseSyncTransport(mockClient);
  const res = await transport.pushMutation("u1", {
    mutationId,
    itemId: existingRow.id,
    operation: "upsert",
    baseRevision: null,
    payload: { title: "Already inserted" },
    queuedAt: "2026-01-01T00:00:00Z",
  });

  assert.equal(res.status, "acknowledged");
  if (res.status === "acknowledged") {
    assert.equal(res.item?.id, existingRow.id);
  }
});

test("parseAndValidateHttpUrl and extractYouTubeInfo validate schemes and preserve playback params", () => {
  assert.equal(parseAndValidateHttpUrl("javascript:alert(1)"), null);
  assert.equal(parseAndValidateHttpUrl("data:text/html,hi"), null);
  assert.equal(parseAndValidateHttpUrl("https://supabase.com/docs"), "https://supabase.com/docs");

  const watch = extractYouTubeInfo("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s&list=PL123");
  assert.equal(watch?.videoId, "dQw4w9WgXcQ");
  assert.equal(watch?.startSeconds, 90);
  assert.equal(
    watch?.embedUrl,
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90&list=PL123"
  );
  assert.equal(watch?.thumbnailUrl, "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");

  const shortLink = extractYouTubeInfo("https://youtu.be/dQw4w9WgXcQ?t=45");
  assert.equal(shortLink?.videoId, "dQw4w9WgXcQ");
  assert.equal(shortLink?.startSeconds, 45);

  const shorts = extractYouTubeInfo("https://youtube.com/shorts/abcdefghijk");
  assert.equal(shorts?.videoId, "abcdefghijk");

  assert.equal(extractYouTubeInfo("https://example.com/watch?v=dQw4w9WgXcQ"), null);
});

test("createLocalLink, updateLocalLink, and manual sync persist bookmarks and YouTube videos across devices", async () => {
  const userId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const server = new MockRemoteServer();
  const engineA = new NotesSyncEngine(createMemoryStore("dev-a"), server.createTransport(), {
    baseDelayMs: 1,
  });
  const engineB = new NotesSyncEngine(createMemoryStore("dev-b"), server.createTransport(), {
    baseDelayMs: 1,
  });

  const yt = await engineA.createLocalLink(userId, {
    url: "https://youtu.be/dQw4w9WgXcQ?t=30",
    kind: "auto",
    title: "System Design Talk",
    collection: "Engineering",
    tags: ["architecture"],
  });
  const bm = await engineA.createLocalLink(userId, {
    url: "https://supabase.com/docs",
    kind: "bookmark",
    collection: "Docs",
    tags: ["db"],
  });

  assert.equal(yt.type, "youtube");
  assert.equal(yt.content.video_id, "dQw4w9WgXcQ");
  assert.equal(bm.type, "bookmark");
  assert.equal(bm.title, "supabase.com");

  await engineA.updateLocalLink(userId, bm.id, { title: "Supabase Docs" });
  const syncA = await engineA.sync(userId);
  assert.equal(syncA.pushed, 2);

  await engineB.sync(userId);
  const stateB = await engineB.getState(userId);
  assert.equal(stateB.youtubeItems.length, 1);
  assert.equal(stateB.youtubeItems[0].content.collection, "Engineering");
  assert.equal(stateB.bookmarks.length, 1);
  assert.equal(stateB.bookmarks[0].title, "Supabase Docs");
  assert.equal(stateB.bookmarks[0].url, "https://supabase.com/docs");
});

test("validateDocumentFile, sanitizeFileName, and buildUserStoragePath enforce bucket rules", () => {
  assert.equal(sanitizeFileName("../../etc/passwd"), "passwd");
  assert.equal(sanitizeFileName("my book (2026).pdf"), "my_book_2026_.pdf");

  const validPdf = validateDocumentFile({
    name: "Design Guide.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024 * 500,
  });
  assert.equal(validPdf.ok, true);
  if (validPdf.ok) {
    assert.equal(validPdf.mimeType, "application/pdf");
    assert.equal(
      buildUserStoragePath("user-1", "doc-1", validPdf.sanitizedName),
      "user-1/doc-1/Design_Guide.pdf"
    );
  }

  const inferredPdf = validateDocumentFile({
    name: "notes.pdf",
    mimeType: "",
    sizeBytes: 100,
  });
  assert.equal(inferredPdf.ok, true);

  const tooBig = validateDocumentFile({
    name: "huge.pdf",
    mimeType: "application/pdf",
    sizeBytes: 53_000_000,
  });
  assert.equal(tooBig.ok, false);

  const badType = validateDocumentFile({
    name: "malware.exe",
    mimeType: "application/x-msdownload",
    sizeBytes: 1024,
  });
  assert.equal(badType.ok, false);
  assert.equal(formatFileSize(1536), "1.5 KB");
});

test("createLocalDocument, updateLocalDocument, and signed URL helper work end-to-end", async () => {
  const userId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const docId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const server = new MockRemoteServer();
  const engineA = new NotesSyncEngine(createMemoryStore("dev-a"), server.createTransport(), {
    baseDelayMs: 1,
  });
  const engineB = new NotesSyncEngine(createMemoryStore("dev-b"), server.createTransport(), {
    baseDelayMs: 1,
  });

  const storagePath = buildUserStoragePath(userId, docId, "DDIA.pdf");
  const doc = await engineA.createLocalDocument(userId, {
    id: docId,
    title: "Designing Data-Intensive Applications",
    storage_path: storagePath,
    original_file_name: "DDIA.pdf",
    mime_type: "application/pdf",
    file_size: 4_200_000,
    storage_provider: "supabase",
    collection: "Systems",
    tags: ["books"],
  });

  assert.equal(doc.id, docId);
  assert.equal(doc.storage_path, `${userId}/${docId}/DDIA.pdf`);

  await engineA.updateLocalDocument(userId, docId, { collection: "Architecture" });
  await engineA.sync(userId);
  await engineB.sync(userId);

  const stateB = await engineB.getState(userId);
  assert.equal(stateB.documents.length, 1);
  assert.equal(stateB.documents[0].storage_path, storagePath);
  assert.equal(stateB.documents[0].content.collection, "Architecture");

  const mockStorage: SupabaseStorageClientLike = {
    storage: {
      from(bucket) {
        assert.equal(bucket, "user-files");
        return {
          createSignedUrl: async (path, expiresIn) => {
            assert.equal(path, storagePath);
            assert.equal(expiresIn, 300);
            return { data: { signedUrl: `https://example.supabase.co/signed/${path}` }, error: null };
          },
          remove: async () => ({ data: null, error: null }),
        };
      },
    },
  };

  const url = await getPrivateDocumentUrl(mockStorage, storagePath);
  assert.equal(url, `https://example.supabase.co/signed/${storagePath}`);
});

test("createLocalTask, updateLocalTask, and unified search & tag aggregation work across modules", async () => {
  const userId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const server = new MockRemoteServer();
  const engineA = new NotesSyncEngine(createMemoryStore("dev-a"), server.createTransport(), {
    baseDelayMs: 1,
  });
  const engineB = new NotesSyncEngine(createMemoryStore("dev-b"), server.createTransport(), {
    baseDelayMs: 1,
  });

  await engineA.createLocalNote(userId, {
    title: "Architecture Notes",
    body: "Use RLS for PostgreSQL",
    tags: ["backend", "postgres"],
    is_pinned: false,
  });

  const t1 = await engineA.createLocalTask(userId, {
    title: "Ship Phase 3 Tasks",
    details: "Verify checklists and due dates",
    due_date: "2026-12-10",
    checklist: [
      { id: "s1", text: "Write unit tests", done: false },
      { id: "s2", text: "Run next build", done: true },
    ],
    tags: ["release", "backend"],
  });

  const t2 = await engineA.createLocalTask(userId, {
    title: "Done earlier",
    completed: true,
    due_date: "2026-12-01",
    tags: ["release"],
  });

  await engineA.updateLocalTask(userId, t1.id, {
    checklist: [
      { id: "s1", text: "Write unit tests", done: true },
      { id: "s2", text: "Run next build", done: true },
    ],
  });

  await engineA.sync(userId);
  await engineB.sync(userId);

  const stateB = await engineB.getState(userId);
  assert.equal(stateB.tasks.length, 2);
  // Open task sorts before completed task even if completed task has earlier due date
  assert.equal(stateB.tasks[0].id, t1.id);
  assert.equal(stateB.tasks[1].id, t2.id);
  assert.equal(stateB.tasks[0].content.checklist?.[0].done, true);

  const allItems: ArthaItem[] = [...stateB.notes, ...stateB.tasks];
  const tags = collectWorkspaceTags(allItems);
  assert.equal(tags[0].tag, "backend");
  assert.equal(tags[0].count, 2);

  // Unified search matches inside checklist steps and tags
  const checklistMatches = searchWorkspaceItems(allItems, "Write unit tests");
  assert.equal(checklistMatches.length, 1);
  assert.equal(checklistMatches[0].id, t1.id);

  const tagFiltered = searchWorkspaceItems(allItems, "", { type: "note", tag: "postgres" });
  assert.equal(tagFiltered.length, 1);
  assert.equal(tagFiltered[0].title, "Architecture Notes");
});

test("document reading position & bookmarks sync across devices and clearLocalWorkspace preserves deviceId", async () => {
  const userId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const server = new MockRemoteServer();
  const storeA = createMemoryStore("dev-read-a");
  const storeB = createMemoryStore("dev-read-b");

  const engineA = new NotesSyncEngine(storeA, server.createTransport(), { baseDelayMs: 1 });
  const engineB = new NotesSyncEngine(storeB, server.createTransport(), { baseDelayMs: 1 });

  const doc = await engineA.createLocalDocument(userId, {
    title: "Distributed Systems Handbook",
    original_file_name: "distributed-systems.pdf",
    mime_type: "application/pdf",
    file_size: 204800,
    storage_provider: "supabase",
    storage_path: `${userId}/doc-1/distributed-systems.pdf`,
    tags: ["systems"],
  });

  const updated = await engineA.updateLocalDocument(userId, doc.id, {
    reading_page: 50,
    total_pages: 200,
    reading_note: "Finish chapter 4 consensus section",
    reading_bookmarks: [
      {
        id: "rb-1",
        page: 12,
        label: "CAP theorem notes",
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "rb-2",
        page: 50,
        label: "Raft leader election",
        created_at: "2026-01-02T00:00:00.000Z",
      },
    ],
  });

  assert.equal(updated.content.reading_page, 50);
  assert.equal(updated.content.total_pages, 200);
  assert.equal(updated.content.reading_progress_pct, 25);
  assert.equal(updated.content.reading_note, "Finish chapter 4 consensus section");
  assert.equal(updated.content.reading_bookmarks?.length, 2);

  await engineA.sync(userId);
  await engineB.sync(userId);

  const stateB = await engineB.getState(userId);
  assert.ok(stateB.deviceId.length > 0);
  assert.equal(stateB.documents.length, 1);
  const syncedDoc = stateB.documents[0];
  assert.equal(syncedDoc.content.reading_page, 50);
  assert.equal(syncedDoc.content.total_pages, 200);
  assert.equal(syncedDoc.content.reading_progress_pct, 25);
  assert.equal(syncedDoc.content.reading_note, "Finish chapter 4 consensus section");
  assert.equal(syncedDoc.content.reading_bookmarks?.[1].label, "Raft leader election");

  const originalDeviceId = stateB.deviceId;
  await engineB.clearLocalWorkspace(userId);

  const clearedState = await engineB.getState(userId);
  assert.equal(clearedState.documents.length, 0);
  assert.equal(clearedState.pendingCount, 0);
  assert.equal(clearedState.conflicts.length, 0);
  assert.equal(clearedState.lastSyncedAt, null);
  assert.equal(clearedState.deviceId, originalDeviceId);
});

test("fetchUserProfile and saveUserDisplayName read and upsert profile rows", async () => {
  const rows = new Map<string, { id: string; display_name: string | null; updated_at: string | null }>();

  const mockClient: SupabaseClientLike = {
    from(table: string) {
      assert.equal(table, "profiles");
      return {
        select() {
          const filters: Record<string, unknown> = {};
          const builder = {
            eq(col: string, val: unknown) {
              filters[col] = val;
              return builder;
            },
            gt() {
              return builder;
            },
            order() {
              return builder;
            },
            async limit() {
              return { data: [], error: null };
            },
            select() {
              return builder;
            },
            async single() {
              const row = rows.get(String(filters.id)) ?? null;
              return { data: row as unknown as ArthaItem | null, error: null };
            },
            async maybeSingle() {
              const row = rows.get(String(filters.id)) ?? null;
              return { data: row as unknown as ArthaItem | null, error: null };
            },
          };
          return builder;
        },
        insert() {
          throw new Error("insert not expected");
        },
        update() {
          throw new Error("update not expected");
        },
        async upsert(values: Record<string, unknown>) {
          const id = String(values.id);
          rows.set(id, {
            id,
            display_name: (values.display_name as string | null) ?? null,
            updated_at: (values.updated_at as string | null) ?? null,
          });
          return { data: null, error: null };
        },
      };
    },
  };

  const initial = await fetchUserProfile(mockClient, "user-prof-1");
  assert.deepEqual(initial, { display_name: null, updated_at: null });

  const saved = await saveUserDisplayName(mockClient, "user-prof-1", "  Harshit  ");
  assert.equal(saved.display_name, "Harshit");
  assert.ok(typeof saved.updated_at === "string" && saved.updated_at.length > 0);

  const reloaded = await fetchUserProfile(mockClient, "user-prof-1");
  assert.equal(reloaded.display_name, "Harshit");
  assert.equal(reloaded.updated_at, saved.updated_at);

  const cleared = await saveUserDisplayName(mockClient, "user-prof-1", "   ");
  assert.equal(cleared.display_name, null);
});



