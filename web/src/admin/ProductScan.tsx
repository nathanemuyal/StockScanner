import { useState } from "react";
import { createPortal } from "react-dom";
import { setDoc } from "firebase/firestore";
import { aliasData, aliasRef, defineBarcode, loadCatalog, refreshCatalog, type Catalog } from "../lib/catalog";
import type { Product } from "../types";
import { findProduct, type ProductHit } from "../lib/codeMatch";
import Button from "../ui/Button";
import { Loading } from "../ui/Screen";
import { Notice } from "../ui/Notice";
import Scanner from "../worker/Scanner";
import { LinkPicker } from "./UnknownTab";

type Step = { at: "closed" } | { at: "scan" } | ({ at: "result"; code: string } & Result);
interface Result { hit?: ProductHit | null; failed?: boolean; linking?: boolean; linked?: boolean; error?: string }

/**
 * Owner: scan any barcode and see at once which product it is. Has nothing to do with the count; the only thing
 * it can save is a link of an unknown barcode to a catalog מקט, when the owner asks for it.
 */
export default function ProductScan() {
  const [step, setStep] = useState<Step>({ at: "closed" });
  const [catalog, setCatalog] = useState<Catalog | null>(null); // kept between scans: loading re-reads all the additions

  const showFor = (code: string) => (r: Result) => // unless closed meanwhile
    setStep((s) => (s.at === "result" && s.code === code ? { at: "result", code, ...r } : s));

  function link(code: string, p: Product) {
    if (!catalog || !window.confirm(`לשייך את הברקוד ${code} למוצר ${p.description || p.sku} (מקט ${p.sku})?`)) return;
    const show = showFor(code), before = catalog;
    const r = defineBarcode(catalog, code, p.sku);
    if (!r.ok) return show({ hit: null, error: r.error });
    setCatalog(r.catalog);
    show({ hit: { product: r.product, barcode: code }, linked: true });
    // offline, setDoc resolves only on server ack: do not wait for it
    setDoc(aliasRef(code), aliasData(code, r.product.sku))
      .catch(() => { setCatalog(before); show({ hit: null, error: "השיוך לא נשמר. נסה שוב." }); });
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
                  <Notice kind={step.error ? "error" : "warning"}>{step.error ?? "הברקוד לא נמצא בקטלוג."}</Notice>
                  {step.linking
                    ? <LinkPicker catalog={catalog} busy={false} onPick={(p) => link(step.code, p)} onCancel={() => showFor(step.code)({ hit: null })} />
                    : <Button block onClick={() => showFor(step.code)({ hit: null, linking: true })}>שייך למקט קיים</Button>}
                </>
              )
              : (
                <>
                  {step.linked && <Notice kind="success">הברקוד שויך למוצר.</Notice>}
                  <h2>{step.hit.product.description || "ללא תיאור"}</h2>
                  <p>מקט: <b dir="ltr">{step.hit.product.sku}</b></p>
                  {info && info.content > 0 && <p>{info.role}, תכולה: <b>{info.content}</b></p>}
                  {step.hit.product.location && <p>מיקום בקטלוג: <b dir="ltr">{step.hit.product.location}</b></p>}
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
