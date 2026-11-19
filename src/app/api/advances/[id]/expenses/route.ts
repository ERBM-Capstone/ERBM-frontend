import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL = process.env.BACKEND_URL;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id) || Number(id) <= 0) return NextResponse.json({ message: "รหัส Advance ไม่ถูกต้อง" }, { status: 400 });
  if (!BACKEND_URL) return NextResponse.json({ message: "ยังไม่ได้ตั้งค่าการเชื่อมต่อ backend" }, { status: 503 });
  const authorization = req.headers.get("authorization");
  const search = req.nextUrl.searchParams.toString();
  const response = await fetch(`${BACKEND_URL}/api/v1/advances/${id}/expenses${search ? `?${search}` : ""}`, {
    headers: authorization ? { Authorization: authorization } : {},
  });
  const body = await response.json().catch(() => null);
  return NextResponse.json(body ?? { message: "backend ส่งข้อมูลค่าใช้จ่ายกลับมาไม่ถูกต้อง" }, { status: response.status });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id) || Number(id) <= 0) return NextResponse.json({ message: "รหัส Advance ไม่ถูกต้อง" }, { status: 400 });
  if (!BACKEND_URL) return NextResponse.json({ message: "ยังไม่ได้ตั้งค่าการเชื่อมต่อ backend" }, { status: 503 });
  const authorization = req.headers.get("authorization");
  const body = await req.json().catch(() => ({}));
  const response = await fetch(`${BACKEND_URL}/api/v1/advances/${id}/expenses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(authorization ? { Authorization: authorization } : {}) },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  return NextResponse.json(result ?? { message: "backend ส่งผลการสร้างค่าใช้จ่ายกลับมาไม่ถูกต้อง" }, { status: response.status });
}
