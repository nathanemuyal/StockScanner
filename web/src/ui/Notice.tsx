import type { ReactNode } from "react";

interface Props {
  kind?: "info" | "success" | "warning" | "error";
  children: ReactNode;
}

/** Inline notice banner. */
export function Notice({ kind = "info", children }: Props) {
  return <div className={`notice notice-${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

/** Floating toast; render conditionally and clear it from the parent after a timeout. */
export function Toast({ kind = "info", children }: Props) {
  return <div className={`toast notice-${kind}`} role="status">{children}</div>;
}
