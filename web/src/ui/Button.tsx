import type { ButtonHTMLAttributes } from "react";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger";
  block?: boolean;
};

export default function Button({ variant = "primary", block, className = "", ...rest }: Props) {
  return <button className={`btn btn-${variant}${block ? " btn-block" : ""} ${className}`} {...rest} />;
}
