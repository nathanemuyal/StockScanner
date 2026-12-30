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
export const errorText = (e: unknown): string => (isQuotaError(e) ? `${QUOTA_MSG}. נסה שוב אחר כך.` : (e as Error).message);
