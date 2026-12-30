import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { setDoc } from "firebase/firestore";
import { aliasData, aliasRef, defineBarcode, loadCatalog, refreshCatalog, unlinkBarcode, watchAliases, type Catalog } from "../lib/catalog";
import type { Product } from "../types";
import { findProduct, type ProductHit } from "../lib/codeMatch";
import Button from "../ui/Button";
import { Loading } from "../ui/Screen";
import { Notice } from "../ui/Notice";
import Scanner from "../worker/Scanner";
import { LinkPicker } from "./UnknownTab";

type Step = { at: "closed" } | { at: "scan" } | ({ at: "result"; code: string } & Result);
interface Result { hit?: ProductHit | null; failed?: boolean; linking?: boolean; done?: string; error?: string }

const KEPT = "ספירות שכבר נשמרו לא ישתנו.";

/**
 * Owner: scan any barcode and see at once which product it is. Has nothing to do with the count; the only thing
 * it can save is the link of a barcode to a catalog מקט: making one for an unknown barcode, changing the מקט of any other
 * (one of the Excel too), and cancelling. Every phone follows at once (watchAliases).
 */
export default function ProductScan() {
  const [step, setStep] = useState<Step>({ at: "closed" });
  const [catalog, setCatalog] = useState<Catalog | null>(null); // kept between scans: loading re-reads all the additions

  const showFor = (code: string) => (r: Result) => // unless closed meanwhile
    setStep((s) => (s.at === "result" && s.code === code ? { at: "result", code, ...r } : s));

  const loaded = catalog !== null;
  useEffect(() => (loaded ? watchAliases(setCatalog) : undefined), [loaded]);

  /** Show the new state now and save it; put the old one back if it is refused. Offline, setDoc only resolves on server ack. */
  function save(code: string, barcode: string, sku: string, over: boolean, next: Catalog, after: Result, before: Result) {
    const show = showFor(code), old = catalog;
    setCatalog(next);
    show(after);
    setDoc(aliasRef(barcode), aliasData(barcode, sku, over))
      .catch(() => { setCatalog(old); show({ ...before, error: "השינוי לא נשמר. נסה שוב." }); });
  }

  /** Tie the scanned barcode to a מקט; `hit` is what it is linked to now, if anything. */
  function link(code: string, hit: ProductHit | null, p: Product) {
    const barcode = hit?.barcode ?? code; // the spelling the link is saved under
    const name = `${p.description || p.sku} (מקט ${p.sku})`;
    if (!catalog || !window.confirm(hit ? `להעביר את הברקוד ${barcode} ממקט ${hit.product.sku} למוצר ${name}?\n\nהשינוי יחול על כל העובדים. ${KEPT}` : `לשייך את הברקוד ${barcode} למוצר ${name}?`)) return;
    const r = defineBarcode(catalog, barcode, p.sku, !!hit);
    if (!r.ok) return showFor(code)({ hit, error: r.error });
    save(code, barcode, r.product.sku, r.over, r.catalog,
      { hit: { product: r.product, barcode }, done: hit ? "המקט שונה לכל העובדים." : "הברקוד שויך למוצר." }, { hit });
  }

  function unlink(code: string, hit: ProductHit) {
    if (!catalog) return;
    const next = unlinkBarcode(catalog, hit.barcode), back = next.byBarcode.get(hit.barcode);
    if (!window.confirm(back ? `להחזיר את הברקוד ${hit.barcode} למקט ${back.sku}, כמו באקסל?\n${KEPT}`
      : `לבטל את השיוך של הברקוד ${hit.barcode} למוצר ${hit.product.description || hit.product.sku}?\n${KEPT}`)) return;
    save(code, hit.barcode, "", false, next, back ? { hit: { product: back, barcode: hit.barcode }, done: "הברקוד חזר למקט שבאקסל." }
      : { hit: null, done: "השיוך בוטל. הברקוד לא משויך לאף מקט." }, { hit });
  }

  async function onCode(code: string) {
    const show = showFor(code);
    setStep({ at: "result", code });
    try {
      let hit = catalog && findProduct(catalog, code);
      if (!hit) { // first scan, or a barcode linked since the catalog was loaded
        const fresh = await (catalog ? refreshCatalog() : loadCatalog());
        setCatalog(fresh);
        hit = findProduct(fresh, code);
      }
      show({ hit });
    } catch { show({ failed: true }); }
  }

  const close = () => setStep({ at: "closed" });
  const info = step.at === "result" && step.hit ? catalog?.info.get(step.hit.barcode) : undefined;
  const linked = step.at === "result" && !!step.hit && !!catalog?.aliases.has(step.hit.barcode);
  const was = step.at === "result" && step.hit ? catalog?.replaced.get(step.hit.barcode) : undefined;
  const picker = (code: string, hit: ProductHit | null) =>
    <LinkPicker catalog={catalog} busy={false} onPick={(p) => link(code, hit, p)} onCancel={() => showFor(code)({ hit })} />;
  return (
    <>
      <Button variant="secondary" onClick={() => setStep({ at: "scan" })}>זיהוי מוצר</Button>
      {/* outside the header: its stacking and button styles must not apply */}
      {step.at !== "closed" && createPortal(step.at === "scan"
        ? <Scanner title="סרוק ברקוד לזיהוי המוצר" mode="product" onResult={(v) => void onCode(v)} onClose={close} />
        : (
        <div className="popup-backdrop noprint">
          <div role="dialog" aria-modal="true" aria-label="זיהוי מוצר" className="popup card">
            {step.failed ? <Notice kind="error">טעינת הקטלוג נכשלה. בדוק חיבור ונסה שוב.</Notice>
              : step.hit === undefined ? <Loading>מחפש…</Loading>
              : step.hit === null ? (
                <>
                  <Notice kind={step.error ? "error" : step.done ? "success" : "warning"}>{step.error ?? step.done ?? "הברקוד לא נמצא בקטלוג."}</Notice>
                  {step.linking
                    ? picker(step.code, null)
                    : <Button block onClick={() => showFor(step.code)({ hit: null, linking: true })}>שייך למקט קיים</Button>}
                </>
              )
              : (
                <>
                  {step.error && <Notice kind="error">{step.error}</Notice>}
                  {step.done && <Notice kind="success">{step.done}</Notice>}
                  <h2>{step.hit.product.description || "ללא תיאור"}</h2>
                  <p>מקט: <b dir="ltr">{step.hit.product.sku}</b></p>
                  {info && info.content > 0 && <p>{info.role}, תכולה: <b>{info.content}</b></p>}
                  {step.hit.product.location && <p>מיקום בקטלוג: <b dir="ltr">{step.hit.product.location}</b></p>}
                  {step.hit.barcode && (step.linking ? picker(step.code, step.hit) : (
                    <div className="row">
                      {linked && <span className="muted" style={{ flexBasis: "100%" }}>{was ? <>המקט שונה ידנית. באקסל: <b dir="ltr">{was.row.sku}</b></> : "הברקוד שויך ידנית"}</span>}
                      <Button variant="secondary" onClick={() => showFor(step.code)({ hit: step.hit, linking: true })}>שנה מקט</Button>
                      {linked && <Button variant="danger" onClick={() => step.hit && unlink(step.code, step.hit)}>{was ? "החזר למקט שבאקסל" : "בטל שיוך"}</Button>}
                    </div>
                  ))}
                </>
              )}
            <p className="muted">קוד שנסרק: <span dir="ltr">{step.code}</span></p>
            <div className="row">
              <Button onClick={() => setStep({ at: "scan" })}>סרוק עוד</Button>
              <Button variant="secondary" onClick={close}>סגור</Button>
            </div>
          </div>
        </div>
      ), document.body)}
    </>
  );
}
