# NEWSTLYEPG — NewStylePG storefront + admin

เว็บไซต์ NewStylePG แบบปรับปรุงใหม่จากต้นแบบล่าสุด พร้อมหลังบ้านจริง Node.js 24 + SQLite ไม่ต้องติดตั้ง dependency เพิ่ม

## เริ่มใช้งานในเครื่อง
1. ติดตั้ง Node.js 24 ขึ้นไป
2. คัดลอก `.env.example` เป็น `.env` แล้วกำหนด ADMIN_USER และ ADMIN_PASSWORD ใหม่ (อย่างน้อย 12 ตัวอักษร ไม่ใช้รหัสผ่านตัวอย่าง) ห้าม commit ไฟล์ .env
3. รัน `node --env-file=.env server.mjs` เปิด http://localhost:8080 และหน้าแอดมิน http://localhost:8080/admin
4. ระบบจะสร้างฐานข้อมูลและบัญชีแรกในการเริ่มครั้งแรกเท่านั้น เปลี่ยนรหัสผ่านจากหน้าแอดมินได้ การเปลี่ยน ADMIN_PASSWORD ใน environment ภายหลังไม่ได้เปลี่ยนบัญชีเดิม

## ระบบที่มี
- หน้าร้านแบบ responsive พร้อมสินค้าจริง 4 หมวด ผลงานเริ่มต้น 30 รูป ตารางไซซ์และตัวอย่างสี/เนื้อผ้า
- Admin: ล็อกอิน, CRUD สินค้า, เพิ่ม/ลบผลงาน, อัปโหลด JPG/PNG/WebP สูงสุด 6 MB, เลือกรูปในสินค้า
- คำขอใบเสนอราคา: ผู้ใช้ยืนยันส่งคำขอเอง, เก็บใน SQLite, ค้นหาและเปลี่ยนสถานะ/ลบจากหลังบ้าน
- รหัสผ่าน salted scrypt, session แบบสุ่มและจัดเก็บเฉพาะ hash, HttpOnly/SameSite cookie, CSRF token, validation, rate limits, database prepared statements
- รูปต้นฉบับจากเว็บไซต์เดิม ถูกปรับเป็น WebP สำหรับหน้าเว็บใหม่ ข้อมูลตั้งต้นใน seed.json
- ไม่มีค่าเริ่มต้นรหัสผ่านจริง API key ฐานข้อมูลลูกค้า หรือไฟล์อัปโหลดใน GitHub

## ทดสอบ
`npm test` ใช้ฐานข้อมูลชั่วคราวและรหัสผ่านสุ่ม ทดสอบ catalog, authentication, CSRF, product CRUD, media upload/delete, quote validation, status, persistence และ logout

## ขึ้นโฮสต์จริง (ยังไม่ได้ deploy)
GitHub เก็บ source เท่านั้น GitHub Pages ไม่สามารถรัน Node/SQLite ได้ เลือก Node.js 24 hosting ที่มี persistent disk และ HTTPS reverse proxy กำหนด `HOST=0.0.0.0`, `SECURE_COOKIE=1`, `PUBLIC_ORIGIN=https://โดเมนจริง`, `DATA_DIR` เป็น disk ถาวร, `ADMIN_PASSWORD` ผ่าน secret manager ตอน setup ครั้งแรก รัน `npm start` อย่าใช้ ephemeral disk และอย่า expose พอร์ต HTTP ตรงสู่สาธารณะ
ก่อนเปิดจริง ควรตรวจสิทธิ์ภาพ/ข้อมูลเดิม, ข้อมูลช่องทางติดต่อ, เงื่อนไขราคา, นโยบายความเป็นส่วนตัวและระยะเวลาจัดเก็บข้อมูลลูกค้า, การตั้งค่า HTTPS/reverse proxy, อัตราจำกัด request (ปัจจุบันจำกัดตาม connection IP จึงควรเสริม rate limiting ที่ proxy), และการสำรอง/กู้คืนจริง มีเพียงบัญชีแอดมินเริ่มต้นหนึ่งบัญชีในเวอร์ชันนี้ ไม่ใช่ระบบหลายสิทธิ์หรือ 2FA

## สำรองข้อมูล
หยุดรับการแก้ไข/อัปโหลดชั่วคราว แล้วรัน `npm run backup` เพื่อสร้างสำเนา SQLite ด้วย VACUUM INTO และไฟล์ media ใน backups/ เก็บสำเนาอย่างปลอดภัยนอกเครื่อง ทดสอบกู้คืนใน staging ก่อนย้ายระบบ ห้ามนำฐานข้อมูลลูกค้าเข้า Git
