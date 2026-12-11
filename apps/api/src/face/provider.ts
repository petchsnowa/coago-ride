import { FetchHttpHandler } from "@smithy/fetch-http-handler";
import {
  RekognitionClient,
  CreateFaceLivenessSessionCommand,
  GetFaceLivenessSessionResultsCommand,
} from "@aws-sdk/client-rekognition";
import { STSClient, AssumeRoleCommand } from "@aws-sdk/client-sts";
import type { Bindings } from "../bindings";
export const faceThreshold = 95;
export const faceProofRequired = (env: Bindings) =>
  env.FACE_LIVENESS_ENABLED === "true" || env.FACE_LIVENESS_REQUIRED === "true";
export function faceConfiguration(env: Bindings) {
  if (
    env.FACE_LIVENESS_ENABLED !== "true" ||
    env.FACE_LIVENESS_COSTS_ACCEPTED !== "true"
  )
    return null;
  const region = env.FACE_LIVENESS_REGION,
    role = env.FACE_LIVENESS_STREAM_ROLE_ARN,
    key = env.FACE_LIVENESS_ACCESS_KEY_ID,
    secret = env.FACE_LIVENESS_SECRET_ACCESS_KEY;
  if (
    !region ||
    !/^([a-z]{2})-[a-z]+-\d$/.test(region) ||
    !role ||
    !/^arn:aws:iam::\d{12}:role\/[A-Za-z0-9_+=,.@/-]+$/.test(role) ||
    !key ||
    !secret
  )
    return null;
  return {
    region,
    role,
    credentials: { accessKeyId: key, secretAccessKey: secret },
  };
}
export type FaceProvider = {
  create(token: string): Promise<string>;
  credentials(id: string): Promise<{
    accessKeyId: string;
    secretAccessKey: string;
    sessionToken: string;
    expiration: string;
  }>;
  result(id: string): Promise<{
    status: string;
    confidence: number;
    reference: Uint8Array | null;
  }>;
};
export function awsFaceProvider(env: Bindings): FaceProvider {
  const config = faceConfiguration(env);
  if (!config) throw Error("FACE_NOT_CONFIGURED");
  const rekognition = new RekognitionClient({
      ...config,
      maxAttempts: 1,
      requestHandler: new FetchHttpHandler({ requestTimeout: 8000 }),
    }),
    sts = new STSClient({
      ...config,
      maxAttempts: 1,
      requestHandler: new FetchHttpHandler({ requestTimeout: 8000 }),
    });
  return {
    async create(token) {
      const r = await rekognition.send(
        new CreateFaceLivenessSessionCommand({
          ClientRequestToken: token,
          Settings: { AuditImagesLimit: 0 },
        }),
        { abortSignal: AbortSignal.timeout(8000) },
      );
      if (!r.SessionId) throw Error("FACE_PROVIDER_INVALID");
      return r.SessionId;
    },
    async credentials(id) {
      const r = await sts.send(
          new AssumeRoleCommand({
            RoleArn: config.role,
            RoleSessionName: `coago-face-${id}`,
            DurationSeconds: 900,
            Policy: JSON.stringify({
              Version: "2012-10-17",
              Statement: [
                {
                  Effect: "Allow",
                  Action: "rekognition:StartFaceLivenessSession",
                  Resource: "*",
                  Condition: {
                    StringEquals: { "aws:RequestedRegion": config.region },
                  },
                },
              ],
            }),
          }),
          { abortSignal: AbortSignal.timeout(8000) },
        ),
        c = r.Credentials;
      if (
        !c?.AccessKeyId ||
        !c.SecretAccessKey ||
        !c.SessionToken ||
        !c.Expiration
      )
        throw Error("FACE_PROVIDER_INVALID");
      return {
        accessKeyId: c.AccessKeyId,
        secretAccessKey: c.SecretAccessKey,
        sessionToken: c.SessionToken,
        expiration: c.Expiration.toISOString(),
      };
    },
    async result(id) {
      const r = await rekognition.send(
        new GetFaceLivenessSessionResultsCommand({ SessionId: id }),
        { abortSignal: AbortSignal.timeout(8000) },
      );
      if (r.SessionId !== id) throw Error("FACE_PROVIDER_MISMATCH");
      return {
        status: r.Status ?? "FAILED",
        confidence: r.Confidence ?? 0,
        reference: r.ReferenceImage?.Bytes ?? null,
      };
    },
  };
}
