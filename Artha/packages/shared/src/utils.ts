import type { ArthaItem, ItemType } from "./schemas";

/** Generate an RFC 4122 v4 UUID across Web, React Native, and Node.js. */
export function generateUuid(): string {
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Validate and normalize an HTTP or HTTPS URL; returns null for unsafe or invalid URLs. */
export function parseAndValidateHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

/** Classify a URL string as YouTube, generic website bookmark, or invalid. */
export function classifyUrl(raw: string): "youtube" | "bookmark" | "invalid" {
  const valid = parseAndValidateHttpUrl(raw);
  if (!valid) return "invalid";
  const url = new URL(valid);
  return YOUTUBE_HOSTS.has(url.hostname.toLowerCase()) ? "youtube" : "bookmark";
}

export type YouTubeVideoInfo = {
  videoId: string;
  normalizedUrl: string;
  embedUrl: string;
  thumbnailUrl: string;
  startSeconds?: number;
};

/** Parse YouTube `t` / `start` query values (e.g. "90", "1m30s", "1h2m3s") into integer seconds. */
function parseYouTubeTimestamp(raw: string | null): number | undefined {
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) {
    const n = Number(raw);
    return n > 0 ? n : undefined;
  }
  const match = raw.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/i);
  if (!match) return undefined;
  const h = Number(match[1] || 0);
  const m = Number(match[2] || 0);
  const s = Number(match[3] || 0);
  const total = h * 3600 + m * 60 + s;
  return total > 0 ? total : undefined;
}

/**
 * Extract a YouTube video ID and official embed/thumbnail URLs while preserving
 * meaningful playback query parameters (`t`/`start`, `list`).
 */
export function extractYouTubeInfo(raw: string): YouTubeVideoInfo | null {
  const valid = parseAndValidateHttpUrl(raw);
  if (!valid) return null;

  const url = new URL(valid);
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  let videoId: string | null = null;
  const segments = url.pathname.split("/").filter(Boolean);

  if (host === "youtu.be" || host === "www.youtu.be") {
    videoId = segments[0] ?? null;
  } else if (url.pathname === "/watch") {
    videoId = url.searchParams.get("v");
  } else if (
    segments.length >= 2 &&
    ["shorts", "embed", "live", "v"].includes(segments[0])
  ) {
    videoId = segments[1];
  }

  if (!videoId || !/^[a-zA-Z0-9_-]{6,32}$/.test(videoId)) {
    return null;
  }

  const startSeconds = parseYouTubeTimestamp(
    url.searchParams.get("t") ?? url.searchParams.get("start")
  );
  const listId = url.searchParams.get("list");

  const watchParams = new URLSearchParams({ v: videoId });
  if (listId) watchParams.set("list", listId);
  if (startSeconds !== undefined) watchParams.set("t", String(startSeconds));

  const embedParams = new URLSearchParams();
  if (startSeconds !== undefined) embedParams.set("start", String(startSeconds));
  if (listId) embedParams.set("list", listId);
  const embedQuery = embedParams.toString();

  return {
    videoId,
    normalizedUrl: `https://www.youtube.com/watch?${watchParams.toString()}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}${embedQuery ? `?${embedQuery}` : ""}`,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    startSeconds,
  };
}

/** Extract a readable hostname from an HTTP/HTTPS URL, or return empty string if invalid. */
export function getHostnameLabel(raw?: string | null): string {
  if (!raw) return "";
  const valid = parseAndValidateHttpUrl(raw);
  if (!valid) return "";
  return new URL(valid).hostname.replace(/^www\./, "");
}

/** Sort notes with pinned items first, then newest updated_at first, excluding tombstones. */
export function sortActiveNotes<
  T extends { deleted_at?: string | null; updated_at: string; content?: { is_pinned?: boolean } }
>(items: T[]): T[] {
  return items
    .filter((item) => !item.deleted_at)
    .slice()
    .sort((a, b) => {
      const aPin = a.content?.is_pinned ? 1 : 0;
      const bPin = b.content?.is_pinned ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    });
}

/** Sort non-deleted items newest updated_at first. */
export function sortActiveByUpdated<
  T extends { deleted_at?: string | null; updated_at: string }
>(items: T[]): T[] {
  return items
    .filter((item) => !item.deleted_at)
    .slice()
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
}

/** 50 MiB limit matching Supabase `user-files` bucket policy. */
export const MAX_DOCUMENT_BYTES = 52_428_800;

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "application/epub+zip",
  "text/plain",
  "image/png",
  "image/jpeg",
] as const;

const EXTENSION_MIME_MAP: Record<string, (typeof ALLOWED_DOCUMENT_MIME_TYPES)[number]> = {
  ".pdf": "application/pdf",
  ".epub": "application/epub+zip",
  ".txt": "text/plain",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

/** Sanitize a user-supplied filename to prevent path traversal and invalid object keys. */
export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/\.{2,}/g, ".")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+/, "");
  const bounded = cleaned.slice(0, 140);
  return bounded || "document.pdf";
}

