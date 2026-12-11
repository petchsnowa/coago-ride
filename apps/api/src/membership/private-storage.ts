import { sql } from "drizzle-orm";
import { withDatabase, privateUploads } from "@coago/db";
import { databaseUrl, type Bindings } from "../bindings";
import { dataKey, seal } from "./crypto";
import { validEvidenceImage } from "./image";
export class UploadError extends Error {
  constructor(
    public code: string,
    public status: 400 | 429 | 503,
  ) {
    super(code);
  }
}
/** Encrypt first; the storage provider never receives a plaintext image. */
export async function savePrivateImage(
  env: Bindings,
  user: string,
  purpose: string,
  bytes: Uint8Array,
  mime: string,
) {
  if (!env.PRIVATE_DOCUMENTS)
    throw new UploadError("private_storage_unavailable", 503);
  if (bytes.length > 524288 || !validEvidenceImage(bytes, mime))
    throw new UploadError("invalid_image", 400);
  const key = await dataKey(env.MEMBER_DATA_KEY),
    id = crypto.randomUUID(),
    objectKey = `private/${user}/${id}`;
  try {
    return await withDatabase(databaseUrl(env), (db) =>
      db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${"uploads:" + user},0))`,
        );
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended('uploads:global',0))`,
        );
        const global = (
          await tx.execute(
            sql`SELECT coalesce(sum(size),0)::bigint AS bytes,count(*) FILTER(WHERE created_at>now()-interval '1 day')::int AS daily FROM private_uploads`,
          )
        ).rows[0];
        if (
          Number(global.bytes) + bytes.length > 6 * 1024 * 1024 * 1024 ||
          Number(global.daily) >= 2500
        )
          throw new UploadError("storage_limit", 429);
        const count = (
          await tx.execute(
            sql`SELECT count(*)::int AS n,count(*) FILTER(WHERE created_at>now()-interval '1 day')::int AS daily FROM private_uploads WHERE owner_id=${user}`,
          )
        ).rows[0];
        if (Number(count.n) >= 100 || Number(count.daily) >= 25)
          throw new UploadError("upload_limit", 429);
        await env.PRIVATE_DOCUMENTS!.put(
          objectKey,
          await seal(key, bytes, objectKey),
          { httpMetadata: { contentType: "application/octet-stream" } },
        );
        await tx.insert(privateUploads).values({
          id,
          ownerId: user,
          purpose,
          objectKey,
          contentType: mime,
          size: bytes.length,
        });
        return { id, objectKey };
      }),
    );
  } catch (e) {
    // A COMMIT acknowledgement can be lost: never delete an object whose DB row may exist.
    const persisted = await withDatabase(
      databaseUrl(env),
      async (_db, db) =>
        (await db.query("SELECT id FROM private_uploads WHERE id=$1", [id]))
          .rowCount,
    ).catch(() => null);
    if (persisted === 0)
      await env.PRIVATE_DOCUMENTS.delete(objectKey).catch(() => {});
    throw e;
  }
}
