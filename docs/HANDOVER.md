# Grovi — เอกสารส่งต่องาน (ระบบงานสำรวจโครงการ / คลองแม่ข่า)

> ขอบเขต: ระบบงานสำรวจโครงการ (คลองแม่ข่า) และส่วนที่ใช้ร่วมทั้งระบบ (ล็อกอิน, หน้าแอดมิน, ความปลอดภัย)
> **ไม่รวม** ระบบติดตามสุขภาพข้าวและการสำรวจแปลงข้าว (หน้า Fields / Health / Analysis / Weather / Drought / Field survey)
>
> รายการฟีเจอร์ทั้งหมดอยู่ใน [FEATURES.md](FEATURES.md) · หน้าแรกของเอกสาร [README.md](README.md)
> อัปเดตล่าสุด: 2026-12-10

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
| `routers/auth.py`, `admin_auth.py` | ล็อกอิน สมัคร Google ต่ออายุ ออกจากระบบ ล็อกอินแอดมิน |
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

Migration ใช้ Alembic และ**รันอัตโนมัติทุกครั้งที่เซิร์ฟเวอร์เริ่ม** (`Dockerfile`: `alembic upgrade head && uvicorn ...`) ทุก migration เขียนให้รันซ้ำได้ (idempotent) เพราะ `main.py` ก็เรียก `create_all` ด้วย
ล่าสุด: `d7f9b1c3e5a7` (สิทธิ์และป้ายเผยแพร่ การตรวจรายงาน) → `e3c5a7b9d1f2` (โครงการไม่มีเจ้าของได้) → `a9c1e3f5b7d9` (รูปทรงพื้นที่/เส้นของจุด — อยู่ใน branch `feat/geom` ของ backend ต้องดีพลอยก่อนหรือพร้อมหน้าเว็บ)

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
| `SECRET_KEY`, `ALGORITHM` | เซ็น JWT |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | อายุโทเคนล็อกอิน (ค่าในโค้ด 180 = 3 ชม.; ถ้าตั้งใน Render จะทับค่าในโค้ด) |
| `CORS_ALLOWED_ORIGINS` | โดเมนหน้าเว็บที่อนุญาต |
| `R2_*` | Cloudflare R2 สำหรับรูปและไฟล์ (ครบทุกตัวจึงเปิดใช้; ไม่ครบ = endpoint ไฟล์ตอบ 503) |
| `SURVEY_STORAGE`, `SURVEY_LOCAL_STORAGE_DIR` | ใช้ดิสก์ในเครื่องแทน R2 (พัฒนาเท่านั้น) |
| `GOOGLE_CLIENT_ID` | Google Sign-In |
| `GOOGLE_MAPS_EMBED_KEY` | ฝัง Google Maps |
| `FLOODBOY_STATION_IDS` | สถานีวัดระดับน้ำ FloodBoy ที่แสดง |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | บัญชีแอดมินเริ่มต้น |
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
- ผลล่าสุด (2026-12-10): ผ่านทั้งหมด ~407 ข้อ

หน้าเว็บ
- `npx tsc -b` (ตรวจ type), `npx vite build`
- Jest: `src/features/projects/*.test.ts`, `src/features/admin/*.test.ts` (คิวออฟไลน์ สิทธิ์ ป้ายสิทธิ์ ตัวอักษร avatar) และ `src/features/projects/map/*.test.ts` (ระยะตามแนวคลอง; `demFallback.test.ts`: พื้นผิวบนก่อน → ภูมิประเทศ → 404; เครื่องมือแผนที่ `measure.test.ts`: UTM 47N เทียบ proj4, พื้นที่/ระยะ, ไร่-งาน-ตร.วา, อ่านค่าที่พิมพ์ในช่อง "ไปที่", ตำแหน่งป้ายวัดที่หลบปุ่ม/แผง `placeLabel`/`placeAlong`) — ~138 ข้อ (ไฟล์ config jest ใน repo ชี้ไป setupTests ที่ไม่มี ต้องแก้ก่อนใช้)
- ทดสอบในเบราว์เซอร์: ใช้สคริปต์ Playwright ทดสอบทุกสิทธิ์บนคอม (1366×768) และมือถือ (390×844) — สคริปต์อยู่นอก repo
- ข้อควรระวังในสคริปต์: `page.evaluate(() => map.jumpTo(...))` ห้ามคืนค่าออบเจกต์แผนที่ (jumpTo/flyTo/easeTo คืน `map` เอง) — Playwright จะพยายามแปลงทั้งออบเจกต์ แท็บค้าง CPU 100% เหมือนเว็บค้าง (2026-12-14 เคยเข้าใจผิดว่าเป็นบั๊กของแผนที่ 3 มิติ) ให้เขียน `() => { map.jumpTo(...); }`

