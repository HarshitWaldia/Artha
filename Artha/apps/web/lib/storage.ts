import {
  USER_FILES_BUCKET,
  buildUserStoragePath,
  generateUuid,
  getPrivateDocumentUrl,
  removePrivateDocumentObject,
  validateDocumentFile,
  type SupabaseStorageClientLike,
} from "@artha/shared";
import { supabase } from "./supabase";

export type UploadedDocumentInfo = {
  documentId: string;
  storagePath: string;
  sanitizedName: string;
  mimeType: string;
  fileSize: number;
};

function putWithProgress(
  signedUrl: string,
  file: File,
  mimeType: string,
  onProgress?: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl, true);
    xhr.setRequestHeader("Content-Type", mimeType);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error while uploading file"));
    xhr.send(file);
  });
}

/**
 * Validate and upload a document to the private `user-files` bucket.
 * Reuses `existingDocumentId` on retry so the same file is never duplicated in storage.
 */
export async function uploadPrivateDocument(
  userId: string,
  file: File,
  options?: {
    documentId?: string;
    onProgress?: (percent: number) => void;
  }
): Promise<UploadedDocumentInfo> {
  const validation = validateDocumentFile({
    name: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
  });
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  const documentId = options?.documentId ?? generateUuid();
  const storagePath = buildUserStoragePath(
    userId,
    documentId,
    validation.sanitizedName
  );

  options?.onProgress?.(5);

  const { data: signed, error: signedErr } = await supabase.storage
    .from(USER_FILES_BUCKET)
    .createSignedUploadUrl(storagePath, { upsert: true });

  if (!signedErr && signed?.signedUrl) {
    try {
      await putWithProgress(
        signed.signedUrl,
        file,
        validation.mimeType,
        options?.onProgress
      );
    } catch {
      const { error: fallbackErr } = await supabase.storage
        .from(USER_FILES_BUCKET)
        .upload(storagePath, file, {
          contentType: validation.mimeType,
          upsert: true,
        });
      if (fallbackErr) {
        throw new Error(fallbackErr.message);
      }
      options?.onProgress?.(100);
    }
  } else {
    const { error: uploadErr } = await supabase.storage
      .from(USER_FILES_BUCKET)
      .upload(storagePath, file, {
        contentType: validation.mimeType,
        upsert: true,
      });
    if (uploadErr) {
      throw new Error(uploadErr.message);
    }
    options?.onProgress?.(100);
  }

  return {
    documentId,
    storagePath,
    sanitizedName: validation.sanitizedName,
    mimeType: validation.mimeType,
    fileSize: file.size,
  };
}

export async function createDocumentReadUrl(storagePath: string): Promise<string> {
  return getPrivateDocumentUrl(
    supabase as unknown as SupabaseStorageClientLike,
    storagePath,
    300
  );
}

export async function deleteStoredDocument(storagePath: string): Promise<void> {
  return removePrivateDocumentObject(
    supabase as unknown as SupabaseStorageClientLike,
    storagePath
  );
}
