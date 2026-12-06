export const USER_FILES_BUCKET = "user-files";

export interface StorageBucketApiLike {
  createSignedUrl(
    path: string,
    expiresIn: number
  ): Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>;
  remove(
    paths: string[]
  ): Promise<{ data: unknown; error: { message: string } | null }>;
}

export interface SupabaseStorageClientLike {
  storage: {
    from(bucket: string): StorageBucketApiLike;
  };
}

/** Generate a short-lived signed URL for reading a private document from Supabase Storage. */
export async function getPrivateDocumentUrl(
  client: SupabaseStorageClientLike,
  storagePath: string,
  expiresInSeconds = 300
): Promise<string> {
  const { data, error } = await client.storage
    .from(USER_FILES_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error(error?.message || "Could not create signed download URL");
  }
  return data.signedUrl;
}

/** Delete a document object from the private Supabase Storage bucket. */
export async function removePrivateDocumentObject(
  client: SupabaseStorageClientLike,
  storagePath: string
): Promise<void> {
  const { error } = await client.storage
    .from(USER_FILES_BUCKET)
    .remove([storagePath]);

  if (error) {
    throw new Error(error.message || "Failed to remove stored file");
  }
}
