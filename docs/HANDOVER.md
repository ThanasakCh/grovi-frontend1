# Grovi — เอกสารส่งต่องาน (ระบบงานสำรวจโครงการ / คลองแม่ข่า)

> ขอบเขต: ระบบงานสำรวจโครงการ (คลองแม่ข่า) และส่วนที่ใช้ร่วมทั้งระบบ (ล็อกอิน, หน้าแอดมิน, ความปลอดภัย)
> **ไม่รวม** ระบบติดตามสุขภาพข้าวและการสำรวจแปลงข้าว (หน้า Fields / Health / Analysis / Weather / Drought / Field survey)
>
> รายการฟีเจอร์ทั้งหมดอยู่ใน [FEATURES.md](FEATURES.md) · หน้าแรกของเอกสาร [README.md](README.md)
> อัปเดตล่าสุด: 2026-12-18 (งานเพิ่มความปลอดภัย + แปลภาพพืช — **ดีพลอยแล้ว 22:40** backend `011a606`, หน้าเว็บ `3d5ff49`; รหัสแอดมินทุกบัญชีถูกตั้งใหม่ด้วยสคริปต์หลังดีพลอย)

---

## 1. ภาพรวมระบบ

Grovi คือเว็บแอปสำหรับงานสำรวจภาคสนามของโครงการโครงสร้างพื้นฐาน ตัวแรกคือ **คลองแม่ข่า เชียงใหม่** (ยาว ~31 กม. แบ่ง 3 ช่วง: ต้นน้ำ 0–8.25 กม., กลางน้ำ 8.25–18.5 กม., ท้ายน้ำ 18.5–30.9 กม.)

ผู้ใช้หลัก

| กลุ่ม | ทำอะไร |
|---|---|
| ทีมสำรวจภาคสนาม (มือถือ) | ปักจุดสำรวจ ถ่ายรูป ใช้ GPS ทำงานออฟไลน์ได้ |
| ทีมสำนักงาน (คอม/iPad) | ดูภาพรวม นำเข้าชั้นข้อมูล/ภาพโดรน ตรวจรายงาน ส่งออกข้อมูล |
| ประชาชน / ผู้แจ้งเหตุ (Contributor) | แจ้งปัญหาคลอง รอทีมตรวจก่อนเผยแพร่ |
| ผู้ดูแลระบบ (System admin) | จัดการผู้ใช้ สิทธิ์ โครงการ ผ่านหน้า `/admin` |

ส่วนประกอบ

```
[เบราว์เซอร์ / มือถือ]
   │  React SPA (Vercel)  grovi-frontend1.vercel.app/Grovi-cropmonitoring/
   ▼
[API]  FastAPI (Render, Docker)  grovi-backend.onrender.com
   ├── PostgreSQL (Supabase)          ข้อมูลทั้งหมด
   ├── Cloudflare R2                   รูปถ่าย ไฟล์ ชั้นข้อมูล PMTiles
   ├── Google Sign-In                  ล็อกอินด้วยบัญชี Google
   └── แหล่งข้อมูลภายนอก (อ่านอย่างเดียว) ThaiWater, FloodBoy (CMU CCDC), KartaView, OSM Nominatim
```

## 2. เทคโนโลยี

| ส่วน | ใช้อะไร |
|---|---|
| หน้าเว็บ | React + TypeScript + Vite, Tailwind CSS v4, Radix UI (dropdown ฯลฯ), MapLibre GL (แผนที่ 2D/3D), PMTiles, lucide-react (ไอคอน), axios, IndexedDB (คิวออฟไลน์) |
| เซิร์ฟเวอร์ | Python 3.10+, FastAPI, SQLAlchemy, Alembic (migration), Pydantic, slowapi (จำกัดอัตราเรียก), APScheduler (งานตั้งเวลา GEE ของระบบข้าว) |
| ฐานข้อมูล | PostgreSQL (โฮสต์บน Supabase) |
| ไฟล์ | Cloudflare R2 (S3-compatible) ผ่าน signed URL; โหมด local disk สำหรับพัฒนา (`SURVEY_STORAGE=local`) |
| ดีพลอย | หน้าเว็บ: Vercel (ดีพลอยอัตโนมัติจาก branch `main` ของ repo `grovi-frontend1`) · เซิร์ฟเวอร์: Render (Docker, ดีพลอยอัตโนมัติจาก `main` ของ `grovi-backend`) |

## 3. Repository และโครงสร้างโค้ด

| Repo | เนื้อหา |
|---|---|
| `ThanasakCh/grovi-frontend1` | หน้าเว็บทั้งหมด (+ เอกสารนี้ใน `docs/`) |
| `ThanasakCh/grovi-backend` | API, ฐานข้อมูล, ชั้นข้อมูลแม่ข่าที่ฝังมา |

หน้าเว็บ (`src/`)

| โฟลเดอร์ | เนื้อหา |
|---|---|
| `features/projects/` | ระบบโครงการทั้งหมด: `tabs/` (ภาพรวม แผนที่ จุดสำรวจ ชั้นข้อมูล หน่วยงาน ตั้งค่า ภูมิประเทศ), `points/` (ฟอร์มจุด/แจ้งปัญหา รูปถ่าย GPS), `map/`, `raster/`, `components/`, `strings.ts` (ข้อความ TH/EN), `queueSync.ts` (คิวออฟไลน์) |
| `features/admin/` | หน้าแอดมิน `/admin` |
| `features/auth/` | หน้าล็อกอิน/สมัคร, Google |
| `features/legal/` | หน้านโยบายความเป็นส่วนตัว |
| `contexts/AuthContext.tsx`, `config/axios.ts` | สถานะล็อกอิน การต่ออายุโทเคน การซิงก์ข้ามแท็บ |
| `components/ui/` | ชิ้นส่วนกลาง (select, DatePicker) |
| `hooks/useDocumentTitle.ts` | ชื่อแท็บเบราว์เซอร์ (ภาษาอังกฤษ `<หน้า> · Grovi`) |

เซิร์ฟเวอร์

| ไฟล์/โฟลเดอร์ | เนื้อหา |
|---|---|
| `main.py` | สร้างแอป, CORS, rate limit, ลงทะเบียน router |
| `routers/projects.py` | API ระบบโครงการ (58 endpoint) |
| `routers/auth.py` | ล็อกอิน สมัคร Google ต่ออายุ ออกจากระบบ (แอดมินใช้ทางเดียวกัน — `admin_auth.py` ลบแล้ว 2026-12-18) |
| `core/auth.py`, `core/limiter.py`, `core/password_policy.py` | ตรวจรหัสผ่าน/โทเคน ช่องตรวจรหัสผ่านพร้อมกัน (password gate), จำกัดการลองล็อกอิน, กติการหัสผ่าน (`config/common_passwords.txt`) |
| `core/middleware.py` | ที่อยู่ IP จริงของผู้ใช้ (`CF-Connecting-IP`), จำกัดขนาดข้อมูลต่อคำขอ, หัวความปลอดภัยของ API |
| `core/audit.py`, `core/audit_verify.py` | บันทึกความปลอดภัยแบบต่อสายแฮช (แก้ย้อนหลังแล้วตรวจเจอ) |
| `core/db_lockdown.py`, `services/retention.py` | ปิดตารางจาก Data API ของ Supabase (RLS) ทุกครั้งที่เริ่ม; ลบบันทึกเก่าวันละครั้ง |
| `scripts/` | สคริปต์ฐานข้อมูล (ดู `scripts/README.md`; สคริปต์ที่แก้ข้อมูลปฏิเสธฐานข้อมูลที่ไม่ใช่เครื่องตัวเอง เว้นแต่ใส่ `--allow-remote-database`) |
| `routers/dashboard.py` | API หน้าแอดมิน (ผู้ใช้ บทบาท security log สรุป) |
| `routers/external.py`, `utils.py` | ข้อมูลภายนอก (ระดับน้ำ ฝน ภาพถนน) ค้นหาสถานที่ health check |
| `services/project_access.py` | **กติกาสิทธิ์ทั้งหมด** (6 สิทธิ์ ป้ายเผยแพร่ชั้นข้อมูล) |
| `services/project_geo.py` | คำนวณ กม. (chainage) และช่วงคลองจากแนวคลอง |
| `services/project_storage.py` | อัปโหลด/ดาวน์โหลดไฟล์ผ่าน R2 |
| `services/template_bundle.py`, `served_layers.py`, `project_pmtiles.py`, `raster_tiler.py` | ชั้นข้อมูลที่ฝังมา, เสิร์ฟ vector/raster tiles |
| `services/external_data.py` | ดึงข้อมูลน้ำ/ฝน/กล้อง/ภาพถนนจากภายนอก |
| `data/template_layers/mae_kha/` | ชั้นข้อมูลแม่ข่าที่ฝังมา (~45 ไฟล์ GeoJSON + `manifest.json`) |
| `alembic/versions/` | migration ฐานข้อมูล |
| `docs/projects-module.md` | สเปกเดิมของโมดูลโครงการ (ภาษาอังกฤษ ละเอียดเชิงเทคนิค) |

### เดินชมแบบ 3 มิติ (2026-12-30; หน้าเว็บอย่างเดียว ไม่มีส่วนหลังบ้าน)

- โค้ด `src/features/walk/`: `WalkPage.tsx` (หัวหน้าและแท็บ), `TourTab.tsx` + `tour360.ts` + `tour.ts` (ชม 360°), `FreeTab.tsx` + `freeWalk.ts` (เดินอิสระ: three.js + `@sparkjsdev/spark` โหลดเฉพาะตอนเปิดแท็บนี้), `character.ts` (ตัวละคร), `motion.ts` (การหันมองและความคม), `walkGrid.ts` (กฎการเดินและที่นั่ง), `controls.tsx`, `strings.ts` เทสต์: `walkGrid.test.ts`, `walkMotion.test.ts`
- **ใครเปิดได้**: `access.ts` + `WalkRoute.tsx`: ผู้ดูแลระบบ หรือคนที่ `GET /projects` ตอบว่า `is_member` ในโครงการที่ใช้แม่แบบ `mae_kha` (จำคำตอบ 5 นาที) เป็นการซ่อนหน้าเท่านั้น ไฟล์ฉากยังเป็นสาธารณะ
- **รายการฉากอยู่ที่ `stretches.ts` ที่เดียว**: `PLACES` (สถานที่ที่ให้เลือก; มีเกินหนึ่งแห่งจะมีตัวเลือกบนหน้า) แต่ละแห่งมี `stretches` หนึ่งช่วงขึ้นไป: โฟลเดอร์ ไฟล์ splat, `models` (โมเดลจริง .glb + ภาพ .jpg ที่อบแสงแล้ว ไม่บังคับ), `background` (ฟ้าและต้นไม้ไกล ไม่บังคับ), ขนาดไฟล์รวม และระยะเลื่อน x,y,z ช่วงแรกคือจุดเริ่ม ช่วงอื่นโหลดเมื่อเข้าใกล้ 30 ม. และทิ้งเมื่อห่างเกิน 60 ม.; `TOUR` (โฟลเดอร์ที่มี `tour.json` กับภาพ), `CHARACTER`
- ตัวละคร `public/assets/scenes/runner-v1/character.glb` (Microsoft Rocketbox, MIT; **ต้องมี `LICENSE.txt` อยู่ข้างกันเสมอ**) คลิป idle, walk, run, sit_down, sit_idle, stand_up หันไปทาง +z เท้าอยู่ที่ y = 0 ที่นั่งในคลิปสูง 0.45 ม. ตารางเวลานั่ง/ลุกอยู่ใน `sitting.ts` ถ้าไฟล์นี้โหลดไม่ได้จะใช้หุ่นเรียบแทน
- ความลื่น (วัดบนการ์ดจอ AMD ในตัวของโน้ตบุ๊ก 1920x1080): ภาระหลักคือจำนวนพิกเซล จึงลดความคมตอนภาพขยับและใช้ LoD ของ Spark ไม่เกิน 400,000 จุดต่อภาพตอนขยับ (มือถือ 250,000) และคืนรายละเอียดเต็มหลังหยุดนิ่ง 0.3 วินาที (มือถือไม่เกิน 500,000) LoD สร้างในเครื่องผู้ใช้หลังโหลดเสร็จ ใช้เวลาราว 6-14 วินาทีตามขนาดฉาก ระหว่างนั้นจะลื่นน้อยกว่า
- **ร่างกาย เอฟเฟกต์ เสียง**: `body.ts` (เดิน กระโดด ตก ข้ามราว ไถล ว่าย ดำ; ไม่มี three.js, มีเทสต์), `terrain.ts` (ความเร็วในน้ำและทางชัน), `effects.ts` (น้ำกระเซ็น วงคลื่น หยดน้ำ ฝุ่น รอยเท้าเปียก ผิวน้ำสูง), `sound.ts` (สังเคราะห์ด้วย Web Audio เริ่มหลังกดปุ่มหรือแตะครั้งแรก)
- **ไฟล์ `ground` ของแต่ละช่วง** เปิดการลุย ว่าย ดำ ปีน ไถล และโดดข้ามราว: รูปแบบเดียวกับ walk.json แต่ `z` คือระดับพื้นจริงทุกที่รวมท้องคลอง (null เฉพาะลำต้น เสา ราว ผนัง) และ `"water": {"low": .., "high": ..}` แต่ละค่าเป็นเลขเดียวหรือรายการหนึ่งค่าต่อช่อง (null = ไม่มีน้ำ) `low` = น้ำที่เห็นในภาพ, `high` = ระดับตามแบบ ซึ่งหน้าเว็บวาดผิวน้ำเอง มี `high` เมื่อไรปุ่มสลับระดับน้ำจะขึ้น แผนผังยังวาดจาก `walk` คลิป `swim`, `tread`, `climb` ใช้เมื่อไฟล์ตัวละครมี **ห้อง 3 ใช้แล้ว** (`room3-v2/ground.json` สร้างจากแบบจำลองพื้นที่ใช้สร้างฉาก + ทางเดินจาก walk.json + ลำต้นที่หาจาก splat) สะพานไม้รุ่นเก่ายังไม่มี
- **น้ำไหล**: `flow.ts` แก้ shader ของ Spark ให้จุดภาพที่เป็นน้ำ (ตามค่า `stream` ของสถานที่ใน `stretches.ts`: ระดับน้ำและครึ่งความกว้างจาก `axis`) มีริ้วแสงไหลตามคลอง ตอนหยุดนิ่งวาดราว 18 ภาพต่อวินาที ถ้าอัปเดต Spark แล้ว shader เปลี่ยน ฟังก์ชันนี้จะแจ้งข้อผิดพลาด ให้ตรวจข้อความที่ใช้แทนที่
- **กม. และจุดในแผนผัง**: `chainage.ts` (คิด กม. จากแนวกลางคลอง), `PlanPanel.tsx` (แผนผังใหญ่) ใน `stretches.ts` แต่ละสถานที่มี `axis` ([เมตรจาก กม. 0+000, x, y] ทุก 5 ม. ในพิกัดของฉาก) และ `spots` (จุดที่ไปได้; เทสต์ตรวจว่ายืนบนพื้นเดินได้) ส่วนทัวร์ใช้ `TOUR_METRES` เพิ่มฉากหรือจุดใหม่ต้องเติมทั้งสองอย่าง
- ภาพ 360: `public/assets/scenes/rooms-v3/` (ชุดก่อน `rooms-v2/` และ `tour.json`, `r2-2.jpg`, `r3-8.jpg`, `r4-2.jpg` เก็บไว้ชั่วคราวสำหรับหน้าที่เปิดค้างอยู่ ลบได้; แก้บางภาพให้ใส่ไฟล์ชื่อใหม่ เช่น `r2-2-2.jpg` ในโฟลเดอร์เดิม เพื่อไม่ให้ผู้ใช้โหลดใหม่ทั้งชุด) (`tour-2.json` ตามค่า `TOUR.data` + JPG 4096x2048 จำนวน 25 ภาพ รวม 51 MB) หน้าเว็บโหลดเฉพาะจุดที่อยู่กับจุดใกล้อีกสองจุด จุดแรกในไฟล์คือจุดเริ่ม แต่ละจุดมี `pos` (ตำแหน่งตา), `north` (ทิศของกลางภาพ เรเดียน นับจากตะวันออกทวนเข็ม), `links`, `room`, `seat` และชื่ออังกฤษ `name_en`, `room_en` (ชื่ออังกฤษเติมตอนนำเข้าเว็บ ไม่มีในไฟล์ที่ส่งมอบ)
- ไฟล์ฉาก: `public/assets/scenes/room3-v2/` (ห้อง 3 ลานร่มไทร กม. 0+204 ถึง 0+248 ฉากแรกของแท็บเดินอิสระ; จุด 0,0 = E 495319.17, N 2089139.00 ระดับ 314.78; ใช้ splat ชุดเบา 1.7 ล้านจุด เพราะภาพแทบไม่ต่างจากชุด 2.2 ล้านจุดแต่โหลดเร็วกว่า; `room3-v1/` เก็บไว้ชั่วคราวสำหรับหน้าที่เปิดค้างอยู่ ลบได้), `bridge-v2/` (สะพานไม้ แบบผสม ใช้อยู่) และ `bridge-v1/` (รุ่นแรก; ยังใช้ `bridge_360.jpg` กับฉากทดสอบ) เป็นไฟล์สาธารณะ และ `/assets/` ถูกจำไว้ 1 ปี **แก้ฉากเมื่อไรต้องตั้งโฟลเดอร์ใหม่** แล้วแก้ `stretches.ts`
- ตรึงรุ่น three 0.180.0 กับ spark 2.5.0 ไว้คู่กัน Spark ใช้ WebAssembly และ blob worker ซึ่ง CSP ปัจจุบันอนุญาตแล้ว
- มุมมองเห็นตัวคน: กล้องหยุดก่อนถึงโมเดลจริงทุกชิ้นใน `models` (ยิงเส้นจากหัวไปข้างหลังทุกเฟรม) จึงไม่ทะลุหลังคา ถ้ากล้องชิดตัวเกินไปจะซ่อนตัวคนไว้ก่อน โมเดลใหม่จึงควรมีสามเหลี่ยมหลักหมื่น ไม่ใช่หลักแสน
- ยังไม่ได้ลองบน Safari และมือถือเครื่องจริง

