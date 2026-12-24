import { useEffect, useState } from "react";
import { collection, doc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";
import type { Area, SettingsConfig, UserDoc } from "../types";
import type { ShelfLock } from "../worker/shelfLock";
import type { CountRow } from "./logic";

function useCol<T>(name: string, map: (id: string, d: Record<string, unknown>) => T): T[] {
  const [rows, setRows] = useState<T[]>([]);
  useEffect(() => onSnapshot(collection(db, name), (s) => setRows(s.docs.map((d) => map(d.id, d.data())))), [name]); // eslint-disable-line react-hooks/exhaustive-deps
  return rows;
}
export const useUsers = () => useCol("users", (uid, d) => ({ ...d, uid }) as unknown as UserDoc);
export const useAreas = () => useCol("areas", (id, d) => ({ ...d, id }) as unknown as Area);
export const useShelfLocks = () => useCol("shelfLocks", (_id, d) => d as unknown as ShelfLock);
export const useCounts = () => useCol("counts", (id, d) => ({ ...d, id }) as unknown as CountRow);

/** Everyone with admin access (config/admins). */
export function useAdminUids(): string[] {
  const [uids, set] = useState<string[]>([]);
  useEffect(() => onSnapshot(doc(db, "config", "admins"), (s) => set((s.data()?.uids as string[] | undefined) ?? []), () => undefined), []);
  return uids;
}

export function useSettings(): { settings: Partial<SettingsConfig> | null; loaded: boolean } {
  const [state, set] = useState<{ settings: Partial<SettingsConfig> | null; loaded: boolean }>({ settings: null, loaded: false });
  useEffect(() => onSnapshot(doc(db, "config", "settings"), (s) => set({ settings: s.exists() ? (s.data() as Partial<SettingsConfig>) : null, loaded: true })), []);
  return state;
}
