# ถ่ายใบหน้าตอนสมัครและตรวจบุคคลมีชีวิต

ทั้งผู้แชร์รถและผู้โดยสารใช้ `/account` ชุดเดียวกัน. ช่องรูปใบหน้าเปลี่ยนจาก file input เป็นกล้องผ่าน `getUserMedia` โดยขอหลังผู้ใช้ยินยอมและกดเปิดกล้องเท่านั้น ไม่มีทางเลือกอัลบั้มในฟอร์มใบหน้า. รูปเอกสาร/รถ/ทะเบียนยังเลือกไฟล์ได้ตามเดิม.

## โหมดที่แยกกันชัดเจน

- **ค่าเริ่มต้น camera-only + manual review**: ถ่ายภาพ ดูตัวอย่าง ถ่ายใหม่ หรือกดใช้ภาพก่อนอัปโหลด. ระบุชัดว่าไม่ได้ผ่าน Liveness อัตโนมัติ. ไม่ต้องมีบัญชี AWS/ไม่เกิดค่าตรวจ AWS. ห้ามตีความ browser camera เป็นหลักฐานฮาร์ดแวร์/ความมีชีวิต เพราะ client ปลอมหรือกล้องเสมือนได้. การซ่อน file picker ไม่ป้องกันผู้โจมตีเรียก upload API โดยตรง; โหมดนี้ไม่ได้อ้างว่าป้องกัน replay/deepfake.
- **Automatic Liveness (optional, off by default)**: AWS Amplify FaceLivenessDetectorCore เปิดกล้องวิดีโอ/คำสั่งเคลื่อนไหวและแสง → Amazon Rekognition → Worker รับผลจาก AWS โดยตรง. Browser ส่งเพียง opaque ID ไม่ส่งคะแนน/flagผ่านเอง. ภาพสมาชิกต้องเป็น ReferenceImage ที่ Worker ได้จาก provider ไม่ใช่ภาพอัปโหลดแยก. ยังต้องรอผู้ดูแลเทียบกับเอกสาร ไม่ auto-approve, ไม่ทำ face recognition/matching อัตโนมัติ.

**ยังไม่มีการสร้าง AWS resources ตั้งค่า credentials เปิดแพ็กเกจเสียเงิน หรือส่งใบหน้าจริงในงานนี้.** เจ้าของเคยแจ้งว่าไม่มีบัตรและกำลังเลือกใช้ Synology DS420+ เก็บไฟล์: งานนี้ไม่บังคับสมัคร AWS. เปิดกล้อง/manual review ได้เมื่อ private storage พร้อม แต่ automatic Liveness ยังไม่ active จนเจ้าของเลือกและตั้งบริการที่ยอมรับต้นทุน/การประมวลผลข้อมูลได้. หากไม่ใช้ AWS ต้องทำ provider/SDK adapter สำหรับบริการที่เลือกและทดสอบใหม่; NAS backup/เก็บรูปอย่างเดียวไม่ใช่ระบบ PAD/Liveness.

## ควรตรวจเมื่อไร

- ใช้ครั้งแรกตอนสมัคร/ยืนยันตัวตน และตรวจใหม่เมื่อส่งแก้ข้อมูลยืนยัน. รุ่นนี้เมื่อ `FACE_LIVENESS_REQUIRED=true` หรือ `FACE_LIVENESS_ENABLED=true` การส่งข้อมูลสมาชิกทุกครั้งต้องมีผลตรวจใหม่ผูกกับ profile version นั้น.
- **ไม่ตรวจทุกครั้งที่เปิดเว็บหรือ login**. การ login ใช้ session/auth เดิม ไม่มีการเปิดกล้องหรือสร้าง paid check แฝง.
- การเรียกตรวจเพิ่มเมื่อกู้บัญชี เปลี่ยนอุปกรณ์ หรือพบความผิดปกติเป็น policy ที่แนะนำในอนาคต; ยังไม่ได้สร้าง risk/device fingerprint engine ในรุ่นนี้.
- การตั้ง required ไม่ย้อนหลังเปลี่ยน approved members เดิมเป็น verified และไม่ได้ bulk revoke สมาชิกเก่า. การทบทวนสมาชิกเดิมก่อนเปิดจริงต้องวางแผนแยก.

## กล้องและความเป็นส่วนตัว