/** Resolve MIME type from explicit MIME or known file extension fallback. */
export function inferDocumentMimeType(
  fileName: string,
  providedMimeType?: string | null
): string {
  const normalized = (providedMimeType || "").split(";")[0].trim().toLowerCase();
  if (normalized && normalized !== "application/octet-stream") {
    return normalized;
  }
  const lowerName = fileName.toLowerCase();
  const ext = Object.keys(EXTENSION_MIME_MAP).find((e) => lowerName.endsWith(e));
  return ext ? EXTENSION_MIME_MAP[ext] : normalized || "application/octet-stream";
}

export type DocumentValidationResult =
  | { ok: true; sanitizedName: string; mimeType: string }
  | { ok: false; error: string };

/** Validate file size, name, and MIME type against private storage bucket rules. */
export function validateDocumentFile(input: {
  name: string;
  mimeType?: string | null;
  sizeBytes?: number | null;
}): DocumentValidationResult {
  const sanitizedName = sanitizeFileName(input.name);
  const mimeType = inferDocumentMimeType(sanitizedName, input.mimeType);

  if (
    !ALLOWED_DOCUMENT_MIME_TYPES.includes(
      mimeType as (typeof ALLOWED_DOCUMENT_MIME_TYPES)[number]
    )
  ) {
    return {
      ok: false,
      error: "Unsupported file type. Allowed: PDF, EPUB, TXT, PNG, and JPEG.",
    };
  }

  if (typeof input.sizeBytes === "number") {
    if (input.sizeBytes <= 0) {
      return { ok: false, error: "File appears to be empty." };
    }
    if (input.sizeBytes > MAX_DOCUMENT_BYTES) {
      return {
        ok: false,
        error: "File exceeds the 50 MB maximum upload limit.",
      };
    }
  }

  return { ok: true, sanitizedName, mimeType };
}

/** Build a user-scoped storage path matching PostgreSQL storage RLS `(storage.foldername(name))[1] = auth.uid()::text`. */
export function buildUserStoragePath(
  userId: string,
  documentId: string,
  fileName: string
): string {
  return `${userId}/${documentId}/${sanitizeFileName(fileName)}`;
}

/** Format byte count into a human-readable string (e.g. "2.4 MB"). */
export function formatFileSize(bytes?: number | null): string {
  if (typeof bytes !== "number" || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Sort active tasks: incomplete first, then earliest due_date, sort_order, and newest updated_at. */
export function sortActiveTasks<
  T extends {
    deleted_at?: string | null;
    updated_at: string;
    content?: { completed?: boolean; due_date?: string | null; sort_order?: number };
  }
>(items: T[]): T[] {
  return items
    .filter((item) => !item.deleted_at)
    .slice()
    .sort((a, b) => {
      const aDone = a.content?.completed ? 1 : 0;
      const bDone = b.content?.completed ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;

      const aDue = a.content?.due_date || "";
      const bDue = b.content?.due_date || "";
      if (aDue && bDue && aDue !== bDue) return aDue.localeCompare(bDue);
      if (aDue && !bDue) return -1;
      if (!aDue && bDue) return 1;

      const aOrder = a.content?.sort_order ?? Number.MAX_SAFE_INTEGER;
      const bOrder = b.content?.sort_order ?? Number.MAX_SAFE_INTEGER;
      if (aOrder !== bOrder) return aOrder - bOrder;

      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    });
}

/** Aggregate non-deleted tags and item counts across the entire workspace. */
export function collectWorkspaceTags(
  items: Array<{ deleted_at?: string | null; tags?: string[] }>
): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.deleted_at) continue;
    for (const rawTag of item.tags || []) {
      const tag = rawTag.trim();
      if (!tag) continue;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Unified search across notes, documents, YouTube videos, bookmarks, and tasks. */
export function searchWorkspaceItems(
  items: ArthaItem[],
  query: string,
  options?: { type?: ItemType | "all"; tag?: string | null }
): ArthaItem[] {
  const q = query.trim().toLowerCase();
  const typeFilter = options?.type ?? "all";
  const tagFilter = options?.tag?.trim().toLowerCase() || null;

  return sortActiveByUpdated(
    items.filter((item) => {
      if (item.deleted_at) return false;
      if (typeFilter !== "all" && item.type !== typeFilter) return false;
      if (
        tagFilter &&
        !(item.tags || []).some((t) => t.toLowerCase() === tagFilter)
      ) {
        return false;
      }
      if (!q) return true;

      const c = (item.content || {}) as Record<string, unknown>;
      const checklistText = Array.isArray(c.checklist)
        ? (c.checklist as Array<{ text?: string }>)
            .map((entry) => entry?.text || "")
            .join(" ")
        : "";

      const searchable = [
        item.title,
        item.description || "",
        item.url || "",
        (item.tags || []).join(" "),
        typeof c.body === "string" ? c.body : "",
        typeof c.collection === "string" ? c.collection : "",
        typeof c.original_file_name === "string" ? c.original_file_name : "",
        typeof c.channel_name === "string" ? c.channel_name : "",
        checklistText,
      ]
        .join(" ")
        .toLowerCase();

      return searchable.includes(q);
    })
  );
}
