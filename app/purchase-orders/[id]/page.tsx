"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import DepositRequest from "../../purchase-invoices/deposit-request";
import DepositSummary from "../../purchase-invoices/deposit-summary";
import {
  supabase, SellableItem, PurchaseOrder, PurchaseOrderItem, PoPayment, PoStatus,
  ActivityLog, fetchSellableItems, logActivity, describeError,
} from "@/lib/supabase";
import { useAuth } from "../../auth-context";
import { useStore } from "../../store-context";
import { useLanguage } from "../../language-context";
import { hasPermission, APPROVER_ROLES } from "../../permissions";

function fmt(n: number) {
  return n.toLocaleString() + " MMK";
}

type ItemRow = PurchaseOrderItem & { display_name: string; is_consignment: boolean; requires_expiry: boolean };

export default function PoDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const router = useRouter();
  const { profile } = useAuth();
  const { warehouses, defaultWarehouseId } = useStore();
  const [receiveWhId, setReceiveWhId] = useState("");
  const [showApprove, setShowApprove] = useState(false);
  const [approving, setApproving] = useState(false);
  const [editRow, setEditRow] = useState<any | null>(null);
  const [showHeaderEdit, setShowHeaderEdit] = useState(false);
  const [hdrExpected, setHdrExpected] = useState("");
  const [hdrTerm, setHdrTerm] = useState("credit");
  const [hdrNote, setHdrNote] = useState("");
  const [itemQty, setItemQty] = useState("");
  const [itemCost, setItemCost] = useState("");
  const [editQty, setEditQty] = useState("");
  const [editCost, setEditCost] = useState("");
  const { t } = useLanguage();

  const [po, setPo] = useState<PurchaseOrder | null>(null);
  const [supplierName, setSupplierName] = useState("");
  const [items, setItems] = useState<ItemRow[]>([]);
  const [payments, setPayments] = useState<PoPayment[]>([]);
  const [receipts, setReceipts] = useState<any[]>([]);
  // Written down by the office, not yet counted by the warehouse.
  const [pendingDecls, setPendingDecls] = useState<any[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [sellables, setSellables] = useState<SellableItem[]>([]);
  const [notFound, setNotFound] = useState(false);
  // The papers behind the order: a quotation, the supplier's invoice, a
  // photo of the delivery note. Kept with the order so a figure questioned
  // months later can be answered with the document it came from.
  const [docs, setDocs] = useState<any[]>([]);
  const [hasBill, setHasBill] = useState(true);
  const [docKind, setDocKind] = useState("invoice");
  const [docTitle, setDocTitle] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docBusy, setDocBusy] = useState(false);
  // A supplier quotes cartons; the shelf counts pieces. The line is typed
  // in whatever unit was agreed and stored in pieces.
  const [units, setUnits] = useState<{ code: string; name: string; factor: number; is_base: boolean }[]>([]);
  const [uomCode, setUomCode] = useState("");
  const [toast, setToast] = useState("");
  const [showDep, setShowDep] = useState(false);

  // add-item form
  const [itemKey, setItemKey] = useState("");
  const [barcodeInput, setBarcodeInput] = useState("");
  const [qty, setQty] = useState("");
  const [unitCost, setUnitCost] = useState("");

  // receive modal
  const [receiveRow, setReceiveRow] = useState<ItemRow | null>(null);
  const [receiveQty, setReceiveQty] = useState("");
  const [receiveCost, setReceiveCost] = useState("");
  const [receiveExpiry, setReceiveExpiry] = useState("");
  const [receiving, setReceiving] = useState(false);

  // Freight, delivery, customs. Paid on the shipment rather than on one
  // line, so they are kept here and spread over the lines by value.
  const [charges, setCharges] = useState<
    { id: string; kind: string; note: string | null; amount: number }[]
  >([]);
  const [chKind, setChKind] = useState("freight");
  const [chNote, setChNote] = useState("");
  const [chAmount, setChAmount] = useState("");
  const [chBusy, setChBusy] = useState(false);
  const [discInput, setDiscInput] = useState("");

  // payment modal
  const [showPayment, setShowPayment] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState("");
  const [payNote, setPayNote] = useState("");

  useEffect(() => {
    if (profile && !hasPermission(profile, "purchase-orders")) router.replace("/");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  useEffect(() => {
    if (id) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Hooks must run on every render, so the guard is applied just before the JSX.
  const pageBlocked = !profile || !hasPermission(profile, "purchase-orders");

  // Files live in a private bucket, so they are reached by a link that
  // expires rather than by a URL anyone could pass on.
  async function openDoc(path: string) {
    const { data } = await supabase.storage.from("po-docs").createSignedUrl(path, 3600);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank");
    else showToast("\u274c " + t("po_docMissing"));
  }

  async function uploadDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!docFile) return showToast("\u274c " + t("po_docPickFile"));
    setDocBusy(true);
    try {
      const ext = docFile.name.split(".").pop() || "bin";
      const path = `${id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const up = await supabase.storage.from("po-docs").upload(path, docFile);
      if (up.error) throw up.error;

      const { error } = await supabase.from("po_documents").insert({
        po_id: id,
        kind: docKind,
        title: docTitle.trim() || null,
        file_path: path,
        file_name: docFile.name,
        uploaded_by: profile?.email || null,
      });
      if (error) throw error;

      await logActivity({
        entityType: "purchase_order",
        entityId: id,
        action: "document_attached",
        detail: `${docKind}: ${docTitle.trim() || docFile.name}`,
      });
      setDocTitle("");
      setDocFile(null);
      await load();
      showToast("\u2705");
    } catch (err) {
      showToast("\u274c " + describeError(err));
    } finally {
      setDocBusy(false);
    }
  }

  async function removeDoc(d: any) {
    setDocBusy(true);
    try {
      const { error } = await supabase.from("po_documents").delete().eq("id", d.id);
      if (error) throw error;
      // The row is the record; the file is only its body. If the object
      // fails to go the row is already gone, which is the honest state.
      await supabase.storage.from("po-docs").remove([d.file_path]);
      await load();
    } catch (err) {
      showToast("\u274c " + describeError(err));
    } finally {
      setDocBusy(false);
    }
  }

  async function load() {
    const { data: poData } = await supabase
      .from("purchase_orders")
      .select("*, suppliers(name, phone, address)")
      .eq("id", id)
      .maybeSingle();
    if (!poData) {
      setNotFound(true);
      return;
    }
    setPo(poData as PurchaseOrder);
    setSupplierName((poData as any).suppliers?.name || "-");

    const { data: itemData } = await supabase
      .from("purchase_order_items")
      .select("*, products(name, is_consignment, requires_expiry), product_variants(variant_name)")
      .eq("po_id", id)
      .order("created_at");

    setItems(
      ((itemData as any[]) || []).map((i) => ({
        ...i,
        display_name: i.product_variants?.variant_name
          ? `${i.products?.name} (${i.product_variants.variant_name})`
          : i.products?.name || "-",
        is_consignment: !!i.products?.is_consignment,
        requires_expiry: !!i.products?.requires_expiry,
      }))
    );

    const { data: declData } = await supabase
      .from("po_receipt_declarations")
      .select("*, purchase_order_items(products(name))")
      .eq("po_id", id)
      .eq("status", "pending")
      .order("declared_at", { ascending: false });
    setPendingDecls((declData as any[]) || []);

    const { data: receiptData } = await supabase
      .from("stock_purchases")
      .select("*, products(name), product_variants(variant_name)")
      .eq("po_id", id)
      .order("received_at", { ascending: false });
    setReceipts(
      ((receiptData as any[]) || []).map((r) => ({
        ...r,
        display_name: r.product_variants?.variant_name
          ? `${r.products?.name} (${r.product_variants.variant_name})`
          : r.products?.name || "-",
      }))
    );

    // The product picker is a convenience, not part of the order. It used to
    // be fetched first, so a bad store or a slow warehouse read left the whole
    // page blank - no lines, no freight, no receipts. It goes last now, and on
    // its own, so the order is always shown even when the picker cannot load.
    fetchSellableItems(receiveWhId || defaultWarehouseId, true)
      .then(setSellables)
      .catch(() => setSellables([]));

    const { data: docData } = await supabase
      .from("po_documents")
      .select("*")
      .eq("po_id", id)
      .order("created_at", { ascending: false });
    setDocs((docData as any[]) || []);
    const { count: billCount } = await supabase
      .from("purchase_invoices")
      .select("id", { count: "exact", head: true })
      .eq("po_id", id)
      .neq("status", "rejected");
    setHasBill((billCount || 0) > 0);

    const { data: logData } = await supabase
      .from("activity_log")
      .select("*")
      .eq("entity_type", "purchase_order")
      .eq("entity_id", id)
      .order("created_at", { ascending: false });
    setLogs((logData as ActivityLog[]) || []);

    const { data: chData } = await supabase
      .from("purchase_order_charges")
      .select("*")
      .eq("po_id", id)
      .order("created_at");
    setCharges((chData as any[]) || []);
    setDiscInput(String((poData as any).discount_amount || ""));

    const { data: payData } = await supabase
      .from("po_payment_lines")
      .select("*")
      .eq("po_id", id)
      .order("paid_at", { ascending: false });
    setPayments((payData as PoPayment[]) || []);
  }

  // Supabase returns plain objects, so String() would print "[object Object]"
  function describeError(err: unknown) {
    if (err instanceof Error) return err.message;
    if (err && typeof err === "object") {
      const e = err as { message?: string; details?: string; hint?: string };
      return e.message || e.details || e.hint || JSON.stringify(err);
    }
    return String(err);
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  }

  async function refreshStatus(nextItems: ItemRow[]) {
    const anyReceived = nextItems.some((i) => i.received_qty > 0);
    const allReceived = nextItems.length > 0 && nextItems.every((i) => i.received_qty >= i.qty);
    const status: PoStatus = allReceived ? "received" : anyReceived ? "partial" : po?.status === "draft" ? "draft" : "ordered";
    await supabase.from("purchase_orders").update({ status }).eq("id", id);
  }

  // Asked of the server per product, because the list is per product.
  useEffect(() => {
    const sel = sellables.find((s) => s.key === itemKey);
    if (!sel) { setUnits([]); setUomCode(""); return; }
    let live = true;
    supabase.rpc("product_units", { p_product: sel.product_id }).then(({ data }) => {
      if (!live) return;
      const list = (data as any[]) || [];
      setUnits(list);
      setUomCode(list.find((u) => u.is_base)?.code || "");
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey]);

  const chosenUnit = units.find((u) => u.code === uomCode);
  const [addingItem, setAddingItem] = useState(false);
  const unitFactor = Number(chosenUnit?.factor || 1);
  const baseCode = units.find((u) => u.is_base)?.code || "PC";

  // One press, one line. Until the first save comes back, a second press
  // does nothing at all.
  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    if (addingItem) return;
    const sel = sellables.find((s) => s.key === itemKey);
    const qtyNum = Number(qty);
    const costNum = Number(unitCost);
    if (!sel) return showToast(t("stockIn_selectProduct"));
    if (!qtyNum || qtyNum <= 0) return showToast(t("stockRequest_qtyInvalid"));

    // Stored in the base unit, because that is what every other part of the
    // system means by a quantity. What was agreed is kept alongside it so the
    // order still reads the way the supplier wrote it.
    const buyingInBase = !chosenUnit || chosenUnit.is_base || unitFactor === 1;
    setAddingItem(true);
    const { error } = await supabase.from("purchase_order_items").insert({
      po_id: id,
      product_id: sel.product_id,
      variant_id: sel.variant_id,
      qty: qtyNum * (buyingInBase ? 1 : unitFactor),
      unit_cost: (isNaN(costNum) ? 0 : costNum) / (buyingInBase ? 1 : unitFactor),
      order_uom: buyingInBase ? null : chosenUnit!.code,
      order_qty: buyingInBase ? null : qtyNum,
      order_unit_cost: buyingInBase ? null : (isNaN(costNum) ? 0 : costNum),
      order_factor: buyingInBase ? null : unitFactor,
    });
    if (error) { setAddingItem(false); return showToast("❌ " + error.message); }
    await logActivity({
      entityType: "purchase_order",
      entityId: id,
      action: "item_added",
      detail: `${sel.display_name} × ${qtyNum} @ ${costNum || 0}`,
      actor: profile?.email,
    });
    setItemKey("");
    setQty("");
    setUnitCost("");
    await load();
    setAddingItem(false);
  }

  async function deleteItem(itemId: string) {
    await supabase.from("purchase_order_items").delete().eq("id", itemId);
    await load();
  }

  function openReceive(row: ItemRow) {
    setReceiveRow(row);
    setReceiveQty(String(row.qty - row.received_qty));
    setReceiveCost(String(row.unit_cost));
    setReceiveExpiry("");
  }

  async function submitReceive() {
    if (!receiveRow) return;
    const q = Number(receiveQty);
    const c = Number(receiveCost);
    if (!q || q <= 0) return showToast(t("stockRequest_qtyInvalid"));
    // Nobody can deliver more than was ordered. Booking in more than the line
    // holds puts stock in the system that no supplier ever sent.
    const outstanding = receiveRow.qty - receiveRow.received_qty;
    if (q > outstanding) {
      return showToast(`❌ ${outstanding} outstanding on this line`);
    }
    if (isNaN(c) || c < 0) return showToast(t("stockIn_costInvalid"));
    if (receiveRow.requires_expiry && !receiveExpiry) return showToast(t("po_expiryRequired"));

    setReceiving(true);
    try {
      // One call, one transaction. The receipt, the stock, the line and the
      // order's status move together or not at all — and the line is locked
      // while it happens, so a double-click receives once.
      // The freight share is added by the server, so the goods land in stock
      // at what they actually cost.
      const { error } = await supabase.rpc("receive_po_item_landed", {
        p_item: receiveRow.id,
        p_store: receiveWhId || recvWarehouses[0]?.id || defaultWarehouseId,
        p_qty: q,
        p_unit_cost: c,
        p_expiry: receiveExpiry || null,
      });
      if (error) throw error;

      showToast(t("po_received"));
      setReceiveRow(null);
      await load();
    } catch (err) {
      showToast("❌ " + describeError(err));
    } finally {
      setReceiving(false);
    }
  }

  // Buying is merchandising's call, so its head signs the order off -
  // not whichever manager happens to be looking at the screen. The RPC
  // behind the button is the check that counts; this only hides it.
  const [canApprovePo, setCanApprovePo] = useState(false);
  useEffect(() => {
    let live = true;
    supabase
      .rpc("can_approve_dept", { p_department: "merchandising" })
      .then(({ data }) => { if (live) setCanApprovePo(!!data); });
    return () => { live = false; };
  }, [profile?.id]);

  function openHeaderEdit() {
    if (!po) return;
    setHdrExpected(po.expected_date || "");
    setHdrTerm(po.payment_term || "credit");
    setHdrNote((po as any).note || "");
    setShowHeaderEdit(true);
  }

  async function saveHeaderEdit() {
    if (!po) return;
    const { error } = await supabase
      .from("purchase_orders")
      .update({
        expected_date: hdrExpected || null,
        payment_term: hdrTerm,
        note: hdrNote.trim() || null,
      })
      .eq("id", po.id);
    if (error) return showToast("❌ " + error.message);

    await logActivity({
      entityType: "purchase_order", entityId: po.id, action: "updated",
      detail: `${t("po_expectedDate")}: ${hdrExpected || "-"} · ${hdrTerm}`,
      actor: profile?.email,
    });

    showToast(t("po_updated"));
    setShowHeaderEdit(false);
    await load();
  }

  async function approvePo() {
    setApproving(true);
    try {
      // The database decides who may approve. Sending the PIN rather than a
      // claim about it means a hidden button is no longer the only guard.
      const { data, error } = await supabase.rpc("approve_po", { p_po: id });
      if (error) throw error;
      const approvedBy =
        (data as { approved_by: string }[] | null)?.[0]?.approved_by ||
        profile?.email || null;
      await logActivity({
        entityType: "purchase_order", entityId: id, action: "approved",
        detail: po?.po_number || "", actor: approvedBy,
      });
      showToast(t("po_approved"));
      setShowApprove(false);
      await load();
    } catch (err) {
      showToast("❌ " + describeError(err));
    } finally {
      setApproving(false);
    }
  }

  async function saveItemEdit() {
    if (!editRow) return;
    const qty = Number(itemQty);
    const cost = Number(itemCost);
    if (!qty || qty <= 0 || isNaN(cost) || cost < 0) return showToast(t("stockRequest_qtyInvalid"));
    if (qty < Number(editRow.received_qty || 0)) return showToast(t("po_qtyBelowReceived"));

    const { error } = await supabase
      .from("purchase_order_items")
      .update({ qty, unit_cost: cost })
      .eq("id", editRow.id);
    if (error) return showToast("❌ " + error.message);

    await logActivity({
      entityType: "purchase_order", entityId: id, action: "item_edited",
      detail: `${editRow.product_name} × ${qty} @ ${cost}`, actor: profile?.email,
    });
    setEditRow(null);
    await load();
  }

  async function cancelPo() {
    // Once goods are received, stock and cost have already moved — cancelling
    // would leave the books out of sync, so it has to be blocked.
    if (items.some((i) => i.received_qty > 0)) {
      return showToast(t("po_cannotCancelReceived"));
    }
    if (!confirm(t("po_cancelConfirm"))) return;
    const { error } = await supabase.from("purchase_orders").update({ status: "cancelled" }).eq("id", id);
    if (error) return showToast("❌ " + error.message);
    await logActivity({
      entityType: "purchase_order",
      entityId: id,
      action: "cancelled",
      actor: profile?.email,
    });
    showToast(t("po_cancelled"));
    await load();
  }

  async function reopenPo() {
    const { error } = await supabase.rpc("reopen_po", { p_po: id });
    if (error) return showToast("❌ " + error.message);
    await logActivity({
      entityType: "purchase_order",
      entityId: id,
      action: "reopened",
      actor: profile?.email,
    });
    showToast(t("po_reopened"));
    await load();
  }

  async function deletePo() {
    if (!confirm(t("po_deleteConfirm"))) return;
    const { error } = await supabase.from("purchase_orders").delete().eq("id", id);
    if (error) return showToast("❌ " + error.message);
    router.push("/purchase-orders");
  }

  async function addPayment(e: React.FormEvent) {
    e.preventDefault();
    const amt = Number(payAmount);
    if (!amt || amt <= 0) return showToast(t("stockRequest_qtyInvalid"));
    const { error } = await supabase.from("po_payments").insert({
      po_id: id,
      amount: amt,
      method: payMethod.trim() || null,
      note: payNote.trim() || null,
      paid_by: profile?.email || null,
    });
    if (error) return showToast("❌ " + error.message);
    await logActivity({
      entityType: "purchase_order",
      entityId: id,
      action: "payment_added",
      detail: `${amt.toLocaleString()} MMK${payMethod.trim() ? ` · ${payMethod.trim()}` : ""}`,
      actor: profile?.email,
    });
    showToast(t("po_paymentAdded"));
    setShowPayment(false);
    setPayAmount("");
    setPayMethod("");
    setPayNote("");
    await load();
  }

  async function addCharge() {
    const amt = Number(chAmount);
    if (!amt || amt <= 0) return showToast(t("stockIn_costInvalid"));
    setChBusy(true);
    try {
      const { error } = await supabase.from("purchase_order_charges").insert({
        po_id: id,
        kind: chKind,
        note: chNote.trim() || null,
        amount: amt,
      });
      if (error) throw error;
      setChAmount("");
      setChNote("");
      await load();
    } catch (err) {
      showToast("\u274c " + describeError(err));
    } finally {
      setChBusy(false);
    }
  }

  async function removeCharge(cid: string) {
    const { error } = await supabase.from("purchase_order_charges").delete().eq("id", cid);
    if (error) return showToast("\u274c " + describeError(error));
    await load();
  }

  async function saveDiscount() {
    const amt = Number(discInput) || 0;
    if (amt < 0) return showToast(t("stockIn_costInvalid"));
    // Written by a function rather than straight into the table, so finance
    // can record a discount without being able to move the order's status.
    const { error } = await supabase.rpc("set_po_discount", {
      p_po: id,
      p_amount: amt,
    });
    if (error) return showToast("\u274c " + describeError(error));
    await load();
  }

  if (notFound) return <div className="pt-8 text-center text-slate-400">{t("products_notFound")}</div>;
  if (!po) return <div className="pt-8 text-center text-slate-400">...</div>;

  const total = items.reduce((s, i) => s + i.qty * i.unit_cost, 0);
  const chargesTotal = charges.reduce((s, c) => s + Number(c.amount || 0), 0);
  const discountAmt = Number((po as any).discount_amount || 0);
  // What the supplier is owed in the end, which is the figure the paperwork
  // is checked against - not the goods on their own.
  const grandTotal = total + chargesTotal - discountAmt;
  const paid = payments.reduce((s, p) => s + Number(p.amount), 0);
  const balance = grandTotal - paid;
  const editable = po.status !== "received" && po.status !== "cancelled";
  // Goods can only be booked in once someone has signed the order off
  const canReceive = po.status !== "draft" && po.status !== "cancelled";
  // Overseas orders land in Transit WH first; local ones go to a main warehouse.
  const recvWarehouses = warehouses.filter((w) =>
    (po as any).origin === "overseas" ? w.id === "TRANSIT_WH" : w.id !== "TRANSIT_WH");

  if (pageBlocked) return null;

  return (
    <div className="pt-4">
      <Link href="/purchase-orders" className="text-sm text-blue-600 mb-2 inline-block">
        ← {t("nav_purchaseOrders")}
      </Link>

      <div className="flex flex-wrap items-center gap-3 mb-1">
        <h1 className="text-xl font-bold">{po.po_number}</h1>
        <span className="px-2 py-0.5 rounded text-xs font-medium bg-blue-100 text-blue-700">
          {t(`po_status_${po.status}` as any)}
        </span>
        {(po as { is_consignment?: boolean }).is_consignment && (
          <span className="px-2 py-0.5 rounded text-xs font-medium bg-purple-100 text-purple-700">
            {t("nav_consignment")}
          </span>
        )}
        <span className="px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-600">
          {t(`po_term_${po.payment_term}` as any)}
        </span>
        <select
          className="px-2 py-0.5 rounded text-xs font-medium border border-slate-200 bg-white print:hidden"
          value={(po as any).origin || "local"}
          disabled={po.status === "cancelled" || items.some((i) => i.received_qty > 0) || pendingDecls.length > 0}
          title="Changing this is only possible before any goods are declared or received"
          onChange={async (e) => {
            const { error } = await supabase.from("purchase_orders").update({ origin: e.target.value }).eq("id", po.id);
            if (error) return showToast("❌ " + error.message);
            await load();
          }}
        >
          <option value="local">Local</option>
          <option value="overseas">Overseas</option>
        </select>
      </div>
      <div className="text-slate-400 text-sm mb-3">
        {supplierName} · {po.order_date}
        {po.expected_date && ` · ${t("po_expectedDate")}: ${po.expected_date}`}
      </div>

      <div className="flex flex-wrap gap-2 mb-4">
        {po.status !== "cancelled" && po.status !== "received" && !items.some((i) => i.received_qty > 0) && (
          <button onClick={cancelPo}
            className="px-3 py-1.5 border border-red-200 text-red-600 rounded-lg text-xs font-medium">
            {t("po_cancel")}
          </button>
        )}
        {po.status === "cancelled" && (
          <>
            <button onClick={reopenPo}
              className="px-3 py-1.5 border border-slate-200 text-slate-600 rounded-lg text-xs font-medium">
              {t("po_reopen")}
            </button>
            {receipts.length === 0 && (
              <button onClick={deletePo}
                className="px-3 py-1.5 border border-red-200 text-red-600 rounded-lg text-xs font-medium">
                {t("po_delete")}
              </button>
            )}
          </>
        )}
        {items.some((i) => i.received_qty > 0) && po.status !== "cancelled" && (
          <span className="text-xs text-slate-400 self-center">{t("po_cannotCancelReceived")}</span>
        )}
        {po.status === "draft" && (
          <button
            onClick={() => setShowApprove(true)}
            className="px-3 py-1.5 bg-green-600 text-white rounded-lg text-sm font-semibold print:hidden"
          >
            {t("po_approveTitle")}
          </button>
        )}
        {(po as any).approved_by && (
          <span className="text-xs text-slate-400 self-center print:hidden">
            {t("po_approvedBy")}: {(po as any).approved_by}
          </span>
        )}
        <button
          onClick={() => {
            const s = document.createElement("style");
            s.textContent = "@page { size: A4; margin: 14mm; }";
            document.head.appendChild(s);
            window.print();
            setTimeout(() => s.remove(), 0);
          }}
          className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm font-medium print:hidden"
        >
          {t("po_printPdf")}
        </button>
        {/* Straight to the bill with this order already picked: the lines are
            filled in, and only what the supplier charged differently needs
            touching. */}
        {items.some((i) => i.received_qty > 0) && (
          <Link
            href={`/purchase-invoices?po=${id}`}
            className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm font-medium print:hidden"
          >
            🧾 {t("po_makeBill")}
          </Link>
        )}
        {po.status !== "draft" && po.status !== "cancelled" && po.supplier_id && (<button onClick={() => setShowDep(true)} className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm font-medium print:hidden">+ Deposit request</button>)}
        <span className="text-xs text-slate-400 self-center ml-1">{t("po_autoSaveNote")}</span>
      </div>

      {!hasBill && items.some((i) => i.received_qty > 0) && po.status !== "cancelled" && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 print:hidden flex flex-wrap items-center gap-3">
          <span className="font-medium">Goods received, supplier bill not filed yet.</span>
          <span>Finance cannot pay this order until the supplier&apos;s bill number and a photo of the bill are sent.</span>
          <Link
            href={`/purchase-invoices?po=${id}`}
            className="ml-auto px-3 py-1.5 bg-red-600 text-white rounded-lg font-medium"
          >
            Create supplier bill
          </Link>
        </div>
      )}

      <DepositSummary poId={id} refresh={showDep} />

      {/* Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-xs text-slate-500 uppercase">{t("po_subtotal")}</div>
          <div className="text-lg font-bold mt-1">{fmt(total)}</div>
          {(chargesTotal > 0 || discountAmt > 0) && (
            <div className="text-[11px] text-slate-400 mt-0.5">
              {chargesTotal > 0 && <>+ {fmt(chargesTotal)} {t("po_charges")}</>}
              {chargesTotal > 0 && discountAmt > 0 && " · "}
              {discountAmt > 0 && <>&minus; {fmt(discountAmt)}</>}
            </div>
          )}
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-xs text-slate-500 uppercase">{t("po_grandTotal")}</div>
          <div className="text-lg font-bold mt-1">{fmt(grandTotal)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-xs text-slate-500 uppercase">{t("suppliers_paid")}</div>
          <div className="text-lg font-bold mt-1 text-green-700">{fmt(paid)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-xs text-slate-500 uppercase">{t("po_balance")}</div>
          <div className={`text-lg font-bold mt-1 ${balance > 0 ? "text-orange-600" : "text-green-700"}`}>
            {fmt(balance)}
          </div>
        </div>
      </div>

      {/* Freight and the like. Spread over the lines by value when the goods
          are booked in, so the shelf cost is the landed cost. */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 mb-4 print:hidden">
        <div className="flex items-center justify-between mb-1">
          <h3 className="font-semibold">{t("po_charges")}</h3>
          <span className="text-sm font-semibold">{fmt(chargesTotal)}</span>
        </div>
        <p className="text-xs text-slate-400 mb-2">{t("po_chargesNote")}</p>

        {charges.length > 0 && (
          <div className="divide-y divide-slate-100 mb-2">
            {charges.map((c) => (
              <div key={c.id} className="flex items-center gap-2 py-1.5 text-sm">
                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[11px]">
                  {t(`po_charge_${c.kind}` as any)}
                </span>
                <span className="text-slate-500 text-xs truncate">{c.note || ""}</span>
                <span className="ml-auto font-medium">{fmt(Number(c.amount))}</span>
                {editable && (
                  <button
                    onClick={() => removeCharge(c.id)}
                    className="text-red-500 text-xs px-1"
                  >
                    &times;
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {editable && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm"
              value={chKind}
              onChange={(e) => setChKind(e.target.value)}
            >
              {["freight", "delivery", "customs", "handling", "other"].map((k) => (
                <option key={k} value={k}>
                  {t(`po_charge_${k}` as any)}
                </option>
              ))}
            </select>
            <input
              className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm w-28"
              placeholder="0"
              inputMode="numeric"
              value={chAmount}
              onChange={(e) => setChAmount(e.target.value)}
            />
            <input
              className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm flex-1 min-w-[140px]"
              placeholder={t("pos_note")}
              value={chNote}
              onChange={(e) => setChNote(e.target.value)}
            />
            <button
              onClick={addCharge}
              disabled={chBusy}
              className="px-3 py-1.5 bg-slate-800 text-white rounded-lg text-sm font-medium disabled:opacity-50"
            >
              {t("po_chargeAdd")}
            </button>

            <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto">
              <span className="text-xs text-slate-500">{t("po_orderDiscount")}</span>
              <input
                className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm w-28"
                placeholder="0"
                inputMode="numeric"
                value={discInput}
                onChange={(e) => setDiscInput(e.target.value)}
                onBlur={saveDiscount}
              />
            </div>
          </div>
        )}
      </div>

      {/* Items */}
      <h3 className="font-semibold mb-2">{t("po_items")}</h3>
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto mb-3">
        <table className="w-full text-sm min-w-[760px]">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="text-left px-3 py-2">{t("stockIn_product")}</th>
              <th className="text-left px-3 py-2">{t("po_orderQty")}</th>
              <th className="text-left px-3 py-2">{t("stockIn_unitCost")}</th>
              <th className="text-left px-3 py-2">{t("pos_total")}</th>
              <th className="text-left px-3 py-2">{t("po_receivedQty")}</th>
              <th className="text-left px-3 py-2">{t("po_updateCost")}</th>
              <th className="text-left px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => {
              const done = i.received_qty >= i.qty;
              return (
                <tr key={i.id} className="border-t border-slate-100">
                  <td className="px-3 py-2">
                    {i.display_name}
                    {i.is_consignment && (
                      <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-purple-100 text-purple-700">
                        {t("po_consignment")}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {(i as any).order_uom ? (
                      <>
                        {(i as any).order_qty} {(i as any).order_uom}
                        <span className="block text-[11px] text-slate-400">{i.qty} {t("po_baseUnit")}</span>
                      </>
                    ) : (
                      i.qty
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {(i as any).order_uom ? (
                      <>
                        {fmt((i as any).order_unit_cost)}
                        <span className="block text-[11px] text-slate-400">
                          {fmt(i.unit_cost)} / {t("po_baseUnit")}
                        </span>
                      </>
                    ) : (
                      fmt(i.unit_cost)
                    )}
                  </td>
                  <td className="px-3 py-2 font-medium">{fmt(i.qty * i.unit_cost)}</td>
                  <td className={`px-3 py-2 font-medium ${done ? "text-green-700" : "text-orange-600"}`}>
                    {i.received_qty} / {i.qty}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {/* Set on orders raised before the cost correction moved
                        to its own manager-only screen. Left showing so an
                        old receipt's cost still explains itself. */}
                    {i.is_consignment ? "—" : i.update_cost ? "✅" : "-"}
                  </td>
                  <td className="px-3 py-2 text-right space-x-2">
                    {!done && canReceive && (
                      <button onClick={() => openReceive(i)} className="text-blue-600 text-xs font-medium">
                        {t("po_receive")}
                      </button>
                    )}
                    {!done && !canReceive && (
                      <span className="text-xs text-slate-400">approve first</span>
                    )}
                    {editable && (
                      <button
                        onClick={() => {
                          setEditRow(i);
                          setItemQty(String(i.qty));
                          setItemCost(String(i.unit_cost));
                        }}
                        className="text-blue-600 text-xs font-medium"
                      >
                        {t("products_edit")}
                      </button>
                    )}
                    {editable && i.received_qty === 0 && (
                      <button onClick={() => deleteItem(i.id)} className="text-red-600 text-xs font-medium">
                        {t("products_delete")}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr><td colSpan={7} className="text-center text-slate-400 py-6">-</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add item */}
      {editable && (
        <form onSubmit={addItem} className="bg-white border border-slate-200 rounded-xl p-3 mb-6">
          <div className="flex flex-wrap gap-2 items-end">
            <div className="w-44">
              <label className="text-xs text-slate-500">{t("po_scanBarcode")}</label>
              <input
                className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm mt-1"
                value={barcodeInput}
                placeholder={t("po_scanBarcodePlaceholder")}
                onChange={(e) => {
                  const v = e.target.value;
                  setBarcodeInput(v);
                  // Scanner types the whole code then stops — match on exact SKU
                  const hit = sellables.find(
                    (s) => (s.sku || "").toLowerCase() === v.trim().toLowerCase() && v.trim() !== ""
                  );
                  if (hit) {
                    setItemKey(hit.key);
                    setBarcodeInput("");
                    showToast(`✅ ${hit.display_name}`);
                  }
                }}
              />
            </div>
            <div className="flex-1 min-w-[200px]">
              <label className="text-xs text-slate-500">{t("stockIn_product")}</label>
              <select className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm mt-1"
                value={itemKey} onChange={(e) => setItemKey(e.target.value)} required>
                <option value="">{t("stockIn_selectPlaceholder")}</option>
                {sellables.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.display_name}{s.sku ? ` · ${s.sku}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-24">
              <label className="text-xs text-slate-500">{t("po_orderQty")}</label>
              <input type="number" className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm mt-1"
                value={qty} onChange={(e) => setQty(e.target.value)} required />
            </div>
            {units.length > 1 && (
              <div className="w-28">
                <label className="text-xs text-slate-500">{t("po_unit")}</label>
                <select className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm mt-1"
                  value={uomCode} onChange={(e) => setUomCode(e.target.value)}>
                  {units.map((u) => (
                    <option key={u.code} value={u.code}>
                      {u.code}{u.is_base ? "" : ` (${u.factor})`}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="w-28">
              <label className="text-xs text-slate-500">{t("stockIn_unitCost")}</label>
              <input type="number" className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm mt-1"
                value={unitCost} onChange={(e) => setUnitCost(e.target.value)} />
            </div>
            <button type="submit" className="px-4 py-2 bg-slate-700 text-white rounded-lg text-sm font-medium">
              {t("po_addItem")}
            </button>
          </div>

          {/* Shown rather than left to be worked out in somebody's head. */}
          {chosenUnit && !chosenUnit.is_base && unitFactor > 1 && Number(qty) > 0 && (
            <p className="text-xs text-slate-500 mt-2">
              {Number(qty)} {chosenUnit.code} = <strong>{Number(qty) * unitFactor} {baseCode}</strong>
              {Number(unitCost) > 0 && (
                <>
                  {" · "}{fmt(Number(unitCost))}/{chosenUnit.code} ={" "}
                  <strong>{fmt(Number(unitCost) / unitFactor)}/{baseCode}</strong>
                  {" · "}{t("pos_total")} {fmt(Number(qty) * Number(unitCost))}
                </>
              )}
            </p>
          )}
        </form>
      )}

      {/* Papers attached to this order */}
      <h3 className="font-semibold mb-2">{t("po_documents")}</h3>
      <div className="bg-white border border-slate-200 rounded-xl p-3 mb-6">
        {docs.length === 0 && (
          <p className="text-sm text-slate-400 mb-3">{t("po_documentsEmpty")}</p>
        )}
        {docs.length > 0 && (
          <ul className="divide-y divide-slate-100 mb-3">
            {docs.map((d) => (
              <li key={d.id} className="py-2 flex items-center gap-3">
                <span className="text-xs px-2 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                  {t(`po_docKind_${d.kind}` as any)}
                </span>
                <button onClick={() => openDoc(d.file_path)}
                  className="text-sm text-blue-600 underline truncate flex-1 text-left">
                  {d.title || d.file_name || "document"}
                </button>
                <span className="text-xs text-slate-400 shrink-0 hidden sm:inline">
                  {d.uploaded_by} · {(d.created_at || "").slice(0, 10)}
                </span>
                {po.status === "draft" && (
                  <button onClick={() => removeDoc(d)} disabled={docBusy}
                    className="text-xs text-red-600 shrink-0">
                    {t("po_delete")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={uploadDoc} className="flex flex-wrap items-end gap-2 print:hidden">
          <div>
            <label className="text-xs text-slate-500">{t("po_docKind")}</label>
            <select value={docKind} onChange={(e) => setDocKind(e.target.value)}
              className="block border border-slate-200 rounded-lg px-2 py-1.5 text-sm mt-1">
              {["quotation", "invoice", "delivery_note", "packing_list", "payment_slip", "other"].map((k) => (
                <option key={k} value={k}>{t(`po_docKind_${k}` as any)}</option>
              ))}
            </select>
          </div>
          <div className="flex-1 min-w-[140px]">
            <label className="text-xs text-slate-500">{t("po_docTitle")}</label>
            <input value={docTitle} onChange={(e) => setDocTitle(e.target.value)}
              className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-sm mt-1" />
          </div>
          <div>
            <label className="text-xs text-slate-500">{t("po_docFile")}</label>
            <input type="file" onChange={(e) => setDocFile(e.target.files?.[0] || null)}
              accept="image/*,application/pdf"
              className="block text-sm mt-1 max-w-[190px]" />
          </div>
          <button type="submit" disabled={docBusy || !docFile}
            className="px-4 py-2 bg-slate-700 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium">
            {docBusy ? "..." : t("po_docUpload")}
          </button>
        </form>
      </div>

      {/* Receipt history */}
      {pendingDecls.length > 0 && (
        <>
          <h3 className="font-semibold mb-2">Waiting to be counted</h3>
          <p className="text-xs text-slate-500 mb-2">
            Written down from the supplier&apos;s paperwork. The warehouse puts
            it on the shelf once the cartons have been opened and counted.
          </p>
          <div className="bg-white border border-amber-200 rounded-xl overflow-x-auto mb-6">
            <table className="w-full text-sm min-w-[620px]">
              <thead className="bg-amber-50 text-amber-800">
                <tr>
                  <th className="text-left px-3 py-2">Declared</th>
                  <th className="text-left px-3 py-2">Product</th>
                  <th className="text-left px-3 py-2">Qty</th>
                  <th className="text-left px-3 py-2">Into</th>
                  <th className="text-left px-3 py-2">Expiry</th>
                  <th className="text-left px-3 py-2">By</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pendingDecls.map((d) => (
                  <tr key={d.id} className="border-t border-amber-100">
                    <td className="px-3 py-2">{new Date(d.declared_at).toLocaleString()}</td>
                    <td className="px-3 py-2">
                      {d.purchase_order_items?.products?.name || "-"}
                    </td>
                    <td className="px-3 py-2 font-medium">{d.qty}</td>
                    <td className="px-3 py-2">{d.store_id}</td>
                    <td className="px-3 py-2 text-slate-400">{d.expiry_date || "-"}</td>
                    <td className="px-3 py-2 text-slate-500 text-xs">{d.declared_by}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        className="text-xs text-red-600"
                        onClick={async () => {
                          const why = window.prompt("Withdraw this entry? Say why:", "");
                          if (why === null) return;
                          const { error } = await supabase.rpc("cancel_po_declaration", {
                            p_id: d.id,
                            p_note: why.trim() || null,
                          });
                          if (error) return showToast("" + error.message);
                          await load();
                        }}
                      >
                        withdraw
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {receipts.length > 0 && (
        <>
          <h3 className="font-semibold mb-2">{t("po_receiptHistory")}</h3>
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto mb-6">
            <table className="w-full text-sm min-w-[720px]">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2">{t("ledger_date")}</th>
                  <th className="text-left px-3 py-2">{t("stockIn_product")}</th>
                  <th className="text-left px-3 py-2">{t("po_receivedQty")}</th>
                  <th className="text-left px-3 py-2">Into</th>
                  <th className="text-left px-3 py-2">{t("stockIn_unitCost")}</th>
                  <th className="text-left px-3 py-2">{t("stockIn_expiryDate")}</th>
                  <th className="text-left px-3 py-2">{t("po_receivedBy")}</th>
                </tr>
              </thead>
              <tbody>
                {receipts.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">{new Date(r.received_at || r.created_at).toLocaleString()}</td>
                    <td className="px-3 py-2">{r.display_name}</td>
                    <td className="px-3 py-2 font-medium">{r.qty}</td>
                    <td className="px-3 py-2">{r.store_id || "-"}</td>
                    <td className="px-3 py-2">{fmt(Number(r.unit_cost))}</td>
                    <td className="px-3 py-2 text-slate-400">{r.expiry_date || "-"}</td>
                    <td className="px-3 py-2 text-slate-500 text-xs">{r.received_by || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Payments */}
      <div className="flex justify-between items-center mb-2">
        <h3 className="font-semibold">{t("po_payments")}</h3>
        <span className="text-xs text-slate-400">Recorded by finance</span>
      </div>
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm min-w-[500px]">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="text-left px-3 py-2">{t("ledger_date")}</th>
              <th className="text-left px-3 py-2">{t("mySales_amount")}</th>
              <th className="text-left px-3 py-2">{t("pos_paymentMethod")}</th>
              <th className="text-left px-3 py-2">{t("pos_note")}</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id} className="border-t border-slate-100">
                <td className="px-3 py-2">{p.paid_at}</td>
                <td className="px-3 py-2 font-medium text-green-700">{fmt(Number(p.amount))}</td>
                <td className="px-3 py-2 text-slate-400">{p.method || "-"}</td>
                <td className="px-3 py-2 text-slate-400">{p.note || "-"}</td>
              </tr>
            ))}
            {payments.length === 0 && (
              <tr><td colSpan={4} className="text-center text-slate-400 py-6">-</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Activity log */}
      <h3 className="font-semibold mt-6 mb-2 print:hidden">{t("po_activityLog")}</h3>
      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm min-w-[560px]">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="text-left px-3 py-2">{t("ledger_date")}</th>
              <th className="text-left px-3 py-2">{t("po_logAction")}</th>
              <th className="text-left px-3 py-2">{t("po_logDetail")}</th>
              <th className="text-left px-3 py-2">{t("po_logActor")}</th>
            </tr>
          </thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id} className="border-t border-slate-100">
                <td className="px-3 py-2 text-slate-500">{new Date(l.created_at).toLocaleString()}</td>
                <td className="px-3 py-2">
                  <span className="px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-600">
                    {t(`po_log_${l.action}` as any) || l.action.replace(/_/g, " ")}
                  </span>
                </td>
                <td className="px-3 py-2 text-slate-500">{l.detail || "-"}</td>
                <td className="px-3 py-2 text-slate-500 text-xs">{l.actor || "-"}</td>
              </tr>
            ))}
            {logs.length === 0 && (
              <tr><td colSpan={4} className="text-center text-slate-400 py-6">-</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Receive modal */}
      {receiveRow && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-lg">
            <h3 className="font-semibold text-lg mb-1">{t("po_receive")}</h3>
            <p className="text-sm text-slate-500 mb-4">
              {receiveRow.display_name} · {t("po_remaining")}: {receiveRow.qty - receiveRow.received_qty}
            </p>

            {recvWarehouses.length > 1 && (
              <>
                <label className="text-sm text-slate-600">{t("po_receiveInto")}</label>
                <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3"
                  value={receiveWhId || recvWarehouses[0]?.id || defaultWarehouseId}
                  onChange={(e) => setReceiveWhId(e.target.value)}>
                  {recvWarehouses.map((w) => <option key={w.id} value={w.id}>🏭 {w.name}</option>)}
                </select>
              </>
            )}

            <label className="text-sm text-slate-600">{t("po_receivedQty")}</label>
            <input type="number" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3"
              value={receiveQty} onChange={(e) => setReceiveQty(e.target.value)} />

            <label className="text-sm text-slate-600">{t("stockIn_unitCost")}</label>
            <input type="number" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3"
              value={receiveCost} onChange={(e) => setReceiveCost(e.target.value)} />

            <label className="text-sm text-slate-600">
              {t("stockIn_expiryDate")}
              {receiveRow.requires_expiry && <span className="text-red-600"> *</span>}
            </label>
            <input
              type="date"
              className={`w-full border rounded-lg px-3 py-2 text-sm mt-1 mb-3 ${
                receiveRow.requires_expiry && !receiveExpiry ? "border-red-300 bg-red-50" : "border-slate-200"
              }`}
              value={receiveExpiry}
              onChange={(e) => setReceiveExpiry(e.target.value)}
              required={receiveRow.requires_expiry}
            />

            {/* The server adds the freight share; show what that will be so
                the warehouse is not surprised by the cost on the shelf. */}
            {chargesTotal > 0 && total > 0 && receiveRow.qty > 0 && (
              <p className="text-xs text-blue-800 bg-blue-50 rounded-lg px-3 py-2 mb-3">
                {t("po_landedCost")}:{" "}
                <span className="font-semibold">
                  {fmt(
                    Math.round(
                      (Number(receiveCost) || 0) +
                        (chargesTotal * (receiveRow.qty * receiveRow.unit_cost)) /
                          total /
                          receiveRow.qty
                    )
                  )}
                </span>
                <br />
                {t("po_landedHint")}
              </p>
            )}

            <p className="text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2 mb-4">
              {receiveRow.is_consignment
                ? t("po_costRuleConsignment")
                : receiveRow.update_cost
                ? t("po_costRuleLatest")
                : t("po_costRuleAverage")}
            </p>

            <div className="flex gap-2">
              <button onClick={() => setReceiveRow(null)}
                className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm font-medium">
                {t("products_cancel")}
              </button>
              <button onClick={submitReceive} disabled={receiving || (receiveRow.requires_expiry && !receiveExpiry)}
                className="flex-1 py-2.5 bg-blue-600 disabled:bg-slate-300 text-white rounded-lg text-sm font-semibold">
                {receiving ? "..." : t("po_receive")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payment modal */}
      {showPayment && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50 p-4">
          <form onSubmit={addPayment} className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-lg">
            <h3 className="font-semibold text-lg mb-1">{t("po_addPayment")}</h3>
            <p className="text-sm text-slate-500 mb-4">{t("po_balance")}: {fmt(balance)}</p>

            <label className="text-sm text-slate-600">{t("mySales_amount")}</label>
            <input type="number" autoFocus className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3"
              value={payAmount} onChange={(e) => setPayAmount(e.target.value)} required />

            <label className="text-sm text-slate-600">{t("pos_paymentMethod")}</label>
            <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3"
              value={payMethod} onChange={(e) => setPayMethod(e.target.value)} placeholder="Cash / Bank" />

            <label className="text-sm text-slate-600">{t("pos_note")}</label>
            <textarea className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-4" rows={2}
              value={payNote} onChange={(e) => setPayNote(e.target.value)} />

            <div className="flex gap-2">
              <button type="button" onClick={() => setShowPayment(false)}
                className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm font-medium">
                {t("products_cancel")}
              </button>
              <button type="submit" className="flex-1 py-2.5 bg-green-600 text-white rounded-lg text-sm font-semibold">
                {t("products_save")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Printed sheet: hidden on screen, and the only thing that prints */}
      <div className="po-print hidden print:block text-black">
        <h1 className="text-2xl font-bold mb-4">PURCHASE ORDER</h1>

        <table className="w-full text-sm mb-6">
          <tbody>
            <tr>
              <td className="align-top w-1/2 pr-4">
                <div className="text-xs uppercase text-slate-500">{t("po_supplier")}</div>
                <div className="font-semibold">{(po as any).suppliers?.name || "-"}</div>
                {(po as any).suppliers?.phone && <div>{(po as any).suppliers.phone}</div>}
                {(po as any).suppliers?.address && <div>{(po as any).suppliers.address}</div>}
              </td>
              <td className="align-top text-right">
                <div><span className="text-slate-500">{t("po_number")}: </span><strong>{po.po_number}</strong></div>
                <div><span className="text-slate-500">{t("po_orderDate")}: </span>{po.order_date}</div>
                {po.expected_date && (
                  <div><span className="text-slate-500">{t("po_expectedDate")}: </span>{po.expected_date}</div>
                )}
                <div><span className="text-slate-500">{t("po_paymentTerm")}: </span>{t(`po_term_${po.payment_term}` as any)}</div>
              </td>
            </tr>
          </tbody>
        </table>

        <table className="w-full text-sm border-collapse mb-6">
          <thead>
            <tr className="border-y border-slate-400">
              <th className="text-left py-2">{t("stockIn_product")}</th>
              <th className="text-right py-2 w-24">{t("po_orderQty")}</th>
              <th className="text-right py-2 w-32">{t("stockIn_unitCost")}</th>
              <th className="text-right py-2 w-32">{t("pos_total")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-b border-slate-200">
                <td className="py-1.5">{i.display_name}</td>
                <td className="py-1.5 text-right">{i.qty}</td>
                <td className="py-1.5 text-right">{fmt(i.unit_cost)}</td>
                <td className="py-1.5 text-right">{fmt(i.qty * i.unit_cost)}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-400">
              <td className="py-2" colSpan={3}>{t("po_subtotal")}</td>
              <td className="py-2 text-right">{fmt(total)}</td>
            </tr>
            {charges.map((c) => (
              <tr key={c.id}>
                <td className="py-1" colSpan={3}>
                  {t(`po_charge_${c.kind}` as any)}
                  {c.note ? ` (${c.note})` : ""}
                </td>
                <td className="py-1 text-right">{fmt(Number(c.amount))}</td>
              </tr>
            ))}
            {discountAmt > 0 && (
              <tr>
                <td className="py-1" colSpan={3}>{t("po_orderDiscount")}</td>
                <td className="py-1 text-right">&minus; {fmt(discountAmt)}</td>
              </tr>
            )}
            <tr className="border-t border-slate-400 font-bold">
              <td className="py-2" colSpan={3}>{t("po_grandTotal")}</td>
              <td className="py-2 text-right">{fmt(grandTotal)}</td>
            </tr>
          </tbody>
        </table>

        {(po as any).note && (
          <p className="text-sm mb-6">
            <span className="text-slate-500">{t("pos_note")}: </span>{(po as any).note}
          </p>
        )}

        <table className="w-full text-sm mt-16">
          <tbody>
            <tr>
              <td className="w-1/2 pr-12">
                <div className="border-t border-slate-400 pt-1">{t("po_preparedBy")}</div>
                <div className="text-xs text-slate-500">{po.created_by || ""}</div>
              </td>
              <td className="pl-12">
                <div className="border-t border-slate-400 pt-1">{t("po_approvedBy")}</div>
                <div className="text-xs text-slate-500">{(po as any).approved_by || ""}</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {editRow && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50 p-4 print:hidden">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-lg">
            <h3 className="font-semibold text-lg mb-1">{t("products_edit")}</h3>
            <p className="text-sm text-slate-500 mb-4">{editRow.display_name}</p>

            <label className="text-sm text-slate-600">{t("po_orderQty")}</label>
            <input type="number" autoFocus
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-1"
              value={itemQty} onChange={(e) => setItemQty(e.target.value)} />
            {Number(editRow.received_qty || 0) > 0 && (
              <p className="text-xs text-amber-600 mb-2">
                ⚠️ {t("po_receivedQty")}: {editRow.received_qty}
              </p>
            )}

            <label className="text-sm text-slate-600 block mt-2">{t("stockIn_unitCost")}</label>
            <input type="number"
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-4"
              value={itemCost} onChange={(e) => setItemCost(e.target.value)} />

            <div className="flex gap-2">
              <button onClick={() => setEditRow(null)}
                className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm font-medium">
                {t("products_cancel")}
              </button>
              <button onClick={saveItemEdit}
                className="flex-1 py-2.5 bg-green-600 text-white rounded-lg text-sm font-semibold">
                {t("products_save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {showApprove && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50 p-4 print:hidden">
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-lg">
            <h3 className="font-semibold text-lg mb-1">{t("po_approveTitle")}</h3>
            <p className="text-sm text-slate-500 mb-4">
              {po.po_number} · {fmt(grandTotal)}
            </p>

            <p className="text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2 mb-4">
              {t("po_approveHint")}
            </p>

            {canApprovePo ? (
              <div className="flex gap-2">
                <button onClick={() => setShowApprove(false)}
                  className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm font-medium">
                  {t("products_cancel")}
                </button>
                <button onClick={() => approvePo()} disabled={approving}
                  className="flex-1 py-2.5 bg-green-600 disabled:bg-slate-300 text-white rounded-lg text-sm font-semibold">
                  {approving ? "..." : t("returns_approve")}
                </button>
              </div>
            ) : (
              /* No PIN here. A PIN is for a shop floor where one screen is
                 shared; in the office the manager signs in as themselves,
                 so the only honest answer is to fetch them. */
              <>
                <p className="text-sm text-slate-600 mb-4">
                  Only the merchandising manager can approve this order.
                </p>
                <button onClick={() => setShowApprove(false)}
                  className="w-full py-2.5 border border-slate-200 rounded-lg text-sm font-medium">
                  {t("products_cancel")}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {showDep && po.supplier_id && (<DepositRequest suppliers={[{ id: po.supplier_id, name: supplierName }]} pos={[{ id: po.id, po_number: po.po_number, supplier_id: po.supplier_id }]} fixed={{ po_id: po.id, supplier_id: po.supplier_id }} onClose={() => setShowDep(false)} onDone={showToast} />)}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-slate-900 text-white px-5 py-2.5 rounded-lg text-sm z-50">
          {toast}
        </div>
      )}
    </div>
  );
}
