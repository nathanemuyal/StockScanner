import { useState } from "react";
import { useNavigate } from "react-router-dom";
import Screen from "../ui/Screen";
import { StepArt } from "./TutorialArt";
import Button from "../ui/Button";
import "./worker.css";

const STEPS: { icon: string; title: string; text: string }[] = [
  { icon: "📱", title: "הצטרפות", text: "סורקים את קוד ה-QR שקיבלתם מהמנהל, מזינים שם וטלפון וממתינים לאישור. המסך מתעדכן לבד כשהמנהל מאשר." },
  { icon: "📍", title: "1. סורקים מיקום", text: "לוחצים על \"סרוק מיקום\" וסורקים את ה-QR שעל המדף. אפשר גם להקליד את המיקום ידנית. כל העובדים סופרים יחד, ללא חלוקה לאזורים." },
  { icon: "🔍", title: "2. סורקים מוצר", text: "לוחצים על \"סרוק מוצר\" ומכוונים את המצלמה לברקוד. אפשר גם להקליד ברקוד, או לחפש לפי מקט או תיאור." },
  { icon: "🔢", title: "3. מזינים כמות", text: "בוחרים אם סופרים יחידות או אריזות, מזינים כמות ושומרים. למוצר הבא לוחצים שוב \"סרוק מוצר\"." },
  { icon: "✅", title: "4. מסיימים מיקום", text: "בסיום המדף לוחצים \"מיקום הבא\", והמצלמה נפתחת לסריקת המדף הבא. בתחתית המסך רואים את מה שנספר במיקום, ואפשר לערוך או למחוק ספירה שלכם. כל עוד אתם במדף הוא נעול לאחרים. כדי לספור שוב מדף שסיימתם סורקים את ה-QR שלו, והספירה האחרונה קובעת." },
  { icon: "⚠️", title: "ברקוד לא מוכר", text: "אם הברקוד לא בקטלוג, מצלמים את המוצר ושולחים למנהל עם כמות. אם הסריקה נראית שגויה, סורקים שוב ובודקים מול הספרות שעל המוצר." },
  { icon: "📶", title: "אין קליטה?", text: "ממשיכים לספור כרגיל. הספירות נשמרות בטלפון ונשלחות לבד כשהחיבור חוזר." },
];

export default function Tutorial() {
  const [i, setI] = useState(0);
  const nav = useNavigate();
  const exit = () => (window.history.length > 1 ? nav(-1) : nav("/")); // back to where the user came from
  const s = STEPS[i];
  const last = i === STEPS.length - 1;
  return (
    <Screen title="איך סופרים?" actions={<Button variant="secondary" onClick={exit}>{last ? "סגור" : "דלג"}</Button>}>
      <div className="card" style={{ textAlign: "center", display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "center" }}><StepArt step={i} /></div>
        <h2 style={{ margin: 0 }}>{s.title}</h2>
        <p style={{ margin: 0, fontSize: 18, lineHeight: 1.5 }}>{s.text}</p>
      </div>
      <small className="muted" dir="ltr" style={{ textAlign: "center" }}>{i + 1} / {STEPS.length}</small>
      <div className="w-row">
        <Button variant="secondary" disabled={i === 0} onClick={() => setI(i - 1)}>הקודם</Button>
        {last
          ? <Button onClick={exit}>מתחילים לספור</Button>
          : <Button onClick={() => setI(i + 1)}>הבא</Button>}
      </div>
    </Screen>
  );
}
