import type { ArthaItem, NoteContent } from "./schemas";
import type { PendingMutation, RemoteSyncTransport, SyncConflict } from "./sync";

export interface SupabaseResponse<T = unknown> {
  data: T | null;
  error: { message: string; code?: string } | null;
}

export interface SupabaseFilterBuilder {
  eq(column: string, value: unknown): SupabaseFilterBuilder;
  gt(column: string, value: unknown): SupabaseFilterBuilder;
  order(column: string, opts?: { ascending?: boolean }): SupabaseFilterBuilder;
  limit(count: number): Promise<SupabaseResponse<ArthaItem[]>>;
  select(columns?: string): SupabaseFilterBuilder;
  single(): Promise<SupabaseResponse<ArthaItem>>;
  maybeSingle(): Promise<SupabaseResponse<ArthaItem>>;
}

export interface SupabaseTableClient {
  select(columns: string): SupabaseFilterBuilder;
  insert(values: Record<string, unknown>): SupabaseFilterBuilder;
  update(values: Record<string, unknown>): SupabaseFilterBuilder;
  upsert(
    values: Record<string, unknown>,
    options?: { onConflict?: string }
  ): Promise<SupabaseResponse>;
}

export interface SupabaseClientLike {
  from(table: string): SupabaseTableClient;
}

function normalizeError(err: { message: string; code?: string }): Error {
  const msg = err.message || "Sync request failed";
  if (msg.includes("sync_seq") || msg.includes("last_mutation_id") || msg.includes("cursor_seq")) {
    return new Error(
      "Database migration 0002_sync_improvements.sql has not been applied yet."
    );
  }
  return new Error(msg);
}

function normalizeRow(row: ArthaItem): ArthaItem {
  return {
    ...row,
    content: (row.content as NoteContent) || {},
    tags: Array.isArray(row.tags) ? row.tags : [],
  };
}

/**
 * Shared Supabase transport used by both Web and Mobile sync engines.
 * Implements idempotent writes, optimistic revision checks, deterministic sync_seq pagination,
 * and sync_state tracking.
 */
export function createSupabaseSyncTransport(
  client: SupabaseClientLike
): RemoteSyncTransport {
  async function fetchServerItem(userId: string, itemId: string): Promise<ArthaItem | null> {
    const { data, error } = await client
      .from("items")
      .select("*")
      .eq("id", itemId)
      .eq("user_id", userId)
      .maybeSingle();

    if (error) throw normalizeError(error);
    return data ? normalizeRow(data) : null;
  }

  return {
    async pushMutation(userId: string, mutation: PendingMutation) {
      const now = new Date().toISOString();

      // Case 1: New item insert (no prior server revision)
      if (mutation.baseRevision === null) {
        if (mutation.operation === "delete") {
          return { status: "acknowledged" };
        }

        const p = mutation.payload || {};
        const { data, error } = await client
          .from("items")
          .insert({
            id: mutation.itemId,
            user_id: userId,
            type: p.type ?? "note",
            title: p.title ?? "",
            description: p.description ?? null,
            url: p.url ?? null,
            storage_path: p.storage_path ?? null,
            content: p.content ?? {},
            tags: p.tags ?? [],
            revision: 1,
            last_mutation_id: mutation.mutationId,
            deleted_at: null,
          })
          .select("*")
          .single();

        if (!error && data) {
          return { status: "acknowledged", item: normalizeRow(data) };
        }

        // Handle duplicate PK on retry or concurrent creation from another device
        if (error?.code === "23505" || error?.message.toLowerCase().includes("duplicate")) {
          const remote = await fetchServerItem(userId, mutation.itemId);
          if (remote && remote.last_mutation_id === mutation.mutationId) {
            return { status: "acknowledged", item: remote };
          }
          const conflict: SyncConflict = {
            itemId: mutation.itemId,
            localRevision: null,
            remoteRevision: remote?.revision ?? 1,
            operation: mutation.operation,
            localItem: mutation.payload,
            remoteItem: remote,
            detectedAt: now,
          };
          return { status: "conflict", conflict };
        }

        if (error) throw normalizeError(error);
        throw new Error("Unexpected empty response while creating note");
      }

      // Case 2: Update or tombstone delete with optimistic revision check
      const nextRevision = mutation.baseRevision + 1;
      const updatePayload: Record<string, unknown> =
        mutation.operation === "delete"
          ? {
              deleted_at: mutation.payload?.deleted_at ?? now,
              revision: nextRevision,
              last_mutation_id: mutation.mutationId,
            }
          : {
              title: mutation.payload?.title ?? "",
              description: mutation.payload?.description ?? null,
              url: mutation.payload?.url ?? null,
              storage_path: mutation.payload?.storage_path ?? null,
              content: mutation.payload?.content ?? {},
              tags: mutation.payload?.tags ?? [],
              deleted_at: null,
              revision: nextRevision,
              last_mutation_id: mutation.mutationId,
            };

      const { data, error } = await client
        .from("items")
        .update(updatePayload)
        .eq("id", mutation.itemId)
        .eq("user_id", userId)
        .eq("revision", mutation.baseRevision)
        .select("*")
        .maybeSingle();

      if (error) throw normalizeError(error);

      if (data) {
        return { status: "acknowledged", item: normalizeRow(data) };
      }

      // 0 rows matched revision: either idempotent retry or genuine revision conflict
      const remote = await fetchServerItem(userId, mutation.itemId);
      if (remote && remote.last_mutation_id === mutation.mutationId) {
        return { status: "acknowledged", item: remote };
      }

      if (!remote && mutation.operation === "delete") {
        return { status: "acknowledged" };
      }

      const conflict: SyncConflict = {
        itemId: mutation.itemId,
        localRevision: mutation.baseRevision,
        remoteRevision: remote?.revision ?? mutation.baseRevision,
        operation: mutation.operation,
        localItem: mutation.payload,
        remoteItem: remote,
        detectedAt: now,
      };
      return { status: "conflict", conflict };
    },

    async pullChangesPage(userId: string, cursor: string | null, limit: number) {
      const cursorSeq = cursor ? Number(cursor) : 0;
      const safeSeq = Number.isFinite(cursorSeq) ? cursorSeq : 0;

      const { data, error } = await client
        .from("items")
        .select("*")
        .eq("user_id", userId)
        .gt("sync_seq", safeSeq)
        .order("sync_seq", { ascending: true })
        .limit(limit);

      if (error) throw normalizeError(error);

      const rows = (data ?? []).map(normalizeRow);
      const lastSeq = rows.length > 0 ? rows[rows.length - 1].sync_seq : undefined;
      const nextCursor = lastSeq !== undefined ? String(lastSeq) : cursor;

      return {
        items: rows,
        nextCursor,
        hasMore: rows.length === limit,
      };
    },

    async recordSyncState(
      userId: string,
      deviceId: string,
      cursor: string | null,
      syncedAt: string
    ) {
      const cursorSeq = cursor ? Number(cursor) : null;
      const { error } = await client.from("sync_state").upsert(
        {
          user_id: userId,
          device_id: deviceId,
          cursor: syncedAt,
          cursor_seq: cursorSeq !== null && Number.isFinite(cursorSeq) ? cursorSeq : null,
          last_success_at: syncedAt,
          updated_at: syncedAt,
        },
        { onConflict: "user_id,device_id" }
      );

      if (error) throw normalizeError(error);
    },
  };
}