ขอเฉพาะ video ไม่ขอ microphone. จำกัดขนาดภาพและ re-encode JPEG; ถ่ายแล้วปิดกล้องก่อน preview. ยกเลิก ถอนยินยอม สลับออกจากหน้า/พักหน้าจอ และ unmount จะหยุด tracks. มี timeout กล้อง90วินาที. ไม่อัปโหลดเพียงเพราะเปิดกล้อง/กดถ่าย; camera-only ต้องกดใช้ภาพ. หากไม่อนุญาตกล้อง/อุปกรณ์ไม่รองรับ จะบอกวิธีแก้ ไม่มี album fallback.

Automatic mode ต้องมี consent เพิ่มว่า Amazon Rekognition ประมวลผลวิดีโอใบหน้าและคืนภาพอ้างอิงเพื่อผู้ดูแล. ไม่กำหนด S3 OutputConfig และ AuditImagesLimit=0; แอปไม่เก็บวิดีโอหรือ audit frames เอง เก็บเฉพาะ reference JPEG ที่ผ่านตรวจเข้ารหัส AES-GCM ผ่าน private storage เดิม. ไม่อ้างนโยบายลบ/retention ภายใน AWS แทนผู้ให้บริการ. ก่อนใช้กับบุคคลจริงต้องทบทวนนโยบายข้อมูลของ provider, notice/consent, IAM, ภูมิภาค, ระยะเก็บ/ลบภาพและการสำรองกุญแจ. ยังไม่มีระบบลบเอกสารตามเวลาอัตโนมัติ.

การผ่าน Liveness เป็นหลักฐานจากระบบตรวจภายใต้ threshold ที่ตั้ง ไม่ใช่การรับรองตัวบุคคลโดยรัฐ และไม่รับประกันป้องกันการปลอมได้ทุกชนิด. รองรับผู้ที่ทำ challenge ไม่ได้/ไวต่อแสงโดยติดต่อผู้ดูแลเพื่อจัดวิธีตรวจอื่น โดยไม่แปลงความล้มเหลวเป็นผ่านอัตโนมัติ.

## Backend policy

`/api/face/status`, `POST /sessions`, `/complete`, `/cancel` ใช้ member session เดิมพร้อม Origin/CSRF, JSON strict และ canonical guard. Session สร้างฝั่ง server ผูก owner/request UUID/profileVersion/consentVersion และหมดอายุใน150วินาที. ตรวจ current profile version ก่อนเริ่ม. TTL/provider failure/คะแนนต่ำกว่า95/ไม่มี reference/ผิดเจ้าของ/การส่ง client confidence ไม่สามารถสร้างผลผ่านได้. Threshold95เป็นค่าเริ่มต้นในการตัดสินใจ ไม่ใช่คำรับรองความแม่นยำ ต้องประเมินกับอุปกรณ์/กลุ่มผู้ใช้จริงก่อนเปิดให้บริการ.

Temporary STS credentials ใน browser อายุ15นาทีและมีเฉพาะ `rekognition:StartFaceLivenessSession` ใน region ที่กำหนด ไม่มี Create/Get/เข้าถึง storage หรือ credentials หลัก. ARN/IAM role ต้องไม่มีสิทธิ์อื่น. Backendใช้ AWS SDK fetch transport (Workers-compatible) โดยจำกัด timeout8วินาทีและไม่ retry แบบแฝง.

ผลตรวจสำเร็จเก็บใน `face_liveness_checks`; image เก็บใน private_uploads แบบ encrypted. เมื่อ required=true การส่ง profile ต้องใช้ proof ใหม่ไม่เกิน15นาทีของ portrait/owner/profileVersion ที่ตรงกัน และ consume ผูกกับ version ที่บันทึก. ผู้ดูแลอนุมัติได้เมื่อมี proof สำหรับ version นั้น. ผ่าน Liveness ไม่แทน manual document review. การยกเลิกระหว่างตรวจไม่ commit ภาพเป็น passed; รูปที่อัปโหลดชั่วคราวถูกล้างเมื่อยืนยันว่าไม่มี DB reference. หาก commit acknowledgement สูญหาย ไม่ลบภาพที่ DB อาจบันทึกสำเร็จแล้ว.

