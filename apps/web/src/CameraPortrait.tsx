import { useEffect, useRef, useState } from "react";
/** Camera UX only. A browser stream is not a trusted liveness attestation. */
export default function CameraPortrait({
  disabled,
  onCapture,
}: {
  disabled: boolean;
  onCapture: (file: File) => Promise<boolean>;
}) {
  const video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    sequence = useRef(0),
    alive = useRef(true);
  const [stage, setStage] = useState<"idle" | "opening" | "live" | "preview">(
      "idle",
    ),
    [preview, setPreview] = useState<Blob | null>(null),
    [url, setUrl] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  function stop() {
    ++sequence.current;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }
  useEffect(() => {
    alive.current = true;
    const hide = () => {
      if (document.hidden) {
        stop();
        setStage((s) => (s === "preview" ? s : "idle"));
      }
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      alive.current = false;
      stop();
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  useEffect(() => {
    if (disabled) {
      stop();
      setStage("idle");
      setPreview(null);
    }
  }, [disabled]);
  useEffect(() => {
    if (!preview) {
      setUrl("");
      return;
    }
    const object = URL.createObjectURL(preview);
    setUrl(object);
    return () => URL.revokeObjectURL(object);
  }, [preview]);
  useEffect(() => {
    if (stage !== "live") return;
    const timer = setTimeout(() => {
      stop();
      setStage("idle");
      setMessage("ปิดกล้องหลังไม่ได้ใช้งาน กรุณาเปิดใหม่เมื่อต้องการถ่าย");
    }, 90000);
    return () => clearTimeout(timer);
  }, [stage]);
  async function start() {
    if (disabled || busy) return;
    stop();
    setPreview(null);
    setMessage("");
    setStage("opening");
    const current = sequence.current;
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        throw Error("unsupported");
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "user" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (!alive.current || current !== sequence.current) {
        media.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = media;
      video.current!.srcObject = media;
      await video.current!.play();
      if (alive.current && current === sequence.current) setStage("live");
    } catch (e) {
      if (alive.current && current === sequence.current) {
        stop();
        setStage("idle");
        setMessage(
          (e as Error).name === "NotAllowedError"
            ? "กรุณาอนุญาตกล้องในตั้งค่าเว็บไซต์ แล้วกดเปิดกล้องอีกครั้ง"
            : (e as Error).name === "NotFoundError"
              ? "ไม่พบกล้อง กรุณาเปิดหน้านี้บนอุปกรณ์ที่มีกล้อง"
              : "เปิดกล้องไม่ได้ กรุณาใช้ HTTPS ตรวจว่ากล้องไม่ได้ถูกแอปอื่นใช้งาน แล้วลองใหม่",
        );
      }
    }
  }
  async function capture() {
    const element = video.current;
    if (!element || stage !== "live" || busy) return;
    const captureSequence = sequence.current;
    setBusy(true);
    setMessage("");
    try {
      if (
        element.readyState < 2 ||
        element.videoWidth < 320 ||
        element.videoHeight < 240
      )
        throw Error();
      const scale = Math.min(
          1,
          1280 / Math.max(element.videoWidth, element.videoHeight),
        ),
        canvas = document.createElement("canvas");
      canvas.width = Math.round(element.videoWidth * scale);
      canvas.height = Math.round(element.videoHeight * scale);
      const context = canvas.getContext("2d");
      if (!context) throw Error();
      context.drawImage(element, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(Error())),
          "image/jpeg",
          0.85,
        ),
      );
      if (blob.size > 524288) throw Error();
      if (!alive.current || captureSequence !== sequence.current) return;
      stop();
      setPreview(blob);
      setStage("preview");
    } catch {
      if (alive.current)
        setMessage("ยังถ่ายภาพไม่ได้ รอให้ภาพชัดหรือปรับแสง แล้วลองอีกครั้ง");
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  async function usePhoto() {
    if (!preview || disabled || busy) return;
    setBusy(true);
    try {
      if (
        await onCapture(
          new File([preview], "camera-portrait.jpg", { type: "image/jpeg" }),
        )
      ) {
        if (alive.current) {
          setPreview(null);
          setStage("idle");
          setMessage("ส่งภาพที่ถ่ายแล้ว กรุณากดส่งข้อมูลสมาชิกเพื่อตรวจสอบ");
        }
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <section
      className="camera-portrait"
      aria-labelledby="camera-portrait-title"
    >
      <h3 id="camera-portrait-title">ถ่ายภาพใบหน้าขณะสมัครด้วยกล้อง</h3>
      <p>
        ใช้กล้องหน้าถ่ายใบหน้าตรงในที่สว่าง ไม่ใส่หน้ากากหรือแว่นดำ
        ไม่มีการเลือกภาพจากอัลบั้ม ไม่บันทึกเสียง และยังไม่ส่งภาพจนกดใช้ภาพนี้
      </p>
      <video
        ref={video}
        hidden={stage !== "live" && stage !== "opening"}
        autoPlay
        muted
        playsInline
        aria-label="ภาพจากกล้องสำหรับถ่ายใบหน้า"
      />
      {stage === "preview" && url && (
        <img
          className="camera-preview"
          src={url}
          alt="ตรวจภาพใบหน้าที่เพิ่งถ่ายก่อนส่ง"
        />
      )}
      <div className="decision-actions">
        {(stage === "idle" || stage === "preview") && (
          <button
            type="button"
            className="secondary"
            disabled={disabled || busy}
            onClick={() => void start()}
          >
            {stage === "preview" ? "ถ่ายใบหน้าใหม่" : "เปิดกล้องถ่ายใบหน้า"}
          </button>
        )}
        {stage === "live" && (
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => void capture()}
          >
            ถ่ายภาพใบหน้า
          </button>
        )}
        {stage === "opening" && <p role="status">กำลังเปิดกล้อง…</p>}
        {stage === "preview" && (
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => void usePhoto()}
          >
            ใช้ภาพใบหน้านี้
          </button>
        )}
        {(stage === "live" || stage === "opening" || stage === "preview") && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              stop();
              setStage("idle");
              setPreview(null);
            }}
          >
            ยกเลิกการถ่ายใบหน้า
          </button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
