import { supabase } from "./supabase";
import type { NoteItem, CreateNoteInput, UpdateNoteInput, NoteContent } from "@artha/shared";

export async function fetchNotes(userId: string): Promise<NoteItem[]> {
  const { data, error } = await supabase
    .from("items")
    .select("*")
    .eq("user_id", userId)
    .eq("type", "note")
    .is("deleted_at", null)
    .order("updated_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  const items = (data || []).map((row) => ({
    ...row,
    content: (row.content as NoteContent) || {},
  })) as NoteItem[];

  // Sort pinned notes to top, then by updated_at
  return items.sort((a, b) => {
    const aPin = a.content?.is_pinned ? 1 : 0;
    const bPin = b.content?.is_pinned ? 1 : 0;
    if (aPin !== bPin) return bPin - aPin;
    return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
  });
}

export async function createNote(
  userId: string,
  input: CreateNoteInput
): Promise<NoteItem> {
  const content: NoteContent = {
    body: input.body,
    is_pinned: input.is_pinned,
  };

  const { data, error } = await supabase
    .from("items")
    .insert({
      user_id: userId,
      type: "note",
      title: input.title,
      description: input.body.slice(0, 200),
      content,
      tags: input.tags,
      revision: 1,
    })
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return {
    ...data,
    content: (data.content as NoteContent) || {},
  } as NoteItem;
}

export async function updateNote(
  userId: string,
  id: string,
  input: UpdateNoteInput,
  currentContent: NoteContent,
  currentRevision: number
): Promise<NoteItem> {
  const content: NoteContent = {
    ...currentContent,
    ...(input.body !== undefined ? { body: input.body } : {}),
    ...(input.is_pinned !== undefined ? { is_pinned: input.is_pinned } : {}),
  };

  const updatePayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
    revision: (currentRevision || 0) + 1,
    content,
  };

  if (input.title !== undefined) updatePayload.title = input.title;
  if (input.body !== undefined) updatePayload.description = input.body.slice(0, 200);
  if (input.tags !== undefined) updatePayload.tags = input.tags;

  const { data, error } = await supabase
    .from("items")
    .update(updatePayload)
    .eq("id", id)
    .eq("user_id", userId)
    .select()
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return {
    ...data,
    content: (data.content as NoteContent) || {},
  } as NoteItem;
}

export async function deleteNote(userId: string, id: string): Promise<void> {
  const { error } = await supabase
    .from("items")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    throw new Error(error.message);
  }
}
