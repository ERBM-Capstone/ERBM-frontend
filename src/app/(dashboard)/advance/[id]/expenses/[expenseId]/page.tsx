"use client";

import Link from "next/link";
import Image from "next/image";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { LuTriangle, LuArrowLeft, LuCheck, LuCircleAlert, LuEye, LuPlus, LuRotateCw, LuTrash2 } from "react-icons/lu";
import { useAuth } from "@/lib/auth/context";

interface Advance {
  id: number;
  advance_code: string;
  amount: string;
  status: string;
  project: { id: number; project_code: string; name: string };
}

interface Expense {
  id: number;
  advance_id: number;
  expense_date: string | null;
  merchant_name: string | null;
  invoice_no: string | null;
  amount: string | null;
  line_items: LineItem[];
  status: "DRAFT" | "CONFIRMED";
  version: number;
}

interface Receipt {
  id: number;
  original_filename: string;
  content_type: string;
  size_bytes: number;
}

interface LineItem {
  line_no: number;
  description: string | null;
  quantity: string | null;
  unit_price: string | null;
  line_total: string | null;
}

interface WithholdingTax {
  id: number;
  incomeType: string;
  rate: string;
  taxBase: string;
  withheldAmount: string;
}

interface OCRPayload {
  message?: string;
  data?: {
    status?: string;
    expense?: Expense;
    line_items?: LineItem[];
    result?: unknown;
  };
}

interface OCROutcome {
  ok: boolean;
  status: number;
  payload: OCRPayload | null;
}

function money(value: string | null | undefined) {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? amount.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : value ?? "";
}

