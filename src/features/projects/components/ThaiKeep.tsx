// Thai has no spaces between words: the browser breaks lines with its own dictionary, which splits some
// compounds and names at a narrow width ("ราย / ละเอียด", "จุด / อ้างอิง", "แม่ / น้ำปิง"). <Keep> wraps every
// listed word in a no-wrap span so it moves to the next line whole. Text content (copy, search, screen
// readers) is unchanged. One shared list for the projects pages; add words here, longest matches win.

const WORDS = [
  // canal, places and data (dashboard cards)
  "แม่น้ำปิง", "แม่น้ำ", "คลองแม่ข่าน้อย", "คลองแม่ข่า", "แม่ข่าน้อย", "แม่ข่า", "สบแม่ข่า", "สบข่า",
  "น้ำท่วมซ้ำซาก", "น้ำท่วม", "น้ำเสีย", "น้ำเน่าเสีย", "น้ำดี", "น้ำมาก", "น้ำต้นทุน", "น้ำแล้ง", "ต้นน้ำ", "ปลายน้ำ", "ทางน้ำ", "ลำน้ำ",
  "สืบชะตา", "ช้างเผือก", "เชียงใหม่", "อัษฎาธร", "ฟ้าใหม่", "หนองบัวเจ็ดกอ", "ประตูก้อม", "ป่าแดด", "เทศบาลนคร",
  "ภาคสนาม", "ทีมโครงการ", "ไม่ระบุ", "หน่วยงาน", "TCI-Thaijo",
  "จุดอ้างอิง", "แนวคลอง", "แนวสำรวจ", "ระดับพื้นดิน", "ชั้นข้อมูลและไฟล์", "ตั้งเป็นแนวคลอง", "ภาพดาวเทียม", "ภาพถ่ายดาวเทียม", "กรณีฐาน", "ขุดลอก",
  // 3D map, its archives and the admin card
  "รายละเอียดแผนที่", "รายละเอียด", "แผนที่ 3 มิติ", "อาคาร 3 มิติ", "มุมมอง 3 มิติ", "ภูมิประเทศ", "ไทล์เวกเตอร์", "คลังไฟล์",
  "แม่แบบ", "ลงทะเบียน", "ตัวเลือก", "สวิตช์", "ความสูง", "ค่าประมาณ", "ประมาณ", "ตามประเภท", "ทรงพุ่ม", "ทางจักรยาน", "ทางรถไฟ",
  "แหล่งน้ำ", "พื้นที่สีเขียว", "เกษตรกรรม", "สวนผลไม้", "ชื่อชุมชน", "จุดควบคุม", "เปิดอีกครั้ง", "ลองใหม่", "ภายหลัง",
  // found split at 360 px (b_thai_wrap.js): confirmations, sheets, 3D options, terrain source
  "แบบจำลอง", "กองทัพอากาศ", "ตอนนี้", "ร่องน้ำ", "โดรน", "มือถือ", "ด้านบน", "เดียวกับ",
  // layer names in the loading card
  "หมุดควบคุม", "คุณภาพน้ำ", "ห้องปฏิบัติการ", "ค้นข้อมูล", "กระจายน้ำ", "บ่อบาดาล",
  // found split by c_ui_d234.js (Layers tab help, 390 px)
  "อัปโหลด",
  // station and gauge names from the water-status sources (dashboard, 768 px)
  "ผู้สูงอายุ", "พฤฒพลัง", "มหาวิทยาลัย",
].sort((a, b) => b.length - a.length);

// The words hold no regular-expression characters (Thai letters, digits, spaces and one "-").
// Also kept whole: an abbreviated place token, "ต.วัดเกต", "อ.เมือง", "จ.เชียงใหม่" (tambon, amphoe,
// changwat with its name), which names from outside sources carry and the browser splits inside the name.
const PLACE = "(?:ต|อ|จ)\\.[\u0E00-\u0E7F]+";
const KEEP_RE = new RegExp(`(${PLACE}|${WORDS.join("|")})`, "g");

/** `text` with every listed compound kept on one line. */
export function Keep({ text }: { text: string }) {
  const parts = text.split(KEEP_RE);
  return <>{parts.map((p, i) => (i % 2 ? <span key={i} className="whitespace-nowrap">{p}</span> : p))}</>;
}
