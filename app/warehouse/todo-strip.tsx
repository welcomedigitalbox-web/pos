"use client";

// What needs doing in this warehouse today. Each tile is a count of work
// somebody is waiting on, and links to the page where it is done.

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

type Store = { id: string; is_warehouse?: boolean; supply_warehouse_id?: string | null };
type Counts = {
  release: number; out: number; incoming: number; gap: number;
  damage: number; requests: number; transit: number;
};

const distinct = (rows: { transfer_no: string }[]) => new Set(rows.map((r) => r.transfer_no)).size;

export default function TodoStrip({ whId, stores }: { whId: string; stores: Store[] }) {
  const [n, setN] = useState<Counts | null>(null);

  useEffect(() => {
    if (!whId) return;
    let live = true;
    const supplied = stores
      .filter((s) => !s.is_warehouse && (s.supply_warehouse_id === whId || !s.supply_warehouse_id))
      .map((s) => s.id);
    (async () => {
      const [tr, dm, tv, rq] = await Promise.all([
        supabase.from("stock_transfers").select("transfer_no, from_store_id, to_store_id, status")
          .in("status", ["pending_approval", "in_transit", "discrepancy"])
          .or(`from_store_id.eq.${whId},to_store_id.eq.${whId}`).limit(1000),
        supabase.from("stock_damages").select("damage_no", { count: "exact", head: true }).eq("status", "approved"),
        supabase.from("store_inventory").select("product_id", { count: "exact", head: true })
          .eq("store_id", "TRANSIT_WH").gt("stock_qty", 0),
        supplied.length
          ? supabase.from("stock_requests").select("id", { count: "exact", head: true })
              .eq("status", "pending").in("store_id", supplied)
          : Promise.resolve({ count: 0 }),
      ]);
      if (!live) return;
      const t = ((tr.data as { transfer_no: string; from_store_id: string; to_store_id: string; status: string }[]) || []);
      setN({
        release: distinct(t.filter((r) => r.status === "pending_approval" && r.from_store_id === whId)),
        out: distinct(t.filter((r) => r.status === "in_transit" && r.from_store_id === whId)),
        incoming: distinct(t.filter((r) => r.status === "in_transit" && r.to_store_id === whId)),
        gap: distinct(t.filter((r) => r.status === "discrepancy")),
        damage: dm.count || 0,
        requests: (rq as { count: number | null }).count || 0,
        transit: tv.count || 0,
      });
    })();
    return () => { live = false; };
  }, [whId, stores]);

  if (!n) return null;

  const tiles: { label: string; count: number; href: string }[] = [
    { label: "Waiting for release", count: n.release, href: "/transfer-report" },
    { label: "On the way out", count: n.out, href: "/transfer-report" },
    { label: "Coming in, to count", count: n.incoming, href: "/incoming-transfers" },
    { label: "Gap to resolve", count: n.gap, href: "/transfer-report" },
    { label: "Damage to receive", count: n.damage, href: "/damage" },
    { label: "Store requests", count: n.requests, href: "/request-inbox" },
  ];
  if (n.transit > 0) tiles.push({ label: "Items in Transit WH", count: n.transit, href: "/warehouse" });

  return (
    <div className="mb-4">
      <div className="text-xs text-slate-500 uppercase mb-2">To do</div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {tiles.map((x) => (
          <Link key={x.label} href={x.href}
            className="bg-white border border-slate-200 rounded-xl p-3 hover:border-blue-500 transition-colors">
            <div className="text-xs text-slate-500">{x.label}</div>
            <div className={`text-xl font-bold mt-1 ${x.count > 0 ? "text-blue-700" : "text-slate-300"}`}>{x.count}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}
