import assert from "node:assert/strict";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { testDatabaseUrl } from "./database";
import { createApp } from "../apps/api/src/index";
import { hash, randomToken } from "../apps/api/src/auth/crypto";
import { savePrivateImage } from "../apps/api/src/membership/private-storage";
import type { FaceProvider } from "../apps/api/src/face/provider";
const base = testDatabaseUrl(),
  admin = new pg.Client({ connectionString: base }),
  name = `coago_face_${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}_test`,
  url = new URL(base);
url.pathname = `/${name}`;
const db = new pg.Client({ connectionString: url.href }),
  user = crypto.randomUUID(),
  other = crypto.randomUUID(),
  manager = crypto.randomUUID(),
  token = randomToken(),
  otherToken = randomToken(),
  managerToken = randomToken(),
  csrf = randomToken(),
  files = new Map<string, string>();
let created = false,
  creates = 0,
  results = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw Error("NO_LIVE_NETWORK_IN_FACE_TEST");
};
const image = new Uint8Array([
  255, 216, 255, 192, 0, 11, 8, 0, 2, 0, 2, 1, 1, 17, 0, 255, 218, 0, 8, 1, 1,
  0, 0, 63, 0, 0, 255, 217,
]);
const env = {
  ENVIRONMENT: "test",
  DATABASE_URL: url.href,
  APP_ORIGIN: "https://coago.space",
  LINE_CHANNEL_ID: "2009685358",
  LINE_CHANNEL_SECRET: "fixture-only",
  LINE_CALLBACK_URL: "https://coago.space/api/auth/line/callback",
  ROOT_ADMIN_LINE_SUBJECT: "U"+"f".repeat(32),
  MEMBER_DATA_KEY: Buffer.alloc(32, 7).toString("base64"),
  FACE_LIVENESS_ENABLED: "true",
  FACE_LIVENESS_REQUIRED: "true",
  FACE_LIVENESS_COSTS_ACCEPTED: "true",
  FACE_LIVENESS_REGION: "us-east-1",
  FACE_LIVENESS_STREAM_ROLE_ARN:
    "arn:aws:iam::123456789012:role/coago-face-stream",
  FACE_LIVENESS_ACCESS_KEY_ID: "fixture-only",
  FACE_LIVENESS_SECRET_ACCESS_KEY: "fixture-only",
  PRIVATE_DOCUMENTS: {
    async put(k: string, v: string) {
      files.set(k, v);
    },
    async get(k: string) {
      const v = files.get(k);
      return v
        ? {
            async text() {
              return v;
            },
          }
        : null;
    },
    async delete(k: string) {
      files.delete(k);
    },
  },
};
let outcome: Awaited<ReturnType<FaceProvider["result"]>> = {
  status: "SUCCEEDED",
  confidence: 97,
  reference: image,
};
let onResult: (() => Promise<void>) | undefined;
const provider: FaceProvider = {
  async create() {
    creates++;
    return crypto.randomUUID();
  },
  async credentials() {
    return {
      accessKeyId: "temporary-fixture",
      secretAccessKey: "temporary-fixture-secret",
      sessionToken: "temporary-fixture-token",
      expiration: new Date(Date.now() + 900000).toISOString(),
    };
  },
  async result() {
    results++;
    await onResult?.();
    return outcome;
  },
};
const app = createApp(undefined, {}, {}, {}, {}, {}, () => provider);
const call = (
  path: string,
  body?: unknown,
  who = token,
  override: Partial<typeof env> = {},
) =>
  app.request(
    `https://coago.space${path}`,
    {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: `__Host-coago_session=${who}`,
        Origin: "https://coago.space",
        "X-CSRF-Token": csrf,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    },
    { ...env, ...override },
  );
