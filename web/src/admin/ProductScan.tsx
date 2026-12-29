import { useState } from "react";
import { createPortal } from "react-dom";
import { loadCatalog, refreshCatalog, type Catalog } from "../lib/catalog";
import { findProduct, type ProductHit } from "../lib/codeMatch";
import Button from "../ui/Button";
import { Loading } from "../ui/Screen";
import { Notice } from "../ui/Notice";
import Scanner from "../worker/Scanner";

type Step = { at: "closed" } | { at: "scan" } | { at: "result"; code: string; hit?: ProductHit | null; failed?: boolean };

/** Owner: scan any barcode and see at once which product it is. Has nothing to do with the count and saves nothing. */
export default function ProductScan() {
  const [step, setStep] = useState<Step>({ at: "closed" });
  const [catalog, setCatalog] = useState<Catalog | null>(null); // kept between scans: loading re-reads all the additions

  async function onCode(code: string) {
    const show = (r: { hit?: ProductHit | null; failed?: boolean }) => // unless closed meanwhile
      setStep((s) => (s.at === "result" && s.code === code ? { at: "result", code, ...r } : s));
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
              : step.hit === null ? <Notice kind="warning">הברקוד לא נמצא בקטלוג.</Notice>
              : (
                <>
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
