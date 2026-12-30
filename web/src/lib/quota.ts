import { getCountFromServer, getDocsFromCache, type Query } from "firebase/firestore";

/**
 * How many documents match, counted on the server (one read). Without an answer (no connection, or the quota is used
 * up): how many this device holds, or null when it holds none, since that does not mean there are none.
 */
export const countDocs = (q: Query): Promise<number | null> => getCountFromServer(q).then((s) => s.data().count,
  () => getDocsFromCache(q).then((s) => s.size || null, () => null));

/**
 * The free Firebase plan stops answering once the day's reads are used up (it starts again at midnight Pacific time,
 * about 10:00 in Israel). It is not a missing connection, and the message must not say so.
 */
export const isQuotaError = (e: unknown): boolean => {
  const x = e as { code?: string; message?: string } | null;
  return x?.code === "resource-exhausted" || /quota exceeded/i.test(x?.message ?? "");
};
export const QUOTA_MSG = "נגמרה המכסה היומית של השרת. היא מתחדשת בסביבות 10:00 בבוקר";

/** What to tell the user about a failed action. */
export const errorText = (e: unknown): string => (isQuotaError(e) ? `${QUOTA_MSG}. נסה שוב אחר כך.`
  : (e as { code?: string }).code === "unavailable" ? "אין תשובה מהשרת. בדוק את החיבור ונסה שוב." : (e as Error).message);
