import type { SupabaseClientLike } from "./supabaseTransport";

export type UserProfile = {
  display_name: string | null;
  updated_at: string | null;
};

/** Fetch the authenticated user's profile row from Supabase. */
export async function fetchUserProfile(
  client: SupabaseClientLike,
  userId: string
): Promise<UserProfile> {
  const { data, error } = await client
    .from("profiles")
    .select("display_name, updated_at")
    .eq("id", userId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  const row = data as unknown as { display_name?: string | null; updated_at?: string | null } | null;
  return {
    display_name: row?.display_name ?? null,
    updated_at: row?.updated_at ?? null,
  };
}

/** Upsert the authenticated user's display name in `public.profiles`. */
export async function saveUserDisplayName(
  client: SupabaseClientLike,
  userId: string,
  displayName: string
): Promise<UserProfile> {
  const now = new Date().toISOString();
  const trimmed = displayName.trim();
  const { error } = await client.from("profiles").upsert(
    {
      id: userId,
      display_name: trimmed || null,
      updated_at: now,
    },
    { onConflict: "id" }
  );

  if (error) {
    throw new Error(error.message);
  }

  return {
    display_name: trimmed || null,
    updated_at: now,
  };
}
