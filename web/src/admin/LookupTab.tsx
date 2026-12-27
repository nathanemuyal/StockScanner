import { useEffect, useMemo, useState } from "react";
import { loadCatalog, type Catalog } from "../lib/catalog";
import Button from "../ui/Button";
import { Notice } from "../ui/Notice";
import Scanner from "../worker/Scanner";
import { normLocation } from "../lib/counts";
import { useCounts } from "./hooks";
import { fmtTime, type CountRow } from "./logic";
import { findSkus, shelfContents, shelfList, skuSummary } from "./lookup";

type Mode = "shelf" | "sku";

/** Admin lookup: what is on one shelf, and the total of one מקט across all shelves. Live, works offline from cache. */
export default function LookupTab() {
  const counts = useCounts();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  useEffect(() => { loadCatalog().then(setCatalog).catch(() => setCatalog(null)); }, []);

  const [mode, setMode] = useState<Mode>("shelf");
  const [shelfQ, setShelfQ] = useState(""), [shelf, setShelf] = useState<string | null>(null);
  const [skuQ, setSkuQ] = useState(""), [sku, setSku] = useState<string | null>(null);
  const [scan, setScan] = useState(false);

  const shelves = useMemo(() => shelfList(counts), [counts]);
  const openShelf = (raw: string) => { const loc = normLocation(raw); setMode("shelf"); setShelf(loc); setShelfQ(loc); };
  const openSku = (s: string) => { setMode("sku"); setSku(s); setSkuQ(s); };

  function onScan(v: string) {
    setScan(false);
    const t = v.trim();
    if (mode === "shelf") return openShelf(t);
    const hits = findSkus(t, counts, catalog);
    setSkuQ(t);
    setSku(hits.length === 1 ? hits[0].sku : null);
  }

  return (
    <>
      <div className="row" role="tablist">
        <Button variant={mode === "shelf" ? "primary" : "secondary"} onClick={() => setMode("shelf")}>לפי מדף</Button>
        <Button variant={mode === "sku" ? "primary" : "secondary"} onClick={() => setMode("sku")}>לפי מקט</Button>
      </div>
      {mode === "shelf"
        ? <ShelfView counts={counts} shelves={shelves} q={shelfQ} setQ={(v) => { setShelfQ(v); setShelf(null); }}
            shelf={shelf} openShelf={openShelf} openSku={openSku} onScan={() => setScan(true)} />
        : <SkuView counts={counts} catalog={catalog} q={skuQ} setQ={(v) => { setSkuQ(v); setSku(null); }}
            sku={sku} setSku={setSku} openShelf={openShelf} onScan={() => setScan(true)} />}
      {scan && (mode === "shelf"
        ? <Scanner title="סרוק QR של המדף" mode="location" onResult={onScan} onClose={() => setScan(false)} />
        : <Scanner title="סרוק מוצר או מקט" mode="product" onResult={onScan} onClose={() => setScan(false)} />)}
    </>
  );
}

function Search({ label, q, setQ, onScan, onEnter, list }: {
  label: string; q: string; setQ: (v: string) => void; onScan: () => void; onEnter?: () => void; list?: string;
}) {
  return (
    <div className="row">
      <input className="grow" type="search" placeholder={label} aria-label={label} value={q} list={list}
        onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && onEnter) onEnter(); }} />
      <Button variant="secondary" onClick={onScan}>סרוק</Button>
    </div>
  );
}

function qtyDetail(c: CountRow): string {
  if (c.quantityType === "יחידות" || !c.packageContent) return "";
  const loose = c.looseUnits ? ` + ${c.looseUnits}` : "";
  return ` (${c.packageCount}×${c.packageContent}${loose})`;
}

function Lines({ lines, show }: { lines: CountRow[]; show: "barcode" | "none" }) {
  return (
    <>
      {lines.map((c) => (
        <div key={c.id} className="muted">
          {show === "barcode" && <span dir="ltr">{c.barcode}</span>}{show === "barcode" && " · "}
          {c.quantity}{qtyDetail(c)} · {c.userName} · {fmtTime(c.updatedAt)}
        </div>
      ))}
    </>
  );
}

