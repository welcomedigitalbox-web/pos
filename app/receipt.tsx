"use client";

import type { ReactNode } from "react";
function fmt(n: number) {
  return n.toLocaleString();
}

function mmk(n: number) {
  return n.toLocaleString() + " MMK";
}

export type ReceiptData = {
  storeId: string;
  businessName: string | null;
  phone: string | null;
  address: string | null;
  footerText: string | null;
  logoText: string | null;
  saleRef: string;
  createdAt: string;
  items: { name: string; qty: number; price: number; lineTotal: number; unit?: string | null }[];
  subtotal: number;
  // What the promotion and the line-by-line haggling took off. The
  // customer should be able to add the slip up himself.
  promoDiscount?: number;
  promoLabel?: string;
  lineDiscount?: number;
  discountLabel: string;
  discountAmount: number;
  vatPercent: number;
  vatAmount: number;
  roundingAdjustment?: number;
  grandTotal: number;
  paymentMethod: string;
  // When the customer pays with more than one method, the slip has to show
  // which, or neither the customer nor the till can be checked later.
  paymentLines?: { method: string; amount: number }[];
  amountReceived: number;
  change: number;
  advancePayment: number;
  balanceDue: number;
  note: string;
  customerName: string;
  cashierEmail: string;
  saleRepName?: string;
};

// Burmese has no spaces, so a long footer breaks wherever it likes and can
// leave a lone closing particle (ရှင်) on the next line. Each line keeps its
// last three segments together; the rest still wraps normally.
function footerLines(text: string) {
  const Seg = (Intl as unknown as {
    Segmenter?: new (l: string, o: { granularity: string }) => { segment(s: string): Iterable<{ segment: string }> };
  }).Segmenter;
  return text.split("\n").map((line, i) => {
    let body: ReactNode = line;
    if (Seg && line) {
      const parts = Array.from(new Seg("my", { granularity: "word" }).segment(line)).map((x) => x.segment);
      if (parts.length > 3) {
        body = (
          <>
            {parts.slice(0, -3).join("")}
            <span style={{ whiteSpace: "nowrap" }}>{parts.slice(-3).join("")}</span>
          </>
        );
      }
    }
    return <div key={i}>{body || "\u00A0"}</div>;
  });
}

const RULE = { borderTop: "1px solid #000", margin: "10px 0" };
const ROW = { display: "flex", justifyContent: "space-between", gap: 12 };
const MUTED = { color: "#000" };
// Description | Qty | Price | Amount, sized for the 80mm slip.
const COLS = "1fr 30px 66px 78px";

