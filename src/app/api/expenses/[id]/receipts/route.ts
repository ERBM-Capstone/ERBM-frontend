import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL = process.env.BACKEND_URL;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id) || Number(id) <= 0) return NextResponse.json({ message: "รหัสค่าใช้จ่ายไม่ถูกต้อง" }, { status: 400 });
  if (!BACKEND_URL) return NextResponse.json({ message: "ยังไม่ได้ตั้งค่าการเชื่อมต่อ backend" }, { status: 503 });
  const authorization = req.headers.get("authorization");
  const response = await fetch(`${BACKEND_URL}/api/v1/expenses/${id}/receipts`, {
    headers: authorization ? { Authorization: authorization } : {},
  });
  const body = await response.json().catch(() => null);
  return NextResponse.json(body ?? { message: "backend ส่งข้อมูลไฟล์กลับมาไม่ถูกต้อง" }, { status: response.status });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id) || Number(id) <= 0) return NextResponse.json({ message: "รหัสค่าใช้จ่ายไม่ถูกต้อง" }, { status: 400 });
  if (!BACKEND_URL) return NextResponse.json({ message: "ยังไม่ได้ตั้งค่าการเชื่อมต่อ backend" }, { status: 503 });
  const authorization = req.headers.get("authorization");
  const incoming = await req.formData().catch(() => null);
  const file = incoming?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ message: "กรุณาเลือกไฟล์ใบเสร็จ" }, { status: 400 });
  const form = new FormData();
  form.append("file", file, file.name);
  const response = await fetch(`${BACKEND_URL}/api/v1/expenses/${id}/receipts`, {
    method: "POST",
    headers: authorization ? { Authorization: authorization } : {},
    body: form,
  });
  const result = await response.json().catch(() => null);
  return NextResponse.json(result ?? { message: "backend ส่งผลการอัปโหลดกลับมาไม่ถูกต้อง" }, { status: response.status });
}
