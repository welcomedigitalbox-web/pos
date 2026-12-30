"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "./auth-context";
import { useLanguage } from "./language-context";
import { PAGE_OPTIONS, hasPermission, seesCost, seesCustomers, type PageKey } from "./permissions";


// One box for everything: pages, products, POs, transfers, requests, receipts,
// customers, suppliers. Each kind is searched only when the person may open
// that page, and the database's own row rules still decide which rows come back.

type Hit = { id: string; title: string; sub?: string; href: string };
type Group = { label: string; hits: Hit[] };
type Source = {
  label: string;
  perm: PageKey[];
  run: (q: string, canCost: boolean, canPii: boolean) => Promise<Hit[]>;
};

// Characters that would break a PostgREST filter string.
const clean = (s: string) => s.replace(/[%_,()\\*]/g, " ").trim();
const num = (n: unknown) => Number(n || 0).toLocaleString() + " MMK";

const SOURCES: Source[] = [
  {
    label: "Reports",
    perm: ["report-center"],
    run: async (q, canCost, canPii) => {
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      const { DEFS } = await import("./report-center/defs");
      return DEFS
        .filter((r) => (!r.cost || canCost) && (!r.pii || canPii) && words.every((w) => (r.title + " " + r.group).toLowerCase().includes(w)))
        .slice(0, 8)
        .map((r) => ({ id: r.id, title: r.title, sub: r.group, href: `/report-center?r=${r.id}` }));
    },
  },
  {
    label: "Products",
    perm: ["products", "inventory"],
    run: async (q) => {
      const like = `%${q}%`;
      const [byName, byCode] = await Promise.all([
        supabase.from("products").select("id,name,sku").or(`name.ilike.${like},sku.ilike.${like}`).limit(6),
        supabase.from("product_barcodes").select("product_id,barcode").ilike("barcode", `${q}%`).limit(6),
      ]);
      const out = new Map<string, Hit>();
      for (const p of (byName.data as { id: string; name: string; sku: string | null }[]) || []) {
        out.set(p.id, { id: p.id, title: p.name, sub: p.sku || undefined, href: `/products/${p.id}` });
      }
      const codes = (byCode.data as { product_id: string; barcode: string }[]) || [];
      const missing = codes.map((c) => c.product_id).filter((id) => !out.has(id));
      if (missing.length) {
        const { data } = await supabase.from("products").select("id,name,sku").in("id", missing);
        for (const p of (data as { id: string; name: string; sku: string | null }[]) || []) {
          const code = codes.find((c) => c.product_id === p.id)?.barcode;
          out.set(p.id, { id: p.id, title: p.name, sub: code || p.sku || undefined, href: `/products/${p.id}` });
        }
      }
      return Array.from(out.values()).slice(0, 6);
    },
  },
  {
    label: "Purchase orders",
    perm: ["purchase-orders"],
    run: async (q) => {
      const { data } = await supabase.from("purchase_orders").select("id,po_number,status")
        .ilike("po_number", `%${q}%`).order("created_at", { ascending: false }).limit(6);
      return ((data as { id: string; po_number: string; status: string }[]) || []).map((r) => ({
        id: r.id, title: r.po_number, sub: r.status, href: `/purchase-orders/${r.id}`,
      }));
    },
  },
  {
    label: "Purchase invoices",
    perm: ["purchase-invoices"],
    run: async (q) => {
      const { data } = await supabase.from("purchase_invoices").select("id,invoice_no")
        .ilike("invoice_no", `%${q}%`).limit(6);
      return ((data as { id: string; invoice_no: string }[]) || []).map((r) => ({
        id: r.id, title: r.invoice_no, sub: "Purchase invoices", href: "/purchase-invoices",
      }));
    },
  },
  {
    label: "Stock transfers",
    perm: ["stock-transfer", "incoming-transfers", "transfer-report"],
    run: async (q) => {
      const { data } = await supabase.from("stock_transfers").select("transfer_no,status")
        .ilike("transfer_no", `%${q}%`).order("created_at", { ascending: false }).limit(20);
      const seen = new Map<string, Hit>();
      for (const r of (data as { transfer_no: string | null; status: string | null }[]) || []) {
        if (!r.transfer_no || seen.has(r.transfer_no)) continue;
        seen.set(r.transfer_no, {
          id: r.transfer_no, title: r.transfer_no, sub: r.status || undefined,
          href: `/stock-transfer/${encodeURIComponent(r.transfer_no)}`,
        });
      }
      return Array.from(seen.values()).slice(0, 6);
    },
  },
  {
    label: "Stock requests",
    perm: ["stock-request", "request-inbox"],
    run: async (q) => {
      const { data } = await supabase.from("stock_requests").select("id,request_no,status")
        .ilike("request_no", `%${q}%`).order("created_at", { ascending: false }).limit(6);
      return ((data as { id: string; request_no: string | null; status: string }[]) || []).map((r) => ({
        id: r.id, title: r.request_no || r.id.slice(0, 8), sub: r.status,
        href: `/stock-request/${encodeURIComponent(r.request_no || r.id)}`,
      }));
    },
  },
  {
    label: "Sales receipts",
    perm: ["history"],
    run: async (q) => {
      const { data } = await supabase.from("sales").select("id,sale_ref,total,created_at")
        .ilike("sale_ref", `%${q}%`).order("created_at", { ascending: false }).limit(6);
      return ((data as { id: string; sale_ref: string | null; total: number; created_at: string }[]) || []).map((r) => ({
        id: r.id, title: r.sale_ref || r.id.slice(0, 8).toUpperCase(),
        sub: `${num(r.total)} · ${r.created_at.slice(0, 10)}`, href: `/history?sale=${r.id}`,
      }));
    },
  },
  {
    label: "Customers",
    perm: ["customers"],
    run: async (q) => {
      const like = `%${q}%`;
      const { data } = await supabase.from("customers").select("id,name,phone")
        .or(`name.ilike.${like},phone.ilike.${like}`).limit(6);
      return ((data as { id: string; name: string; phone: string | null }[]) || []).map((r) => ({
        id: r.id, title: r.name, sub: r.phone || undefined, href: `/customers/${r.id}`,
      }));
    },
  },
  {
    label: "Suppliers",
    perm: ["suppliers"],
    run: async (q) => {
      const { data } = await supabase.from("suppliers").select("id,name").ilike("name", `%${q}%`).limit(6);
      return ((data as { id: string; name: string }[]) || []).map((r) => ({
        id: r.id, title: r.name, href: `/suppliers/${r.id}/edit`,
      }));
    },
  },
];