## 9. ดีพลอย

1. รวมงานเข้า branch `main` ของแต่ละ repo (push แบบ fast-forward เท่านั้น)
2. **เซิร์ฟเวอร์ก่อน** แล้วค่อยหน้าเว็บ (หน้าเว็บใหม่อาจเรียก API ใหม่)
3. Render สร้าง Docker image ใหม่ → รัน `alembic upgrade head` → เริ่มเซิร์ฟเวอร์ (ตรวจ: `https://grovi-backend.onrender.com/utils/health` ตอบ 200 และ `/openapi.json` มี endpoint ใหม่)
4. Vercel build หน้าเว็บใหม่ (ตรวจ: ไฟล์ `assets/index-*.js` ในหน้าแรกเปลี่ยนชื่อ)
5. ลองล็อกอินและเปิดโครงการ/หน้าแอดมินบนเว็บจริงหนึ่งรอบ

ถอยกลับ: push commit ก่อนหน้าขึ้น `main` (หรือกด Redeploy เวอร์ชันก่อนใน Vercel/Render) · migration ส่วนใหญ่เพิ่มคอลัมน์/ตาราง ไม่ลบข้อมูล; **ไม่ควร downgrade migration `d7f9b1c3e5a7` บนฐานข้อมูลจริง** เพราะจะลบป้ายเผยแพร่และสถานะตรวจ ทำให้รายงานที่ยังไม่อนุมัติโผล่ให้ทุกคนเห็น
ก่อนดีพลอยที่มี migration ใหญ่: ควรสำรองฐานข้อมูล (มีสคริปต์ `scripts/db_backup.py` / `db_restore.py` ในเครื่องผู้พัฒนา — ไม่ได้อยู่ใน Git)

## 10. ความปลอดภัย

- JWT access token อายุ 3 ชม. + refresh token (คุกกี้ httpOnly, หมุนเวียน, ตรวจจับการใช้ซ้ำ) · หน้า `/admin/login` ใช้การล็อกอินปกติ (`/auth/login`) จึงอายุ 3 ชม. เท่ากัน (endpoint `/admin/login` ของเซิร์ฟเวอร์ที่ออกโทเคน 8 ชม. ยังมีอยู่แต่หน้าเว็บไม่ได้ใช้) · เข้าหน้าแอดมินได้ด้วยสิทธิ์ `dashboard:view`
- `auth_version` ในผู้ใช้: เปลี่ยนรหัส/สิทธิ์แล้วโทเคนเก่าใช้ไม่ได้
- จำกัดอัตราเรียก API (slowapi) · CORS เปิดเฉพาะโดเมนที่ตั้ง · `security_logs` บันทึกเหตุการณ์ล็อกอิน
- สิทธิ์บังคับที่เซิร์ฟเวอร์ ข้อมูลที่ไม่มีสิทธิ์เห็นถูกตัดออกจากคำตอบ (รวมรายชื่อผู้แจ้ง รูป และชั้นข้อมูล internal/restricted)
- รูปและไฟล์เข้าถึงผ่าน signed URL อายุสั้น
- กฎทีม: ห้าม commit คีย์/รหัส, ห้ามใส่ข้อมูลส่วนบุคคลในชั้นข้อมูล รายงาน เทสต์ และภาพ

## 11. ปัญหาที่รู้อยู่ / ข้อจำกัด

