# SOC 7

ระบบกิจกรรมนักศึกษา มหาวิทยาลัยเชียงใหม่: ลงทะเบียนกิจกรรม เช็กชื่อด้วย QR สะสมคะแนนบ้าน และฟอร์มก่อน/หลังกิจกรรม
นักศึกษาแต่ละคณะเห็นเฉพาะกิจกรรมของคณะตัวเอง (ดูคณะจากหลักที่ 3–4 ของรหัสนักศึกษา)

Stack: Next.js 16, React 19, Tailwind v4, Drizzle ORM, Auth.js v5 (Google), Postgres บน Supabase, deploy บน Vercel

## เริ่มต้นบนเครื่อง

```bash
npm install
cp .env.production.example .env   # แล้วใส่ค่าจริง (ห้าม commit)
npm run dev                        # http://localhost:3000
```

ใช้ฐานข้อมูลในเครื่องได้โดยตั้ง `DB_TYPE=pglite` หรือรัน Postgres ใน Docker (ดู skill `/db-local`)

## คำสั่งที่ใช้บ่อย

| คำสั่ง | ทำอะไร |
| --- | --- |
| `npm run test` | เทส (Vitest) |
| `npm run lint` | ESLint |
| `npm run build` | build production |
| `npm run db:migrate` | รัน `src/db/migrate.ts` กับ DB ใน `.env` |
| `npm run db:seed` | ใส่ข้อมูลตั้งต้น |
| `npx tsx --env-file=.env src/db/promote-admin.ts <email>` | ให้สิทธิ์แอดมิน |

`.env` ชี้ไปที่ฐานข้อมูลจริง คำสั่งที่ลบหรือแก้ข้อมูลจะถูกกันไว้ด้วย `src/db/guard.ts`

## Deploy

- แอป: Vercel region `hnd1` (โตเกียว) ตั้งไว้ใน `vercel.json` พร้อม cron
- ฐานข้อมูลและไฟล์: Supabase (โตเกียว, `ap-northeast-1`)
- ตัวแปร environment ทั้งหมดอยู่ใน `.env.production.example`
- schema เปลี่ยนเมื่อไหร่ให้ migrate ฐานข้อมูลจริงก่อน deploy โค้ดที่อ่าน column ใหม่ (ดู skill `/safe-deploy`)

## License

MIT, ดู [LICENSE](./LICENSE) (พัฒนาต่อจาก songsue ของ daydeda)
