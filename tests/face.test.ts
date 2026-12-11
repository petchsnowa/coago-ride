import { describe, it, expect, vi, afterEach } from "vitest";
import {
  faceStartSchema,
  faceCompleteSchema,
  faceResultSchema,
} from "@coago/contracts";
import {
  faceConfiguration,
  faceThreshold,
  faceProofRequired,
  awsFaceProvider,
} from "../apps/api/src/face/provider";
const config = {
  FACE_LIVENESS_ENABLED: "true",
  FACE_LIVENESS_COSTS_ACCEPTED: "true",
  FACE_LIVENESS_REGION: "us-east-1",
  FACE_LIVENESS_STREAM_ROLE_ARN:
    "arn:aws:iam::123456789012:role/coago-face-stream",
  FACE_LIVENESS_ACCESS_KEY_ID: "fixture-only",
  FACE_LIVENESS_SECRET_ACCESS_KEY: "fixture-only",
};
afterEach(() => vi.unstubAllGlobals());
describe("face policy and real AWS SDK with mocked HTTP only", () => {
  it("does not configure or call paid services by default", () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    expect(faceConfiguration({})).toBeNull();
    expect(
      faceProofRequired({
        FACE_LIVENESS_ENABLED: "true",
        FACE_LIVENESS_REQUIRED: "false",
      }),
    ).toBe(true);
    expect(
      faceConfiguration({ ...config, FACE_LIVENESS_COSTS_ACCEPTED: "false" }),
    ).toBeNull();
    expect(() => awsFaceProvider({})).toThrow("FACE_NOT_CONFIGURED");
    expect(
      faceConfiguration({
        ...config,
        FACE_LIVENESS_REGION: "https://attacker.invalid",
      }),
    ).toBeNull();
    expect(
      faceConfiguration({
        ...config,
        FACE_LIVENESS_STREAM_ROLE_ARN: "arn:aws:iam::*:role/admin",
      }),
    ).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });
  it("accepts only consented start/version and opaque completion id, never client confidence", () => {
    const start = {
      requestId: crypto.randomUUID(),
      profileVersion: 0,
      consentVersion: "2026-12-11",
    };
    expect(faceStartSchema.safeParse(start).success).toBe(true);
    expect(
      faceStartSchema.safeParse({ ...start, consentVersion: "old" }).success,
    ).toBe(false);
    expect(
      faceCompleteSchema.safeParse({
        id: crypto.randomUUID(),
        confidence: 100,
        isLive: true,
      }).success,
    ).toBe(false);
    expect(
      faceResultSchema.safeParse({
        id: crypto.randomUUID(),
        status: "passed",
        portraitId: crypto.randomUUID(),
      }).success,
    ).toBe(true);
    expect(faceThreshold).toBe(95);
  });
  it("creates without S3 persistence and scopes temporary browser credentials to streaming only", async () => {
    const id = crypto.randomUUID();
    let calls = 0;
    vi.stubGlobal("fetch", async (request: Request) => {
      calls++;
      if (calls === 1) {
        expect(JSON.parse(await request.text())).toEqual({
          ClientRequestToken: id,
          Settings: { AuditImagesLimit: 0 },
        });
        return Response.json({ SessionId: id });
      }
      const form = new URLSearchParams(await request.text());
      expect(form.get("Action")).toBe("AssumeRole");
      expect(form.get("DurationSeconds")).toBe("900");
      expect(JSON.parse(form.get("Policy")!).Statement[0].Action).toBe(
        "rekognition:StartFaceLivenessSession",
      );
      return new Response(
        '<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleResult><Credentials><AccessKeyId>temporary</AccessKeyId><SecretAccessKey>temporary-secret</SecretAccessKey><SessionToken>temporary-token</SessionToken><Expiration>2030-01-01T00:00:00Z</Expiration></Credentials></AssumeRoleResult></AssumeRoleResponse>',
        { headers: { "Content-Type": "text/xml" } },
      );
    });
    const provider = awsFaceProvider(config);
    expect(await provider.create(id)).toBe(id);
    expect((await provider.credentials(id)).accessKeyId).toBe("temporary");
    expect(calls).toBe(2);
  });
  it("rejects another session's result even when the provider response says success", async () => {
    const id = crypto.randomUUID();
    vi.stubGlobal("fetch", async () =>
      Response.json({
        SessionId: crypto.randomUUID(),
        Status: "SUCCEEDED",
        Confidence: 100,
        ReferenceImage: { Bytes: "AQ==" },
      }),
    );
    await expect(awsFaceProvider(config).result(id)).rejects.toThrow(
      "FACE_PROVIDER_MISMATCH",
    );
  });
});
