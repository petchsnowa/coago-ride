import { test, expect, type Page } from "@playwright/test";
const account = {
  user: {
    id: "11111111-1111-4111-8111-111111111111",
    displayName: "Synthetic camera member",
  },
  csrfToken: "a".repeat(64),
  loginAvailable: true,
};
test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  },
});
async function prepare(page: Page, required = false) {
  let uploads = 0;
  await page.route("**/api/**", async (r) => {
    const p = new URL(r.request().url()).pathname;
    if (
      p === "/api/membership/uploads/portrait" &&
      r.request().method() === "POST"
    ) {
      uploads++;
      expect(r.request().headers()["content-type"]).toBe("image/jpeg");
      expect(r.request().headers()["x-csrf-token"]).toBe(account.csrfToken);
      const bytes = r.request().postDataBuffer()!;
      expect([...bytes.subarray(0, 2)]).toEqual([255, 216]);
      return r.fulfill({
        status: 201,
        json: { id: "22222222-2222-4222-8222-222222222222" },
      });
    }
    await r.fulfill({
      json:
        p === "/api/auth/me"
          ? account
          : p === "/api/face/status"
            ? {
                available: false,
                required,
                consentVersion: "2026-12-11",
                verifiedPortraitId: null,
              }
            : p === "/api/membership/status"
              ? { storageReady: true, profile: null }
              : p === "/api/membership/vehicles"
                ? { vehicles: [] }
                : p === "/api/notifications"
                  ? {
                      enabled: false,
                      available: false,
                      consentVersion: "2026-11-12",
                    }
                  : null,
    });
  });
  return () => uploads;
}
async function track(page: Page) {
  await page.addInitScript(() => {
    const state = window as unknown as { testTracks: MediaStreamTrack[] };
    state.testTracks = [];
    const get = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (constraints?.audio !== false) throw Error("No audio allowed");
      const stream = await get(constraints);
      state.testTracks.push(...stream.getTracks());
      return stream;
    };
  });
}
async function consent(page: Page) {
  await page
    .getByRole("checkbox", { name: /ยินยอมใช้ข้อมูลและรูปเพื่อตรวจตัวตนและรถ/ })
    .check();
}
async function capture(page: Page) {
  await expect(
    page.getByRole("button", { name: "ถ่ายภาพใบหน้า", exact: true }),
  ).toBeVisible();
  await page.waitForFunction(() => {
    const v = document.querySelector("video");
    return v && v.readyState >= 2 && v.videoWidth >= 320;
  });
  await page
    .getByRole("button", { name: "ถ่ายภาพใบหน้า", exact: true })
    .click();
  await expect(
    page.getByAltText("ตรวจภาพใบหน้าที่เพิ่งถ่ายก่อนส่ง"),
  ).toBeVisible();
}
test("camera-only enrolment requires consent, preview and explicit confirmation; retake never uploads", async ({
  page,
}) => {
  const count = await prepare(page);
  await track(page);
  await page.goto("/account");
  const face = page.getByRole("region", { name: "ยืนยันใบหน้าสมาชิก" });
  await expect(face.locator("input[type=file]")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "เปิดกล้องถ่ายใบหน้า" }),
  ).toBeDisabled();
  await consent(page);
  await page.getByRole("button", { name: "เปิดกล้องถ่ายใบหน้า" }).click();
  await capture(page);
  expect(count()).toBe(0);
  expect(
    await page.evaluate(() =>
      (
        window as unknown as { testTracks: MediaStreamTrack[] }
      ).testTracks.every((t) => t.readyState === "ended"),
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "ถ่ายใบหน้าใหม่" }).click();
  await capture(page);
  expect(count()).toBe(0);
  await page.getByRole("button", { name: "ใช้ภาพใบหน้านี้" }).click();
  await expect(
    page.getByText("ส่งภาพที่ถ่ายแล้ว กรุณากดส่งข้อมูลสมาชิกเพื่อตรวจสอบ"),
  ).toBeVisible();
  expect(count()).toBe(1);
  await expect(
    page.getByText("ภาพใบหน้านี้ยังไม่มีผล Liveness อัตโนมัติ"),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
test("camera denial explains permission retry without an album fallback", async ({
  page,
}) => {
  const count = await prepare(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("denied", "NotAllowedError");
    };
  });
  await page.goto("/account");
  await consent(page);
  await page.getByRole("button", { name: "เปิดกล้องถ่ายใบหน้า" }).click();
  await expect(
    page.getByText("กรุณาอนุญาตกล้องในตั้งค่าเว็บไซต์ แล้วกดเปิดกล้องอีกครั้ง"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "เปิดกล้องถ่ายใบหน้า" }),
  ).toBeEnabled();
  expect(count()).toBe(0);
  await expect(
    page
      .getByRole("region", { name: "ยืนยันใบหน้าสมาชิก" })
      .locator("input[type=file]"),
  ).toHaveCount(0);
});
test("cancel and consent withdrawal stop the camera without uploading", async ({
  page,
}) => {
  const count = await prepare(page);
  await track(page);
  await page.goto("/account");
  await consent(page);
  await page.getByRole("button", { name: "เปิดกล้องถ่ายใบหน้า" }).click();
  await expect(
    page.getByRole("button", { name: "ถ่ายภาพใบหน้า", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "ยกเลิกการถ่ายใบหน้า" }).click();
  expect(
    await page.evaluate(() =>
      (
        window as unknown as { testTracks: MediaStreamTrack[] }
      ).testTracks.every((t) => t.readyState === "ended"),
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "เปิดกล้องถ่ายใบหน้า" }).click();
  await expect(
    page.getByRole("button", { name: "ถ่ายภาพใบหน้า", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("checkbox", { name: /ยินยอมใช้ข้อมูลและรูปเพื่อตรวจตัวตนและรถ/ })
    .uncheck();
  await expect(
    page.getByRole("button", { name: "เปิดกล้องถ่ายใบหน้า" }),
  ).toBeDisabled();
  expect(
    await page.evaluate(() =>
      (
        window as unknown as { testTracks: MediaStreamTrack[] }
      ).testTracks.every((t) => t.readyState === "ended"),
    ),
  ).toBe(true);
  expect(count()).toBe(0);
});
test("required liveness never falls back to camera-only or file uploads when unconfigured", async ({
  page,
}) => {
  await prepare(page, true);
  await page.goto("/account");
  await expect(
    page.getByText(
      "ระบบบังคับ Liveness แต่บริการยังไม่พร้อม จึงยังส่งยืนยันใบหน้าไม่ได้ กรุณาติดต่อผู้ดูแล",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "เปิดกล้องถ่ายใบหน้า" }),
  ).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "ยืนยันใบหน้าสมาชิก" })
      .locator("input[type=file]"),
  ).toHaveCount(0);
});