## 4. ฐานข้อมูล

ตารางของระบบโครงการ

| ตาราง | เก็บอะไร |
|---|---|
| `projects` | โครงการ (ชื่อ รหัส แนวคลอง ช่วงคลอง ตั้งค่า เจ้าของ `owner_id` — ว่างได้ การแชร์ `visibility` shared/members) |
| `project_members` | สมาชิกโครงการ + สิทธิ์ (viewer / editor / admin) |
| `project_points` | จุดสำรวจและรายงานแจ้งปัญหา (พิกัด กม. ช่วง ประเภท สถานะตรวจ `review_status` pending/approved/rejected, ผู้ตรวจ หมายเหตุ) + รูปทรงของพื้นที่/เส้น: `geometry_type` point/line/polygon, `geometry` (GeoJSON), `length_m`, `area_m2`, `chainage_from_m`, `chainage_to_m` |
| `project_point_photos` | รูปของแต่ละจุด |
| `project_point_events` | ประวัติการแก้ไขจุด (ใคร แก้อะไร เมื่อไหร่) |
| `project_layers` | ชั้นข้อมูลที่นำเข้าในโครงการ + ป้ายเผยแพร่ (public / internal / restricted) |
| `template_layers` | ชั้นข้อมูลแม่แบบ/ที่ฝังมา ใช้ร่วมหลายโครงการ |
| `project_template_layer_settings` | ป้ายเผยแพร่และรูปแบบ (style override เก็บเฉพาะค่าที่ต่างจากแม่แบบ) ของชั้นแม่แบบรายโครงการ |
| `project_files` | คลังไฟล์ของโครงการ |
| `project_agencies` | หน่วยงานที่เกี่ยวข้อง บันทึกประชุม รายการเอกสารที่ขอ |

ตารางร่วม: `users`, `roles`, `permissions`, `refresh_tokens`, `security_logs`, `activity_logs`
(ตารางของระบบข้าว: `fields`, `thumbnails`, `snapshots`, `time_series`, `import_export`, `field_surveys`, `survey_photos` — นอกขอบเขต)

### API จุดที่เป็นพื้นที่ / เส้น ("วาดพื้นที่", 2026-12-14; backend migration `a9c1e3f5b7d9`)
- `POST /projects/{id}/points` และ `PATCH /projects/{id}/points/{pid}` รับ `geometry` (ไม่บังคับ): GeoJSON `Polygon` (วงเดียว ปิดวง มุมแรกซ้ำเป็นมุมสุดท้าย ไม่ตัดกันเอง ≥ 3 มุม ≤ 500 มุม) หรือ `LineString` (≥ 2 จุด), EPSG:4326 — เซิร์ฟเวอร์คำนวณ `lat`/`lng` (จุดตัวแทนกลางพื้นที่) เอง จึงไม่ต้องส่ง (ถ้าส่งมาจะถูกแทนที่); **ห้ามส่ง `geometry_type`** (เซิร์ฟเวอร์ตั้งเอง); `PATCH geometry: null` = กลับเป็นจุดธรรมดา; PATCH `lat`/`lng` อย่างเดียวกับพื้นที่ → 422 (ต้องส่ง `geometry`)
- คำตอบเพิ่ม `geometry_type`, `geometry`, `length_m` (เส้นรอบรูปของพื้นที่ / ความยาวของเส้น, ม.), `area_m2`, `chainage_from_m`, `chainage_to_m`, `chainage_from_label`, `chainage_to_label` (คำนวณใน UTM 47N)
- ประเภทใหม่ (`point_type`): `encroachment` (EN), `bank_erosion` (BE), `waste_weeds` (WW), `ponding` (PD), `work_area` (WA); "อื่น ๆ" = `other`
- วาดพื้นที่/เส้น: Editor ขึ้นไป (Viewer/Contributor → 403); รายงานแจ้งปัญหา (`report`) เป็นจุดเท่านั้น (→ 422); ส่งออก GeoJSON/KML/CSV มีรูปทรงจริง
- หน้าเว็บ: `src/features/projects/map/AreaDrawer.tsx` (วาด/แก้รูปทรงบนแผนที่), `map/areaShape.ts` (ตรวจรูป ค่ากลาง ช่วง กม.; มี test), `map/measure.ts` (UTM 47N พื้นที่/ความยาว/หน่วยไทย ใช้ร่วมกับเครื่องมือวัด), `points/AreaFigures.tsx` (ส่วน "รูปและขนาด" ในฟอร์ม); คิวออฟไลน์ส่ง `payload` ทั้งก้อนจึงมี `geometry` ไปด้วย

### API ข้อมูลความสูง 3 มิติ: ภูมิประเทศ + พื้นผิวบน (DSM) (2026-12-15; ไม่มี migration)
- `template_layers.kind`: `dem` = ภูมิประเทศ, `dsm` = พื้นผิวบน (หลังคา ยอดไม้) — คอลัมน์ยาวได้ 10 ตัวอักษร; ทั้งคู่ไม่ใช่ชั้นข้อมูล (ไม่อยู่ในรายการชั้น) แม่แบบละ 1 แถวที่ใช้อยู่ต่อชนิด
- `POST /projects/{id}/files/{file_id}/register-surface` (System admin) — body/กติกาเหมือน `register-terrain` (ไฟล์ .pmtiles ในคลัง ภาพ PNG/WebP, `dem_encoding`/`tile_size` จาก body หรือ metadata ของไฟล์, `name`, `attribution`) ตอบ `{"surface": {...}, "replaced": bool}`; แถวเดิมถูก soft-delete; ไฟล์เดียวกันเป็นทั้งภูมิประเทศและพื้นผิวบนไม่ได้ (409)
- `GET /projects/{id}/terrain` → `{"terrain", "surface", "map_detail"}` — `surface` รูปเดียวกับ `terrain` (`id` `tpl-…`, `name`, `dem_encoding`, `tile_size`, `tile_format`, `minzoom`, `maxzoom`, `bounds`, `attribution`, `size_bytes`, `created_at`) หรือ null; ต่ำกว่า Viewer ได้ null ทั้งคู่ และ `/layers/tpl-…/access` / tiles ตอบ 404
- `PATCH /projects/{id}/terrain/{terrain|surface}` `{"name": "..."}` (System admin; ระหว่าง View-as → 409) — ตัด `<` `>` และอักขระควบคุม ยุบช่องว่าง สูงสุด 200 ตัว; เหลือว่าง → 422; ยังไม่ได้ตั้ง → 404; ตอบ `{"role", "archive": {...}}`
- เลิกใช้: `DELETE /projects/template-layers/{uuid}` (เหมือนภูมิประเทศ)
- หน้าเว็บ: ไฟล์พื้นผิวบนมีเฉพาะไทล์ที่ทับแนว DSM (แต่ละไทล์ครบ ที่ไม่มี DSM เป็นความสูงพื้น) → แหล่ง `raster-dem` เดียวอ่านผ่านโปรโตคอล `grovi-dsm://<พื้นผิวบน>/<ภูมิประเทศ>/{z}/{x}/{y}` (`map/demFallback.ts`, ลงทะเบียนใน `map/rasterSource.ts`): ถามไฟล์พื้นผิวบนก่อน ไม่มีไทล์หรืออ่านไม่ได้ → ไทล์ภูมิประเทศ z/x/y เดียวกัน ไม่มีทั้งคู่ → 404 (MapLibre ใช้ไทล์แม่); ทั้งสองไฟล์อ่านผ่าน `/access` + ต่ออายุ URL เหมือนเดิม; การเข้ารหัส/ขนาดไทล์ไม่ตรงกัน → ไม่ให้เลือก; สถานะอยู่ใน `map/useTerrain3d.ts` (`heightSource`, ไม่บันทึกในเครื่อง), เมนูใน `map/Terrain3dControl.tsx`, การ์ดผู้ดูแลใน `tabs/TerrainAdmin.tsx`

Migration ใช้ Alembic และ**รันอัตโนมัติทุกครั้งที่เซิร์ฟเวอร์เริ่ม** (ตั้งแต่ 2026-12-18: `Dockerfile` → `scripts/start.sh` → `scripts/migrate_on_start.py` แล้วจึง uvicorn; เดิม `alembic upgrade head && uvicorn ...`) แต่ละ migration อยู่ใน transaction ของตัวเอง · ทุก migration เขียนให้รันซ้ำได้ (idempotent) เพราะ `main.py` ก็เรียก `create_all` ด้วย
ล่าสุด: `d7f9b1c3e5a7` (สิทธิ์และป้ายเผยแพร่ การตรวจรายงาน) → `e3c5a7b9d1f2` (โครงการไม่มีเจ้าของได้) → `a9c1e3f5b7d9` (รูปทรงพื้นที่/เส้นของจุด — ดีพลอยแล้ว) → `b2d4f6a8c0e1` (บันทึกความปลอดภัย: คอลัมน์ `subject_ref` + ตาราง `security_log_anchors`) → `c3e5a7b9d1f3` (เปิด Row Level Security ทุกตารางใน schema `public` และถอนสิทธิ์ role `anon`/`authenticated` ของ Supabase — downgrade ไม่คืนสิทธิ์ให้โดยตั้งใจ) — สองตัวหลังมากับงานความปลอดภัย 2026-12-18 → `c8e2f4a6b0d1` (ตาราง `interp_*` ของแปลภาพพืช) — ดีพลอยแล้วทั้งสามตัว 2026-12-18 → `e5a7c9b1d3f6` (รอบประมวลผลใหม่ แปลงที่แก้ คำตอบแบบจุด ชุดตรวจความแม่น ของงานแปลพื้นที่ — **ยังไม่ดีพลอย** 2026-12-19)