export default function Receipt({ data }: { data: ReceiptData | null }) {
  if (!data) return null;

  // Always Yangon time, whatever timezone the till's computer is set to.
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Yangon",
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(data.createdAt));
  const pick = (t: string) => parts.find((x) => x.type === t)?.value || "";
  const date = pick("day") + "/" + pick("month") + "/" + pick("year") + " " + pick("hour") + ":" + pick("minute");

  return (
    <div id="receipt-print" style={{ fontSize: 13, lineHeight: 1.3 }}>
      <div style={{ textAlign: "center", marginBottom: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: 0.3 }}>
          {data.businessName || data.storeId}
        </div>
        {data.logoText && <div style={{ ...MUTED, fontSize: 12 }}>{data.logoText}</div>}
        {data.address && <div style={{ ...MUTED, fontSize: 10, lineHeight: 1.6, whiteSpace: "pre-line" }}>{String(data.address).replace(/\\n|\/n/g, "\n")}</div>}
        {data.phone && <div style={{ ...MUTED, fontSize: 12 }}>{data.phone}</div>}
      </div>

      <div style={RULE} />

      <div style={ROW}>
        <span style={{ fontWeight: 700 }}>{data.saleRef}</span>
        <span style={MUTED}>{date}</span>
      </div>

      {(data.customerName || data.cashierEmail || data.saleRepName) && (
        <>
          <div style={RULE} />
          {data.customerName && (
            <>
              <div style={{ ...MUTED, fontSize: 12 }}>Customer</div>
              <div style={{ fontWeight: 600 }}>{data.customerName}</div>
            </>
          )}
          {data.saleRepName && (
            <div style={{ ...MUTED, fontSize: 12, marginTop: 2 }}>Sales rep: {data.saleRepName}</div>
          )}
          {data.cashierEmail && (
            <div style={{ ...MUTED, fontSize: 12, marginTop: 2 }}>{data.cashierEmail.split("@")[0]}</div>
          )}
        </>
      )}

      <div style={RULE} />

      <div style={{ display: "grid", gridTemplateColumns: COLS, columnGap: 8, fontSize: 12, marginBottom: 6, paddingBottom: 4, borderBottom: "1px dashed #000" }}>
        <span>Description</span>
        <span style={{ textAlign: "right" }}>Qty</span>
        <span style={{ textAlign: "right" }}>Price</span>
        <span style={{ textAlign: "right" }}>Amount</span>
      </div>

      {data.items.map((item, i) => (
        <div key={i} style={{ marginBottom: 3 }}>
          <div style={{ overflowWrap: "anywhere" }}>{item.name}{item.unit ? " (" + item.unit + ")" : ""}</div>
          <div style={{ display: "grid", gridTemplateColumns: COLS, columnGap: 8 }}>
            <span />
            <span style={{ textAlign: "right" }}>{item.qty}</span>
            <span style={{ textAlign: "right" }}>{fmt(item.price)}</span>
            <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>{fmt(item.lineTotal)}</span>
          </div>
        </div>
      ))}

      <div style={RULE} />

      <div style={ROW}>
        <span>Total Qty</span>
        <span>{data.items.reduce((n, it) => n + Number(it.qty || 0), 0)}</span>
      </div>

      {!!data.promoDiscount && data.promoDiscount > 0 && (
        <>
          <div style={ROW}>
            <span>Promotion</span>
            <span>-{mmk(data.promoDiscount)}</span>
          </div>
          {data.promoLabel && (
            <div style={{ ...ROW, fontSize: 12, opacity: 0.75 }}>
              <span>{data.promoLabel}</span>
            </div>
          )}
        </>
      )}
      {!!data.lineDiscount && data.lineDiscount > 0 && (
        <div style={ROW}>
          <span>Item discount</span>
          <span>-{mmk(data.lineDiscount)}</span>
        </div>
      )}
      <div style={ROW}>
        <span>Subtotal</span>
        <span>{mmk(data.subtotal)}</span>
      </div>
      {data.discountAmount > 0 && (
        <div style={ROW}>
          <span>Discount ({data.discountLabel})</span>
          <span>-{mmk(data.discountAmount)}</span>
        </div>
      )}
      {data.vatAmount > 0 && (
        <div style={ROW}>
          <span>VAT ({data.vatPercent}%)</span>
          <span>{mmk(data.vatAmount)}</span>
        </div>
      )}

      {!!data.roundingAdjustment && data.roundingAdjustment !== 0 && (
        <div style={ROW}>
          <span>Rounding</span>
          <span>
            {data.roundingAdjustment > 0 ? "+" : ""}
            {mmk(data.roundingAdjustment)}
          </span>
        </div>
      )}

      <div style={{ ...ROW, fontWeight: 700, fontSize: 14, marginTop: 10 }}>
        <span>Total</span>
        <span>{mmk(data.grandTotal)}</span>
      </div>

      <div style={RULE} />

      <div style={ROW}>
        <span style={MUTED}>Payment</span>
        <span>{data.paymentMethod}</span>
      </div>
      {(data.paymentLines?.length ?? 0) > 1 &&
        data.paymentLines!.map((p, i) => (
          <div key={i} style={{ ...ROW, fontSize: 12 }}>
            <span style={MUTED}>&nbsp;&nbsp;{p.method}</span>
            <span>{mmk(p.amount)}</span>
          </div>
        ))}
      {data.paymentMethod === "Cash" && (
        <>
          <div style={ROW}>
            <span style={MUTED}>Received</span>
            <span>{mmk(data.amountReceived)}</span>
          </div>
          <div style={ROW}>
            <span style={MUTED}>Change</span>
            <span>{mmk(data.change)}</span>
          </div>
        </>
      )}
      {data.paymentMethod === "COD" && data.advancePayment > 0 && (
        <>
          <div style={ROW}>
            <span style={MUTED}>Advance paid</span>
            <span>{mmk(data.advancePayment)}</span>
          </div>
          <div style={{ ...ROW, fontWeight: 600 }}>
            <span>Balance due</span>
            <span>{mmk(data.balanceDue)}</span>
          </div>
          {data.change > 0 && (
            <div style={ROW}>
              <span style={MUTED}>Change</span>
              <span>{mmk(data.change)}</span>
            </div>
          )}
        </>
      )}

      {data.note && (
        <>
          <div style={RULE} />
          <div style={{ ...MUTED, fontSize: 12 }}>{data.note}</div>
        </>
      )}

      <div style={{ textAlign: "center", marginTop: 16, fontSize: 10, lineHeight: 1.9, ...MUTED }}>
        {footerLines(String(data.footerText || "Thank you!").replace(/\\n|\/n/g, "\n").replace(/[ \t]+(ရှင်|ရှင့်|ခင်ဗျာ|ဗျာ)(?=["”\s]*$)/g, "\u00A0$1"))}
      </div>
    </div>
  );
}
