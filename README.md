This is a [Next.js](https://nextjs.org/) project bootstrapped with [`create-next-app`](https://github.com/vercel/next.js/tree/canary/packages/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.js`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/basic-features/font-optimization) to automatically optimize and load Inter, a custom Google Font.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js/) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/deployment) for more details.

## นำเข้าบิลไทยพาณิชย์ (SCB → Wholesale W)

เปิดเมนู **อื่น ๆ → นำเข้าบิลไทยพาณิชย์** หรือ `/admin/other/scb-imports` (เฉพาะ admin)

- เลือกเดือนและปี ค.ศ. ของชุดเอกสารก่อนอัปโหลด ระบบใช้เดือน–ปีที่เลือกกับเอกสารที่ยังไม่บันทึกทั้งหมด และอ่านเฉพาะเลขวันที่กับเวลาจากรูป แสดงปี พ.ศ. กำกับให้ตรวจสอบ เมื่อเปลี่ยนเดือน–ปีต้องเลือกกะและตรวจยืนยันใหม่ วันที่เกินจำนวนวันของเดือนจะไม่ถูกเลื่อนไปเดือนถัดไป และบิลที่บันทึกแล้วคงวันที่เดิม
- อัปโหลด JPEG/PNG/WebP ครั้งละไม่เกิน 20 รูป รูปละไม่เกิน 8 MB ระบบใช้รูปชั่วคราวในหน่วยความจำเพื่ออ่านทีละรูป ไม่เก็บไฟล์รูปใน MongoDB หรือดิสก์เซิร์ฟเวอร์
- หนึ่งรูปสร้างหนึ่งบิล W พร้อมรายการทุกแถวตามต้นฉบับ ไม่รวมรายการแม้สกุลเงินหรือเรทซ้ำกัน
- ตรวจวันที่/เวลาไทย, REF. NO. (ไม่ใช่ DOCUMENT NO.), จำนวน, เรท, ยอดบาทรายแถว และ TOTAL BAHT เทียบกับรูป แล้วเลือกพนักงาน กะ และวิธีรับ/จ่าย
- เมื่ออ่านรูปหรือเปิดเอกสารที่ยังไม่บันทึก ระบบแก้เรทจากยอดบาทรายแถว ÷ จำนวนเงินให้อัตโนมัติ เฉพาะเมื่อยอดบาททุกแถวรวมตรงกับ TOTAL BAHT และทุกแถวคำนวณกลับได้ตรงสตางค์ พร้อมแสดงเรทเดิม → เรทใหม่ให้ตรวจ หากแก้ข้อมูลภายหลัง สามารถกดปุ่มแก้เรทอัตโนมัติได้ ต้องตรวจและยืนยันก่อนบันทึกเสมอ
- หากตรวจแล้วต้องการบันทึกแม้ยอดไม่ตรงเอกสาร กด **ผมยืนยันที่จะบันทึกและตรวจข้อมูลดีแล้ว** เพื่อเปิดตัวอย่างเลข W ระบบใช้ยอดจำนวนเงิน × เรทที่กรอกเป็นยอดบิล เก็บยอดเอกสารเดิมและผู้ยืนยัน/เวลาไว้ตรวจสอบ การแก้ข้อมูลหลังยืนยันจะยกเลิกการยืนยันนี้ และยังตรวจวันเวลา กะ สกุลเงิน จำนวนเงิน เรท และเอกสารซ้ำตามเดิม
- ใช้ลูกค้าไทยพาณิชย์รหัส `0014` (ใช้ชื่อเดิมหากมีในระบบ) หากไม่มี จะสร้างพร้อมบิลใน transaction
- ต้องยืนยันตรวจข้อมูลและเปิดตัวอย่างเลข W ก่อนบันทึก ระบบใช้การแทรกบิลย้อนหลังและประวัติเลื่อนเลขเดิม รวมถึงตรวจว่ากะครอบคลุมเวลาจริงบนเอกสาร
- ตรวจไฟล์ซ้ำด้วย SHA-256 และตรวจ REF. NO. ร่วมกับวันที่ก่อนบันทึก การบันทึกซ้ำ request เดิมไม่สร้างบิลหรือปรับเงินซ้ำ การลบบิลปรับเงินคืนจากรายการทั้งหมดตามประวัติเดิม
- เก็บเฉพาะข้อมูลที่อ่านได้/ตรวจแล้ว ชื่อไฟล์ SHA-256 และประวัติการนำเข้า เมื่อรีเฟรชหรือปิดหน้า ต้องเลือกรูปเดิมจากเครื่องอีกครั้งเพื่อเปิดตรวจหรืออ่านใหม่ รูปในเบราว์เซอร์ถูกปล่อยเมื่อบันทึกสำเร็จหรือออกจากหน้า
- เอกสารวันเดียวกันแทรกตามเวลาไทย: เวลาคั่นกลางจะเลื่อนเลข W เดิม เวลาหลังสุดจะต่อท้ายชุด W ของสาขานั้น ต้องตรวจตารางเลขก่อนยืนยันแต่ละบิล

ตั้งค่าการอ่านภาพบนเซิร์ฟเวอร์ (ห้ามใช้ตัวแปร `NEXT_PUBLIC_` สำหรับคีย์):

```dotenv
OPENAI_API_KEY=your-server-side-key
SCB_OCR_MODEL=gpt-4.1
```

จากนั้น restart เซิร์ฟเวอร์ หากยังไม่มีคีย์ หน้าจะแจ้งว่ายังไม่พร้อมอ่านภาพ แต่อัปโหลดรูปและกรอกข้อมูลจากรูปเองได้
การอ่านอัตโนมัติจะส่งรูปไป OpenAI Responses API โดยตั้ง `store: false` และใช้ JSON Schema; ค่าที่อ่านไม่ชัดต้องตรวจแก้ก่อนบันทึกจริง รองรับเอกสาร SCB `CFE NOTES BOUGHT` (ธนาคารรับซื้อ) ยอดชำระเป็น THB เท่านั้น

ทดสอบโดยไม่เข้าฐานข้อมูลจริงหรือเรียก OCR จริง:

```bash
node --experimental-vm-modules --test tests/*.test.mjs
```
