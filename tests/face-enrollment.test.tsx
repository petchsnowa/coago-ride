import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import FaceEnrollment from "../apps/web/src/FaceEnrollment";
vi.mock("../apps/web/src/AwsFaceCheck", () => ({
  default: ({
    onComplete,
    onCancel,
  }: {
    onComplete: () => Promise<void>;
    onCancel: () => void;
  }) => (
    <div>
      <button onClick={() => void onComplete()}>SDK finished</button>
      <button onClick={onCancel}>SDK cancel</button>
    </div>
  ),
}));
afterEach(() => vi.unstubAllGlobals());
const session = () => ({
  id: crypto.randomUUID(),
  sessionId: crypto.randomUUID(),
  region: "us-east-1",
  expiresAt: new Date(Date.now() + 150000).toISOString(),
  credentials: {
    accessKeyId: "temporary",
    secretAccessKey: "temporary",
    sessionToken: "temporary",
    expiration: new Date(Date.now() + 900000).toISOString(),
  },
});
const status = {
  available: true,
  required: true,
  consentVersion: "2026-12-11",
  verifiedPortraitId: null,
};
async function begin() {
  await screen.findByText(/ยินยอมส่งวิดีโอใบหน้า/);
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(
    screen.getByRole("button", { name: "ถ่ายกล้องและตรวจบุคคลมีชีวิต" }),
  );
}
it("does not open a late camera session after consent is withdrawn", async () => {
  let finish!: (r: Response) => void;
  const s = session(),
    verified = vi.fn(),
    requests: string[] = [];
  vi.stubGlobal("fetch", (url: string) => {
    requests.push(url);
    return url.endsWith("/status")
      ? Promise.resolve(Response.json(status))
      : url.endsWith("/sessions")
        ? new Promise<Response>((r) => {
            finish = r;
          })
        : Promise.resolve(Response.json({ cancelled: true }));
  });
  render(
    <FaceEnrollment
      csrf="fixture"
      version={0}
      disabled={false}
      portraitId=""
      onCapture={vi.fn()}
      onVerified={verified}
    />,
  );
  await begin();
  fireEvent.click(screen.getByRole("checkbox"));
  await act(async () => finish(Response.json(s)));
  await waitFor(() => expect(requests).toContain("/api/face/cancel"));
  expect(screen.queryByText("SDK finished")).toBeNull();
  expect(verified).not.toHaveBeenCalled();
});
it("ignores an in-flight success after the user cancels the check", async () => {
  let finish!: (r: Response) => void;
  const s = session(),
    verified = vi.fn();
  vi.stubGlobal("fetch", (url: string) =>
    url.endsWith("/status")
      ? Promise.resolve(Response.json(status))
      : url.endsWith("/sessions")
        ? Promise.resolve(Response.json(s))
        : url.endsWith("/complete")
          ? new Promise<Response>((r) => {
              finish = r;
            })
          : Promise.resolve(Response.json({ cancelled: true })),
  );
  render(
    <FaceEnrollment
      csrf="fixture"
      version={0}
      disabled={false}
      portraitId=""
      onCapture={vi.fn()}
      onVerified={verified}
    />,
  );
  await begin();
  fireEvent.click(await screen.findByText("SDK finished"));
  fireEvent.click(screen.getByText("SDK cancel"));
  await act(async () =>
    finish(
      Response.json({
        id: s.id,
        status: "passed",
        portraitId: crypto.randomUUID(),
      }),
    ),
  );
  expect(verified).not.toHaveBeenCalled();
  expect(screen.queryByText("SDK finished")).toBeNull();
});
it("client SDK completion alone never marks a face verified", async () => {
  const s = session(),
    verified = vi.fn();
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url.endsWith("/status")) return Promise.resolve(Response.json(status));
    if (url.endsWith("/sessions")) return Promise.resolve(Response.json(s));
    expect(JSON.parse(String(init.body))).toEqual({ id: s.id });
    return Promise.resolve(
      Response.json({ id: s.id, status: "failed", portraitId: null }),
    );
  });
  render(
    <FaceEnrollment
      csrf="fixture"
      version={0}
      disabled={false}
      portraitId=""
      onCapture={vi.fn()}
      onVerified={verified}
    />,
  );
  await begin();
  fireEvent.click(await screen.findByText("SDK finished"));
  await screen.findByText(/ยังไม่ผ่านการตรวจ กรุณาตรวจแสง/);
  expect(verified).not.toHaveBeenCalled();
});
