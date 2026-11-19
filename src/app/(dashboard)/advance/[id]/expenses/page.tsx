"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { LuArrowLeft, LuCheck, LuCircleAlert, LuFileText, LuPlus, LuRotateCw, LuSearch, LuUpload } from "react-icons/lu";
import DropdownSelect from "@/components/ui/DropdownSelect";
import { useAuth } from "@/lib/auth/context";

interface Advance {
  id: number;
  advance_code: string;
  project: { id: number; project_code: string; name: string };
  amount: string;
  status: string;
}

interface Expense {
  id: number;
  advance_id: number;
  expense_date: string | null;
  merchant_name: string | null;
  amount: string | null;
  status: "DRAFT" | "CONFIRMED";
  version: number;
  created_at: string;
}

interface Receipt {
  id: number;
  original_filename: string;
  size_bytes: number;
}

interface Reconciliation {
  advance_amount: string;
  total_confirmed_expenses: string;
  remaining_amount: string;
  confirmed_count: number;
  unconfirmed_count: number;
}

interface ExpenseRow extends Expense {
  receipts: Receipt[];
}

function formatAmount(value: string | null) {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? `฿${amount.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—";
}

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
}

function formatFileSize(bytes: number) {
  return bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

export default function AdvanceExpensesPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { getToken, user } = useAuth();
  const [advance, setAdvance] = useState<Advance | null>(null);
  const [rows, setRows] = useState<ExpenseRow[]>([]);
  const [reconciliation, setReconciliation] = useState<Reconciliation | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่");
      const headers = { Authorization: `Bearer ${token}` };
      const [advanceResponse, expensesResponse, reconciliationResponse] = await Promise.all([
        fetch(`/api/advances/${encodeURIComponent(id)}`, { headers }),
        fetch(`/api/advances/${encodeURIComponent(id)}/expenses?page=1&page_size=100`, { headers }),
        fetch(`/api/advances/${encodeURIComponent(id)}/reconciliation`, { headers }),
      ]);
      const [advanceResult, expensesResult, reconciliationResult] = await Promise.all([
        advanceResponse.json().catch(() => null),
        expensesResponse.json().catch(() => null),
        reconciliationResponse.json().catch(() => null),
      ]);
      if (!advanceResponse.ok) throw new Error(advanceResult?.message ?? "โหลดข้อมูล Advance ไม่สำเร็จ");
      if (!expensesResponse.ok) throw new Error(expensesResult?.message ?? "โหลดรายการค่าใช้จ่ายไม่สำเร็จ");
      if (!reconciliationResponse.ok) throw new Error(reconciliationResult?.message ?? "โหลดสรุปยอดเงินไม่สำเร็จ");
      if (!Array.isArray(expensesResult?.data)) throw new Error("รูปแบบรายการค่าใช้จ่ายไม่ถูกต้อง");
      const expenseRows = expensesResult.data as Expense[];
      const withReceipts = await Promise.all(expenseRows.map(async (expense): Promise<ExpenseRow> => {
        const response = await fetch(`/api/expenses/${expense.id}/receipts`, { headers });
        const result = await response.json().catch(() => null);
        return { ...expense, receipts: response.ok && Array.isArray(result?.data) ? result.data as Receipt[] : [] };
      }));
      setAdvance(advanceResult.data as Advance);
      setRows(withReceipts);
      setReconciliation(reconciliationResult.data as Reconciliation);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "โหลดข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setIsLoading(false);
    }
  }, [getToken, id]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadData(), 0);
    return () => window.clearTimeout(timer);
  }, [loadData, reloadVersion]);

  const visibleRows = useMemo(() => rows.filter((row) => {
    const query = search.trim().toLocaleLowerCase();
    const textMatches = !query || `${row.merchant_name ?? ""} ${row.receipts.map((receipt) => receipt.original_filename).join(" ")} EXP-${row.id}`.toLocaleLowerCase().includes(query);
    const statusMatches = !statusFilter || row.status === statusFilter;
    const date = row.expense_date ?? row.created_at.slice(0, 10);
    return textMatches && statusMatches && (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
  }), [rows, search, statusFilter, dateFrom, dateTo]);

  const canEdit = Boolean(user?.role_code === "PC" && advance?.status === "ACTIVE");
  const percent = reconciliation && Number(reconciliation.advance_amount) > 0
    ? Math.min(100, Math.max(0, Number(reconciliation.total_confirmed_expenses) / Number(reconciliation.advance_amount) * 100))
    : 0;

  async function uploadFile(expenseId: number, file: File) {
    if (file.size > 10_000_000) throw new Error("ไฟล์ต้องมีขนาดไม่เกิน 10 MB");
    if (!/\.(jpe?g|png|pdf)$/i.test(file.name)) throw new Error("รองรับเฉพาะไฟล์ JPG, PNG และ PDF");
    const token = await getToken();
    if (!token) throw new Error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่");
    const form = new FormData();
    form.append("file", file);
    const response = await fetch(`/api/expenses/${expenseId}/receipts`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.message ?? "อัปโหลดไฟล์ไม่สำเร็จ");
    const receipt = result?.data as Receipt | undefined;
    if (!receipt?.id) throw new Error("อัปโหลดไฟล์แล้ว แต่ระบบไม่ส่งรหัสไฟล์กลับมา");
    return receipt;
  }

  async function attachToExpense(expenseId: number, file: File) {
    setIsSaving(true);
    setError(null);
    try {
      const receipt = await uploadFile(expenseId, file);
      router.push(`/advance/${id}/expenses/${expenseId}?receipt_id=${receipt.id}`);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "อัปโหลดไฟล์ไม่สำเร็จ");
    } finally {
      setIsSaving(false);
    }
  }

  async function createExpense(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFile) return setError("เลือกไฟล์ใบเสร็จหรือเอกสารประกอบก่อนดำเนินการ");
    if (selectedFile.size > 10_000_000) return setError("ไฟล์ต้องมีขนาดไม่เกิน 10 MB");
    if (!/\.(jpe?g|png|pdf)$/i.test(selectedFile.name)) return setError("รองรับเฉพาะไฟล์ JPG, PNG และ PDF");
    setIsSaving(true);
    setError(null);
    setNotice(null);
    let expenseId: number | null = null;
    try {
      const token = await getToken();
      if (!token) throw new Error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่");
      const response = await fetch(`/api/advances/${advance?.id}/expenses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({}),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.message ?? "สร้างรายการค่าใช้จ่ายไม่สำเร็จ");
      expenseId = Number(result?.data?.id);
      if (!Number.isInteger(expenseId) || expenseId <= 0) throw new Error("สร้างรายการแล้วแต่ไม่ได้รับรหัสค่าใช้จ่าย กรุณาโหลดหน้าใหม่");
      const receipt = await uploadFile(expenseId, selectedFile);
      setIsCreateOpen(false);
      setSelectedFile(null);
      router.push(`/advance/${id}/expenses/${expenseId}?receipt_id=${receipt.id}`);
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "เพิ่มรายการค่าใช้จ่ายไม่สำเร็จ");
      if (expenseId !== null) {
        setIsCreateOpen(false);
        setSelectedFile(null);
        setReloadVersion((value) => value + 1);
      }
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link href={`/advance/${id}`} className="mb-3 inline-flex min-h-10 items-center gap-2 text-sm text-text-secondary hover:text-text-primary"><LuArrowLeft size={16} aria-hidden />กลับไปยัง Advance</Link>
          <p className="text-xs text-text-secondary">{advance?.project.project_code} · {advance?.advance_code} · <span className="font-medium text-status-active-text">{advance?.status === "ACTIVE" ? "ใช้งาน" : advance?.status ?? "กำลังโหลด"}</span></p>
          <h1 className="mt-1 text-2xl font-bold leading-8">บันทึกค่าใช้จ่าย</h1>
          {advance && <p className="mt-1 text-sm text-text-secondary">{advance.project.name}</p>}
        </div>
        {canEdit && <button type="button" className="btn-primary" onClick={() => { setError(null); setIsCreateOpen(true); }} disabled={isSaving}><LuPlus size={18} aria-hidden />เพิ่มค่าใช้จ่าย</button>}
      </div>

      {error && <div className="notice-error flex items-start gap-3" role="alert"><LuCircleAlert className="mt-0.5 shrink-0" size={18} aria-hidden /><span className="min-w-0 flex-1">{error}</span><button type="button" className="btn-secondary shrink-0" onClick={() => { setIsLoading(true); setReloadVersion((value) => value + 1); }}><LuRotateCw size={15} aria-hidden />ลองอีกครั้ง</button></div>}
      {notice && <div className="notice-success flex items-center gap-3" role="status"><LuCheck size={18} aria-hidden /><span>{notice}</span></div>}

      {reconciliation && (
        <section aria-label="สรุปยอดเงินทดรอง" className="space-y-4 border-y border-border py-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <div><p className="text-sm text-text-secondary">วงเงินทดรอง</p><p className="mt-1 text-xl font-semibold tabular-nums">{formatAmount(reconciliation.advance_amount)}</p></div>
            <div><p className="text-sm text-text-secondary">ยอดค่าใช้จ่ายที่ยืนยันแล้ว</p><p className="mt-1 text-xl font-semibold tabular-nums">{formatAmount(reconciliation.total_confirmed_expenses)}</p></div>
            <div><p className="text-sm text-text-secondary">ยอดคงเหลือ</p><p className="mt-1 text-xl font-semibold tabular-nums">{formatAmount(reconciliation.remaining_amount)}</p></div>
          </div>
          <div role="progressbar" aria-label="สัดส่วนยอดที่ยืนยันแล้ว" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} className="h-2 overflow-hidden rounded-full bg-surface"><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${percent}%` }} /></div>
          <div className="flex justify-between gap-4 text-xs text-text-secondary"><span>ยืนยันแล้ว {reconciliation.confirmed_count} รายการ · รอตรวจสอบ {reconciliation.unconfirmed_count} รายการ</span><span className="tabular-nums">{Math.round(percent)}%</span></div>
        </section>
      )}

      {advance && advance.status !== "ACTIVE" && <div className="notice-error" role="alert">Advance นี้ไม่ได้อยู่ในสถานะ ACTIVE จึงไม่สามารถเพิ่มหรือแก้ไขค่าใช้จ่ายได้</div>}
      {!canEdit && advance?.status === "ACTIVE" && <p className="text-sm text-text-secondary">ดูรายการได้อย่างเดียว การเพิ่มไฟล์และตรวจสอบค่าใช้จ่ายทำได้โดย PC ของโครงการเท่านั้น</p>}

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-medium leading-7">รายการค่าใช้จ่ายที่บันทึกแล้ว</h2><span className="text-xs text-text-secondary">{visibleRows.length} รายการ</span></div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))]">
          <label className="flex h-11 min-w-0 items-center gap-2 rounded-lg border border-border px-3 focus-within:border-secondary focus-within:ring-2 focus-within:ring-secondary/30"><LuSearch size={17} className="shrink-0 text-text-secondary" aria-hidden /><span className="sr-only">ค้นหารายการ</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาเลขที่รายการ / ร้านค้า / ไฟล์" className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-text-secondary sm:text-sm" /></label>
          <DropdownSelect id="expense-status" label="สถานะ" value={statusFilter} options={[{ label: "ทั้งหมด", value: "" }, { label: "รอตรวจสอบ", value: "DRAFT" }, { label: "ยืนยันแล้ว", value: "CONFIRMED" }]} onChange={setStatusFilter} />
          <label className="flex h-11 min-w-0 items-center gap-2 rounded-lg border border-border px-3 text-xs text-text-secondary">ตั้งแต่ <input aria-label="วันที่เริ่มต้น" type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm text-text-primary" /></label>
          <label className="flex h-11 min-w-0 items-center gap-2 rounded-lg border border-border px-3 text-xs text-text-secondary">ถึง <input aria-label="วันที่สิ้นสุด" type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm text-text-primary" /></label>
        </div>

        {isLoading ? <p role="status" className="py-8 text-center text-sm text-text-secondary">กำลังโหลดรายการค่าใช้จ่าย…</p> : rows.length === 0 ? (
          <div className="flex min-h-56 flex-col items-center justify-center border-y border-border px-4 py-10 text-center"><span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-surface text-neutral"><LuFileText size={22} aria-hidden /></span><h3 className="font-medium">ยังไม่มีรายการค่าใช้จ่าย</h3><p className="mt-1 text-sm text-text-secondary">เพิ่มรายการ แล้วเลือกไฟล์ใบเสร็จหรือเอกสารประกอบ</p></div>
        ) : visibleRows.length === 0 ? <p className="border-y border-border py-8 text-center text-sm text-text-secondary">ไม่พบรายการที่ตรงกับตัวกรอง</p> : (
          <div role="region" aria-label="ตารางรายการค่าใช้จ่าย เลื่อนแนวนอนเพื่อดูข้อมูลเพิ่มเติม" tabIndex={0} className="overflow-x-auto">
            <table className="w-full min-w-[850px] text-sm">
              <caption className="sr-only">รายการค่าใช้จ่ายของ {advance?.advance_code}</caption>
              <thead><tr className="border-y border-border text-left text-xs text-text-secondary"><th scope="col" className="px-3 py-3 font-medium first:pl-0">รายการ</th><th scope="col" className="px-3 py-3 font-medium">ร้านค้า / ไฟล์</th><th scope="col" className="px-3 py-3 text-right font-medium">จำนวนเงิน</th><th scope="col" className="px-3 py-3 font-medium">สถานะ</th><th scope="col" className="px-3 py-3 font-medium">วันที่บันทึก</th><th scope="col" className="px-3 py-3 font-medium">ไฟล์แนบ</th><th scope="col" className="px-3 py-3"><span className="sr-only">การดำเนินการ</span></th></tr></thead>
              <tbody>{visibleRows.map((row) => (
                <tr key={row.id} className="border-b border-border align-middle hover:bg-surface/50">
                  <td className="whitespace-nowrap py-4 pr-3 pl-0 text-xs font-medium">EXP-{String(row.id).padStart(4, "0")}</td>
                  <td className="max-w-64 px-3 py-4"><p className="line-clamp-2 font-medium" title={row.merchant_name ?? row.receipts[0]?.original_filename ?? undefined}>{row.merchant_name || row.receipts[0]?.original_filename || "รอตรวจข้อมูลจากใบเสร็จ"}</p></td>
                  <td className="whitespace-nowrap px-3 py-4 text-right font-medium tabular-nums">{formatAmount(row.amount)}</td>
                  <td className="px-3 py-4"><span className={`inline-flex whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${row.status === "CONFIRMED" ? "bg-status-active-bg text-status-active-text" : "bg-status-pending-bg text-status-pending-text"}`}>{row.status === "CONFIRMED" ? "ยืนยันแล้ว" : "รอตรวจสอบ"}</span></td>
                  <td className="whitespace-nowrap px-3 py-4 text-xs text-text-secondary">{formatDate(row.expense_date)}</td>
                  <td className="px-3 py-4">{row.receipts.length ? <details><summary className="cursor-pointer whitespace-nowrap text-xs font-medium text-secondary">ไฟล์ {row.receipts.length} รายการ</summary><ul className="mt-2 space-y-1 text-xs text-text-secondary">{row.receipts.map((receipt) => <li key={receipt.id} className="max-w-52 truncate" title={`${receipt.original_filename} · ${formatFileSize(receipt.size_bytes)}`}>{receipt.original_filename}</li>)}</ul></details> : <span className="text-xs text-text-secondary">ยังไม่มี</span>}</td>
                  <td className="px-3 py-4 text-right">
                    {row.receipts[0] && <Link href={`/advance/${id}/expenses/${row.id}?receipt_id=${row.receipts[0].id}`} className="btn-secondary min-h-9 px-3 text-xs">{row.status === "CONFIRMED" ? "ดูรายละเอียด" : "ตรวจสอบ"}</Link>}
                    {canEdit && row.status === "DRAFT" && row.receipts.length === 0 && <label className="btn-secondary ml-2 min-h-9 cursor-pointer px-3 text-xs"><LuUpload size={15} aria-hidden />แนบไฟล์<input className="sr-only" type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" aria-label={`แนบไฟล์ให้ EXP-${row.id}`} disabled={isSaving} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void attachToExpense(row.id, file); }} /></label>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      {isCreateOpen && <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/40 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !isSaving) setIsCreateOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="create-expense-title" className="my-auto w-full max-w-xl space-y-5 rounded-2xl border border-border bg-white p-5 shadow-menu sm:p-7">
          <div><h2 id="create-expense-title" className="text-xl font-semibold">เพิ่มค่าใช้จ่าย</h2><p className="mt-1 text-sm text-text-secondary">อัปโหลดใบเสร็จหรือเอกสารประกอบ ระบบจะอ่านข้อมูลให้ตรวจสอบในขั้นตอนถัดไป</p></div>
          <form className="space-y-4" onSubmit={(event) => void createExpense(event)}>
            <div className="space-y-2"><label htmlFor="expense-receipt" className="text-sm font-medium">ไฟล์ใบเสร็จหรือเอกสารประกอบ</label><input id="expense-receipt" required type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)} className="block w-full rounded-lg border border-border bg-white p-3 text-sm file:mr-3 file:rounded-full file:border-0 file:bg-surface file:px-3 file:py-2 file:text-sm" /><p className="text-xs text-text-secondary">รองรับ JPG, PNG และ PDF ขนาดไม่เกิน 10 MB</p></div>
            {error && <div role="alert" className="notice-error rounded-lg">{error}</div>}
            <div className="flex flex-col-reverse justify-end gap-3 border-t border-border pt-4 sm:flex-row"><button type="button" className="btn-secondary" disabled={isSaving} onClick={() => setIsCreateOpen(false)}>ยกเลิก</button><button type="submit" className="btn-primary" disabled={isSaving}>{isSaving ? "กำลังอัปโหลด…" : "อัปโหลดและตรวจสอบ"}</button></div>
          </form>
        </section>
      </div>}
    </div>
  );
}
