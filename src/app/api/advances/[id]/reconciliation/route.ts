import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL = process.env.BACKEND_URL;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id) || Number(id) <= 0) return NextResponse.json({ message: "รหัส Advance ไม่ถูกต้อง" }, { status: 400 });
  if (!BACKEND_URL) return NextResponse.json({ message: "ยังไม่ได้ตั้งค่าการเชื่อมต่อ backend" }, { status: 503 });
  const authorization = req.headers.get("authorization");
  const response = await fetch(`${BACKEND_URL}/api/v1/advances/${id}/reconciliation`, {
    headers: authorization ? { Authorization: authorization } : {},
  });
  const body = await response.json().catch(() => null);
  return NextResponse.json(body ?? { message: "backend ส่งผลการสรุปยอดกลับมาไม่ถูกต้อง" }, { status: response.status });
}