เพดานสร้าง session รวม20/วันและ200ใน30วันที่ผ่านมา ต่อคน3/วัน; reservationsรวมงานfailedเพื่อกันค่าใช้จ่ายจาก retry. จำกัด start/result endpoints20ครั้ง/10นาทีต่อสมาชิก. นี่เป็นเพดานแอป ไม่ใช่การรับประกันค่าใช้จ่ายเป็นศูนย์เมื่อเปิดprovider. ไม่มีเงินจริงหรือหน้าจริงใน tests.

## การตั้งค่าเมื่อเจ้าของเลือกเปิด AWS

ไม่จำเป็นต้องตั้งค่านี้เพื่อใช้ camera-only/manual review. สำหรับ automatic mode ให้เจ้าของสร้าง/ทบทวน AWS account/IAM และค่าใช้จ่ายเองก่อน:

GitHub Environment `production` Variables:

- `FACE_LIVENESS_ENABLED=true`
- `FACE_LIVENESS_REQUIRED=true` ใช้ระบุการบังคับ proof; เมื่อ `ENABLED=true` ระบบบังคับอยู่แล้ว แม้ตั้ง REQUIRED=false เพื่อไม่ให้มีช่องข้าม Liveness. ค่าเริ่มต้นทั้งสองfalseคือ camera-only/manual review.
- `FACE_LIVENESS_COSTS_ACCEPTED=true` หลังเจ้าของทบทวนค่าบริการ/เงื่อนไขแล้ว
- `FACE_LIVENESS_REGION` ต้องเป็น region ที่ AWS รองรับ Face Liveness และเหมือนกันทั้ง SDK/backend
- `FACE_LIVENESS_STREAM_ROLE_ARN` role สำหรับ browser streaming เท่านั้น

Secrets (ห้ามส่งในแชต/ใส่ VITE variables):

- `FACE_LIVENESS_ACCESS_KEY_ID`
- `FACE_LIVENESS_SECRET_ACCESS_KEY`

Backend principal ต้องมี `rekognition:CreateFaceLivenessSession`, `rekognition:GetFaceLivenessSessionResults` และ `sts:AssumeRole` เฉพาะ stream role ที่กำหนด. Stream role มีเฉพาะ `rekognition:StartFaceLivenessSession`; trust policy อนุญาตเฉพาะ backend principal. Runtime session policyจำกัด region และอายุ15นาที; APIนี้ใช้ Resource `*` จึงต้องระวังไม่เพิ่ม action อื่น. ห้ามใช้ broad admin role. Worker deploymentตรวจ config/cost acknowledgement ก่อน enabled/required และ mask secrets.

SDKมีคำเตือน peer dependency ของ `@xstate/react@3.2.2` ที่ยังประกาศ React≤18 แม้ Amplify package ระบุรองรับ React19; buildผ่านแต่ยังต้องทดสอบ SDKจริงกับอุปกรณ์เป้าหมายก่อนเปิด production. ยังไม่มีการตรวจ biometric accuracy/independent PAD certification ในงานนี้.

อ้างอิงทางการที่ใช้ประกอบ integration:

- [AWS Face Liveness API flow](https://docs.aws.amazon.com/rekognition/latest/dg/face-liveness-programming-api.html)
- [Amplify Liveness / credentialProvider](https://ui.docs.amplify.aws/react/connected-components/liveness)

## Migration และนำขึ้นระบบ

เพิ่ม migration0012 (`face_liveness_checks`) รวม **13 migrations /20 application tables**, ไม่แก้ migrations0000–0011. ก่อน deploy ต้อง snapshot/review restore แล้วใช้ Root Admin schema upgrade จากmainที่mergeงานนี้แล้ว ตรวจ13/20 จากนั้น maintenance_update ขณะ service/registrationsปิด. ค่าเริ่มต้นAWSทุกflagfalse. Private storage/MEMBER_DATA_KEY ยังจำเป็นและงานเชื่อม NAS เป็นอีกงานหนึ่ง.

Checks: lint, TypeScript, audit, unit/provider tests (real AWS SDK with mocked HTTP), local PostgreSQL/API face tests (mocked provider), member/admin/community suites, Workers runtime, desktop/mobile camera tests with synthetic Chromium camera. ไม่มี face sample ของคนจริง, ไม่มี AWS billable calls, ไม่มี production migration/deploy อัตโนมัติ.
