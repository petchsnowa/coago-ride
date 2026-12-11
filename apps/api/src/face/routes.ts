import { postgresAuthStore } from "../auth/store";
import { withDatabase } from "@coago/db";
import {
  faceConsentVersion,
  faceStartSchema,
  faceCompleteSchema,
  faceSessionSchema,
} from "@coago/contracts";
import { databaseUrl, type Bindings } from "../bindings";
import {
  memberApp,
  memberLock,
  transaction,
  CommunityError,
} from "../community/shared";
import { savePrivateImage, UploadError } from "../membership/private-storage";
import {
  awsFaceProvider,
  faceConfiguration,
  faceProofRequired,
  faceThreshold,
  type FaceProvider,
} from "./provider";
export function faceRoutes(
  providerFactory: (env: Bindings) => FaceProvider = awsFaceProvider,
) {
  const app = memberApp();
  app.get("/status", async (c) => {
    const row = await withDatabase(
      databaseUrl(c.env),
      async (_db, db) =>
        (
          await db.query(
            "SELECT f.portrait_id FROM face_liveness_checks f JOIN member_profiles p ON p.user_id=f.user_id WHERE f.user_id=$1 AND f.state='passed' AND f.bound_version IS NOT NULL AND p.data IS NOT NULL ORDER BY f.verified_at DESC LIMIT 1",
            [c.get("session").user.id],
          )
        ).rows[0],
    );
    // This receipt is informational only; profile save/review enforce exact portrait/version binding.
    return c.json({
      available:
        !!faceConfiguration(c.env) &&
        !!c.env.PRIVATE_DOCUMENTS &&
        !!c.env.MEMBER_DATA_KEY,
      required: faceProofRequired(c.env),
      consentVersion: faceConsentVersion,
      verifiedPortraitId: row?.portrait_id ?? null,
    });
  });
  app.post("/sessions", async (c) => {
    const config = faceConfiguration(c.env);
    if (!config || !c.env.PRIVATE_DOCUMENTS || !c.env.MEMBER_DATA_KEY)
      return c.json({ error: "liveness_not_configured" }, 503);
    if (
      !(await postgresAuthStore(databaseUrl(c.env)).allowStart(
        "face-start:" + c.get("session").user.id,
        new Date(),
      ))
    )
      return c.json({ error: "face_limit" }, 429);
    const input = faceStartSchema.parse(await c.req.json()),
      user = c.get("session").user.id,
      url = databaseUrl(c.env);
    const row = await transaction(url, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(71934683)");
      await memberLock(db, user, false);
      const profile = (
        await db.query(
          "SELECT version FROM member_profiles WHERE user_id=$1 FOR SHARE",
          [user],
        )
      ).rows[0];
      if ((profile?.version ?? 0) !== input.profileVersion)
        throw new CommunityError("conflict");
      const same = (
        await db.query(
          "SELECT * FROM face_liveness_checks WHERE user_id=$1 AND request_id=$2",
          [user, input.requestId],
        )
      ).rows[0];
      if (same) {
        if (
          same.profile_version !== input.profileVersion ||
          same.state !== "pending" ||
          same.expires_at <= new Date()
        )
          throw new CommunityError("face_session_used");
        return same;
      }
      const budget = (
        await db.query(
          "SELECT count(*) FILTER(WHERE created_at>now()-interval '1 day')::int AS daily,count(*) FILTER(WHERE created_at>now()-interval '30 days')::int AS monthly,count(*) FILTER(WHERE user_id=$1 AND created_at>now()-interval '1 day')::int AS personal FROM face_liveness_checks",
          [user],
        )
      ).rows[0];
      if (budget.daily >= 20 || budget.monthly >= 200 || budget.personal >= 3)
        throw new CommunityError("face_limit", 429);
      return (
        await db.query(
          "INSERT INTO face_liveness_checks(id,user_id,request_id,profile_version,consent_version,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '150 seconds') RETURNING *",
          [
            crypto.randomUUID(),
            user,
            input.requestId,
            input.profileVersion,
            faceConsentVersion,
          ],
        )
      ).rows[0];
    });
    const provider = providerFactory(c.env);
    try {
      const sessionId = row.session_id ?? (await provider.create(row.id));
      if (!row.session_id)
        await withDatabase(url, async (_db, db) =>
          db.query(
            "UPDATE face_liveness_checks SET session_id=$2,state='pending' WHERE id=$1 AND state='creating'",
            [row.id, sessionId],
          ),
        );
      const credentials = await provider.credentials(row.id);
      return c.json(
        faceSessionSchema.parse({
          id: row.id,
          sessionId,
          region: config.region,
          expiresAt: row.expires_at.toISOString(),
          credentials,
        }),
      );
    } catch {
      await withDatabase(url, async (_db, db) =>
        db.query(
          "UPDATE face_liveness_checks SET state='failed' WHERE id=$1 AND state IN ('creating','pending')",
          [row.id],
        ),
      );
      return c.json({ error: "face_provider_unavailable" }, 503);
    }
  });
  app.post("/complete", async (c) => {
    if (!faceConfiguration(c.env))
      return c.json({ error: "liveness_not_configured" }, 503);
    if (
      !(await postgresAuthStore(databaseUrl(c.env)).allowStart(
        "face-result:" + c.get("session").user.id,
        new Date(),
      ))
    )
      return c.json({ error: "face_limit" }, 429);
    const { id } = faceCompleteSchema.parse(await c.req.json()),
      user = c.get("session").user.id,
      url = databaseUrl(c.env);
    const row = await transaction(url, async (db) => {
      await memberLock(db, user, false);
      const row = (
        await db.query(
          "SELECT * FROM face_liveness_checks WHERE id=$1 AND user_id=$2 FOR UPDATE",
          [id, user],
        )
      ).rows[0];
      if (!row) throw new CommunityError("not_found", 404);
      if (row.state === "passed" || row.state === "failed") return row;
      if (row.state !== "pending" || row.expires_at <= new Date())
        throw new CommunityError("face_session_expired");
      await db.query(
        "UPDATE face_liveness_checks SET state='checking' WHERE id=$1",
        [id],
      );
      return row;
    });
    if (row.state === "passed" || row.state === "failed")
      return c.json({ id, status: row.state, portraitId: row.portrait_id });
    let stored: { id: string; objectKey: string } | null = null;
    try {
      const result = await providerFactory(c.env).result(row.session_id);
      if (result.status === "CREATED" || result.status === "IN_PROGRESS") {
        await withDatabase(url, async (_db, db) =>
          db.query(
            "UPDATE face_liveness_checks SET state='pending' WHERE id=$1 AND state='checking'",
            [id],
          ),
        );
        return c.json({ id, status: "pending", portraitId: null });
      }
      if (
        result.status !== "SUCCEEDED" ||
        !Number.isFinite(result.confidence) ||
        result.confidence < faceThreshold ||
        !result.reference
      )
        throw Error("FACE_NOT_PASSED");
      stored = await savePrivateImage(
        c.env,
        user,
        "portrait",
        result.reference,
        "image/jpeg",
      );
      await transaction(url, async (db) => {
        await memberLock(db, user, false);
        const updated = await db.query(
          "UPDATE face_liveness_checks SET state='passed',portrait_id=$3,verified_at=now() WHERE id=$1 AND user_id=$2 AND state='checking' AND expires_at>now() RETURNING id",
          [id, user, stored!.id],
        );
        if (!updated.rowCount) throw Error("FACE_EXPIRED");
      });
      return c.json({ id, status: "passed", portraitId: stored.id });
    } catch (e) {
      if (stored) {
        const proof = await withDatabase(
          url,
          async (_db, db) =>
            (
              await db.query(
                "SELECT id FROM face_liveness_checks WHERE id=$1 AND user_id=$2 AND state='passed' AND portrait_id=$3",
                [id, user, stored!.id],
              )
            ).rows[0],
        ).catch(() => null);
        if (proof)
          return c.json({ id, status: "passed", portraitId: stored.id });
        const removed = await withDatabase(
          url,
          async (_db, db) =>
            (
              await db.query(
                "DELETE FROM private_uploads WHERE id=$1 AND owner_id=$2 AND NOT EXISTS(SELECT 1 FROM face_liveness_checks WHERE portrait_id=$1)",
                [stored!.id, user],
              )
            ).rowCount,
        ).catch(() => 0);
        if (removed)
          await c.env.PRIVATE_DOCUMENTS?.delete(stored.objectKey).catch(
            () => {},
          );
      }
      await withDatabase(url, async (_db, db) =>
        db.query(
          "UPDATE face_liveness_checks SET state='failed' WHERE id=$1 AND state='checking'",
          [id],
        ),
      );
      if (e instanceof UploadError) return c.json({ error: e.code }, e.status);
      return c.json({ id, status: "failed", portraitId: null });
    }
  });
  app.post("/cancel", async (c) => {
    const { id } = faceCompleteSchema.parse(await c.req.json());
    await transaction(databaseUrl(c.env), async (db) => {
      await memberLock(db, c.get("session").user.id, false);
      await db.query(
        "UPDATE face_liveness_checks SET state='failed' WHERE id=$1 AND user_id=$2 AND (state IN ('creating','pending','checking') OR (state='passed' AND bound_version IS NULL))",
        [id, c.get("session").user.id],
      );
    });
    return c.json({ cancelled: true });
  });
  return app;
}