function amountInput(value: string | null | undefined) {
  const amount = Number(value ?? NaN);
  return Number.isFinite(amount) ? amount.toFixed(2) : "";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readValue(record: Record<string, unknown> | null, keys: string[]) {
  for (const key of keys) {
    const value = record?.[key];
    if (typeof value === "string" || typeof value === "number") return String(value);
  }
  return "";
}

function parseCents(value: string): number | null {
  const normalized = value.trim().replaceAll(",", "");
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

function formatCents(value: number) {
  const whole = Math.floor(value / 100);
  return `${whole}.${String(value - whole * 100).padStart(2, "0")}`;
}

function readOcrTaxData(value: unknown) {
  const root = asRecord(value);
  const invoice = asRecord(root?.llm) ?? root;
  const taxId = readValue(invoice, ["tax_id", "seller_tax_id", "vendor_tax_id", "tax_number", "vat_number"]);
  const beforeVat = readValue(invoice, ["amount_before_vat", "before_vat", "subtotal", "sub_total"]);
  const vat = readValue(invoice, ["vat_amount", "vat"]);
  const rawRows = invoice?.withholding_taxes ?? invoice?.withholding_tax_items;
  const withholding: WithholdingTax[] = Array.isArray(rawRows) ? rawRows.map((item, index) => {
    const row = asRecord(item);
    return {
      id: index + 1,
      incomeType: readValue(row, ["income_type", "type", "description"]),
      rate: readValue(row, ["rate", "rate_percent"]),
      taxBase: readValue(row, ["tax_base", "base_amount"]),
      withheldAmount: readValue(row, ["withheld_amount", "amount"]),
    };
  }) : [];
  return { taxId, beforeVat, vat, withholding };
}

export default function ExpenseReviewPage() {
  const { id, expenseId } = useParams<{ id: string; expenseId: string }>();
  const router = useRouter();
  const { getToken, user } = useAuth();
  const [advance, setAdvance] = useState<Advance | null>(null);
  const [expense, setExpense] = useState<Expense | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [merchant, setMerchant] = useState("");
  const [taxId, setTaxId] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [expenseDate, setExpenseDate] = useState("");
  const [amount, setAmount] = useState("");
  const [beforeVat, setBeforeVat] = useState("");
  const [vat, setVat] = useState("");
  const [withholdingTaxes, setWithholdingTaxes] = useState<WithholdingTax[]>([{ id: 1, incomeType: "", rate: "", taxBase: "", withheldAmount: "" }]);
  const [lineItems, setLineItems] = useState<LineItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isReading, setIsReading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocrMessage, setOcrMessage] = useState<string | null>(null);
  const [ocrRetryNeeded, setOcrRetryNeeded] = useState(false);
  const [ocrRetryVersion, setOcrRetryVersion] = useState(0);
  const ocrRequestRef = useRef<{ key: string; request: Promise<OCROutcome> } | null>(null);

  const setExpenseFields = useCallback((value: Expense) => {
    setExpense(value);
    setMerchant(value.merchant_name ?? "");
    setInvoiceNo(value.invoice_no ?? "");
    setExpenseDate(value.expense_date ?? "");
    setAmount(amountInput(value.amount));
    setLineItems(Array.isArray(value.line_items) ? value.line_items : []);
  }, []);

  useEffect(() => {
    let active = true;
    let currentSourceUrl: string | null = null;

    async function loadAndRead() {
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่");
        const headers = { Authorization: `Bearer ${token}` };
        const [advanceResponse, expenseResponse, receiptsResponse] = await Promise.all([
          fetch(`/api/advances/${encodeURIComponent(id)}`, { headers }),
          fetch(`/api/expenses/${encodeURIComponent(expenseId)}`, { headers }),
          fetch(`/api/expenses/${encodeURIComponent(expenseId)}/receipts`, { headers }),
        ]);
        const [advanceResult, expenseResult, receiptsResult] = await Promise.all([
          advanceResponse.json().catch(() => null), expenseResponse.json().catch(() => null), receiptsResponse.json().catch(() => null),
        ]);
        if (!advanceResponse.ok) throw new Error(advanceResult?.message ?? "โหลดข้อมูล Advance ไม่สำเร็จ");
        if (!expenseResponse.ok) throw new Error(expenseResult?.message ?? "โหลดข้อมูลค่าใช้จ่ายไม่สำเร็จ");
        if (!receiptsResponse.ok || !Array.isArray(receiptsResult?.data)) throw new Error(receiptsResult?.message ?? "โหลดไฟล์แนบไม่สำเร็จ");
        const currentAdvance = advanceResult.data as Advance;
        const currentExpense = expenseResult.data as Expense;
        const receipts = receiptsResult.data as Receipt[];
        const requestedReceiptId = Number(new URLSearchParams(window.location.search).get("receipt_id"));
        const currentReceipt = receipts.find((item) => item.id === requestedReceiptId) ?? receipts[0] ?? null;
        if (active) {
          setAdvance(currentAdvance);
          setExpenseFields(currentExpense);
          setReceipt(currentReceipt);
        }
        if (currentReceipt) {
          const fileResponse = await fetch(`/api/expenses/${expenseId}/receipts/${currentReceipt.id}/file`, { headers });
          if (fileResponse.ok) {
            currentSourceUrl = URL.createObjectURL(await fileResponse.blob());
            if (active) setSourceUrl(currentSourceUrl);
          }
        }
        if (active) setIsLoading(false);
        if (currentAdvance.status === "ACTIVE" && currentExpense.status === "DRAFT" && user?.role_code === "PC" && currentReceipt) {
          if (active) setIsReading(true);
          const requestKey = `${expenseId}:${currentReceipt.id}`;
          if (!ocrRequestRef.current || ocrRequestRef.current.key !== requestKey) {
            const request = (async (): Promise<OCROutcome> => {
              const response = await fetch(`/api/expenses/${expenseId}/ocr`, {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                body: JSON.stringify({ receipt_id: currentReceipt.id, force: ocrRetryVersion > 0 }),
              });
              return { ok: response.ok, status: response.status, payload: await response.json().catch(() => null) as OCRPayload | null };
            })();
            ocrRequestRef.current = { key: requestKey, request };
          }
          try {
            const outcome = await ocrRequestRef.current.request;
            if (!active) return;
            if (!outcome.ok) {
              setOcrRetryNeeded(true);
              setOcrMessage(outcome.status === 503
                ? "ระบบอ่านใบเสร็จยังไม่พร้อม คุณสามารถกรอกข้อมูลจากเอกสารด้วยตนเองได้"
                : outcome.payload?.message ?? "อ่านใบเสร็จไม่สำเร็จ คุณสามารถกรอกข้อมูลด้วยตนเองหรือลองอีกครั้งได้");
            } else if (outcome.payload?.data) {
              const data = outcome.payload.data;
              if (data.expense) setExpenseFields(data.expense);
              if (Array.isArray(data.line_items)) setLineItems(data.line_items);
              const taxData = readOcrTaxData(data.result);
              if (taxData.taxId) setTaxId(taxData.taxId);
              if (taxData.beforeVat) setBeforeVat(taxData.beforeVat);
              if (taxData.vat) setVat(taxData.vat);
              if (taxData.withholding.length) setWithholdingTaxes(taxData.withholding);
              const subtotalCents = parseCents(taxData.beforeVat);
              const vatCents = parseCents(taxData.vat);
              if (subtotalCents !== null && vatCents !== null) setAmount(formatCents(subtotalCents + vatCents));
              const hasValues = Boolean(data.expense?.merchant_name || data.expense?.invoice_no || data.expense?.expense_date || data.expense?.amount || data.line_items?.length || taxData.taxId || taxData.beforeVat || taxData.vat || taxData.withholding.length);
              setOcrRetryNeeded(!hasValues);
              setOcrMessage(hasValues
                ? "อ่านข้อมูลแล้ว กรุณาตรวจทานและแก้ไขก่อนยืนยันยอด"
                : "อ่านเอกสารแล้ว แต่ไม่พบข้อมูลที่ใช้ได้ กรุณากรอกข้อมูลจากต้นฉบับหรือลองอ่านอีกครั้ง");
            } else {
              setOcrRetryNeeded(true);
              setOcrMessage("ระบบอ่านเอกสารแล้วแต่ไม่ได้ส่งข้อมูลกลับมา กรุณาลองอีกครั้งหรือกรอกข้อมูลจากต้นฉบับ");
            }
          } catch {
            if (active) {
              setOcrRetryNeeded(true);
              setOcrMessage("เชื่อมต่อระบบอ่านใบเสร็จไม่สำเร็จ คุณสามารถกรอกข้อมูลเองหรือลองอีกครั้งได้");
            }
          }
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : "โหลดข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง");
          setIsLoading(false);
        }
      } finally {
        if (active) {
          setIsReading(false);
        }
      }
    }

    void loadAndRead();
    return () => {
      active = false;
      if (currentSourceUrl) URL.revokeObjectURL(currentSourceUrl);
    };
  }, [expenseId, getToken, id, ocrRetryVersion, setExpenseFields, user?.role_code]);

  const canEdit = Boolean(user?.role_code === "PC" && advance?.status === "ACTIVE" && expense?.status === "DRAFT");

  function updateLine(index: number, key: keyof LineItem, value: string) {
    setLineItems((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value || null } : item));
  }

  function updateBeforeVat(value: string) {
    setBeforeVat(value);
    const subtotalCents = parseCents(value);
    const vatCents = parseCents(vat);
    if (subtotalCents !== null && vatCents !== null) setAmount(formatCents(subtotalCents + vatCents));
  }

  function updateVat(value: string) {
    setVat(value);
    const subtotalCents = parseCents(beforeVat);
    const vatCents = parseCents(value);
    if (subtotalCents !== null && vatCents !== null) setAmount(formatCents(subtotalCents + vatCents));
  }

  function updateWithholding(index: number, key: keyof Omit<WithholdingTax, "id">, value: string) {
    setWithholdingTaxes((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value } : row));
  }

  const withholdingTotal = withholdingTaxes.reduce((total, row) => total + (parseCents(row.withheldAmount) ?? 0), 0);

  function retryOCR() {
    ocrRequestRef.current = null;
    setOcrMessage(null);
    setOcrRetryNeeded(false);
    setOcrRetryVersion((version) => version + 1);
  }

  async function confirmExpense(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!expense) return;
    const cleanAmount = amount.trim().replaceAll(",", "");
    if (!/^\d{1,13}(\.\d{1,2})?$/.test(cleanAmount) || Number(cleanAmount) < 0) {
      setError("กรุณาระบุยอดรวมตั้งแต่ 0 บาท และมีทศนิยมไม่เกิน 2 ตำแหน่ง");
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่");
      const updateResponse = await fetch(`/api/expenses/${expense.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          expected_version: expense.version,
          expense_date: expenseDate || null,
          merchant_name: merchant.trim() || null,
          invoice_no: invoiceNo.trim() || null,
          amount: cleanAmount,
          line_items: lineItems.map((item, index) => ({ ...item, line_no: index + 1 })),
        }),
      });
      const updateResult = await updateResponse.json().catch(() => null);
      if (!updateResponse.ok) throw new Error(updateResult?.message ?? "บันทึกข้อมูลที่แก้ไขไม่สำเร็จ");
      const updatedExpense = updateResult.data as Expense;
      setExpenseFields(updatedExpense);
      const confirmResponse = await fetch(`/api/expenses/${expense.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ expected_version: updatedExpense.version }),
      });
      const confirmResult = await confirmResponse.json().catch(() => null);
      if (!confirmResponse.ok) throw new Error(confirmResult?.message ?? "ยืนยันยอดค่าใช้จ่ายไม่สำเร็จ");
      router.replace(`/advance/${id}/expenses?saved=${expense.id}`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "บันทึกค่าใช้จ่ายไม่สำเร็จ กรุณาลองอีกครั้ง");
    } finally {
      setIsSaving(false);
    }
  }

  if (isLoading) return <div role="status" className="flex min-h-64 items-center justify-center text-sm text-text-secondary">กำลังโหลดและอ่านเอกสาร…</div>;

  return (
    <div className="space-y-6 pb-4">
      <header className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <Link href={`/advance/${id}/expenses`} className="mb-3 inline-flex min-h-9 items-center gap-2 text-sm text-text-secondary hover:text-text-primary"><LuArrowLeft size={16} aria-hidden />กลับไปรายการค่าใช้จ่าย</Link>
            <p className="text-xs text-text-secondary">ตรวจสอบข้อมูลที่ระบบสแกนได้</p>
            <h1 className="mt-1 text-2xl font-bold leading-8">ตรวจสอบข้อมูลค่าใช้จ่าย</h1>
            <p className="mt-1 truncate text-xs text-text-secondary">{advance?.project.project_code} · {receipt?.original_filename ?? `EXP-${expenseId}`}</p>
          </div>
          <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-medium ${expense?.status === "CONFIRMED" ? "border-border text-status-active-text" : "border-border text-status-pending-text"}`}><LuTriangle size={15} aria-hidden />{expense?.status === "CONFIRMED" ? "ยืนยันแล้ว" : "ต้องตรวจสอบ"}</span>
        </div>
        <p className="text-sm text-text-secondary">เทียบข้อมูลด้านขวากับเอกสารต้นฉบับด้านซ้าย แก้ไขค่าที่ไม่ถูกต้องก่อนยืนยัน</p>
        <div className="grid grid-cols-2 gap-4 text-xs font-medium">
          <div className="border-b border-border pb-2 text-text-secondary">1. อัปโหลดเอกสาร</div>
          <div className="border-b-2 border-secondary pb-2 text-secondary">2. ตรวจสอบและยืนยันยอด</div>
        </div>
      </header>

      {error && <div className="notice-error flex items-start gap-3" role="alert"><LuCircleAlert className="mt-0.5 shrink-0" size={18} aria-hidden /><span className="min-w-0 flex-1">{error}</span><button type="button" className="btn-secondary shrink-0" onClick={() => window.location.reload()}><LuRotateCw size={15} aria-hidden />ลองอีกครั้ง</button></div>}
      {(isReading || ocrMessage) && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/30 bg-status-pending-bg px-4 py-3 text-sm text-status-pending-text" role="status"><LuTriangle className="shrink-0" size={17} aria-hidden /><span className="min-w-0 flex-1">{isReading ? "ระบบกำลังอ่านเอกสาร…" : ocrMessage}</span>{ocrRetryNeeded && canEdit && !isReading && <button type="button" className="btn-secondary min-h-9 px-3 text-xs" onClick={retryOCR}><LuRotateCw size={14} aria-hidden />ลองอ่านอีกครั้ง</button>}</div>}

      <form onSubmit={(event) => void confirmExpense(event)} className="space-y-5">
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(280px,0.8fr)_minmax(0,1.35fr)]">
          <section className="space-y-3 rounded-xl border border-border p-4" aria-labelledby="source-title">
            <div className="flex items-center justify-between gap-3"><div><h2 id="source-title" className="font-semibold">เอกสารต้นฉบับ</h2><p className="text-xs text-text-secondary">Source document</p></div><span className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-text-secondary"><LuEye size={15} aria-hidden />ดูเอกสาร</span></div>
            <div className="flex min-h-[28rem] items-center justify-center overflow-hidden rounded-lg border border-border bg-surface p-3">
              {!sourceUrl ? <p className="text-sm text-text-secondary">เปิดเอกสารไม่สำเร็จ</p> : receipt?.content_type === "application/pdf" ? <iframe title={`เอกสาร ${receipt.original_filename}`} src={sourceUrl} className="h-[36rem] w-full rounded-md bg-white" /> : <Image src={sourceUrl} alt={`เอกสารต้นฉบับ ${receipt?.original_filename ?? "ใบเสร็จ"}`} width={1000} height={1400} unoptimized className="max-h-[42rem] w-auto max-w-full rounded-md object-contain" />}
            </div>
            <p className="break-all text-center text-xs text-text-secondary">{receipt?.original_filename}</p>
          </section>

          <div className="space-y-4">
            <section className="space-y-4 rounded-xl border border-border p-4 sm:p-5" aria-labelledby="seller-title">
              <div><h2 id="seller-title" className="font-semibold">ข้อมูลผู้ขาย</h2><p className="text-xs text-text-secondary">Seller information</p></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="ชื่อร้านค้า" htmlFor="expense-merchant"><input id="expense-merchant" value={merchant} onChange={(event) => setMerchant(event.target.value)} disabled={!canEdit || isSaving || isReading} className="form-input rounded-lg border border-border bg-white" placeholder="กรอกชื่อร้านค้า" /></Field>
                <Field label="เลขที่ใบเสร็จ" htmlFor="expense-invoice"><input id="expense-invoice" value={invoiceNo} onChange={(event) => setInvoiceNo(event.target.value)} disabled={!canEdit || isSaving || isReading} className="form-input rounded-lg border border-border bg-white" placeholder="กรอกเลขที่เอกสาร" /></Field>
                <Field label="วันที่ในเอกสาร" htmlFor="expense-date"><input id="expense-date" type="date" value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} disabled={!canEdit || isSaving || isReading} className="form-input rounded-lg border border-border bg-white" /></Field>
                <Field label="เลขประจำตัวผู้เสียภาษี" htmlFor="expense-tax-id"><input id="expense-tax-id" value={taxId} onChange={(event) => setTaxId(event.target.value)} disabled={!canEdit || isSaving || isReading} className="form-input rounded-lg border border-border bg-white" placeholder="กรอกเลขประจำตัวผู้เสียภาษี" /></Field>
              </div>
            </section>

            <section className="space-y-3 rounded-xl border border-border p-4 sm:p-5" aria-labelledby="amount-title">
              <div><h2 id="amount-title" className="font-semibold">ยอดเงิน</h2><p className="text-xs text-text-secondary">Amounts</p></div>
              <p className="text-xs leading-5 text-text-secondary">ตรวจสอบยอดก่อน VAT และ VAT จากเอกสาร ระบบรวมเป็นยอดรวมให้อัตโนมัติ</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="ก่อน VAT (บาท)" htmlFor="expense-before-vat"><input id="expense-before-vat" inputMode="decimal" value={beforeVat} onChange={(event) => updateBeforeVat(event.target.value)} disabled={!canEdit || isSaving || isReading} className="form-input rounded-lg border border-border bg-white text-right tabular-nums" placeholder="0.00" /></Field>
                <Field label="VAT (บาท)" htmlFor="expense-vat"><input id="expense-vat" inputMode="decimal" value={vat} onChange={(event) => updateVat(event.target.value)} disabled={!canEdit || isSaving || isReading} className="form-input rounded-lg border border-border bg-white text-right tabular-nums" placeholder="0.00" /></Field>
                <Field label="ยอดรวม (บาท)" htmlFor="expense-amount"><input id="expense-amount" required inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={!canEdit || isSaving || isReading} className="form-input rounded-lg border border-border bg-white text-right font-semibold tabular-nums" placeholder="0.00" /></Field>
              </div>
              <p className="text-xs text-text-secondary">ตรวจทานยอดรวมให้ตรงกับต้นฉบับก่อนยืนยัน</p>
            </section>

            <section className="space-y-3 rounded-xl border border-border p-4 sm:p-5" aria-labelledby="line-items-title">
              <div><h2 id="line-items-title" className="font-semibold">รายการย่อย</h2><p className="text-xs text-text-secondary">Line items</p></div>
              <p className="text-xs leading-5 text-text-secondary">รายการย่อยใช้เป็นหลักฐานประกอบการตรวจสอบเท่านั้น ยอดที่ยืนยันจะใช้จำนวนเงินที่ PC ตรวจแล้ว</p>
              {lineItems.length > 0 && <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm"><thead><tr className="border-b border-border text-left text-xs text-text-secondary"><th className="py-2 pr-2 font-medium">รายการ</th><th className="w-20 px-2 py-2 text-right font-medium">จำนวน</th><th className="w-28 px-2 py-2 text-right font-medium">ราคา/หน่วย</th><th className="w-28 px-2 py-2 text-right font-medium">รวม</th><th><span className="sr-only">ลบรายการ</span></th></tr></thead><tbody>{lineItems.map((item, index) => <tr key={`${item.line_no}-${index}`} className="border-b border-border"><td className="py-2 pr-2"><input aria-label={`รายละเอียดรายการ ${index + 1}`} value={item.description ?? ""} onChange={(event) => updateLine(index, "description", event.target.value)} disabled={!canEdit || isSaving || isReading} className="w-full rounded-md border border-border px-2 py-2 text-sm" /></td><td className="px-2 py-2"><input aria-label={`จำนวนรายการ ${index + 1}`} inputMode="decimal" value={item.quantity ?? ""} onChange={(event) => updateLine(index, "quantity", event.target.value)} disabled={!canEdit || isSaving || isReading} className="w-full rounded-md border border-border px-2 py-2 text-right text-sm tabular-nums" /></td><td className="px-2 py-2"><input aria-label={`ราคาต่อหน่วยรายการ ${index + 1}`} inputMode="decimal" value={item.unit_price ?? ""} onChange={(event) => updateLine(index, "unit_price", event.target.value)} disabled={!canEdit || isSaving || isReading} className="w-full rounded-md border border-border px-2 py-2 text-right text-sm tabular-nums" /></td><td className="px-2 py-2"><input aria-label={`ยอดรวมรายการ ${index + 1}`} inputMode="decimal" value={item.line_total ?? ""} onChange={(event) => updateLine(index, "line_total", event.target.value)} disabled={!canEdit || isSaving || isReading} className="w-full rounded-md border border-border px-2 py-2 text-right text-sm tabular-nums" /></td><td className="pl-2"><button type="button" aria-label={`ลบรายการ ${index + 1}`} className="icon-button h-9 w-9" disabled={!canEdit || isSaving || isReading} onClick={() => setLineItems((items) => items.filter((_, itemIndex) => itemIndex !== index))}><LuTrash2 size={15} aria-hidden /></button></td></tr>)}</tbody></table></div>}
              {lineItems.length === 0 && <p className="rounded-lg bg-surface px-3 py-4 text-sm text-text-secondary">ยังไม่มีรายการย่อยที่อ่านได้ คุณสามารถเพิ่มรายการเองหรือบันทึกเฉพาะยอดรวม</p>}
              {canEdit && <button type="button" className="flex min-h-10 w-full items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium text-secondary hover:bg-surface" disabled={isSaving || isReading} onClick={() => setLineItems((items) => [...items, { line_no: items.length + 1, description: "", quantity: null, unit_price: null, line_total: null }])}><LuPlus size={16} aria-hidden />เพิ่มรายการย่อย</button>}
            </section>

            <section className="space-y-3 rounded-xl border border-border p-4 sm:p-5" aria-labelledby="withholding-title">
              <div><h2 id="withholding-title" className="font-semibold">หัก ณ ที่จ่าย</h2><p className="text-xs text-text-secondary">Withholding tax</p></div>
              <p className="text-xs leading-5 text-text-secondary">เพิ่มรายการตามประเภทเงินได้ ระบุอัตรา ฐานภาษี และจำนวนที่หักจากเอกสาร</p>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm font-medium text-text-secondary">ยอดรวมหัก ณ ที่จ่าย</span>
                <span className="inline-flex min-h-11 min-w-36 items-center justify-end rounded-lg border border-border px-3 font-semibold tabular-nums">{money(formatCents(withholdingTotal))}</span>
              </div>
              {withholdingTaxes.length > 0 ? <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-sm"><thead><tr className="border-b border-border text-left text-xs text-text-secondary"><th className="py-2 pr-2 font-medium">ประเภทเงินได้</th><th className="w-24 px-2 py-2 text-right font-medium">อัตรา %</th><th className="w-32 px-2 py-2 text-right font-medium">ฐานภาษี</th><th className="w-32 px-2 py-2 text-right font-medium">จำนวนที่หัก</th><th><span className="sr-only">ลบรายการ</span></th></tr></thead><tbody>{withholdingTaxes.map((row, index) => <tr key={row.id} className="border-b border-border"><td className="py-2 pr-2"><input aria-label={`ประเภทเงินได้รายการ ${index + 1}`} value={row.incomeType} onChange={(event) => updateWithholding(index, "incomeType", event.target.value)} disabled={!canEdit || isSaving || isReading} className="w-full rounded-md border border-border px-2 py-2 text-sm" placeholder="เช่น ค่าบริการ" /></td><td className="px-2 py-2"><input aria-label={`อัตราหักรายการ ${index + 1}`} inputMode="decimal" value={row.rate} onChange={(event) => updateWithholding(index, "rate", event.target.value)} disabled={!canEdit || isSaving || isReading} className="w-full rounded-md border border-border px-2 py-2 text-right text-sm tabular-nums" placeholder="0" /></td><td className="px-2 py-2"><input aria-label={`ฐานภาษีรายการ ${index + 1}`} inputMode="decimal" value={row.taxBase} onChange={(event) => updateWithholding(index, "taxBase", event.target.value)} disabled={!canEdit || isSaving || isReading} className="w-full rounded-md border border-border px-2 py-2 text-right text-sm tabular-nums" placeholder="0.00" /></td><td className="px-2 py-2"><input aria-label={`จำนวนที่หักรายการ ${index + 1}`} inputMode="decimal" value={row.withheldAmount} onChange={(event) => updateWithholding(index, "withheldAmount", event.target.value)} disabled={!canEdit || isSaving || isReading} className="w-full rounded-md border border-border px-2 py-2 text-right text-sm tabular-nums" placeholder="0.00" /></td><td className="pl-2"><button type="button" aria-label={`ลบรายการหัก ณ ที่จ่าย ${index + 1}`} className="icon-button h-9 w-9" disabled={!canEdit || isSaving || isReading} onClick={() => setWithholdingTaxes((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}><LuTrash2 size={15} aria-hidden /></button></td></tr>)}</tbody></table></div> : <p className="rounded-lg bg-surface px-3 py-4 text-sm text-text-secondary">ยังไม่มีรายการหัก ณ ที่จ่าย</p>}
              {canEdit && <button type="button" className="flex min-h-10 w-full items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium text-secondary hover:bg-surface" disabled={isSaving || isReading} onClick={() => setWithholdingTaxes((rows) => [...rows, { id: Math.max(0, ...rows.map((row) => row.id)) + 1, incomeType: "", rate: "", taxBase: "", withheldAmount: "" }])}><LuPlus size={16} aria-hidden />เพิ่มรายการหัก ณ ที่จ่าย</button>}
              <p className="text-xs text-text-secondary">ยอด Expense ที่ยืนยันในระบบยังคงใช้ยอดรวมตามใบเสร็จ</p>
            </section>

            <section className="space-y-3 rounded-xl border border-border p-4 sm:p-5" aria-labelledby="confirmed-amount-title">
              <div><h2 id="confirmed-amount-title" className="font-semibold">จำนวนเงินที่ยืนยัน</h2><p className="text-xs text-text-secondary">Confirmed amount</p></div>
              <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-text-secondary">ยอดที่จะถูกนับจาก Advance</p><p className="text-xl font-bold tabular-nums">฿{money(amount)}</p></div>
              <p className="text-xs text-text-secondary">ยอดนี้จะถูกนำไปคำนวณจาก Advance โดยตรง ระบบจะไม่บวกยอด OCR ซ้ำ</p>
            </section>
          </div>
        </div>

        <footer className="flex flex-col-reverse gap-3 border-t border-border pt-4 sm:flex-row sm:justify-end">
          <Link href={`/advance/${id}/expenses`} className="btn-secondary sm:min-w-48">ย้อนกลับ</Link>
          {canEdit && <button type="submit" className="btn-primary sm:min-w-64" disabled={isSaving || isReading || !receipt}>{isSaving ? "กำลังบันทึก…" : isReading ? "กำลังอ่านเอกสาร…" : <><LuCheck size={16} aria-hidden />ยืนยันและบันทึกค่าใช้จ่าย</>}</button>}
        </footer>
      </form>
      {expense?.status === "CONFIRMED" && <p className="text-sm text-status-active-text" role="status">ยืนยันค่าใช้จ่ายรายการนี้แล้ว</p>}
    </div>
  );
}

function Field({ label, htmlFor, className = "", children }: { label: string; htmlFor: string; className?: string; children: React.ReactNode }) {
  return <div className={`min-w-0 space-y-1.5 ${className}`}><label htmlFor={htmlFor} className="text-xs text-text-secondary">{label}</label>{children}</div>;
}
