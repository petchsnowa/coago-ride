import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  faceConsentVersion,
  faceStatusSchema,
  faceSessionSchema,
  faceResultSchema,
} from "@coago/contracts";
import CameraPortrait from "./CameraPortrait";
const AwsFaceCheck = lazy(() => import("./AwsFaceCheck"));
export default function FaceEnrollment({
  csrf,
  version,
  disabled,
  portraitId,
  onCapture,
  onVerified,
}: {
  csrf: string;
  version: number;
  disabled: boolean;
  portraitId: string;
  onCapture: (file: File) => Promise<boolean>;
  onVerified: (id: string) => void;
}) {
  const [status, setStatus] = useState<ReturnType<
      typeof faceStatusSchema.parse
    > | null>(null),
    [session, setSession] = useState<ReturnType<
      typeof faceSessionSchema.parse
    > | null>(null),
    [consent, setConsent] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [reload, setReload] = useState(0),
    [verified, setVerified] = useState<string | null>(null);
  const generation = useRef(0),
    activeSession = useRef<string | null>(null);
  const alive = useRef(true),
    key = useRef(crypto.randomUUID()),
    controls = useRef(new Set<AbortController>());
  async function api(path: string, body?: unknown) {
    const control = new AbortController();
    controls.current.add(control);
    try {
      const r = await fetch(`/api/face${path}`, {
          method: body ? "POST" : "GET",
          headers: body
            ? { "Content-Type": "application/json", "X-CSRF-Token": csrf }
            : {},
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.any([control.signal, AbortSignal.timeout(25000)]),
        }),
        d = await r.json();
      if (!r.ok)
        throw Error(
          d.error === "face_limit"
            ? "ครบจำนวนการตรวจที่อนุญาตแล้ว กรุณาลองใหม่ภายหลัง"
            : d.error === "conflict"
              ? "ข้อมูลเปลี่ยน กรุณาโหลดหน้าใหม่"
              : "บริการตรวจใบหน้ายังไม่พร้อม กรุณาลองใหม่ภายหลัง",
        );
      return d;
    } finally {
      controls.current.delete(control);
    }
  }
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ++generation.current;
      activeSession.current = null;
      for (const c of controls.current) c.abort();
    };
  }, []);
  useEffect(() => {
    let current = true;
    setStatus(null);
    void api("/status")
      .then((d) => {
        if (current) {
          const value = faceStatusSchema.parse(d);
          setStatus(value);
          setVerified(value.verifiedPortraitId);
        }
      })
      .catch(() => {
        if (current)
          setMessage("ยังตรวจสถานะการถ่ายใบหน้าไม่ได้ กรุณากดลองโหลดใหม่");
      });
    return () => {
      current = false;
    };
  }, [reload]);
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(
      () => {
        activeSession.current = null;
        ++generation.current;
        void api("/cancel", { id: session.id }).catch(() => {});
        setSession(null);
        setMessage("หมดเวลาตรวจ กรุณาเริ่มใหม่");
        key.current = crypto.randomUUID();
      },
      Math.max(0, Date.parse(session.expiresAt) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [session]);
  useEffect(() => {
    ++generation.current;
    if (disabled || !consent) {
      const id = activeSession.current;
      activeSession.current = null;
      if (id) void api("/cancel", { id }).catch(() => {});
      setSession(null);
    }
  }, [disabled, consent]);
  async function start() {
    if (busy || disabled || !consent || !status?.available) return;
    const current = generation.current;
    setBusy(true);
    setMessage("");
    try {
      const data = faceSessionSchema.parse(
        await api("/sessions", {
          requestId: key.current,
          profileVersion: version,
          consentVersion: faceConsentVersion,
        }),
      );
      if (alive.current && current === generation.current) {
        activeSession.current = data.id;
        setSession(data);
      } else {
        void api("/cancel", { id: data.id }).catch(() => {});
      }
    } catch (e) {
      if (alive.current) setMessage((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function complete() {
    if (!session || busy) return;
    setBusy(true);
    try {
      const result = faceResultSchema.parse(
        await api("/complete", { id: session.id }),
      );
      if (!alive.current || activeSession.current !== session.id) return;
      if (result.status === "passed" && result.portraitId) {
        activeSession.current = null;
        key.current = crypto.randomUUID();
        onVerified(result.portraitId);
        setVerified(result.portraitId);
        setSession(null);
        setMessage(
          "ผ่านการตรวจบุคคลมีชีวิตแล้ว กรุณาส่งข้อมูลสมาชิกเพื่อให้ผู้ดูแลเทียบเอกสาร",
        );
      } else if (result.status === "pending")
        setMessage("ยังรอผลการตรวจ กดตรวจผลอีกครั้งได้");
      else {
        activeSession.current = null;
        setSession(null);
        key.current = crypto.randomUUID();
        setMessage(
          "ยังไม่ผ่านการตรวจ กรุณาตรวจแสงและเริ่มใหม่ หรือติดต่อผู้ดูแล",
        );
      }
    } catch (e) {
      if (alive.current) setMessage((e as Error).message);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  function cancel() {
    ++generation.current;
    activeSession.current = null;
    if (session)
      void api("/cancel", { id: session.id }).catch(() => {
        if (alive.current)
          setMessage(
            "ปิดกล้องแล้ว แต่ยังแจ้งยกเลิกกับเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่ภายหลัง",
          );
      });
    setSession(null);
    key.current = crypto.randomUUID();
    setMessage("ยกเลิกการตรวจแล้ว ยังไม่ถือว่าผ่าน Liveness");
  }
  return (
    <section className="face-liveness" aria-label="ยืนยันใบหน้าสมาชิก">
      <h3>ยืนยันใบหน้าสำหรับผู้แชร์รถและผู้โดยสาร</h3>
      {message && <p role="status">{message}</p>}
      {!status ? (
        <>
          <p>กำลังตรวจความพร้อมการยืนยันใบหน้า…</p>
          <button
            type="button"
            className="secondary"
            onClick={() => setReload((v) => v + 1)}
          >
            ลองโหลดสถานะใบหน้าใหม่
          </button>
        </>
      ) : status.available ? (
        <>
          <p>
            ถ่ายวิดีโอจากกล้องและทำตามคำแนะนำ ระบบรับผลจากผู้ให้บริการโดยตรง
            ไม่รับภาพจากอัลบั้ม การผ่าน Liveness
            ยังต้องรอผู้ดูแลตรวจเอกสารก่อนใช้งาน
          </p>
          <label className="consent-field">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            ยินยอมส่งวิดีโอใบหน้าให้ Amazon Rekognition ประมวลผล Liveness
            และเก็บภาพอ้างอิงแบบส่วนตัวเพื่อให้ผู้ดูแลตรวจเอกสาร
          </label>
          {session ? (
            <>
              <Suspense fallback={<p>กำลังโหลดกล้องตรวจบุคคลมีชีวิต…</p>}>
                <AwsFaceCheck
                  session={session}
                  onComplete={complete}
                  onCancel={cancel}
                  onError={() => {
                    cancel();
                    setMessage(
                      "กล้องหรือบริการตรวจขัดข้อง กรุณาลองใหม่ ไม่มีการอนุมัติอัตโนมัติ",
                    );
                  }}
                />
              </Suspense>
              <div className="decision-actions">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void complete()}
                >
                  ตรวจผล Liveness อีกครั้ง
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={cancel}
                >
                  ยกเลิก Liveness
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              disabled={disabled || busy || !consent}
              onClick={() => void start()}
            >
              ถ่ายกล้องและตรวจบุคคลมีชีวิต
            </button>
          )}
        </>
      ) : (
        <>
          <p role="status">
            {status.required
              ? "ระบบบังคับ Liveness แต่บริการยังไม่พร้อม จึงยังส่งยืนยันใบหน้าไม่ได้ กรุณาติดต่อผู้ดูแล"
              : "ยังไม่เปิด Liveness อัตโนมัติ ภาพจากกล้องจะรอผู้ดูแลตรวจ และไม่ถือว่าผ่าน Liveness"}
          </p>
          {!status.required && (
            <CameraPortrait disabled={disabled} onCapture={onCapture} />
          )}
        </>
      )}
      {portraitId && (
        <>
          <img
            className="private-preview"
            src={`/api/membership/uploads/${portraitId}`}
            alt="ภาพใบหน้าที่ส่งไว้เพื่อตรวจสอบ"
          />
          <p>
            {verified === portraitId
              ? "ภาพอ้างอิงจากการตรวจ Liveness ผ่านแล้ว"
              : "ภาพใบหน้านี้ยังไม่มีผล Liveness อัตโนมัติ"}
          </p>
        </>
      )}
    </section>
  );
}