### แปลภาพพืช (2026-12-18; backend migration ของ `interp_*`, ดีพลอยแล้ว 2026-12-18)
- หน้าเว็บ `/Grovi-cropmonitoring/interpretation` (route ใต้ `SystemAdminRoute`, เมนูแถบซ้าย `NavPage` "interpretation" ใน `src/features/layout/navPages.ts`; `/admin/interpretation` redirect มาพร้อม query) (`src/features/interpretation/`, โหลดเป็น chunk แยก) · เซิร์ฟเวอร์ `routers/interpretation.py`, `services/interpretation_service.py`, `schemas/interpretation_schemas.py`, `models/interpretation_models.py`; ทุก endpoint `/interpretation/*` เฉพาะ `users.role == "admin"` และไม่อยู่ใน OpenAPI
- รายละเอียด API ทุกตัว (รวม `GET/DELETE /interpretation/areas`): `grovi-crop-engine/docs/API.md` (เก็บในเครื่องเจ้าของงาน เป็นความลับ) · สัญญา: `docs/SPEC.md`
- **เครื่องประมวลผล** (โมเดลรันบนเครื่องของเจ้าของงาน GPU, ไม่รันบน Render): `grovi-crop-engine/worker.py` ถามงานจากเซิร์ฟเวอร์เอง (ไม่เปิดพอร์ต) ใช้ header `X-Grovi-Worker`; เริ่มด้วย `ENGINE_CONFIG=<ไฟล์ตั้งค่า api/token/name> python -X utf8 worker.py` · ตั้งค่าเซิร์ฟเวอร์ `INTERPRET_WORKER_TOKEN_SHA256` (หัวข้อ 6) · ปิดเครื่องได้ งานรอคิว
- **กติกา AI**: ชุด "ห้ามใช้ AI" ไม่รัน/ไม่ส่งค่า AI (ส่งออกก็ไม่มี) · "หลังตอบ" ต้องมีคำตอบคนก่อน · ค่า AI ส่งให้หน้าเว็บเฉพาะหลัง `/reveal` · บันทึกคำตอบแรกก่อนเห็น AI และ "แก้หลังเห็น AI"
- **Google**: ภาพ Google Street View ห้ามเก็บ/ใช้เทรน/ส่งให้ AI; แผงภาพถนนเดิมใช้ดูอย่างเดียว
- **สัญญาอนุญาตข้อมูล**: เฉลยเทรนดาวเทียม = แผนที่การใช้ที่ดินกรมพัฒนาที่ดิน (CC BY-NC-ND) · ภาพเทรนโมเดลภาพถ่าย = iNaturalist (CC BY-NC) · ภาพดาวเทียมหลักฐาน = Sentinel-2 (Copernicus) · ภาพฝึก 36 ภาพ CC0/CC BY/CC BY-SA ต้องแสดงชื่อผู้ถ่าย → **โมเดลใช้เพื่อการศึกษาของเจ้าของงานเท่านั้น** ถ้าจะใช้เชิงพาณิชย์ต้องขออนุญาตก่อน
- **คำตอบดาวเทียม 3 ระดับ** (2026-12-18): เครื่องประมวลผลส่ง `level` = `class | group | unsure` (ชนิดพืช / แค่กลุ่มพืช / ส่งให้คนตรวจ) เกณฑ์ t1, t2 อยู่ในไฟล์โมเดล (`unsure_below`, `group_at`) ไม่อยู่ในโค้ด ติดตั้งโมเดลพร้อมเกณฑ์ด้วย `grovi-crop-engine/satellite/install_model.py` รายละเอียดและตัวเลขที่วัด: `grovi-crop-engine/docs/DESIGN.md` หัวข้อ "คำตอบสามระดับ" · `unsure` ยังมีความหมายเดิม ผลเก่าที่ไม่มี `level` อ่านเป็น unsure → "unsure" ไม่งั้น "class" (`schemas.interpretation_schemas.sat_level`, หน้าเว็บ `logic/tiers.ts`) · ส่งออกมี `ai_sat_level` · `GET /interpretation/areas` มี `counts.group`
- คะแนนโมเดล: `config/interpretation_scores.json` (แท็บความแม่นอ่านทั้งไฟล์, `/status` ส่งสรุปสั้น; ค่า NaN/Infinity ส่งเป็น null) · บล็อก `satellite.tiers` (หรือ `tiers` ระดับบนสุด) แสดงตาราง 3 ระดับ วางผลของ `tiers.py` ได้ตรง ๆ รูปแบบใน `grovi-crop-engine/docs/API.md` — **ยังไม่ได้ใส่ในไฟล์** เพราะเกณฑ์จะเลือกใหม่กับโมเดลที่กำลังเทรน
- **ภาพที่ AI ใช้** (2026-12-18, ยังไม่ดีพลอย): เครื่องประมวลผลทำภาพ Sentinel-2 สามช่วงของปีพร้อมกับงานแปลพื้นที่ (`grovi-crop-engine/engine/area_pictures.py`) อัปโหลดทีละช่วงด้วย `picture-upload-url` + `slot` (`interpretation/areas/<job>/<slot>.webp` ≤ 1.5 MB) แล้วส่ง `pictures` (มุมทั้งสี่ วันที่ภาพ เหตุผลเมื่อไม่มีภาพ) ไปกับผล; เซิร์ฟเวอร์ตรวจแยก ภาพเสียไม่ทำให้ผล AI เสีย · งานเก่า: `POST /interpretation/areas/{id}/pictures` สร้างงานภาพอย่างเดียว (type `area` + `payload.pictures_for`, ไม่ต้อง migration) ส่งให้เฉพาะ worker ที่ขอ `types` มี `area_pictures` เสร็จแล้วเขียน `pictures` ลงผลของงานต้นทาง · หน้าเว็บวางภาพด้วย MapLibre image source (`GeoMap.tsx` prop `image`) การ์ด `AreaPicturesCard.tsx` ตรรกะ `logic/pictures.ts` · ลิงก์ภาพ R2 ต้องให้ CORS `GET` จากโดเมนหน้าเว็บ (ตั้งไว้แล้วตาม `docs/r2-setup.md` ของ backend; ตรวจด้วย `scripts/check_r2.py --origin …`) · ลำดับดีพลอย: backend ก่อน แล้วเริ่ม `worker.py` ใหม่ (engine-2) worker ใหม่ใช้กับ backend เก่าได้ (ส่งผลซ้ำโดยไม่มีภาพเมื่อถูกปฏิเสธ) แต่ worker เก่าไม่ทำภาพ
- **ประมวลผลใหม่ด้วยคำตอบ / แก้แปลง / ตรวจความแม่น** (2026-12-19, ในเครื่อง **ยังไม่ดีพลอย**; แบบ: `docs/superpowers/specs/2026-12-19-area-guided-design.md` ส่วน 2–4; โค้ด `services/interpretation_area.py`, ตัวประมาณค่า `services/interpretation_accuracy.py`) ทุก endpoint ต้องเป็นผู้ดูแลระบบ **และเป็นเจ้าของงานแปลพื้นที่** (`created_by`; คนอื่นได้ 404 เหมือน ลบ/ภาพ) งานต้องเสร็จแล้ว (ยังไม่เสร็จ → 409)
  - API ประมวลผลใหม่: `POST /interpretation/areas/{id}/rerun` (201; ต้องมีคำตอบ ≥ 1 ไม่งั้น 422; มีงานรออยู่แล้วคืนงานเดิม) · `GET /interpretation/jobs/{id}` ของงานแปลพื้นที่มี `rounds` (รอบ 1 = ผลเดิม, 2+ = จาก `interp_area_rounds`: `round`, `job_id`, `engine_version`, `created_at`, `report`, `summary`, `guidance`) `latest_round` และ `rerun_job` — ไม่มีแผนที่ของรอบ 2+ (ขนาดไม่บวม) · `GET /interpretation/areas/{id}/rounds/{n}` = แผนที่ทั้งรอบ (`result` FeatureCollection) + รายงาน · `POST /interpretation/jobs/{id}/to-set` รับ `round` (ค่าเริ่มต้น 1) · `GET /interpretation/areas` มี `rounds`
  - ลิงก์แปลง → งานแปลพื้นที่: `to-set` รับ `indexes: [n]` (เฉพาะแปลงที่เลือก ใช้กับ `start` ไม่ได้) + `round`, ตอบ `items` [{id, seq, source_index}] · `POST /interpretation/sets/{id}/items` ที่ `client_ref` = `area:<job>:<index>` (หรือ `area:<job>:<index>:r<round>`) ลิงก์ให้เองเมื่อเป็นงานแปลพื้นที่ของผู้เรียกเอง · ทุกรายการมี `source_job_id`, `source_round`, `source_index` · รายการเก่าที่มีแค่ client_ref แบบนี้ก็นับเป็นคำตอบนำทาง · `GET /interpretation/areas/{id}/answers` = สรุปคำตอบของทุกแปลงที่มาจากงานนี้ (round, index, item_id, set_id, set_name, seq, status, crop_key, confidence, field_present, answered_at) ไม่ต้องอ่านทุกชุดงาน · นับเฉพาะชุดงานที่เจ้าของงานแปลพื้นที่เป็นคนสร้าง (ชุดของแอดมินคนอื่นไม่ถูกใช้นำทางงานของคนอื่น) · (2026-12-19) คำตอบเพิ่ม `guidance` = จำนวนที่ประมวลผลใหม่จะใช้ถ้าสั่งตอนนี้ (นับด้วย `collect_guidance` เดียวกับเครื่อง: work_items, shapes, boundary_only, points, deleted, answers; `null` เมื่อเกินขีด 413) และ `since_latest` = `{round, items, shapes, points, total}` จำนวนคำตอบแปลงที่บันทึก / แปลงที่วาด-แก้-ย้อน / จุดที่เพิ่ม-แก้-ลบ หลังเวลาที่งานประมวลผลใหม่ของรอบล่าสุดถูกสร้าง (เวลาที่เก็บคำตอบไปใช้) — รอบ 1 ให้ `total` = คำตอบที่ใช้ได้ทั้งหมด; ฟิลด์ใหม่ทั้งคู่ไม่บังคับ หน้าเว็บรุ่นเก่า/เซิร์ฟเวอร์รุ่นเก่าใช้ร่วมกันได้ (หน้าเว็บไม่ปิดปุ่มเมื่อไม่มี `since_latest`) · เซิร์ฟเวอร์ยังไม่ปฏิเสธการสั่งประมวลผลใหม่ที่ไม่มีคำตอบใหม่ (หน้าเว็บปิดปุ่มเอง)
  - API แก้แปลง: `GET/POST /interpretation/areas/{id}/shapes` (POST = 1 การกระทำ `{op: new|edit|delete|split|merge, base_round, replaces: [ลำดับแปลงในรอบนั้น], replaces_shapes: [id แปลงที่แก้ไว้], shapes: [{geometry, crop_key?, confidence?, note?}]}` new 0→1, edit 1→1, delete ≥1→0, split 1→≥2, merge ≥2→1; ทุกแถวของการกระทำเดียวกันมี `op_id`) · `PATCH /interpretation/areas/{id}/shapes/{shape_id}` (geometry / crop_key (null = ล้าง) / confidence / note) · `DELETE …/shapes/{shape_id}` = ย้อนการกระทำทั้งชุด (แปลงที่ถูกแทนกลับมา; ถ้าการกระทำนั้นถูกแก้ต่อแล้ว → 409) · ตรวจ: Polygon ถูกต้อง อยู่ในขอบเขต (เผื่อ ~1 ม.) ≥ 10 ตร.ม. ≤ 25 ตร.กม. ≤ 2,000 มุม แปลงเดิมที่ถูกแก้ไปแล้วแก้ซ้ำไม่ได้ (409) สูงสุด 5,000 แปลง/งาน · **แก้ต่อเป็นทอด** (`replaces_shapes`): แปลงของรอบที่รูปก่อนหน้าแทนไว้ยังถือว่าถูกแทนตราบที่ยังมีรูปที่แก้ต่อในทอดนั้น (นับจากแถวที่ไม่ถูกย้อน ทั้งที่ยังใช้และที่ถูกแทน) — ใช้ทั้งการกันแก้ซ้ำ การนำทาง และ `GET …/shapes` ซึ่งมี `replaced_features: [{round, index}]` ให้หน้าเว็บซ่อนแปลงเดิม · รูปที่แก้รูปอย่างเดียว (edit ไม่มีคำตอบ) ใช้คำตอบย้อนตามทอด edit: รูปก่อนหน้าที่มีคำตอบ หรือคำตอบของแปลงในรอบที่เริ่มต้น
  - API คำตอบแบบจุด: `GET/POST /interpretation/areas/{id}/points` `{lon, lat, crop_key, confidence?, note?}` · `PATCH/DELETE …/points/{point_id}` (ลบแบบ soft) · อยู่ในขอบเขต; ห่างจุดตรวจความแม่น ≤ 5 ม. → 409 · สูงสุด 5,000 จุด/งาน · ทั้งแปลงที่แก้และจุดบันทึก `created_by/at`, `updated_by/at`
  - API ตรวจความแม่น: `POST /interpretation/areas/{id}/check` `{size: quick|standard|thorough, round?}` (201; มีชุดที่ยังไม่ล็อกอยู่ → 409) · `GET /interpretation/areas/{id}/checks` · `GET /interpretation/checks/{cid}` (จุดเรียงสุ่ม; **ก่อนล็อกไม่มี `stratum`, `map`, `strata`, `seed`**) · `PATCH /interpretation/checks/{cid}/points/{pid}` `{field_present, ref_key | ref_group, confidence, mixed?, note?}` (`cannot_tell` ไม่รับ: ให้เดาที่ดีที่สุดแล้วใส่ความมั่นใจต่ำ; ไม่มีแปลง → ref_key เป็นได้เฉพาะ ป่า/น้ำ/สิ่งปลูกสร้าง/ไม่ได้เพาะปลูก หรือว่าง) · `POST …/points/{pid}/skip` `{reason: cloud|no_image|image_error|no_access|other, note?}` → จุดสำรองถัดไปของชั้นเดียวกันมาแทน (`replacement` เป็น null เมื่อจุดสำรองหมด) · `POST /interpretation/checks/{cid}/lock` (ยังตอบไม่ครบ → 409 + `unanswered`) · `DELETE /interpretation/checks/{cid}` (ทิ้งได้เฉพาะที่ยังไม่ล็อก) · `GET …/report?round=n` และ `GET …/export?what=points|report&round=n` (CSV, UTF-8 BOM, กันสูตร) ได้เฉพาะหลังล็อก
  - วิธีคำนวณ: ชั้น `c:<ชนิด>` (ชนิดที่ < 3 % ของพื้นที่รวมเป็น `c:other` ถ้ามี ≥ 2 ชนิด), `g:<กลุ่ม>` (`g:other`), `unsure`, `nonag` (= ขอบเขต − แปลงพืชทั้งหมด จึงรวมแปลง ป่า/น้ำ/สิ่งปลูกสร้าง และช่องว่าง) คิดพื้นที่ใน UTM 47N (ตะวันออกของ 102°E ใช้ 48N) · จุดต่อชั้น = n_min (20/30/50) + round(H·n_min·0/0.1/0.1) แบ่งตามสัดส่วนพื้นที่ · จุดสำรอง max(3, 20 %) · สุ่มด้วย `random.Random(seed)` (seed 62 บิตเก็บใน `interp_checks.seed`) · ตัวประมาณค่า Stehman 2014 (แบบจุด ไม่มี FPC) — ตรวจกับ Olofsson 2014 ตาราง 8, ตัวอย่างของ Stehman 2014 และตัวอย่างในงานวิจัย (`test_interpretation_accuracy.py`) · ป้ายในตาราง: ชนิด, `group:<กลุ่ม>` (แผนที่บอกแค่กลุ่ม / คนรู้แค่กลุ่ม), `unsure`, `none` (ไม่มีแปลงในแผนที่ / คนตอบว่าไม่มีแปลงและไม่ระบุ) · รอบที่ใหม่กว่าใช้จุดและชั้นเดิม + ผลต่างแบบจับคู่ (`paired`)
  - **กฎเหล็ก**: คำตอบของชุดตรวจไม่ถูกใช้นำทาง — `collect_guidance` อ่านแค่ 3 แหล่ง (แปลงในชุดงานที่ `interp_items.source_job_id` = งานนี้, `interp_area_points`, `interp_area_shapes`) จุดคำตอบที่ห่างจุดตรวจ ≤ 5 ม. ถูกตัดออก (นับใน `excluded_near_check`) และ `_assert_no_check_answers` ตรวจซ้ำก่อนสร้างงาน (เทสต์ `test_check_answers_never_guide_a_rerun`)
  - ตาราง: `interp_area_rounds` (`area_job_id`, `round_no` ไม่ซ้ำ, `job_id`, `result` ≤ 2 MB, `report`, `meta`) · `interp_area_shapes` (`op`, `op_id`, `base_round`, `replaces`, `replaces_shapes`, `geometry` (null = ลบ), `crop_key`, `confidence`, `note`, `superseded_by`, ใคร/เมื่อไร, `deleted_at`) · `interp_area_points` · `interp_checks` (`round_no`, `size`, `seed`, `n_min`, `strata` [key, kind, map_keys, area_m2, area_rai, weight, n, reserves], `total_area_m2`, `utm_epsg`, `status` open/locked/discarded) · `interp_check_points` (`stratum`, `draw_order`, `is_reserve`, `reserve_rank`, `active`, `replaces_id`, lon/lat, แผนที่ตอนสุ่ม `map_key/level/group/index`, คำตอบ, `skip_reason`, `first_answer`, `changed`) · `interp_items` + `source_job_id` (FK แบบ use_alter), `source_round`, `source_index` (migration เติมให้แปลงเก่าจาก `ai_sat.job_id`; ชุดที่ห้ามใช้ AI เดิมไม่มีลิงก์) · `interp_jobs.type` เพิ่ม `area_rerun` · RLS เปิดทุกตารางใหม่
  - **โปรโตคอลเครื่องประมวลผล**: `POST /interpretation/worker/lease` รับ `types` มี `"area_rerun"` (worker ที่ไม่ส่ง types หรือไม่ขอชนิดนี้จะไม่ได้งานนี้) · งาน `type: "area_rerun"` `payload` = `{rerun_of, geometry, year, name, km2, class_list_key, base_round, first_engine_version, guidance: {plots: [{ref, source: work_item|shape, geometry, class_key (null = ขอบเขตอย่างเดียว), confidence, …}], points: [{ref, source: point, lon, lat, class_key, confidence}], deleted: [{ref, round, index}]}, counts}` · `POST /interpretation/worker/jobs/{id}/base` `{lease_id, round?}` = แผนที่ของรอบนั้น (ค่าเริ่มต้นรอบแรก) · ส่งผล `POST …/result` `{lease_id, engine_version, result: {type: FeatureCollection, features (≤ 3,000, คุณสมบัติเหมือนงานแปลพื้นที่ + ไม่บังคับ human, prev_key, prev_group, prev_level), report: {fallback (บังคับ), method, beta, tau, lopo_before, lopo_after, lopo_n, changed_ha, changed_share, fallback_reason, backoff, used, dropped, suggestions [{index, lon, lat, reason}], note, extra (≤ 8 KB)}}}` → เก็บเป็นรอบถัดไป ผลของงานเองเป็น `{round, area_job_id, report}` (งานต้นทางถูกลบระหว่างทำ → ทิ้งผล บอกใน `error`)
