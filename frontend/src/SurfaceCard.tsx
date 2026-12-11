import type { ElementType, HTMLAttributes, ReactNode } from "react";

type SurfaceCardProps = {
  as?: ElementType;
  interactive?: boolean;
  className?: string;
  children?: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, "className" | "children">;

/** Shared enterprise surface — same radius, border, elevation as `.gft-surface`. */
export function SurfaceCard({
  as: Tag = "div",
  interactive = false,
  className,
  children,
  ...rest
}: SurfaceCardProps) {
  const classes = ["gft-surface", interactive ? "gft-surface--interactive" : null, className]
    .filter(Boolean)
    .join(" ");
  return (
    <Tag className={classes} {...rest}>
      {children}
    </Tag>
  );
}
