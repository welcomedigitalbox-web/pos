"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type R = { id: string; amount: number; request_date: string; status: string; staff: string | null; reject_reason: string | null };

// What has been handed to the supplier ahead of the bill for one order, and
// whether finance has confirmed it yet.
export default function DepositSummary({ poId, refresh }: { poId: string; refresh?: boolean }) {
  const [rows, setRows] = useState<R[]>([]);
  useEffect(() => {
    supabase
      .from("supplier_deposit_requests")
      .select("id,amount,request_date,status,staff,reject_reason")
      .eq("po_id", poId)
      .order("requested_at", { ascending: false })
      .then(({ data }) => setRows((data as R[]) || []));
  }, [poId, refresh]);
  if (rows.length === 0) return null;
  const paid = rows.filter((r) => r.status === "confirmed").reduce((n, r) => n + Number(r.amount), 0);
  const fmt = (n: number) => Math.round(n).toLocaleString() + " MMK";
  return (
    <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm print:hidden">
      <div className="flex justify-between font-medium text-emerald-800">
        <span>Deposits for this order</span>
        <span>Confirmed by finance: {fmt(paid)}</span>
      </div>
      {rows.map((r) => (
        <div key={r.id} className="flex justify-between text-slate-700 mt-1">
          <span>{r.request_date} · {r.staff || "-"}</span>
          <span>
            {fmt(Number(r.amount))} · {r.status === "pending" ? "Waiting for finance" : r.status === "confirmed" ? "✅ Confirmed" : "❌ " + (r.reject_reason || "Rejected")}
          </span>
        </div>
      ))}
    </div>
  );
}