| เรื่อง | รายละเอียด |
|---|---|
| ต่ออายุล็อกอินข้ามโดเมนไม่ทำงาน | หน้าเว็บ (vercel.app) กับ API (onrender.com) คนละโดเมน คุกกี้ refresh เป็น SameSite=Strict จึงไม่ถูกส่ง → หลุดเมื่อครบ 3 ชม. **ซึ่งเจ้าของระบบต้องการ** (เพื่อความปลอดภัย) ถ้าย้ายมาโดเมนเดียวกันในอนาคต การต่ออายุจะกลับมาทำงานและอยู่ได้ 30 วัน — ต้องจำกัดอายุใหม่ |
| Render แผนฟรี | เซิร์ฟเวอร์หลับเมื่อไม่มีคนใช้ เปิดครั้งแรกช้า (มี endpoint `/utils/health` ไว้ให้ cron ปลุก) |
| Guest | สิทธิ์ผู้ไม่ล็อกอินมีในระบบแต่ยังไม่เปิดใช้ |
| ข้อความ "Network Error" | ตอนออฟไลน์มีป้ายแดงภาษาอังกฤษจากการโหลดชั้นแนวคลองไม่สำเร็จ |
| รูปจุดตัวอย่าง | จุด M13/M14 ในข้อมูลตัวอย่างไม่มีไฟล์รูป |
| เทสต์หน้าเว็บ | config jest ใน repo ชี้ไฟล์ที่ไม่มี |
| พื้นผิวบน (DSM) กับเซิร์ฟเวอร์รุ่นเก่า | แถว `kind = 'dsm'` ในฐานข้อมูลที่ถูกเซิร์ฟเวอร์รุ่นก่อน 2026-12-15 อ่าน จะโผล่เป็นชั้นข้อมูลแม่แบบแปลก ๆ ในรายการชั้น — ดีพลอยเซิร์ฟเวอร์ก่อนแล้วค่อยลงทะเบียนพื้นผิวบน และอย่าย้อนเซิร์ฟเวอร์กลับขณะยังมีแถว `dsm` (เลิกใช้ก่อน) |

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

## 13. งานค้าง / แผนต่อไป

- เครื่องมือแผนที่: ต่อปุ่ม "บันทึกเป็นพื้นที่สำรวจ" (prop `onSaveAsArea` ของ `map/MapTools.tsx`) เมื่อมีการบันทึกพื้นที่สำรวจ และใส่พื้นที่ในกลุ่ม "พื้นที่" ของการค้นหา
- แดชบอร์ดโครงการ: เพิ่ม "แก้ปัญหาอะไร / แก้ได้แค่ไหน / ความคืบหน้า" — รอตารางข้อมูลจากทีม (จะทำแบบฟอร์ม Excel ให้กรอก)
- เทียบปัญหากับโครงการในแต่ละช่วงคลอง (ต้องมีช่วงคลองของแต่ละโครงการ)
- โลโก้ใหม่ (แนวหุ่นไล่กา — รอเลือกแบบ)
- ชั้นข้อมูลสถานีวัดน้ำฝน/น้ำท่า 25–26 สถานี (ได้มาเป็น KMZ อยากได้ SHP)
- หน้าแดชบอร์ดรายงานจากประชาชนแยกเป็นหน้าของตัวเอง, คัดกรองด้วย AI/แอดมิน
- ช่องทาง LINE OA, เปิดใช้ Guest จริง
- คำถามรอเจ้าของระบบตัดสิน: หน้า About เข้าไม่ได้สำหรับผู้ใช้ทั่วไป, จำกัด `/tunnel` ให้แอดมิน, ระยะเวลาเก็บรายงานประชาชน, เชิญทีมงานเดิมเป็น Viewer/Editor ก่อนเปิดใช้

## 14. กฎการดูแลเอกสารนี้

**ทุกครั้งที่เพิ่ม แก้ หรือลบฟีเจอร์ (หน้าเว็บหรือเซิร์ฟเวอร์) ต้องอัปเดต `docs/FEATURES.md` และหมวดที่เกี่ยวข้องในไฟล์นี้ในงานเดียวกัน พร้อมเพิ่มบรรทัดใน "บันทึกการเปลี่ยนแปลง" ท้าย FEATURES.md** (ดู `CLAUDE.md` ที่ราก repo)
