import type { Area } from "../types";

const norm = (s: string) => s.trim().toUpperCase();

/** True when location starts with one of the prefixes. No prefixes = no restriction. */
export function locationInPrefixes(location: string, prefixes: string[] | undefined | null): boolean {
  const ps = (prefixes ?? []).map(norm).filter(Boolean);
  if (ps.length === 0) return true;
  const loc = norm(location);
  return ps.some((p) => loc.startsWith(p));
}

export function locationInArea(location: string, area: Pick<Area, "locationPrefixes"> | null | undefined): boolean {
  return area ? locationInPrefixes(location, area.locationPrefixes) : true;
}

/** Area is assigned to someone other than me. */
export function isAreaTaken(area: Pick<Area, "assignedUid">, myUid: string): boolean {
  return !!area.assignedUid && area.assignedUid !== myUid;
}
