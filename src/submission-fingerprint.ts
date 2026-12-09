import { createHash } from "node:crypto";
import type postgres from "postgres";
import { HttpError } from "./http-error";
import { storedFilePath } from "./file-storage";

export type Submission = {
  id: string; originalName: string; createdAt: string;
  storageName: string; materialStorageName: string | null; mediaType: string;
  sizeBytes: number | string; materialSizeBytes: number | string | null; fingerprint: string | null;
};

async function fileDigest(file: Blob) {
  const hash = createHash("sha256");
  const reader = file.stream().getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
    }
  } finally { reader.releaseLock(); }
  return hash.digest("hex");
}

export async function submissionFingerprint(file: Blob, material?: Blob) {
  const main = await fileDigest(file);
  return createHash("sha256").update(main).update(material ? await fileDigest(material) : "-").digest("hex");
}

export async function storedSubmissionFingerprint(tx: postgres.TransactionSql, file: Submission, verify = false) {
  try {
    const main = Bun.file(await storedFilePath(file.storageName));
    const material = file.materialStorageName ? Bun.file(await storedFilePath(file.materialStorageName)) : undefined;
    if (main.size !== Number(file.sizeBytes) || (material && material.size !== Number(file.materialSizeBytes))) return null;
    if (file.fingerprint && !verify) return file.fingerprint;
    const fingerprint = await submissionFingerprint(main, material);
    if (fingerprint !== file.fingerprint) {
      await tx`UPDATE classroom.files SET submission_fingerprint = ${fingerprint} WHERE id = ${file.id}`;
    }
    return fingerprint;
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
}

export const submissionColumns = (tx: postgres.ISql) => tx`f.id, f.original_name AS "originalName", f.created_at AS "createdAt",
  f.storage_name AS "storageName", f.material_storage_name AS "materialStorageName", f.media_type AS "mediaType",
  f.size_bytes AS "sizeBytes", f.material_size_bytes AS "materialSizeBytes", f.submission_fingerprint AS fingerprint`;
