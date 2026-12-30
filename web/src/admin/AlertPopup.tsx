import { useEffect, useRef, useState } from "react";
import { alertFeedback } from "../lib/feedback";
import AlertCard from "./AlertCard";
import { useOpenAlerts } from "./alerts";

/** Number of open alerts, on the tab label. */
export function AlertBadge() {
  const n = useOpenAlerts().length;
  return n > 0 ? <span className="badge alert-badge">{n}</span> : null;
}

/** In the corner over whatever tab the admin is on, one alert at a time; the page behind it stays usable. Comes with a sound and a vibration for each new one. */
export default function AlertPopup() {
  const open = useOpenAlerts();
  const [later, setLater] = useState<string[]>([]); // put aside until the panel is opened again; still in the tracking tab
  const heard = useRef(new Set<string>());
  useEffect(() => {
    const fresh = open.filter((a) => !heard.current.has(a.id));
    fresh.forEach((a) => heard.current.add(a.id));
    if (fresh.length) alertFeedback();
  }, [open]);
  const waiting = open.filter((a) => !later.includes(a.id));
  const a = waiting[0];
  if (!a) return null;
  return (
    <div className="popup-backdrop corner noprint">
      <div role="alertdialog" aria-label="התראת חריגה" className="popup">
        {waiting.length > 1 && <small className="popup-more">ועוד {waiting.length - 1} התראות</small>}
        <AlertCard key={a.id} alert={a} onLater={() => setLater([...later, a.id])} />
      </div>
    </div>
  );
}