function ShelfView({ counts, shelves, q, setQ, shelf, openShelf, openSku, onScan }: {
  counts: CountRow[]; shelves: ReturnType<typeof shelfList>; q: string; setQ: (v: string) => void; shelf: string | null;
  openShelf: (l: string) => void; openSku: (s: string) => void; onScan: () => void;
}) {
  const t = q.trim();
  const exact = shelf ?? shelves.find((s) => s.location === normLocation(t))?.location ?? null;
  const data = useMemo(() => (exact ? shelfContents(counts, exact) : null), [counts, exact]);
  const low = t.toLowerCase();
  const filtered = exact ? [] : shelves.filter((s) => s.location.toLowerCase().includes(low));

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <Search label="שם מדף" q={q} setQ={setQ} onScan={onScan} list="lookup-shelves" onEnter={() => t && openShelf(t)} />
      <datalist id="lookup-shelves">{shelves.map((s) => <option key={s.location} value={s.location} />)}</datalist>

      {exact && data && (
        <>
          <div className="row spread">
            <h3>מדף {exact}</h3>
            <span><b>{data.skus}</b> מקטים · <b>{data.units}</b> יחידות</span>
          </div>
          {!data.items.length && <Notice kind="warning">לא נספר שום דבר במדף הזה.</Notice>}
          {data.items.map((it) => (
            <div key={it.sku} className="row spread" style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
              <div className="grow">
                <button type="button" className="linkbtn" onClick={() => openSku(it.sku)}><b>{it.description || it.sku}</b></button>
                {" "}<span className="muted">({it.sku})</span>
                <Lines lines={it.lines} show={it.lines.length > 1 ? "barcode" : "none"} />
              </div>
              <b style={{ fontSize: 22 }}>{it.units}</b>
            </div>
          ))}
        </>
      )}

      {!exact && (
        <>
          <p className="muted">{t ? `מדפים שמכילים "${t}"` : "כל המדפים שנספרו"} ({filtered.length})</p>
          {filtered.slice(0, 200).map((s) => (
            <button key={s.location} type="button" className="row spread linkrow" onClick={() => openShelf(s.location)}>
              <b>{s.location}</b><span className="muted">{s.skus} מקטים · {s.units} יח'</span>
            </button>
          ))}
          {t && !filtered.length && <Notice kind="warning">אין מדף כזה בספירה.</Notice>}
        </>
      )}
    </div>
  );
}

function SkuView({ counts, catalog, q, setQ, sku, setSku, openShelf, onScan }: {
  counts: CountRow[]; catalog: Catalog | null; q: string; setQ: (v: string) => void; sku: string | null;
  setSku: (s: string | null) => void; openShelf: (l: string) => void; onScan: () => void;
}) {
  const hits = useMemo(() => (q.trim().length >= 2 ? findSkus(q, counts, catalog) : []), [q, counts, catalog]);
  const chosen = sku ?? (hits.length === 1 ? hits[0].sku : null);
  const data = useMemo(() => (chosen ? skuSummary(counts, chosen) : null), [counts, chosen]);
  const product = chosen ? catalog?.bySku.get(chosen) : undefined;

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <Search label="מקט, ברקוד או שם מוצר" q={q} setQ={setQ} onScan={onScan} />

      {chosen && data && (
        <>
          <div className="row spread">
            <div className="grow">
              <h3>{product?.description || data.description || chosen}</h3>
              <span className="muted">מקט {chosen}{product?.barcode ? <> · ברקוד <span dir="ltr">{product.barcode}</span></> : null}</span>
            </div>
            <div style={{ textAlign: "center" }}><b style={{ fontSize: 32, display: "block" }}>{data.units}</b><span className="muted">סה"כ יחידות</span></div>
          </div>
          {data.locations.length
            ? <p className="muted">נספר ב-{data.locations.length} מיקומים</p>
            : <Notice kind="warning">המקט הזה עדיין לא נספר באף מיקום.</Notice>}
          {data.locations.map((l) => (
            <div key={l.location} className="row spread" style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
              <div className="grow">
                <button type="button" className="linkbtn" onClick={() => openShelf(l.location)}><b>{l.location}</b></button>
                <Lines lines={l.lines} show={l.lines.length > 1 ? "barcode" : "none"} />
              </div>
              <b style={{ fontSize: 22 }}>{l.units}</b>
            </div>
          ))}
          {hits.length > 1 && <Button variant="secondary" onClick={() => setSku(null)}>חזרה לתוצאות</Button>}
        </>
      )}

      {!chosen && q.trim().length >= 2 && (
        <>
          <p className="muted">תוצאות ({hits.length}{hits.length === 30 ? "+" : ""})</p>
          {hits.map((h) => (
            <button key={h.sku} type="button" className="row spread linkrow" onClick={() => setSku(h.sku)}>
              <span><b>{h.description || h.sku}</b> <span className="muted">({h.sku})</span></span>
              <span className="muted">{h.counted ? `${skuSummary(counts, h.sku).units} יח'` : "לא נספר"}</span>
            </button>
          ))}
          {!hits.length && <Notice kind="warning">לא נמצא מוצר.</Notice>}
        </>
      )}
      {!chosen && q.trim().length < 2 && <p className="muted">הקלד לפחות 2 תווים או סרוק.</p>}
    </div>
  );
}
