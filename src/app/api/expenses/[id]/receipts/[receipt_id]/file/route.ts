import { NextRequest, NextResponse } from "next/server";

const BACKEND_URL = process.env.BACKEND_URL;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; receipt_id: string }> }) {
  const { id, receipt_id: receiptId } = await params;
  if (![id, receiptId].every((value) => /^\d+$/.test(value) && Number(value) > 0)) {
    return NextResponse.json({ message: "รหัสไฟล์ไม่ถูกต้อง" }, { status: 400 });
  }
  if (!BACKEND_URL) return NextResponse.json({ message: "ยังไม่ได้ตั้งค่าการเชื่อมต่อ backend" }, { status: 503 });
  const authorization = req.headers.get("authorization");
  const response = await fetch(`${BACKEND_URL}/api/v1/expenses/${id}/receipts/${receiptId}/file`, {
    headers: authorization ? { Authorization: authorization } : {},
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({ message: "เปิดไฟล์ไม่สำเร็จ" }));
    return NextResponse.json(body, { status: response.status });
  }
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  const contentType = response.headers.get("content-type");
  const contentDisposition = response.headers.get("content-disposition");
  if (contentType) headers.set("Content-Type", contentType);
  if (contentDisposition) headers.set("Content-Disposition", contentDisposition);
  return new NextResponse(response.body, { status: 200, headers });
}
