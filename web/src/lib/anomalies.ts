import type { CountDoc } from "../types";

/** More different מקטים than this by one worker on one shelf alerts the admin. No alert ever stops the worker. */
export const SHELF_MAX_SKUS = 10;
/** A shelf with more מקטים than this is "loaded"... */
export const LOADED_SKUS = 7;
/** ...and more than this many loaded shelves in a row by one worker alerts the admin. */
export const LOADED_IN_ROW = 3;

type Row = Pick<CountDoc, "location" | "sku" | "createdAt" | "updatedAt">;
export interface Shelf { location: string; skus: number; last: number }

/**
 * One worker's shelves, newest first. A shelf's time is when its last product was first counted, so correcting a
 * quantity later (worker or admin) does not move it in the sequence.
 */
export function shelvesInOrder(rows: Row[]): Shelf[] {
  const m = new Map<string, { skus: Set<string>; last: number }>();
  for (const c of rows) {
    const e = m.get(c.location) ?? { skus: new Set<string>(), last: 0 };
    e.skus.add(c.sku);
    e.last = Math.max(e.last, (c.createdAt ?? c.updatedAt)?.toMillis() ?? 0);
    m.set(c.location, e);
  }
  return [...m].map(([location, e]) => ({ location, skus: e.skus.size, last: e.last })).sort((a, b) => b.last - a.last);
}

/** The loaded shelves in a row at the start of the list (= up to now, for a newest-first list). */
export function loadedStreak(shelves: Shelf[]): Shelf[] {
  const end = shelves.findIndex((s) => s.skus <= LOADED_SKUS);
  return end < 0 ? shelves : shelves.slice(0, end);
}

/** The longest run of loaded shelves the worker had at any time. */
export function longestStreak(shelves: Shelf[]): number {
  let best = 0, run = 0;
  for (const s of shelves) { run = s.skus > LOADED_SKUS ? run + 1 : 0; best = Math.max(best, run); }
  return best;
}

export interface SaveCheck {
  /** מקטים the worker has on the shelf, the one being saved included */
  skus: number;
  /** this save took the shelf over the limit: tell the admin */
  over: boolean;
  /** the loaded shelves in a row (this one first) when the admin should hear about them, else null */
  streak: Shelf[] | null;
}

/** What saving `sku` on `location` means, given everything this worker counted before it. */
export function checkSave(mine: Row[], location: string, sku: string, now = Date.now()): SaveCheck {
  const here = new Set(mine.filter((c) => c.location === location).map((c) => c.sku));
  const before = here.size;
  here.add(sku);
  const skus = here.size;
  let streak: Shelf[] | null = null;
  if (before <= LOADED_SKUS && skus > LOADED_SKUS) { // this shelf has just become loaded
    const run = loadedStreak([{ location, skus, last: now }, ...shelvesInOrder(mine).filter((s) => s.location !== location)]);
    if (run.length > LOADED_IN_ROW) streak = run;
  }
  return { skus, over: before <= SHELF_MAX_SKUS && skus > SHELF_MAX_SKUS, streak };
}

/** One alert a day per worker and shelf. */
export const shelfAlertId = (uid: string, location: string, day: string): string => `shelf_${uid}_${day}_${location}`.replace(/\//g, "_");

/** One alert per LOADED_IN_ROW + 1 loaded shelves of the same run (the 4th, the 8th, ...), not one for every further shelf. */
export function streakAlertId(uid: string, streak: Shelf[], day: string): string {
  const start = streak[streak.length - 1].location;
  return `streak_${uid}_${day}_${start}_${Math.floor(streak.length / (LOADED_IN_ROW + 1))}`.replace(/\//g, "_");
}

/** Per worker figures for the admin's tracking tab, the most unusual first. */
export function workerAnomalies(counts: (Row & Pick<CountDoc, "uid" | "userName">)[]) {
  const by = new Map<string, { name: string; rows: Row[] }>();
  for (const c of counts) {
    const e = by.get(c.uid) ?? { name: c.userName, rows: [] };
    e.rows.push(c);
    by.set(c.uid, e);
  }
  return [...by].map(([uid, { name, rows }]) => {
    const shelves = shelvesInOrder(rows);
    return {
      uid, name, shelves,
      loaded: shelves.filter((s) => s.skus > LOADED_SKUS).length,
      over: shelves.filter((s) => s.skus > SHELF_MAX_SKUS).length,
      average: Math.round((shelves.reduce((n, s) => n + s.skus, 0) / shelves.length) * 10) / 10,
      longest: longestStreak(shelves),
    };
  }).sort((a, b) => b.over - a.over || b.loaded - a.loaded || b.average - a.average);
}
