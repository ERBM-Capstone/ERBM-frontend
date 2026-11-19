import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL = process.env.BACKEND_URL;

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id) || Number(id) <= 0) return NextResponse.json({ message: "รหัสค่าใช้จ่ายไม่ถูกต้อง" }, { status: 400 });
  if (!BACKEND_URL) return NextResponse.json({ message: "ยังไม่ได้ตั้งค่าการเชื่อมต่อ backend" }, { status: 503 });
  const authorization = req.headers.get("authorization");
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ message: "ข้อมูลยืนยันค่าใช้จ่ายไม่ถูกต้อง" }, { status: 400 });
  const response = await fetch(`${BACKEND_URL}/api/v1/expenses/${id}/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(authorization ? { Authorization: authorization } : {}) },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  return NextResponse.json(result ?? { message: "backend ส่งผลการยืนยันยอดกลับมาไม่ถูกต้อง" }, { status: response.status });
}