const put = (
  path: string,
  body: unknown,
  who = token,
  override: Partial<typeof env> = {},
) =>
  app.request(
    `https://coago.space${path}`,
    {
      method: "PUT",
      headers: {
        Cookie: `__Host-coago_session=${who}`,
        Origin: "https://coago.space",
        "X-CSRF-Token": csrf,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
    { ...env, ...override },
  );
async function start(requestId = crypto.randomUUID()) {
  const version =
    (
      await db.query("SELECT version FROM member_profiles WHERE user_id=$1", [
        user,
      ])
    ).rows[0]?.version ?? 0;
  return call("/api/face/sessions", {
    requestId,
    profileVersion: version,
    consentVersion: "2026-12-11",
  });
}
async function age() {
  await db.query(
    "UPDATE face_liveness_checks SET created_at=now()-interval '2 days' WHERE user_id=$1",
    [user],
  );
}
try {
  await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  await db.connect();
  await migrate(drizzle(db), { migrationsFolder: "packages/db/migrations" });
  for (const [id, key, role] of [
    [user, token, "user"],
    [other, otherToken, "user"],
    [manager, managerToken, "admin"],
  ]) {
    await db.query(
      "INSERT INTO users(id,display_name,role) VALUES($1,'Synthetic member',$2)",
      [id, role],
    );
    await db.query(
      "INSERT INTO external_identities(provider,subject,user_id) VALUES('line',$1,$2)",
      ["U" + id.replaceAll("-", ""), id],
    );
    await db.query(
      "INSERT INTO auth_sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
      [await hash(key), id, csrf],
    );
  }
  assert.equal((await call("/api/face/status", undefined, "")).status, 401);
  const disabled = {
    FACE_LIVENESS_ENABLED: "false",
    FACE_LIVENESS_REQUIRED: "false",
  };
  assert.equal(
    (
      await call(
        "/api/face/sessions",
        {
          requestId: crypto.randomUUID(),
          profileVersion: 0,
          consentVersion: "2026-12-11",
        },
        token,
        disabled,
      )
    ).status,
    503,
  );
  assert.equal(creates, 0);
  assert.equal(
    (
      await call("/api/face/sessions", {
        requestId: crypto.randomUUID(),
        profileVersion: 0,
        consentVersion: "old",
      })
    ).status,
    400,
  );
  const badCsrf = await app.request(
    "https://coago.space/api/face/sessions",
    {
      method: "POST",
      headers: {
        Cookie: `__Host-coago_session=${token}`,
        Origin: "https://attacker.invalid",
        "Content-Type": "application/json",
      },
      body: "{}",
    },
    env,
  );
  assert.equal(badCsrf.status, 403);
  const requestId = crypto.randomUUID(),
    response = await start(requestId);
  assert.equal(response.status, 200);
  const session = (await response.json()) as { id: string; sessionId: string };
  assert.equal((await start(requestId)).status, 200);
  assert.equal(creates, 1);
  assert.equal(
    (
      await call("/api/face/complete", {
        id: session.id,
        confidence: 100,
        isLive: true,
      })
    ).status,
    400,
  );
  assert.equal(
    (await call("/api/face/complete", { id: session.id }, otherToken)).status,
    404,
  );
  assert.equal(results, 0);
  const completed = await Promise.all([
    call("/api/face/complete", { id: session.id }),
    call("/api/face/complete", { id: session.id }),
  ]);
  assert(completed.every((r) => [200, 409].includes(r.status)));
  assert.equal(results, 1);
  const pass = (
    await db.query("SELECT * FROM face_liveness_checks WHERE id=$1", [
      session.id,
    ])
  ).rows[0];
  assert.equal(pass.state, "passed");
  assert(files.size === 1);
  assert([...files.values()][0].startsWith("v1."));
  const replay = await call("/api/face/complete", { id: session.id });
  assert.equal(replay.status, 200);
  assert.equal(results, 1);
  assert.equal(files.size, 1);
  const photo = await call(`/api/membership/uploads/${pass.portrait_id}`);
  assert.equal(photo.status, 200);
  assert.deepEqual(new Uint8Array(await photo.arrayBuffer()), image);
  assert.equal(
    (
      await call(
        `/api/membership/uploads/${pass.portrait_id}`,
        undefined,
        otherToken,
      )
    ).status,
    404,
  );
  const direct = await app.request(
    "https://coago.space/api/membership/uploads/portrait",
    {
      method: "POST",
      headers: {
        Cookie: `__Host-coago_session=${token}`,
        Origin: env.APP_ORIGIN,
        "X-CSRF-Token": csrf,
        "X-Consent-Version": "2026-11-11",
        "Content-Type": "image/jpeg",
      },
      body: image,
    },
    env,
  );
  assert.equal(direct.status, 403);
  const document = await savePrivateImage(
    env,
    user,
    "document",
    image,
    "image/jpeg",
  );
  const profile = {
    fullName: "Synthetic member",
    phone: "0800000000",
    documentKind: "passport",
    documentNumber: "TEST1234",
    country: "TH",
    portraitId: pass.portrait_id,
    documentId: document.id,
    consentVersion: "2026-11-11",
    version: 0,
  };
  assert.equal((await put("/api/membership/profile", profile)).status, 200);
  assert.equal(
    (
      await db.query(
        "SELECT bound_version FROM face_liveness_checks WHERE id=$1",
        [session.id],
      )
    ).rows[0].bound_version,
    1,
  );
  const detail = await call(
    `/api/membership/review/profiles/${user}`,
    undefined,
    managerToken,
  );
  assert.equal(detail.status, 200);
  const data = (await detail.json()) as { livenessVerified: boolean };
  assert.equal(data.livenessVerified, true);
  assert(!JSON.stringify(data).includes("Confidence"));
  assert.equal(
    (
      await put(
        `/api/membership/review/profiles/${user}`,
        {
          decision: "approved",
          version: 1,
          reason: "Synthetic manual document review",
        },
        managerToken,
      )
    ).status,
    200,
  );
  assert.equal(
    (
      await put("/api/membership/profile", {
        ...profile,
        version: 2,
        fullName: "Changed synthetic member",
      })
    ).status,
    403,
  );
  // Reopening an authenticated session does not create a paid check or capture a face.
  const before = creates;
  const main = createApp();
  assert.equal(
    (
      await main.request(
        "https://coago.space/api/auth/me",
        { headers: { Cookie: `__Host-coago_session=${token}` } },
        env,
      )
    ).status,
    200,
  );
  assert.equal(creates, before);
  // A low score, missing reference, expiry and cancellation never produce an approved portrait.
  await age();
  outcome = { status: "SUCCEEDED", confidence: 94.9, reference: image };
  const low = (await (await start()).json()) as { id: string };
  const count = files.size;
  assert.equal(
    (
      (await (await call("/api/face/complete", { id: low.id })).json()) as {
        status: string;
      }
    ).status,
    "failed",
  );
  assert.equal(files.size, count);
  outcome = { status: "SUCCEEDED", confidence: 100, reference: null };
  const missing = (await (await start()).json()) as { id: string };
  assert.equal(
    (
      (await (await call("/api/face/complete", { id: missing.id })).json()) as {
        status: string;
      }
    ).status,
    "failed",
  );
  assert.equal(files.size, count);
  const expired = (await (await start()).json()) as { id: string };
  await db.query(
    "UPDATE face_liveness_checks SET expires_at=now()-interval '1 second' WHERE id=$1",
    [expired.id],
  );
  const checked = results;
  assert.equal(
    (await call("/api/face/complete", { id: expired.id })).status,
    409,
  );
  assert.equal(results, checked);
  assert.equal((await start()).status, 429);
  await age();
  outcome = { status: "SUCCEEDED", confidence: 99, reference: image };
  const cancelled = (await (await start()).json()) as { id: string };
  let unblock!: () => void, started!: () => void;
  const waiting = new Promise<void>((r) => {
    started = r;
  });
  onResult = async () => {
    started();
    await new Promise<void>((r) => {
      unblock = r;
    });
  };
  const inFlight = call("/api/face/complete", { id: cancelled.id });
  await waiting;
  await call("/api/face/cancel", { id: cancelled.id });
  unblock();
  assert.equal(
    ((await (await inFlight).json()) as { status: string }).status,
    "failed",
  );
  onResult = undefined;
  assert.equal(files.size, count);
  const fresh = (await (await start()).json()) as { id: string };
  await call("/api/face/complete", { id: fresh.id });
  const freshRow = (
    await db.query("SELECT portrait_id FROM face_liveness_checks WHERE id=$1", [
      fresh.id,
    ])
  ).rows[0];
  await db.query(
    "UPDATE face_liveness_checks SET verified_at=now()-interval '16 minutes' WHERE id=$1",
    [fresh.id],
  );
  assert.equal(
    (
      await put("/api/membership/profile", {
        ...profile,
        portraitId: freshRow.portrait_id,
        version: 2,
      })
    ).status,
    403,
  );
  await age();
  await db.query(
    "INSERT INTO face_liveness_checks(id,user_id,request_id,profile_version,consent_version,expires_at) SELECT gen_random_uuid(),$1,gen_random_uuid(),0,'2026-12-11',now()+interval '1 minute' FROM generate_series(1,20)",
    [other],
  );
  assert.equal((await start()).status, 429);
  const preview = await main.request(
    "https://preview.workers.dev/api/face/status",
    {},
    { ...env, ENVIRONMENT: "production" },
  );
  assert.equal(preview.status, 401);
  console.log(
    "PASS face DB/API: default-off, owner/session/CSRF/consent, provider-only results/reference, concurrency/idempotency, encrypted portrait, profile-version binding/replay/expiry, manual approval, no check on normal login, cancellation race cleanup and per-member/global budget; mocked provider only, no real faces/AWS calls",
  );
} finally {
  globalThis.fetch = originalFetch;
  await db.end().catch(() => {});
  if (created) await admin.query(`DROP DATABASE "${name}" WITH(FORCE)`);
  await admin.end();
}
