import { z } from "zod";
import { parseAndValidateHttpUrl } from "./utils";

export const ItemTypeSchema = z.enum(["note", "bookmark", "youtube", "document", "task"]);
export type ItemType = z.infer<typeof ItemTypeSchema>;

export type NoteContent = {
  body?: string;
  is_pinned?: boolean;
  [key: string]: unknown;
};

export type StorageProvider = "supabase" | "google_drive";

export type TaskChecklistItem = {
  id: string;
  text: string;
  done: boolean;
};

export type TaskContent = {
  completed?: boolean;
  due_date?: string | null;
  sort_order?: number;
  checklist?: TaskChecklistItem[];
  [key: string]: unknown;
};

export type DocumentReadingBookmark = {
  id: string;
  label: string;
  page?: number;
  note?: string;
  created_at: string;
};

export type DocumentContent = {
  storage_provider?: StorageProvider;
  original_file_name?: string;
  mime_type?: string;
  file_size?: number;
  collection?: string;
  drive_file_id?: string;
  reading_page?: number;
  total_pages?: number;
  reading_progress_pct?: number;
  reading_note?: string;
  reading_bookmarks?: DocumentReadingBookmark[];
  [key: string]: unknown;
};

export type LinkContent = {
  collection?: string;
  video_id?: string;
  embed_url?: string;
  thumbnail_url?: string;
  channel_name?: string;
  [key: string]: unknown;
};

export const ItemSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  type: ItemTypeSchema,
  title: z.string().max(500),
  description: z.string().max(5000).nullable().optional(),
  url: z.string().url().nullable().optional(),
  storage_path: z.string().nullable().optional(),
  content: z.record(z.unknown()).default({}),
  tags: z.array(z.string().max(64)).default([]),
  revision: z.number().int().nonnegative().default(0),
  sync_seq: z.number().int().nonnegative().optional(),
  last_mutation_id: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
  deleted_at: z.string().nullable().optional(),
});

export type ArthaItem = z.infer<typeof ItemSchema>;

export type NoteItem = Omit<ArthaItem, "content"> & {
  type: "note";
  content: NoteContent;
};

export type SavedLinkItem = Omit<ArthaItem, "content"> & {
  type: "bookmark" | "youtube";
  content: LinkContent;
};

export type DocumentItem = Omit<ArthaItem, "content"> & {
  type: "document";
  content: DocumentContent;
};

export type TaskItem = Omit<ArthaItem, "content"> & {
  type: "task";
  content: TaskContent;
};

export const CreateNoteInputSchema = z.object({
  title: z.string().trim().min(1, "Title cannot be empty").max(500),
  body: z.string().default(""),
  tags: z.array(z.string().trim().max(64)).default([]),
  is_pinned: z.boolean().default(false),
});

export type CreateNoteInput = z.infer<typeof CreateNoteInputSchema>;

export const UpdateNoteInputSchema = z.object({
  title: z.string().trim().min(1, "Title cannot be empty").max(500).optional(),
  body: z.string().optional(),
  tags: z.array(z.string().trim().max(64)).optional(),
  is_pinned: z.boolean().optional(),
});

export type UpdateNoteInput = z.infer<typeof UpdateNoteInputSchema>;

const HttpUrlSchema = z
  .string()
  .trim()
  .refine((val) => parseAndValidateHttpUrl(val) !== null, {
    message: "Must be a valid http:// or https:// URL",
  });

export const SaveLinkInputSchema = z.object({
  url: HttpUrlSchema,
  kind: z.enum(["auto", "bookmark", "youtube"]).default("auto"),
  title: z.string().trim().max(500).optional(),
  description: z.string().trim().max(5000).optional(),
  collection: z.string().trim().max(64).optional(),
  tags: z.array(z.string().trim().max(64)).default([]),
  thumbnail_url: HttpUrlSchema.nullable().optional(),
  channel_name: z.string().trim().max(200).optional(),
});

export type SaveLinkInput = z.infer<typeof SaveLinkInputSchema>;

export const UpdateLinkInputSchema = z.object({
  url: HttpUrlSchema.optional(),
  title: z.string().trim().min(1, "Title cannot be empty").max(500).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  collection: z.string().trim().max(64).nullable().optional(),
  tags: z.array(z.string().trim().max(64)).optional(),
  thumbnail_url: HttpUrlSchema.nullable().optional(),
  channel_name: z.string().trim().max(200).nullable().optional(),
});

export type UpdateLinkInput = z.infer<typeof UpdateLinkInputSchema>;

export const CreateDocumentInputSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(1, "Title cannot be empty").max(500),
  storage_path: z.string().min(1, "Storage path is required"),
  original_file_name: z.string().trim().min(1).max(255),
  mime_type: z.string().trim().min(1).max(128),
  file_size: z.number().int().nonnegative(),
  storage_provider: z.enum(["supabase", "google_drive"]).default("supabase"),
  collection: z.string().trim().max(64).optional(),
  tags: z.array(z.string().trim().max(64)).default([]),
  description: z.string().trim().max(5000).optional(),
});

export type CreateDocumentInput = z.infer<typeof CreateDocumentInputSchema>;

export const DocumentReadingBookmarkSchema = z.object({
  id: z.string().min(1),
  label: z.string().trim().min(1).max(160),
  page: z.number().int().positive().optional(),
  note: z.string().trim().max(500).optional(),
  created_at: z.string(),
});

export const UpdateDocumentInputSchema = z.object({
  title: z.string().trim().min(1, "Title cannot be empty").max(500).optional(),
  collection: z.string().trim().max(64).nullable().optional(),
  tags: z.array(z.string().trim().max(64)).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  reading_page: z.number().int().positive().nullable().optional(),
  total_pages: z.number().int().positive().nullable().optional(),
  reading_progress_pct: z.number().min(0).max(100).nullable().optional(),
  reading_note: z.string().trim().max(2000).nullable().optional(),
  reading_bookmarks: z.array(DocumentReadingBookmarkSchema).optional(),
});

export type UpdateDocumentInput = z.infer<typeof UpdateDocumentInputSchema>;

export const TaskChecklistItemSchema = z.object({
  id: z.string().min(1),
  text: z.string().trim().min(1).max(300),
  done: z.boolean().default(false),
});

export const CreateTaskInputSchema = z.object({
  title: z.string().trim().min(1, "Title cannot be empty").max(500),
  details: z.string().trim().max(5000).optional(),
  completed: z.boolean().default(false),
  due_date: z.string().trim().max(40).nullable().optional(),
  sort_order: z.number().int().optional(),
  checklist: z.array(TaskChecklistItemSchema).default([]),
  tags: z.array(z.string().trim().max(64)).default([]),
});

export type CreateTaskInput = z.input<typeof CreateTaskInputSchema>;

export const UpdateTaskInputSchema = z.object({
  title: z.string().trim().min(1, "Title cannot be empty").max(500).optional(),
  details: z.string().trim().max(5000).nullable().optional(),
  completed: z.boolean().optional(),
  due_date: z.string().trim().max(40).nullable().optional(),
  sort_order: z.number().int().optional(),
  checklist: z.array(TaskChecklistItemSchema).optional(),
  tags: z.array(z.string().trim().max(64)).optional(),
});

export type UpdateTaskInput = z.infer<typeof UpdateTaskInputSchema>;