- เทสต์: `test_interpretation_area.py` (ประมวลผลใหม่ รอบ ชนิดงานตอน lease แก้แปลง จุด ชุดตรวจแบบไม่เห็นคำตอบ ข้าม/สำรอง ล็อก รายงาน CSV กฎเหล็ก migration) · `test_interpretation_accuracy.py` (ตัวเลขตัวประมาณค่า)
- **หน้าผลแปลพื้นที่โฉมใหม่** (2026-12-19, หน้าเว็บ ในเครื่อง **ยังไม่ดีพลอย**; แบบ: `docs/superpowers/specs/2026-12-19-area-guided-design.md` ส่วน 1, ม็อกอัป `D:\Grovi\_progress\crop\design`): ตารางสี/ชื่อ/รหัส พด. ที่เดียวคือ `src/features/interpretation/logic/landuse.ts` (`palette.ts` อ่านจากที่นี่; M1, A401 ยังไม่ยืนยัน) · ตัวเลขของแผง (ตารางชนิดเรียงตามพื้นที่ ความมั่นใจถ่วงพื้นที่ รวมต่อระดับ ข้อมูลป๊อปอัป แปลงที่ส่งให้คนตอบ) `logic/areaView.ts` · ชิ้นส่วนหน้าจอ `AreaResult.tsx` · แผนที่ `GeoMap.tsx` (ภาพพื้นหลังขาวดำด้วย `raster-saturation`, ระดับไม่มีลาย, เส้นพื้นที่ + มาสก์ + จุดจับเฉพาะมุมจริง `logic/corners.ts`, ป้ายตัวเลขเป็น Marker, ป๊อปอัป React ใน MapLibre Popup) · หมายเหตุ: `index.css` ตั้ง `section { position: relative; width: 100%; display: block }` แบบไม่อยู่ใน layer จึงชนะคลาส Tailwind — กล่องจัดวางในหน้านี้ใช้ `<div role="region">` แทน `<section>` · **"ตอบแปลงนี้"** ส่งแปลงเข้าชุดด้วย `POST /jobs/{id}/to-set` `{indexes: [n], round}` (มีลิงก์ `source_*` ให้ `collect_guidance` เห็น) หน้าเว็บอ่านคำตอบของทุกรอบจาก `GET /areas/{id}/answers` ครั้งเดียว (`logic/areaView.ts` `answersFor`) · ภาพหน้าจอ: `D:\Grovi\_progress\crop\shots-v2-look\` (สคริปต์ API จำลอง `D:\Temp\claude\crop\v2look\shots_v2.js`, ใช้ `__map` ที่ GeoMap แปะไว้เฉพาะ dev build)
- **หน้าเว็บส่วน 2–4 ของงานแปลพื้นที่** (2026-12-19, ในเครื่อง **ยังไม่ดีพลอย**; แบบ `docs/superpowers/specs/2026-12-19-area-guided-design.md`): ตรรกะที่ทดสอบแล้วอยู่ใน `logic/rounds.ts` (สถานะงานประมวลผลใหม่ รายงานของเครื่องเป็นตัวเลข แปลงที่แนะนำ "ที่เปลี่ยน" = ซ้อนแปลงสองรอบด้วย turf ตัดผืน < 0.1 ha) · `logic/editOps.ts` (เครื่องมือ → การกระทำ new/edit/delete/split/merge ครั้งเดียว; **ไม่ต่อการกระทำทับกัน**: แก้แปลงที่แก้แล้ว = DELETE การกระทำเดิม แล้วส่งใหม่โดยแทนแปลงของรอบตรง ๆ เพราะ `GET /shapes` ส่งแค่แปลงที่ยังใช้อยู่ ถ้าต่อทับ (`replaces_shapes`) จะไม่รู้ว่าแปลงเดิมไหนหายไป; แบ่งด้วยเส้นที่ตัดขอบสองจุด รวมด้วย `turf.union` ลดจุดมุมของแปลงที่โค้งก่อนแก้) · `logic/check.ts` (ประมาณจำนวนจุด/ชั้นแบบเดียวกับ `services/interpretation_accuracy.py`, สร้างคำตอบ, `surfaceFor()` = สิ่งที่หน้าเว็บแสดงได้ — ตอนตอบจุดตรวจไม่แสดงแผนที่ของ AI เลย, จัดรูปตัวเลขรายงาน) · หน้าจอ `AreaRounds.tsx` (รายงานรอบ ตารางเทียบ ที่เปลี่ยน แปลงแนะนำ `SwipeMaps` = GeoMap สองอันซิงก์กัน อันขวาตัดด้วย `clip-path`) · `AreaEdit.tsx` (`useAreaAnswers`, `useAreaEdit`) · `AreaCheck.tsx` (`useAreaCheck`, `CheckReportView`) · `GeoMap.tsx` เพิ่ม `overlay`, `pins`, `corners` (จุดจับลากได้), `onMap`, `passive` · เทสต์ `logic/rounds.test.ts`, `editOps.test.ts`, `check.test.ts` · ภาพหน้าจอ `D:\Grovi\_progress\crop\shots-v2-guided\` (สคริปต์ `D:\Temp\claude\crop\v2look\shots_v2b.js`) · **สิ่งที่เซิร์ฟเวอร์ยังขาด/ควรแก้**: (1) `GET /shapes`, การกันแก้ซ้ำ (`taken`) และ `collect_guidance` ดูแค่แปลงที่ยังใช้อยู่ — ถ้ามีการกระทำต่อทับ (`replaces_shapes`) แปลงเดิมของรอบที่ถูกแทนโดยการกระทำแรกจะ "กลับมา" ในคำตอบนำทางและแก้ซ้ำได้ (หน้าเว็บเลี่ยงด้วยการไม่ต่อทับ แต่ API ยังรับ) ควรส่ง `replaces` ที่สืบมาจากสายการแก้ หรือห้าม `replaces_shapes` · (2) ไม่มี endpoint ดูขนาดชุดตรวจก่อนสุ่ม (จำนวนชั้น/จุด) หน้าเว็บประมาณเอง · (3) `GET /areas/{id}/answers` ไม่มีชื่อชุดงาน (หน้าเว็บอ่าน `/sets` เพิ่ม) · (4) ย้อนการ PATCH แปลงที่แก้ (รูป/พืช) ไม่มีบนเซิร์ฟเวอร์ หน้าเว็บย้อนได้เฉพาะในหน้าที่เปิดอยู่ (PATCH ค่าเดิมกลับ) · (5) จุดตรวจไม่มีข้อมูลหลักฐาน (กราฟความเขียว/ภาพรายเดือน) หน้าตอบจุดตรวจจึงใช้ภาพพื้นหลังและภาพที่ AI ใช้ของงานเท่านั้น
- **แก้หลังทดสอบ 2026-12-19 (ป๊อปอัป + รอบ)**: ป๊อปอัป `PlotPopup` ใน `AreaResult.tsx` (กว้าง 288 px) · `GeoMap.tsx` วางป๊อปอัปใหม่เมื่อเนื้อหามีขนาด (ResizeObserver) แล้ว `panBy` ให้อยู่ในกรอบแผนที่ ตามระยะ `popupPad` (ฝั่งขวาเว้นการ์ดชั้นแผนที่) คำนวณด้วย `logic/popupFit.ts` · ตัวเลือกรอบ `RoundControls` (state ใน `AreaTab.tsx`: `shownSel` null = ล่าสุด, `againstSel` null = รอบก่อนหน้า, `compare` off/swipe/change; `logic/rounds.ts` `roundPick`) · การ์ด `RoundSummary` ใน `AreaRounds.tsx` ใช้ `changeTable` ของรอบที่แสดงกับรอบที่เทียบ (คำนวณทุกครั้งที่ดูรอบ 2 ขึ้นไป ไม่ใช่เฉพาะโหมดที่เปลี่ยน) `humanRai` = ผืนที่เปลี่ยนในแปลงที่รอบใหม่ติด `human` (`roundHeadline`) · ตัวเลข `changed_ha` ของเครื่อง = พิกเซลที่ AI เปลี่ยนเองในส่วนที่ไม่มีคนตอบ เทียบกับที่ AI ทายเองโดยไม่ใช้คำตอบ (worker.py `rerun_report`, guide.py `changed_px`) จึงพับไว้ใน "รายละเอียด" · ปุ่มประมวลผลใหม่ `rerunGate` (ปิดเมื่อ `since_latest.total == 0` ของรอบล่าสุด) และจำนวนคำตอบจาก `guidance` ของเซิร์ฟเวอร์ (`usableNow`) · เทสต์ `logic/roundsSummary.test.ts`, `PlotPopup.test.tsx` · ภาพก่อน/หลัง `D:\Grovi\_progress\crop\shots-v2-fix\`
- **เครื่องประมวลผล engine-3** (2026-12-19, repo `grovi-crop-engine` commit `e3e126a` ในเครื่อง **ยังไม่ได้รีสตาร์ทเครื่องประมวลผลจริง**): worker รับงาน `area_rerun` แล้ว (รูปที่คนวาดใส่ตามที่วาดเป๊ะ ทั้งที่มี/ไม่มีชนิด · แปลงที่ลบให้เพื่อนบ้านเติม · รายงานครบตามสัญญา เหตุผลเป็นภาษาไทย · แนะนำแปลงที่ควรตอบต่อ ≤ 10 แปลง) · ผลแปลพื้นที่**งานใหม่**เป็นรูปเรียบ ขอบร่วมตรงกัน ไม่มีช่องว่าง/ซ้อน/ล้นขอบที่วาด มีรู (inner ring) ได้ (งานเก่าไม่ถูกแตะ; `AREA_SMOOTH=0` = แบบเดิม) · กฎน้ำจาก OpenStreetMap เปิดเป็นค่าตั้งต้น (ODbL "© OpenStreetMap contributors") · ป้ายเวอร์ชันผล `<model>+poly2[+osmw]` และ `+guide-1` · รายละเอียด/ตัวเลขวัด: `grovi-crop-engine/docs/DESIGN.md` หัวข้อ engine-3. **ตอนดีพลอย**: (1) หยุดแล้วเปิด `worker.py` ใหม่ (เครื่องที่รันอยู่ยังเป็นโค้ดเดิมในหน่วยความจำ และไม่ขอ `area_rerun`) — ระวัง: worker เดิมโหลด `engine/sat.py` ตอนงานแปลพื้นที่งานแรก ถ้ายังไม่เคยรับงานพื้นที่ตั้งแต่เปิด งานพื้นที่ถัดไปจะใช้รูปเรียบแบบใหม่ทันที; (2) วางไฟล์น้ำ OSM ที่กรองแล้ว `D:\Temp\claude\crop\osm\water_th.gpkg` (59 MB, สร้างใหม่ได้ด้วย `python -I -m engine.water build <thailand.osm.pbf> <gpkg>` จาก Geofabrik `asia/thailand`) ไว้ที่ `grovi-crop-engine/models/osm/water_th.gpkg` หรือชี้ `OSM_WATER` — ไม่มีไฟล์ = กฎน้ำปิดเงียบ ๆ; (3) backend ต้องเป็นรุ่นที่มี `area_rerun` (branch `feat/crop-interpretation`) ก่อน · ทดสอบครบวงจรในเครื่อง (backend + worker + หน้าเว็บ บนฐานข้อมูลทดสอบ `grovi_dev_projects_test_e2e`): ภาพ `D:\Grovi\_progress\crop\shots-v2-e2e\` · หน้าเว็บแก้: หน้าแก้แปลงซ่อนแปลงของรอบที่ถูกแทนตาม `replaced_features` ของ `GET /shapes` (รวมแปลงหลังการแก้ซ้อนหลายชั้น) · ข้อความ "บันทึกแล้ว" ซ้ำกันไม่ซ้อนสองอันอีก (ข้อความเดิมแทนที่อันบนจอ + กดซ้ำระหว่างบันทึกไม่ส่งซ้ำ)
- เทสต์: `test_interpretation.py` (สิทธิ์ทุกบทบาททุก endpoint การซ่อน AI คิวงาน รูป ส่งออก ฝึก RLS ภาพของงานแปลพื้นที่) · หน้าเว็บ `src/features/interpretation/logic/*.test.ts`

## 5. สิทธิ์ (สรุป — รายละเอียดใน FEATURES.md)

สองชั้น
1. **สิทธิ์ระบบ** (`users.role`): `admin` = ผู้ดูแลระบบ เห็นและทำได้ทุกโครงการ, `user` = ผู้ใช้ทั่วไป
2. **สิทธิ์ในโครงการ**: Owner (เจ้าของ) · Admin (ผู้ดูแลโครงการ) · Editor (ทีมงาน) · Viewer (ดูอย่างเดียว) · Contributor (ผู้แจ้งเหตุ — ผู้ใช้ที่ล็อกอินแต่ไม่ใช่สมาชิกของโครงการที่เปิดร่วม) · Guest (ไม่ล็อกอิน — **ยังไม่เปิดใช้จริง**)

กติกาสำคัญ
- สิทธิ์**บังคับที่เซิร์ฟเวอร์**ทุก endpoint (`services/project_access.py`) หน้าเว็บแค่ซ่อนปุ่ม
- ตั้งสิทธิ์ในโครงการได้**เฉพาะหน้าแอดมิน** (`/admin/users` คอลัมน์ "สิทธิ์ในโครงการ" หรือปุ่ม "สิทธิ์ในโปรเจกต์") โดยผู้ดูแลระบบ
- สร้างโครงการได้เฉพาะผู้ดูแลระบบ; สมัครสมาชิกเปิดให้ทุกคน
- เปลี่ยน/โอน Owner ได้ (เจ้าของเดิมกลายเป็น Admin ของโครงการ); โครงการไม่มีเจ้าของได้
- รายงานจาก Contributor เข้าเป็น "รอตรวจ"; รายงานจากทีมงาน (Editor ขึ้นไป) อนุมัติทันที; อนุมัติ/ไม่เผยแพร่ได้เฉพาะ Owner/Admin
- ชั้นข้อมูลมีป้าย public / internal / restricted กำหนดว่าสิทธิ์ไหนเห็น
- รูปแบบชั้นข้อมูล (สี เส้น ไอคอน ป้ายชื่อ) ปรับได้ทุกชั้นเวกเตอร์โดย Editor ขึ้นไป ผ่าน `PATCH /projects/{pid}/layers/{id}/style` — ชั้นแม่แบบเก็บเป็นค่าของโครงการ (`style: null` = คืนค่าเริ่มต้น)

## 6. บริการภายนอกและการตั้งค่า (ชื่อตัวแปรเท่านั้น — ห้ามใส่ค่าจริงในเอกสาร/Git)

| ตัวแปร (เซิร์ฟเวอร์) | ใช้ทำอะไร |
|---|---|
| `DATABASE_URL` | ต่อฐานข้อมูล PostgreSQL |
| `SECRET_KEY`, `ALGORITHM` | เซ็น JWT — **ต้องตั้งเป็นค่าสุ่มยาว ≥ 32 ตัวอักษร** บนเซิร์ฟเวอร์จริง (ถ้าไม่ตั้ง หรือเป็นค่าที่อยู่ในซอร์สโค้ด/`.env.example` เซิร์ฟเวอร์จริงไม่ใช้ค่านั้น ดูหัวข้อ 10) |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | อายุโทเคนล็อกอิน (ค่าในโค้ด 180 = 3 ชม.; ถ้าตั้งใน Render จะทับค่าในโค้ด) |
| `CORS_ALLOWED_ORIGINS` | โดเมนหน้าเว็บที่อนุญาต**เพิ่มเติม** คั่นด้วยจุลภาค (เว็บจริง `https://grovi-frontend1.vercel.app` และ preview ของทีมบน Vercel อยู่ในโค้ดแล้ว ว่างได้; ไม่รับ `*`; ตั้งแต่ 2026-12-18 ไม่รับ `trycloudflare` แล้ว — ลบค่าเก่าออก) |
| `PASSWORD_GATE_SLOTS` | จำนวนการตรวจรหัสผ่านที่ทำพร้อมกันได้ (ค่าเริ่มต้น 4; ใช้หน่วยความจำ ~19 MB ต่อช่อง) คนที่เกินรอได้ 10 วินาทีแล้วได้ "ระบบไม่ว่าง" (หน้าเว็บลองให้เอง 1 ครั้ง) |
| `MAX_REQUEST_BODY_MB` | ขนาดข้อมูลสูงสุดต่อคำขอ (ค่าเริ่มต้น 2) — นำเข้าชั้นข้อมูลใช้เพดานไฟล์นำเข้า + 1 MB, อัปโหลดรูป/ไฟล์ตรงไปที่เก็บไฟล์ไม่เกี่ยว |
| `PROJECTS_MAX_VECTOR_UPLOAD_MB` | เพดานไฟล์เวกเตอร์ที่นำเข้าเป็นชั้นข้อมูล (ค่าเริ่มต้น 15) |
| `RETENTION_PURGE` | ลบบันทึกเก่าอัตโนมัติวันละครั้ง (เปิดเป็นค่าเริ่มต้น; `0` = ปิด) — บันทึกความปลอดภัย/กิจกรรมเก็บ 365 วัน, refresh token ที่หมดอายุเก็บอีก 30 วัน |
| `GROVI_DEV_MODE` | โหมดพัฒนา (ข้ามการล็อกอิน) — **ไม่มีผลบนเซิร์ฟเวอร์จริง** (Render) ไม่ต้องตั้ง |
| `RENDER`, `PRODUCTION`, `RENDER_GIT_COMMIT` | Render ตั้งให้เอง: บอกว่าเป็นเซิร์ฟเวอร์จริง (ปิด `/docs`, ใช้ IP จาก Cloudflare, ห้ามกุญแจตัวอย่าง) และเวอร์ชันที่ `/health` แสดง; รันที่อื่นที่ไม่ใช่ Render ให้ตั้ง `PRODUCTION=true` |
| `R2_*` | Cloudflare R2 สำหรับรูปและไฟล์ (ครบทุกตัวจึงเปิดใช้; ไม่ครบ = endpoint ไฟล์ตอบ 503) |
| `SURVEY_STORAGE`, `SURVEY_LOCAL_STORAGE_DIR` | ใช้ดิสก์ในเครื่องแทน R2 (พัฒนาเท่านั้น) |
| `GOOGLE_CLIENT_ID` | Google Sign-In |
| `GOOGLE_MAPS_EMBED_KEY` | ฝัง Google Maps |
| `FLOODBOY_STATION_IDS` | สถานีวัดระดับน้ำ FloodBoy ที่แสดง |
| ~~`ADMIN_USERNAME`, `ADMIN_PASSWORD`~~ | **เลิกใช้ 2026-12-18** (ล็อกอินแอดมินแบบแยกถูกลบ) — ลบออกจาก Render ได้ |
| `INTERPRET_WORKER_TOKEN_SHA256` | แปลภาพพืช: แฮช SHA-256 (hex 64 ตัว) ของรหัสเครื่องประมวลผล (worker) — ไม่ตั้ง = API ของเครื่องประมวลผลตอบ 404 ทั้งหมด (หน้าเว็บยังใช้ได้ แต่งานไม่ถูกทำ) ตัวรหัสจริงเก็บที่เครื่องประมวลผลเท่านั้น |
| `GEE_*` | Google Earth Engine (ระบบข้าว — นอกขอบเขต) |

ไฟล์ตัวอย่าง: `.env.example` ใน repo เซิร์ฟเวอร์ · **ไฟล์ `.env` จริงห้าม commit**

แหล่งข้อมูลภายนอกที่เรียก (อ่านอย่างเดียว): ThaiWater API (ระดับน้ำ/ฝน), FloodBoy CMU CCDC (ระดับน้ำในคลอง), KartaView (ภาพถนนใกล้จุด), OpenStreetMap Nominatim (ค้นหาสถานที่/ที่อยู่)

## 7. รันในเครื่อง (พัฒนา)

เซิร์ฟเวอร์
1. Python 3.10, สร้าง venv, `pip install -r requirements.txt`
2. ตั้งค่าในไฟล์ `.env` (ดู `.env.example`) ชี้ไปฐานข้อมูลสำหรับพัฒนา **ห้ามชี้ฐานข้อมูลจริง**
3. `scripts/run_dev_projects.py --port 8000` (ใส่ `--seed` เพื่อสร้างข้อมูลตัวอย่าง MAEKHA-DEMO และบัญชีทดสอบ) — สคริปต์นี้บังคับใช้ดิสก์ในเครื่องแทน R2 และ migrate ให้อัตโนมัติ
4. ต้องรันจากโฟลเดอร์ที่**ไม่มี** `.env` ของจริง (สคริปต์อ่าน `.env` จากโฟลเดอร์ปัจจุบัน)

หน้าเว็บ
1. Node 20+, `npm install`
2. `npx vite --port 5173` แล้วเปิด `http://localhost:5173/Grovi-cropmonitoring/` · แอดมินที่ `http://localhost:5173/admin`
3. ตั้ง URL ของ API ให้ชี้ `http://127.0.0.1:8000` (ดู `src/config/api.ts`)

## 8. การทดสอบ

เซิร์ฟเวอร์ (pytest, ต้องมีฐานข้อมูลทดสอบแยก): ไฟล์ `test_*.py` ที่ราก repo
- ชุดหลัก: `test_project_roles.py` (สิทธิ์ทั้งหมด การโอนเจ้าของ migration), `test_projects.py`, `test_security.py` (รวมอายุโทเคน 3 ชม.), `test_served_layers.py`, `test_mae_kha_bundle.py`, `test_map_detail.py`, `test_layer_*`, `test_terrain_bundle.py`, `test_raster_tiler.py`, `test_rice_admin_only.py`
- `test_surface_dsm.py` (2026-12-15): พื้นผิวบน ลงทะเบียน/แทน/เลิกใช้/เปลี่ยนชื่อ สิทธิ์ (เขียนได้เฉพาะ System admin, อ่าน Viewer ขึ้นไป, ต่ำกว่านั้นได้ null) รูปคำตอบ `/terrain` และ bundle sync ไม่แตะแถว `dsm`
- `test_auth.py`, `test_rbac.py` ยิงเซิร์ฟเวอร์จริงที่ `127.0.0.1:8000` และสร้างบัญชี — อย่ารันกับเซิร์ฟเวอร์จริง
- งานความปลอดภัย (2026-12-18): `test_hardening_auth.py` (ล็อกอิน จำกัดการลอง ช่องตรวจรหัสผ่าน กติการหัสผ่าน Google จัดการผู้ใช้), `test_hardening_edge.py` (กุญแจเซ็นโทเคน IP จริง ขนาดคำขอ CORS `/docs` หัวความปลอดภัย), `test_hardening_projects.py` (เพดานผู้แจ้ง รายการจุด อายุลิงก์ ZIP รูป), `test_hardening_files.py` (GeoTIFF/GeoPackage/ชนิดไฟล์ที่นำเข้า), `test_hardening_data.py` (RLS บันทึกความปลอดภัย การลบข้อมูลเก่า สคริปต์) — รันผ่านตัวรันเทสต์ที่ใช้ฐานข้อมูลทดสอบในเครื่อง
- ผลล่าสุด (2026-12-10): ผ่านทั้งหมด ~407 ข้อ · (2026-12-18 หลังรอบแก้ที่ 3): 592 ผ่าน 2 ข้าม ไม่มีข้อตก

หน้าเว็บ
- `npx tsc -b` (ตรวจ type), `npx vite build`
- Jest: `src/features/projects/*.test.ts`, `src/features/admin/*.test.ts` (คิวออฟไลน์ สิทธิ์ ป้ายสิทธิ์ ตัวอักษร avatar) และ `src/features/projects/map/*.test.ts` (ระยะตามแนวคลอง; `demFallback.test.ts`: พื้นผิวบนก่อน → ภูมิประเทศ → 404; เครื่องมือแผนที่ `measure.test.ts`: UTM 47N เทียบ proj4, พื้นที่/ระยะ, ไร่-งาน-ตร.วา, อ่านค่าที่พิมพ์ในช่อง "ไปที่", ตำแหน่งป้ายวัดที่หลบปุ่ม/แผง `placeLabel`/`placeAlong`) — ~138 ข้อ (ตั้งแต่ 2026-12-18 สาขาแปลภาพพืชเพิ่ม `src/setupTests.ts` แล้ว `npx jest` ใช้ config ใน repo ได้)
- `src/lib/*.test.ts` (2026-12-18): `errorSummary` (console ไม่มีโทเคน/รหัสผ่าน), `sameOrigin` (แนบโทเคนเฉพาะ API), `signOutCleanup` (ล้าง/คงสถานะมุมมองเมื่อออกจากระบบ/หมดเวลา), `busyRetry` (ลองใหม่ 1 ครั้งเมื่อได้ 503 + Retry-After) · รวมทั้งหมด 197 ข้อ ผ่าน (รันด้วย config แยกที่ใช้ `testEnvironment: node` และ ts-jest เพราะ config ใน repo ยังเสีย)
- ทดสอบในเบราว์เซอร์: ใช้สคริปต์ Playwright ทดสอบทุกสิทธิ์บนคอม (1366×768) และมือถือ (390×844) — สคริปต์อยู่นอก repo
- ข้อควรระวังในสคริปต์: `page.evaluate(() => map.jumpTo(...))` ห้ามคืนค่าออบเจกต์แผนที่ (jumpTo/flyTo/easeTo คืน `map` เอง) — Playwright จะพยายามแปลงทั้งออบเจกต์ แท็บค้าง CPU 100% เหมือนเว็บค้าง (2026-12-14 เคยเข้าใจผิดว่าเป็นบั๊กของแผนที่ 3 มิติ) ให้เขียน `() => { map.jumpTo(...); }`

## 9. ดีพลอย

ขั้นตอนทั่วไป
1. รวมงานเข้า branch `main` ของแต่ละ repo (push แบบ fast-forward เท่านั้น)
2. **เซิร์ฟเวอร์ก่อน** แล้วค่อยหน้าเว็บ (หน้าเว็บใหม่อาจเรียก API ใหม่)
3. Render สร้าง Docker image ใหม่ → รัน migration (`alembic upgrade head`) → เริ่มเซิร์ฟเวอร์ (ตรวจ: `https://grovi-backend.onrender.com/health` ตอบ 200 และ `version` เป็น 7 ตัวแรกของ commit ที่เพิ่งรวม — ตั้งแต่ 2026-12-18 เซิร์ฟเวอร์จริงไม่เปิด `/openapi.json` แล้ว ใช้ `version` แทน)
4. Vercel build หน้าเว็บใหม่ (ตรวจ: Vercel → Deployments รายการบนสุดเป็น Ready และไฟล์ `assets/index-*.js` ในหน้าแรกเปลี่ยนชื่อ)
5. ลองล็อกอินและเปิดโครงการ/หน้าแอดมินบนเว็บจริงหนึ่งรอบ

ก่อนดีพลอยที่มี migration ใหญ่: ควรสำรองฐานข้อมูล (มีสคริปต์ `scripts/db_backup.py` / `db_restore.py` ในเครื่องผู้พัฒนา — ไม่ได้อยู่ใน Git)

### 9.1 รายการตรวจ ดีพลอยงานความปลอดภัย 2026-12-18 (ทำตามลำดับ ทีละบรรทัด)

ดีพลอยแล้ว 2026-12-18 (รวมกับงานแปลภาพพืช: backend `011a606`, หน้าเว็บ `3d5ff49`) — เก็บไว้เป็นบันทึกและใช้ซ้ำได้ · ✅ = ผลที่ต้องเห็น ถ้าไม่เห็นให้หยุดแล้วถามผู้พัฒนา

**ก. ก่อนดีพลอย (ไม่มีผลกับผู้ใช้)**

1. ผู้พัฒนา: สำรองฐานข้อมูลจริงด้วย `scripts/db_backup.py` ในเครื่อง → ✅ ได้ไฟล์สำรองลงวันที่วันนี้ และเปิดดูได้ว่ามีตาราง `users`, `projects`, `project_points`
2. Supabase → โปรเจกต์ของ Grovi → **SQL Editor** → รัน `SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'public';` → ✅ ได้ชื่อเดียว (ปกติ `postgres`) — ถ้ามีอีกชื่อที่เป็นเจ้าของเฉพาะตาราง `spatial_ref_sys` (ตารางของส่วนเสริมแผนที่) ไม่นับ ไปต่อได้
3. Render → บริการ `grovi-backend` → **Environment** → ดูค่า `DATABASE_URL` ส่วนหลัง `postgresql://` ก่อน `:` (ชื่อผู้ใช้ฐานข้อมูล) → ✅ เป็น `postgres` หรือ `postgres.<รหัสโปรเจกต์>` ตรงกับข้อ 2 (ถ้าไม่ตรง เซิร์ฟเวอร์จะเปิด RLS ให้ตารางไม่ได้: หยุดแล้วถามผู้พัฒนา)
4. Supabase → **Project Settings → Data API** → เอา `public` ออกจาก **Exposed schemas** (หรือปิด **Enable Data API**) → Save → ✅ บันทึกสำเร็จ (แอป Grovi ไม่ได้ใช้ Data API ต่อฐานข้อมูลตรงผ่าน `DATABASE_URL` จึงไม่มีอะไรพัง)
5. Render → `grovi-backend` → **Environment** → ดู `SECRET_KEY`: ถ้ามีอยู่แล้วเป็นตัวอักษรสุ่มยาว ≥ 32 ตัว **ไม่ต้องแตะ** · ถ้าไม่มี สั้น หรือเป็นข้อความอ่านออก (ค่าตัวอย่าง) → ตั้งค่าใหม่ที่สุ่มจากคำสั่ง `python -c "import secrets; print(secrets.token_urlsafe(48))"` → Save → ✅ ค่าถูกบันทึก (ทุกคนต้องล็อกอินใหม่หนึ่งครั้งหลังดีพลอย)
6. Render → `grovi-backend` → **Settings** → ช่อง **Docker Command** → ✅ ว่าง (ถ้ามีค่าค้างอยู่ให้ลบแล้ว Save ไม่งั้นการอัปเดตฐานข้อมูลตอนดีพลอยจะไม่รัน) · **ตอนนี้ห้ามลบ `ADMIN_USERNAME` / `ADMIN_PASSWORD`**: เซิร์ฟเวอร์รุ่นปัจจุบันยังใช้สองค่านี้ ถ้าลบก่อนดีพลอย มันจะกลับไปใช้รหัสตั้งต้นที่อยู่ในซอร์สโค้ด (ใครก็รู้ได้) ให้ลบที่ข้อ 14ก หลังเซิร์ฟเวอร์รุ่นใหม่ขึ้นแล้ว
7. Render → Environment → ดู `CORS_ALLOWED_ORIGINS`: ลบรายการที่มี `trycloudflare` ออก (ค่าว่างได้ เว็บจริงอยู่ในโค้ดแล้ว) → ✅ เหลือเฉพาะโดเมนเว็บของเรา หรือว่าง
8. Render → Environment → ถ้ามี `GROVI_DEV_MODE` ให้ลบ (ไม่มีผลบนเซิร์ฟเวอร์จริงอยู่แล้ว แต่ไม่ควรมี) → ✅ ไม่มีในรายการ (ตัวแปรใหม่ `PASSWORD_GATE_SLOTS`, `MAX_REQUEST_BODY_MB`, `RETENTION_PURGE` ไม่ต้องตั้ง ใช้ค่าเริ่มต้น)
9. เว็บจริงปัจจุบัน → `/admin/login` → ล็อกอินด้วยบัญชีผู้ดูแลระบบ → Users Management → ✅ มีผู้ดูแลระบบ (Role admin) สถานะใช้งาน อย่างน้อย 1 คนที่คุณรู้รหัสผ่าน และ**ไม่ใช่**รหัสที่ได้มาตอนติดตั้งระบบครั้งแรก (ค่า `ADMIN_PASSWORD` เดิม) — ถ้ายังใช้รหัสนั้น ให้แก้ผู้ใช้ → ตั้งรหัสผ่านใหม่ ตอนนี้เลย (หลังดีพลอยรหัสนั้นจะถูกปฏิเสธ และบัญชีผู้ดูแลระบบเข้าด้วย Google แทนไม่ได้)

**ข. ดีพลอยเซิร์ฟเวอร์**

10. ผู้พัฒนา: รวม `sec/hardening-2026-12-18` ของ `grovi-backend` เข้า `main` แล้ว push → ✅ Render → `grovi-backend` → Events ขึ้น Deploy ใหม่
11. Render → Logs ระหว่างดีพลอย → ✅ เห็น `Running upgrade … -> b2d4f6a8c0e1` และ `-> c3e5a7b9d1f3` ตามด้วยบรรทัด `DB lockdown: … owned without RLS: none; … open to anon/authenticated: none` และ**ไม่มี**บรรทัด `MIGRATIONS FAILED` หรือบรรทัดที่ขึ้นต้น `CRITICAL:` (ถ้ามี `CRITICAL: SECRET_KEY …` = ข้อ 5 ยังไม่เสร็จ; `CRITICAL: DB lockdown incomplete` = ส่งบรรทัดนั้นให้ผู้พัฒนา)
12. เบราว์เซอร์ → `https://grovi-backend.onrender.com/health` → ✅ ตอบ JSON มี `"version"` เท่ากับ 7 ตัวแรกของ commit ที่ push
13. เบราว์เซอร์ → `https://grovi-backend.onrender.com/docs` → ✅ ไม่พบหน้า (404)
14. เบราว์เซอร์ → `https://grovi-backend.onrender.com/tunnel/status` → ✅ ไม่พบหน้า (404)
14ก. **หลังข้อ 12 ผ่านแล้วเท่านั้น**: Render → Environment → ลบ `ADMIN_USERNAME` และ `ADMIN_PASSWORD` (ถ้ามี) → Save → ✅ ไม่มีสองตัวนี้ในรายการ (เซิร์ฟเวอร์รุ่นใหม่ไม่ใช้แล้ว; Render จะเริ่มเซิร์ฟเวอร์ใหม่อีกรอบ รอ `/health` ตอบแล้วค่อยไปต่อ)

**ค. ดีพลอยหน้าเว็บ**

15. ผู้พัฒนา: รวม `sec/hardening-2026-12-18` ของ `grovi-frontend1` เข้า `main` แล้ว push → ✅ Vercel → Deployments รายการบนสุด Ready
16. เปิด `https://grovi-frontend1.vercel.app/Grovi-cropmonitoring/` → กด F12 → แท็บ Network → คลิกคำขอแรก (หน้าเว็บ) → Response Headers → ✅ มี `content-security-policy`, `x-frame-options: DENY`, `x-content-type-options: nosniff`

**ง. ตรวจหลังดีพลอย (ใช้บัญชีทดสอบ ไม่ใช่บัญชีจริงของคนอื่น)** — เปิด F12 → แท็บ Console ค้างไว้ตลอด

17. ล็อกอินด้วยชื่อผู้ใช้+รหัสผ่าน → ✅ เข้าหน้ารายการโครงการ
18. ออกจากระบบ แล้วกดปุ่ม Google ด้วยบัญชี Google ที่**ผูกไว้แล้ว** หรืออีเมลที่ยังไม่มีบัญชีใน Grovi (ห้ามใช้อีเมลของบัญชีที่มีรหัสผ่านที่ยังต้องใช้: ใช้ Google ครั้งแรกจะลบรหัสผ่านของบัญชีนั้น) → ✅ ปุ่มขึ้นและล็อกอินได้ (ข้อนี้ยังไม่เคยทดสอบกับ Google จริง)
19. เปิดโครงการ → แท็บแผนที่ → ✅ แผนที่พื้นหลัง ชั้นข้อมูล หมุด ขึ้นครบ; สลับแผนที่พื้นหลังทุกแบบได้
20. กด 3D → ✅ ภูมิประเทศขึ้น (และสลับพื้นผิวบนได้ถ้ามี)
21. แท็บจุดสำรวจ → เปิดจุดที่มีรูป → ✅ รูปขึ้น, Street View ขึ้น, ภาพถนนใกล้จุดขึ้น
22. เพิ่มจุดทดสอบพร้อมรูป 1 รูป → ✅ บันทึกได้ รูปขึ้น (แล้วลบจุดทดสอบ)
23. แท็บชั้นข้อมูลและไฟล์ → ดาวน์โหลดไฟล์ในคลัง 1 ไฟล์ → ✅ ได้ไฟล์
24. ภาพรวม → ส่งออกด่วน → รูป ZIP → ✅ ได้ไฟล์ ZIP
25. หน้า `/admin` → Users Management และ Security Logs → ✅ เปิดได้ เห็นรายการ
26. แท็บ Console → ✅ ไม่มีข้อความสีแดงเรื่อง `Content-Security-Policy` (ถ้ามี ให้คัดลอกส่งผู้พัฒนา); ข้อความที่ขึ้นต้น `[Report Only]` ไม่ทำให้อะไรพัง แต่ให้จดชื่อโดเมนในข้อความส่งผู้พัฒนา (ใช้ปรับ CSP ฉบับเต็มก่อนบังคับใช้)

### 9.2 ถอยกลับ (rollback) งาน 2026-12-18

- **หน้าเว็บ**: Vercel → Deployments → เวอร์ชันก่อนหน้า → "Promote to Production" (Instant Rollback) — ทำได้ทันที ไม่กระทบข้อมูล
- **เซิร์ฟเวอร์: ให้แก้ไปข้างหน้า (fix forward) แทนการถอย** — image รุ่นก่อนงานนี้เริ่มด้วย `alembic upgrade head && uvicorn …` ซึ่งล้มบนฐานข้อมูลที่ migrate แล้ว (รุ่นเก่าไม่รู้จัก migration ใหม่) เซิร์ฟเวอร์จึงไม่เริ่ม
- ถ้าจำเป็นต้องถอยจริง (ทำตามลำดับ): 1) Render → `grovi-backend` → Settings → **Docker Command** ตั้งเป็น `sh -c "uvicorn main:app --host 0.0.0.0 --port ${PORT:-10000}"` (ต้องครอบด้วย `sh -c` เพื่อให้ `$PORT` ถูกแทนค่าแน่นอน; ข้าม migration; รุ่นเก่าทำงานบนฐานข้อมูลใหม่ได้เพราะ migration ใหม่แค่เพิ่มของ) → Save 2) Events/Deploys → เลือกดีพลอยก่อนหน้า → Rollback → ✅ `/health` ตอบ 200 3) หลังแก้ไปข้างหน้าเสร็จ **ลบ Docker Command ที่ตั้งไว้ออก** (ไม่งั้น migration ครั้งต่อไปจะไม่รัน)
- ทางสุดท้ายเท่านั้น: ผู้พัฒนารัน `alembic downgrade a9c1e3f5b7d9` จาก image รุ่นใหม่ก่อนถอย — ลบตาราง `security_log_anchors` และคอลัมน์ `subject_ref` ที่สายแฮชของบันทึกความปลอดภัยรุ่นใหม่ใช้ (RLS ยังเปิดอยู่ ไม่กระทบแอป)
- image รุ่นใหม่เริ่มผ่าน `scripts/start.sh` → `scripts/migrate_on_start.py`: ถ้าฐานข้อมูลอยู่ที่ migration ที่โค้ดไม่รู้จัก (ดีพลอยรุ่นใหม่กว่าแล้วถอยกลับมา) จะเขียนบรรทัด `MIGRATIONS SKIPPED: …` แล้วเริ่มเซิร์ฟเวอร์ต่อ; ความผิดพลาดอื่นของ migration เขียน `MIGRATIONS FAILED …` และไม่เริ่ม · ตั้งแต่ 2026-12-19: ข้อความของ alembic ขึ้นใน log ทันที (เดิมขึ้นตอนจบ), คำสั่ง migration ที่รอ lock เกิน `MIGRATE_LOCK_TIMEOUT` (ค่าเริ่ม `60s`) จะล้ม และทั้งขั้นถูกตัดที่ `MIGRATE_TIMEOUT_S` (ค่าเริ่ม 420 วินาที; เดิมค้างจน Render ตัดที่ 15 นาทีโดยไม่มี log — ดีพลอย `08955bb` ครั้งแรกเป็นแบบนี้) แล้วเขียน `MIGRATIONS TIMED OUT …`; เมื่อล้มทุกแบบจะมีบรรทัด `DB session with an open transaction: pid=… state=… app=… xact_age_s=… locks=…` บอกว่า session ไหนถือ lock อยู่ (ไม่มีข้อความคำสั่ง SQL) — ถ้าเป็น `idle in transaction` ที่ค้างนาน ให้เจ้าของปิดใน Supabase → SQL Editor ด้วย `select pg_terminate_backend(<pid>);` แล้วดีพลอยใหม่ — การถอยครั้งต่อ ๆ ไป (ระหว่าง image ที่มี `start.sh`) จึงไม่ต้องตั้ง Docker Command
- ข้อห้ามเดิม: **ไม่ควร downgrade migration `d7f9b1c3e5a7` บนฐานข้อมูลจริง** เพราะจะลบป้ายเผยแพร่และสถานะตรวจ ทำให้รายงานที่ยังไม่อนุมัติโผล่ให้ทุกคนเห็น

## 10. ความปลอดภัย

หลักการ
- JWT access token อายุ 3 ชม. + refresh token (คุกกี้ httpOnly, หมุนเวียน, ตรวจจับการใช้ซ้ำ; ข้ามโดเมนไม่ทำงานโดยตั้งใจ ดูหัวข้อ 11) · หน้า `/admin/login` ของเว็บใช้การล็อกอินปกติ (`/auth/login`) อายุ 3 ชม. เท่ากัน · เข้าหน้าแอดมินได้ด้วยสิทธิ์ `dashboard:view`
- `auth_version` ในผู้ใช้: เปลี่ยนรหัส/สิทธิ์/สถานะแล้วโทเคนเก่าใช้ไม่ได้ทันที
- สิทธิ์บังคับที่เซิร์ฟเวอร์ ข้อมูลที่ไม่มีสิทธิ์เห็นถูกตัดออกจากคำตอบ (รวมรายชื่อผู้แจ้ง รูป และชั้นข้อมูล internal/restricted)
- รูปและไฟล์เข้าถึงผ่าน signed URL อายุสั้น
- กฎทีม: ห้าม commit คีย์/รหัส, ห้ามใส่ข้อมูลส่วนบุคคลในชั้นข้อมูล รายงาน เทสต์ และภาพ

### 10.1 งานเพิ่มความปลอดภัย 2026-12-18 (ดีพลอยแล้ว 2026-12-18: backend 011a606, หน้าเว็บ 3d5ff49)

ตรวจทั้งระบบแล้วแก้ในเครื่อง สองรอบ (รอบสองแก้ตามผู้ตรวจอิสระ) · ผู้ใช้เห็นอะไรเปลี่ยน: FEATURES.md หัวข้อ 11 · ขั้นตอนดีพลอย: หัวข้อ 9.1

**ล็อกอินและบัญชี (เซิร์ฟเวอร์)**
- ลบ endpoint ที่หน้าเว็บไม่ได้ใช้: `/admin/login`, `/admin/verify` (ล็อกอินแอดมินแบบแยกที่ใช้ `ADMIN_USERNAME`/`ADMIN_PASSWORD` และออกโทเคน 8 ชม.), `/tunnel/*` (หน้าทดลองเก่า เปิดโดยไม่ต้องล็อกอิน) และแพ็กเกจ psutil
- เซิร์ฟเวอร์จริงไม่เปิด `/docs`, `/redoc`, `/openapi.json` (เปิดเฉพาะในเครื่องผู้พัฒนา) · ตรวจเวอร์ชันที่ดีพลอยที่ `/health` → `version`
- จำกัดการลองล็อกอิน (`core/limiter.py`): ต่อที่อยู่+บัญชี 5/นาที และ 15/ชม. · ต่อที่อยู่ 30/นาที (ล็อกอินและสมัครนับรวมกัน) · ต่อบัญชี 100/ชม. (ทุกที่อยู่รวมกัน) · สมัคร 3/นาที ต่อที่อยู่ — นับแบบหน้าต่างเลื่อน ตอบ 429 + `Retry-After`; พิมพ์ชื่อผู้ใช้หรืออีเมลก็ลงถังเดียวกัน (ชื่อที่ไม่มีในระบบใช้แฮชของข้อความ); ครั้งที่ถูกปฏิเสธที่ระดับ "ที่อยู่+บัญชี" ไม่นับเข้าถังของบัญชี ที่อยู่เดียวจึงใช้ได้ไม่เกิน 15 จาก 100 ต่อชั่วโมง คนแปลกหน้าที่เดียวล็อกบัญชีเราไม่ได้ · ถ้ามีคนใช้หลายเครือข่ายยิงจนถังของบัญชีเต็ม (IPv6 ทำได้ง่าย) เครื่อง/เครือข่ายที่เคยเข้าบัญชีนั้นสำเร็จใน 30 วันที่ผ่านมา (ดูจาก `security_logs`; IPv6 เทียบ /64) ยังเข้าได้ และไม่ถูกนับในถังบัญชี แต่ยังติด 5/นาที 15/ชม. ของตัวเอง ส่วนเครื่องที่ไม่เคยเข้าหรือไม่ได้เข้าเกิน 30 วันต้องรอ — **ควรมีบัญชีผู้ดูแลระบบสำรองอีก 1 บัญชี** (บัญชีผู้ดูแลระบบเข้าด้วย Google แทนไม่ได้)
- "ที่อยู่" = IPv4 เต็ม หรือ IPv6 ทั้งเครือข่าย /64 (บันทึกความปลอดภัยยังเก็บที่อยู่เต็ม) · ที่อยู่จริงอ่านจาก `CF-Connecting-IP` บนเซิร์ฟเวอร์จริงเท่านั้น (**ระบบต้องอยู่หลัง Cloudflare** อย่างที่ Render เป็นอยู่; ถ้าย้ายไปที่อื่นต้องแก้ `core/middleware.py`)
- ช่องตรวจรหัสผ่าน (password gate, `core/auth.py`): ตรวจพร้อมกันได้ `PASSWORD_GATE_SLOTS` ช่อง (ค่าเริ่มต้น 4) คนที่เกินรอได้ 10 วินาที แล้วได้ 503 + `Retry-After: 10` → หน้าเว็บรอแล้วลองให้เอง 1 ครั้ง (`src/lib/busyRetry.ts`, รอไม่เกิน 10 วินาที) · รหัสผ่านใหม่ใช้ argon2id 19 MiB 2 รอบ (ค่าขั้นต่ำของ OWASP) แฮชเก่า (64 MiB) ยังใช้ได้และถูกแปลงเมื่อล็อกอินครั้งถัดไป
- รหัสผ่านแอดมินเริ่มต้นเก่า (เคยอยู่ในซอร์สโค้ด เปิดเผยแล้ว): บนเซิร์ฟเวอร์จริงล็อกอินด้วยรหัสนั้นถูกปฏิเสธ (403 ข้อความไทย/อังกฤษ) ไม่ออกโทเคน และเขียนบันทึก CRITICAL · ในเครื่องผู้พัฒนาให้ผ่านแต่บันทึกไว้ · กู้คืน: ให้ผู้ดูแลระบบคนอื่นตั้งรหัสใหม่ในหน้าแอดมิน หรือ `scripts/set_password.py` (ดู 10.2)
- กุญแจเซ็นโทเคน: บนเซิร์ฟเวอร์จริง ถ้า `SECRET_KEY` ว่างหรือเป็นค่าที่อยู่ในซอร์สโค้ด/`.env.example` จะไม่ใช้ค่านั้น แต่ใช้กุญแจที่คำนวณจาก `DATABASE_URL` (HMAC-SHA256; เหมือนเดิมทุกครั้งที่รีสตาร์ท จึงไม่หลุด แต่เปลี่ยน `DATABASE_URL` = ทุกคนหลุด) และเขียนบรรทัด `CRITICAL: SECRET_KEY …` ใน log ทุกครั้งที่เริ่ม · ไม่มีทั้งสองค่า → กุญแจสุ่มต่อการเริ่มหนึ่งครั้ง (รีสตาร์ทแล้วทุกคนหลุด) · ยังควรตั้ง `SECRET_KEY` จริงเสมอ · สั้นกว่า 32 ตัว → ใช้ได้แต่เตือน
- Google: ล็อกอิน Google ครั้งแรกกับบัญชีที่มีอีเมลเดียวกันและมีรหัสผ่าน → ผูกบัญชี ลบรหัสผ่าน และออกจากระบบทุกเครื่อง คำตอบมี `password_removed: true` แล้วหน้าเว็บขึ้นหน้าต่างแจ้งหนึ่งครั้ง · บัญชีผู้ดูแลระบบไม่ผูกอัตโนมัติ (409) · อีเมลเดียวกันหลายบัญชี → ไม่ผูก (409)
- สมัคร/ตั้งรหัส: ชื่อผู้ใช้ `admin` สงวนไว้ · อีเมลเก็บตัวพิมพ์เล็กและห้ามซ้ำแบบไม่สนตัวพิมพ์ · รหัสผ่าน 8–128 ตัว ห้ามอยู่ใน `config/common_passwords.txt` (6,629 รายการ สร้างเองในโปรเจกต์ ไม่ได้ดาวน์โหลดจากที่อื่น) ห้ามมีชื่อผู้ใช้หรือชื่อหน้า @ ของอีเมล (ส่วนที่ยาว ≥ 3 ตัว)
- จัดการผู้ใช้ (`routers/dashboard.py`): ต้องมีผู้ดูแลระบบที่ใช้งานอยู่อย่างน้อย 1 คนเสมอ (ตรวจภายใต้ advisory lock ระดับ transaction: ผู้ดูแล 2 คนลดสิทธิ์/ปิดกันพร้อมกันไม่ได้) · ลดสิทธิ์/ปิด/ลบตัวเองไม่ได้ · ลบผู้ใช้ได้แล้ว (เดิม error 500) แต่ถ้ายังมีแปลง/ข้อมูลสำรวจข้าว → 409 ให้ปิดใช้งานแทน · เปลี่ยนรหัส/สิทธิ์ระบบ/สถานะ/ยกเลิก Google = ออกจากระบบทุกเครื่อง · "ออกจากระบบทุกเครื่อง" มีผลทันที
- บันทึกความปลอดภัย (`security_logs`): เพิ่มเหตุการณ์ เปลี่ยนสิทธิ์/สถานะ สร้าง/ลบผู้ใช้ สมาชิกโครงการ ส่งออกข้อมูลและรูป ลบโครงการ/ไฟล์ · ล็อกอินไม่สำเร็จเก็บชื่อที่พิมพ์เป็นแฮชสั้น · ข้อความยาวสุด 1,000 ตัว · แต่ละแถวต่อสายแฮชกับแถวก่อนหน้า (แก้/ลบย้อนหลังแล้วตรวจเจอ) มี `subject_ref` (แฮชของรหัสผู้ใช้ ใช้ตรวจได้แม้ลบผู้ใช้แล้ว) · ตรวจทั้งสายด้วย `scripts/verify_security_log.py` (อ่านอย่างเดียว)

**ขอบของระบบ (เซิร์ฟเวอร์)**
- CORS: เว็บจริง + preview ของทีมบน Vercel (`grovi-frontend1-…-bigbossmskubs-projects.vercel.app`) + ค่าใน `CORS_ALLOWED_ORIGINS` เท่านั้น · ไม่รับ `trycloudflare` อีก · ให้เบราว์เซอร์อ่าน `X-Grovi-Truncated` และ `Retry-After` ได้
- ขนาดข้อมูลต่อคำขอ: 2 MB (`MAX_REQUEST_BODY_MB`) · นำเข้าชั้นข้อมูล = เพดานไฟล์เวกเตอร์ + 1 MB · นำเข้าแปลงข้าว 16 MB · อัปโหลดรูป/ไฟล์ไปที่เก็บไฟล์ไม่เกี่ยว · เกิน → 413 พร้อมข้อความบอกขนาดสูงสุด
- หัวความปลอดภัยของ API: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`; คำตอบ JSON ที่ต้องล็อกอินมี `Cache-Control: no-store`
- error 500 ตอบเป็น JSON ผ่าน CORS และหัวความปลอดภัย (หน้าเว็บอ่านได้ จึงขึ้น "เกิดข้อผิดพลาดจากเซิร์ฟเวอร์" ไม่ใช่ "ตรวจสอบอินเทอร์เน็ต")
- ไม่มีโทเคน → 401 (เดิม 403) · ข้อความ error บางจุดที่เคยส่งรายละเอียดภายในของเซิร์ฟเวอร์กลับไป ตอนนี้ส่งข้อความกลาง ๆ (รายละเอียดอยู่ใน log ของเซิร์ฟเวอร์)

**โครงการและไฟล์ (เซิร์ฟเวอร์, `routers/projects.py`)**
- ผู้แจ้ง (contributor): รายงานรอตรวจได้ไม่เกิน 60 ต่อโครงการ · ช่องรูปใหม่ในรายงานรอตรวจไม่เกิน 200 ต่อ 10 นาที (ทุกโครงการรวมกัน; รอบแรกตั้ง 40 แล้วเพิ่มเพื่อไม่ให้รายงานค้างบนเซิร์ฟเวอร์โดยไม่มีรูปนาน) บวกเพดานเดิม 12 รูปต่อจุด · กดยืนยันรูปซ้ำตอนเน็ตไม่ดี: คำขอที่สองรอคำขอแรก รูปไม่หาย · เกิน → 429 พร้อมรหัส หน้าเว็บเก็บไว้ในคิวและส่งเองภายหลัง · Editor ขึ้นไปไม่ถูกจำกัด
- รายการจุด (`GET /projects/{id}/points`) ส่งไม่เกิน 5,000 จุดล่าสุด (ตามเวลาที่สำรวจ) **บวกรายงานรอตรวจทุกรายการที่ผู้เรียกเห็นได้** (ผู้ตรวจไม่พลาดรายงานเก่า และรายงานที่ไม่มีใครเห็นไม่ค้างนับในเพดาน 60) ถ้าถูกตัดมีหัว `X-Grovi-Truncated: 1` และหน้าเว็บขึ้นข้อความ
- อายุลิงก์ (`services/project_storage.py`, `routers/projects.py`): ดาวน์โหลดไฟล์ในคลัง 15 นาที · ไฟล์แผนที่ (ราสเตอร์ ภูมิประเทศ/พื้นผิวบน แผนที่ละเอียด PMTiles) 6 ชม. (นานกว่าเวลาล็อกอิน แผนที่ 3 มิติ/ภาพโดรนจึงไม่ขาดระหว่างใช้) · ดูรูป 1 ชม. · อัปโหลดรูป 15 นาที · ลิงก์ ZIP รูป 5 นาที
- ZIP รูป: ทีละชุดต่อผู้ใช้ และพร้อมกัน 2 ชุดทั้งระบบ · สูงสุด 500 รูปต่อชุด · ตอนขอลิงก์ (`/export/photos-link`) ตอบ 429 `zip_running` หรือ 503 `zip_busy` + `Retry-After: 30` ซึ่งหน้าเว็บแสดงเป็นข้อความ · ตอนเบราว์เซอร์เปิดลิงก์ ถ้าถูกปฏิเสธ (401 หมดอายุ, 429, 503) และคำขอรับ HTML ได้ ตอบหน้า HTML เล็ก ๆ ไทย/อังกฤษ (ไม่มีสคริปต์หรือไฟล์ภายนอก) สถานะและ `Retry-After` เดิม ให้กดย้อนกลับแล้วลองใหม่; คำขอแบบ API ยังได้ JSON
- ชั้นข้อมูล Restricted ที่ยกเป็นแม่แบบยัง Restricted; ไฟล์ของชั้น Restricted ที่ถูกลบยังจำกัดสิทธิ์ · ผู้ที่อ่านชั้นแนวคลองไม่ได้ไม่เห็นความยาว/ความครอบคลุมตามแนวคลองในแดชบอร์ด
- นำเข้าไฟล์: งานแปลงราสเตอร์รับเฉพาะ GeoTIFF/COG จริง (กันไฟล์ GDAL VRT ที่อ่านไฟล์อื่นในเซิร์ฟเวอร์) · ตัวอ่านเวกเตอร์ถูกตรึงตามชนิดไฟล์ (นามสกุลไม่ตรงเนื้อไฟล์ไม่รับ) · GeoPackage ตรวจล่วงหน้าแบบมีเวลาจำกัด; view มาตรฐานที่ QGIS/GDAL สร้าง (`st_spatial_ref_sys`, `spatial_ref_sys`, `st_geometry_columns`, `geometry_columns`) ผ่าน แต่ชั้นข้อมูลที่เป็น SQL view ไม่รับ พร้อมบอกชื่อชั้นและวิธีแก้ (QGIS: Export → Save Features As… → GeoPackage) · ภาพถนน KartaView ใช้แคชร่วมเป็นช่องราว 110 ม. และจำกัดคำขอไปภายนอก

**ฐานข้อมูลและเครื่อง (เซิร์ฟเวอร์)**
- Supabase: เปิด Row Level Security ทุกตารางใน `public` และถอนสิทธิ์ `anon`/`authenticated` (migration `c3e5a7b9d1f3` และทำซ้ำทุกครั้งที่เซิร์ฟเวอร์เริ่ม) — ทำทีละตาราง ทีละคำสั่ง แต่ละคำสั่ง commit เอง (ถอนสิทธิ์ก่อน แล้วเปิด RLS) รอ lock ไม่เกิน 3 วินาที ตารางที่ไม่ว่างลองซ้ำ 3 รอบห่าง 2 วินาที ที่เหลือทำตอนเริ่มครั้งถัดไป; ถ้ายังเปิดอยู่ log มี `CRITICAL: DB lockdown incomplete` (แก้: รีสตาร์ตบริการช่วงคนใช้น้อย หรือรัน `python scripts/init_db.py --allow-remote-database` จาก Shell ของ Render) — แอปต่อฐานข้อมูลตรงด้วยเจ้าของตาราง RLS จึงไม่กระทบการใช้งาน แต่ปิดทางเข้าผ่าน Data API ของ Supabase
- ลบข้อมูลเก่าอัตโนมัติ (`services/retention.py`): เริ่มไม่กี่นาทีหลังเซิร์ฟเวอร์เริ่ม แล้วทุก 24 ชม. — บันทึกความปลอดภัยและกิจกรรมเก่ากว่า 365 วัน, refresh token ที่หมดอายุเกิน 30 วัน · ปิดด้วย `RETENTION_PURGE=0`
- สคริปต์ที่แก้ฐานข้อมูลปฏิเสธฐานข้อมูลที่ไม่ใช่เครื่องตัวเอง เว้นแต่ใส่ `--allow-remote-database` · ลบสคริปต์อันตราย/ใช้ครั้งเดียว: `reset_db.py`, `fix_db.py`, `fix_email.py`, `scratch_task.py`
- Docker: รันด้วยผู้ใช้ `app` ที่ไม่ใช่ root · โค้ดเป็นของ root ผู้ใช้ `app` แก้ไม่ได้ · เขียนได้เฉพาะ `/app/survey_storage` และ `/tmp` (โฟลเดอร์บ้านและแคชอยู่ที่ `/tmp/app-home`) · ไม่มีคอมไพเลอร์ใน image · เริ่มผ่าน `scripts/start.sh` (หัวข้อ 9.2)
- อัปเกรด: FastAPI 0.125 / Starlette 0.50 / python-multipart 0.0.32 / Pillow 12.3 / python-jose 3.5 / requests 2.32.5 / python-dotenv 1.2.2; ลบ aiohttp · Pillow เปิดได้เฉพาะ JPEG/WebP ตอนวัดรูปที่ล้างข้อมูลแล้ว

**หน้าเว็บ**
- หัวความปลอดภัย (`vercel.json`): CSP แบบบังคับเฉพาะส่วนที่ปลอดภัย (`script-src`, `object-src`, `base-uri`, `form-action`, `frame-ancestors`, `frame-src`, `worker-src`) + CSP เต็มแบบ Report-Only (ยังไม่บังคับ แค่เตือนใน console), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`
- ถ้าเปลี่ยน `VITE_API_BASE_URL` (ที่อยู่ API) หรือเพิ่มแผนที่/บริการภายนอกใหม่ ต้องเพิ่มโดเมนใน `connect-src`/`img-src` ของ CSP ใน `vercel.json`
- ป๊อปอัปแผนที่สร้างข้อความด้วย DOM (ไม่ใช้ HTML ที่มาจากข้อมูล)
- แนบ token/คุกกี้เฉพาะคำขอที่ไปยัง origin ของ API ตรงตัว (`src/lib/sameOrigin.ts`)
- console ไม่พิมพ์ error ดิบ (ซึ่งมีโทเคนและข้อมูลคำขอ) ใช้ `errorSummary()` (`src/lib/errorSummary.ts`) ทุกที่ — **โค้ดใหม่ต้องทำแบบเดียวกัน**
- สถานะมุมมอง (ชั้นที่ซ่อน กลุ่มที่พับ ฯลฯ, `src/lib/signOutCleanup.ts`): ล้างเมื่อกดออกจากระบบ หรือเมื่อมีผู้ใช้อื่นล็อกอินต่อในเครื่อง · หลุดเพราะหมดเวลา → จำรหัสผู้ใช้ไว้ (`localStorage` `grovi.lastSubject`) แล้วล้างเฉพาะเมื่อคนที่ล็อกอินถัดไปเป็นคนอื่น · คิวออฟไลน์และร่างไม่ถูกล้าง
- Vite dev server ผูกกับ localhost เท่านั้น (ทดสอบด้วยมือถือในวง LAN: `npm run dev -- --host`)
- อัปเกรด: axios 1.22, react-router-dom 7.18.8, echarts 6.1, vite 7.3.8, postcss 8.5.35 · `maplibre-gl` ตรึงที่ 5.14.0 (แผนที่ 3 มิติพึ่งส่วนภายในของรุ่นนี้; ช่องโหว่ที่เหลือของรุ่นนี้เข้าไม่ถึงจากแอปนี้)
- ลบแพ็กเกจที่ไม่ได้ใช้: highcharts, highcharts-react-official, leaflet-side-by-side, leaflet-draw, react-leaflet, chart.js, react-chartjs-2, mapbox-gl-compare, @maplibre/maplibre-gl-geocoder, class-variance-authority · ลบไฟล์ที่ไม่มีใครใช้ (`New folder/HealthPage.tsx`, `dashboard_mockup.html`, `blacklist.code-workspace`, `source-data.csv`, `thai-administrative-division-full-my-sql.sql`, `thailand_address_mapping.json`)

### 10.2 กู้คืนรหัสผ่าน (`scripts/set_password.py`)

ใช้เมื่อไม่มีผู้ดูแลระบบคนไหนล็อกอินได้ (เช่น ผู้ดูแลคนเดียวยังใช้รหัสเริ่มต้นเก่า ซึ่งเซิร์ฟเวอร์จริงปฏิเสธ) — ถ้ายังมีผู้ดูแลระบบอีกคนล็อกอินได้ ให้ตั้งรหัสในหน้าแอดมินแทน (Users Management → แก้ผู้ใช้ → รหัสผ่านใหม่)
1. เปิดเชลล์ที่ต่อฐานข้อมูลจริงได้: Render → `grovi-backend` → **Shell** (`DATABASE_URL` ตั้งไว้แล้ว; ถ้าแผนของบริการไม่มีแท็บ Shell ใช้ทางถัดไป) หรือเครื่องผู้พัฒนาที่มีโค้ดเซิร์ฟเวอร์รุ่นนี้และตั้ง `DATABASE_URL` ชี้ฐานข้อมูลจริง
2. รัน `python scripts/set_password.py <ชื่อผู้ใช้หรืออีเมล> --allow-remote-database` (บน Render รันจากโฟลเดอร์ `/app`) → ✅ ถามรหัสใหม่สองครั้งโดยไม่แสดงบนจอ (ไม่รับรหัสเป็นอาร์กิวเมนต์ จึงไม่ค้างในประวัติคำสั่ง)
3. รหัสต้องผ่านกติการหัสผ่าน (รหัสเริ่มต้นเก่าอยู่ในรายการรหัสยอดนิยม ตั้งซ้ำไม่ได้) → ✅ บันทึกรหัสใหม่ บัญชีนั้นออกจากระบบทุกเครื่อง และมีแถว `PASSWORD_RESET_BY_SCRIPT` ในบันทึกความปลอดภัย (สคริปต์ไม่พิมพ์รหัสหรือแฮช)
4. ล็อกอินที่ `/admin/login` ด้วยรหัสใหม่ → ✅ เข้าได้

### 10.3 สิ่งที่ต้องตรวจเองหลังดีพลอย (ยังไม่มีตัวเก็บรายงาน CSP)
- CSP แบบ Report-Only ไม่มีที่ส่งรายงาน: แหล่งที่ขาดจะเห็นได้จาก console ของเบราว์เซอร์เท่านั้น (ข้อความ `[Report Only] Refused to …`) — ก่อนเปลี่ยน Report-Only เป็นบังคับ ให้เปิด F12 → Console บนเว็บจริงหรือ preview แล้วลองทีละอย่าง: ล็อกอิน Google, Street View ในรายละเอียดจุด, อัปโหลดรูปขึ้น R2, แผนที่พื้นหลังทุกแบบ (รวม MapTiler), แผนที่ 3 มิติ, ภาพถนนใกล้จุด, หน้าภาพรวม (สภาพอากาศ/น้ำ) → จดทุกโดเมนที่ขึ้นใน `[Report Only]` แล้วเพิ่มใน CSP เต็มก่อนบังคับ
- บน preview ของ Vercel: ข้อความ CSP error เรื่อง `vercel.live` (แถบเครื่องมือ/คอมเมนต์ของ Vercel) **เป็นเรื่องปกติ** แอปไม่ได้พัง (เว็บจริงไม่มีแถบนี้)
- ปุ่ม Google: สคริปต์ของ Google อ้างเฉพาะ `accounts.google.com/gsi/*` ซึ่ง CSP อนุญาตแล้ว แต่ยังไม่เคยล็อกอินจริงด้วย client id จริง → ลองบน preview หนึ่งครั้งก่อนดีพลอยจริง (ข้อ 18 ใน 9.1)

## 11. ปัญหาที่รู้อยู่ / ข้อจำกัด

| เรื่อง | รายละเอียด |
|---|---|
| ต่ออายุล็อกอินข้ามโดเมนไม่ทำงาน | หน้าเว็บ (vercel.app) กับ API (onrender.com) คนละโดเมน คุกกี้ refresh เป็น SameSite=Strict จึงไม่ถูกส่ง → หลุดเมื่อครบ 3 ชม. **ซึ่งเจ้าของระบบต้องการ** (เพื่อความปลอดภัย) ถ้าย้ายมาโดเมนเดียวกันในอนาคต การต่ออายุจะกลับมาทำงานและอยู่ได้ 30 วัน — ต้องจำกัดอายุใหม่ |
| Render แผนฟรี | เซิร์ฟเวอร์หลับเมื่อไม่มีคนใช้ เปิดครั้งแรกช้า (มี endpoint `/utils/health` ไว้ให้ cron ปลุก) |
| Guest | สิทธิ์ผู้ไม่ล็อกอินมีในระบบแต่ยังไม่เปิดใช้ |
| ข้อความ "Network Error" | ตอนออฟไลน์มีป้ายแดงภาษาอังกฤษจากการโหลดชั้นแนวคลองไม่สำเร็จ |
| รูปจุดตัวอย่าง | จุด M13/M14 ในข้อมูลตัวอย่างไม่มีไฟล์รูป |
| เทสต์หน้าเว็บ | config jest ใน repo ชี้ไฟล์ที่ไม่มี (ใช้ config แยก ดูหัวข้อ 8) |
| พื้นผิวบน (DSM) กับเซิร์ฟเวอร์รุ่นเก่า | แถว `kind = 'dsm'` ในฐานข้อมูลที่ถูกเซิร์ฟเวอร์รุ่นก่อน 2026-12-15 อ่าน จะโผล่เป็นชั้นข้อมูลแม่แบบแปลก ๆ ในรายการชั้น — ดีพลอยเซิร์ฟเวอร์ก่อนแล้วค่อยลงทะเบียนพื้นผิวบน และอย่าย้อนเซิร์ฟเวอร์กลับขณะยังมีแถว `dsm` (เลิกใช้ก่อน) |
| งานความปลอดภัย 2026-12-18: สิ่งที่ยังไม่ได้ทดสอบ | ไม่ได้ build Docker image จริง (เครื่องผู้พัฒนาไม่มี Docker) · ไม่ได้ทดสอบกับ R2 จริง, Google sign-in จริง, Supabase จริง · ยังไม่ได้ลอง role `anon`/`authenticated` จริงกับ RLS · ตรวจตามข้อ 17–26 ในหัวข้อ 9.1 หลังดีพลอย |
| CSP แบบ Report-Only ไม่มีตัวเก็บรายงาน | ต้องดูใน console ของเบราว์เซอร์เอง (หัวข้อ 10.3) |
| การจำกัดการล็อกอินเก็บในหน่วยความจำ | นับต่อหนึ่งโปรเซส: รีสตาร์ท/ดีพลอยแล้วนับใหม่ และถ้าเพิ่มจำนวนเครื่อง หรือตั้ง `WEB_CONCURRENCY` (ตัวแปรที่ uvicorn อ่าน) มากกว่า 1 ตัวเลขจะคูณตาม — ต้องไม่ตั้ง `WEB_CONCURRENCY` หรือตั้งเป็น 1 (ตอนนี้ 1 โปรเซส) |
| การล็อกอินยังเป็นงานแบบ sync | คนที่รอช่องตรวจรหัสผ่าน (สูงสุด 10 วินาที) ใช้เธรดของเซิร์ฟเวอร์ระหว่างรอ — ถ้ามีคนยิงล็อกอินพร้อมกันจำนวนมากจากหลายเครือข่าย คำขออื่นอาจช้าลงชั่วคราว (ดูงานค้าง) |
| เพดานไฟล์เวกเตอร์ไม่ตรงกัน | หน้าเว็บรับไฟล์เวกเตอร์ ≤ 50 MB แต่เซิร์ฟเวอร์รับตาม `PROJECTS_MAX_VECTOR_UPLOAD_MB` (ค่าเริ่มต้น 15 MB) — ไฟล์ 15–50 MB ได้ข้อความ "ไฟล์นำเข้าต้องไม่เกิน 15 MB" (มีมาก่อนงานความปลอดภัย) |
| "เข้าใช้ล่าสุด" ในหน้าแก้ผู้ใช้ | อ่านจากบันทึกความปลอดภัย ซึ่งลบเมื่อเก่ากว่า 365 วัน — ผู้ใช้ที่ไม่ได้เข้าเกิน 1 ปีจะแสดงว่าง |
| `maplibre-gl` ตรึงที่ 5.14.0 | ยังมีช่องโหว่ที่ประกาศของรุ่นนี้ (เข้าไม่ถึงจากการใช้งานในแอปนี้) แผนที่ 3 มิติพึ่งส่วนภายในของรุ่นนี้ จึงต้องทดสอบ 3 มิติครบก่อนอัปเกรด |
| MapTiler key อยู่ในโค้ด | ค่าสำรองใน `src/config/mapConfig.ts` (คีย์ฝั่งเบราว์เซอร์ ใครเปิดเว็บก็เห็น) — ดูงานค้าง |
| Python 3.10 | หมดระยะสนับสนุนแล้ว ควรย้ายไป 3.12 |
| สำรองฐานข้อมูลอัตโนมัติ | ยังไม่ได้เปิด (ไฟล์ workflow ไม่อยู่ใน git ตามกฎโปรเจกต์) ฉบับที่เข้ารหัสไฟล์สำรองเตรียมไว้ในเครื่องผู้พัฒนาที่ `D:\Temp\claude\sec\be-c\backup\` (โฟลเดอร์ชั่วคราว ควรย้ายไปเก็บที่ถาวร) — รอเจ้าของระบบตัดสิน |

## 12. การตัดสินใจสำคัญ (และเหตุผล)

| วันที่ | การตัดสินใจ | เหตุผล |
|---|---|---|
| 2026-12 | 6 สิทธิ์ + 3 ป้ายเผยแพร่ บังคับที่เซิร์ฟเวอร์ | ให้ประชาชนแจ้งปัญหาได้โดยไม่เห็นข้อมูลภายใน |
| 2026-12 | ตั้งสิทธิ์ได้เฉพาะหน้าแอดมิน | เจ้าของระบบต้องการคุมเอง |
| 2026-12 | รายงานของทีมงานอนุมัติทันที รายงานประชาชนต้องรอตรวจ | ลดขั้นตอนของทีม คัดกรองข้อมูลจากภายนอก |
| 2026-12-10 | ตัดฟีเจอร์ "มุมมอง" (View-as) ออก | สิทธิ์บังคับที่เซิร์ฟเวอร์อยู่แล้ว ไม่จำเป็น |
| 2026-12-10 | อายุล็อกอิน 3 ชม. และให้หลุดเพื่อความปลอดภัย | คำสั่งเจ้าของระบบ |
| 2026-12-10 | ไม่เก็บรูปโปรไฟล์ Google ใช้วงกลมตัวอักษรแทน | ไม่ให้ระบบหนัก |
| 2026-12-10 | แยก "เพิ่มจุดสำรวจ" กับ "แจ้งปัญหา" ให้ต่างกันชัดเจน | ผู้ใช้สับสน |
| 2026-12-10 | ชื่อแท็บเบราว์เซอร์ภาษาอังกฤษ `<หน้า> · Grovi` | ให้สม่ำเสมอ |
| 2026-12-18 | CSP เต็มเป็นแบบ Report-Only ก่อน บังคับเฉพาะส่วนที่ไม่ทำให้แผนที่/Google พัง | ยังไม่เคยลองทุกบริการภายนอกบนเว็บจริง |
| 2026-12-18 | ไม่มี `SECRET_KEY` บนเซิร์ฟเวอร์จริง → ใช้กุญแจที่คำนวณจาก `DATABASE_URL` แทนกุญแจสุ่ม | กุญแจสุ่มทำให้ทุกคนหลุดทุกครั้งที่รีสตาร์ท; ค่าใน `DATABASE_URL` เป็นความลับที่เซิร์ฟเวอร์มีอยู่แล้วและคำนวณจากซอร์สโค้ดไม่ได้ |
| 2026-12-18 | รหัสผ่านแอดมินเริ่มต้นเก่าใช้บนเซิร์ฟเวอร์จริงไม่ได้ (ในเครื่องผู้พัฒนาได้) | รหัสนั้นเปิดเผยในซอร์สโค้ดรุ่นเก่าแล้ว |
| 2026-12-18 | จำกัดการลองรหัสต่อ (ที่อยู่+บัญชี) ก่อนต่อบัญชี | คนแปลกหน้าจากที่เดียวต้องล็อกบัญชีคนอื่นไม่ได้ |
| 2026-12-18 | ถ้าดีพลอยเซิร์ฟเวอร์งานนี้แล้วมีปัญหา ให้แก้ไปข้างหน้า ไม่ถอย image | image รุ่นก่อนเริ่มไม่ได้บนฐานข้อมูลที่ migrate แล้ว (หัวข้อ 9.2) |
| 2026-12-18 | ตรึง `maplibre-gl` 5.14.0 | แผนที่ 3 มิติพึ่งส่วนภายในของรุ่นนี้ |

## 13. งานค้าง / แผนต่อไป

- เครื่องมือแผนที่: ต่อปุ่ม "บันทึกเป็นพื้นที่สำรวจ" (prop `onSaveAsArea` ของ `map/MapTools.tsx`) เมื่อมีการบันทึกพื้นที่สำรวจ และใส่พื้นที่ในกลุ่ม "พื้นที่" ของการค้นหา
- แดชบอร์ดโครงการ: เพิ่ม "แก้ปัญหาอะไร / แก้ได้แค่ไหน / ความคืบหน้า" — รอตารางข้อมูลจากทีม (จะทำแบบฟอร์ม Excel ให้กรอก)
- เทียบปัญหากับโครงการในแต่ละช่วงคลอง (ต้องมีช่วงคลองของแต่ละโครงการ)
- โลโก้ใหม่ (แนวหุ่นไล่กา — รอเลือกแบบ)
- ชั้นข้อมูลสถานีวัดน้ำฝน/น้ำท่า 25–26 สถานี (ได้มาเป็น KMZ อยากได้ SHP)
- หน้าแดชบอร์ดรายงานจากประชาชนแยกเป็นหน้าของตัวเอง, คัดกรองด้วย AI/แอดมิน
- ช่องทาง LINE OA, เปิดใช้ Guest จริง
- คำถามรอเจ้าของระบบตัดสิน: หน้า About เข้าไม่ได้สำหรับผู้ใช้ทั่วไป, ระยะเวลาเก็บรายงานประชาชน, เชิญทีมงานเดิมเป็น Viewer/Editor ก่อนเปิดใช้ (`/tunnel` ลบแล้ว 2026-12-18)

ต่อจากงานความปลอดภัย 2026-12-18
- ดีพลอยตามหัวข้อ 9.1 แล้วตรวจข้อ 17–26
- MapTiler: ตั้ง `VITE_MAPTILER_API_KEY` ใน Vercel → จำกัด origin ของคีย์ใน MapTiler console ให้เฉพาะโดเมนเว็บ → หมุนคีย์ (สร้างใหม่ ลบอันเก่า) → แล้วลบค่าคงที่ใน `src/config/mapConfig.ts`
- เก็บรายการโดเมนจาก `[Report Only]` ใน console (หัวข้อ 10.3) แล้วเปลี่ยน CSP เต็มเป็นแบบบังคับ; พิจารณาเพิ่มที่รับรายงาน CSP (`report-uri`) ที่จำกัดอัตรา
- ย้ายเซิร์ฟเวอร์ไป Python 3.12
- ตัดสินใจเรื่องสำรองฐานข้อมูลอัตโนมัติ (ฉบับเข้ารหัสพร้อมแล้ว ดูหัวข้อ 11)
- ทดสอบ RLS ด้วย role `anon`/`authenticated` จริงของ Supabase (ต้องใช้ค่าจาก `.env` จริง ผู้พัฒนาที่มีสิทธิ์ทำเอง)
- ล็อกอินแบบไม่กินเธรดระหว่างรอช่องตรวจรหัสผ่าน (ต้องย้ายงานฐานข้อมูลของล็อกอินไป threadpool ทั้งหมดก่อน — แค่เปลี่ยนเป็น `async def` จะทำให้ทั้งแอปค้าง)
- ซ่อม config jest ใน repo หน้าเว็บ

## 14. กฎการดูแลเอกสารนี้

**ทุกครั้งที่เพิ่ม แก้ หรือลบฟีเจอร์ (หน้าเว็บหรือเซิร์ฟเวอร์) ต้องอัปเดต `docs/FEATURES.md` และหมวดที่เกี่ยวข้องในไฟล์นี้ในงานเดียวกัน พร้อมเพิ่มบรรทัดใน "บันทึกการเปลี่ยนแปลง" ท้าย FEATURES.md** (ดู `CLAUDE.md` ที่ราก repo)