export default function GlobalSearch() {
  const { profile } = useAuth();
  const { t } = useLanguage();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [groups, setGroups] = useState<Group[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const ticket = useRef(0);

  // Close when the click lands anywhere else.
  useEffect(() => {
    function away(e: MouseEvent) {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);

  useEffect(() => {
    const term = clean(q);
    if (!profile || term.length < 2) return;
    const mine = ++ticket.current;
    const timer = setTimeout(async () => {
      setBusy(true);
      const low = term.toLowerCase();
      const seen = new Set<string>();
      const pages: Hit[] = [];
      for (const p of PAGE_OPTIONS) {
        if (!hasPermission(profile, p.key) || seen.has(p.href)) continue;
        const label = String(t(p.labelKey as never) || "");
        if (label.toLowerCase().includes(low) || p.key.includes(low) || p.href.includes(low)) {
          seen.add(p.href);
          pages.push({ id: p.href, title: label || p.key, href: p.href });
        }
      }
      const found = await Promise.all(
        SOURCES.map(async (s) => {
          if (!s.perm.some((k) => hasPermission(profile, k))) return { label: s.label, hits: [] as Hit[] };
          try { return { label: s.label, hits: await s.run(term, seesCost(profile), seesCustomers(profile)) }; }
          catch { return { label: s.label, hits: [] as Hit[] }; }
        })
      );
      if (mine !== ticket.current) return; // a newer search replaced this one
      setGroups([{ label: "Pages", hits: pages.slice(0, 6) }, ...found].filter((g) => g.hits.length));
      setBusy(false);
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, profile?.id]);

  function go(href: string) {
    setOpen(false);
    setQ("");
    router.push(href);
  }

  if (!profile) return null;

  const first = groups[0]?.hits[0];
  const term = clean(q);

  return (
    <div ref={box} className="relative flex-1 max-w-xl min-w-0 mx-2 hidden sm:block">
      <div className="relative">
        <Search size={16} strokeWidth={1.75} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
            if (e.key === "Enter" && first) go(first.href);
          }}
          placeholder="Search pages, PO, transfer, receipt, product..."
          className="w-full border border-slate-200 rounded-lg pl-9 pr-3 py-1.5 text-sm bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-400"
        />
      </div>

      {open && term.length >= 2 && (
        <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-[70vh] overflow-y-auto z-50">
          {groups.length === 0 && (
            <div className="px-4 py-3 text-sm text-slate-400">{busy ? "Searching..." : "No match"}</div>
          )}
          {groups.map((g) => (
            <div key={g.label} className="py-1">
              <div className="px-4 pt-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{g.label}</div>
              {g.hits.map((h) => (
                <button key={g.label + h.id} onClick={() => go(h.href)}
                  className="w-full text-left px-4 py-1.5 hover:bg-blue-50 flex items-baseline justify-between gap-3">
                  <span className="text-sm text-slate-800 truncate">{h.title}</span>
                  {h.sub && <span className="text-xs text-slate-400 shrink-0">{h.sub}</span>}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
