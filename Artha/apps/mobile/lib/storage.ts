import {
  MAX_DOCUMENT_BYTES,
  USER_FILES_BUCKET,
  buildUserStoragePath,
  generateUuid,
  getPrivateDocumentUrl,
  removePrivateDocumentObject,
  validateDocumentFile,
  type SupabaseStorageClientLike,
} from "@artha/shared";
import { supabase } from "./supabase";

export type PickedAsset = {
  uri: string;
  name: string;
  mimeType?: string | null;
  size?: number | null;
};

export type UploadedDocumentInfo = {
  documentId: string;
  storagePath: string;
  sanitizedName: string;
  mimeType: string;
  fileSize: number;
};

export async function uploadPrivateDocument(
  userId: string,
  asset: PickedAsset,
  options?: {
    documentId?: string;
    onStage?: (stage: string) => void;
  }
): Promise<UploadedDocumentInfo> {
  const initialValidation = validateDocumentFile({
    name: asset.name,
    mimeType: asset.mimeType,
    sizeBytes: asset.size ?? undefined,
  });
  if (!initialValidation.ok) {
    throw new Error(initialValidation.error);
  }

  options?.onStage?.("Reading file…");
  const response = await fetch(asset.uri);
  const buffer = await response.arrayBuffer();
  const actualSize = buffer.byteLength;

  if (actualSize <= 0) {
    throw new Error("Selected file is empty.");
  }
  if (actualSize > MAX_DOCUMENT_BYTES) {
    throw new Error("File exceeds the 50 MB maximum upload limit.");
  }

  const documentId = options?.documentId ?? generateUuid();
  const storagePath = buildUserStoragePath(
    userId,
    documentId,
    initialValidation.sanitizedName
  );

  options?.onStage?.("Uploading to private storage…");
  const { error } = await supabase.storage
    .from(USER_FILES_BUCKET)
    .upload(storagePath, buffer, {
      contentType: initialValidation.mimeType,
      upsert: true,
    });

  if (error) {
    throw new Error(error.message);
  }

  return {
    documentId,
    storagePath,
    sanitizedName: initialValidation.sanitizedName,
    mimeType: initialValidation.mimeType,
    fileSize: actualSize,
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
