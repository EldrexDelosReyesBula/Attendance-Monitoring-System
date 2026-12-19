import { cn } from "@/lib/utils";

/** shadcn/ui Skeleton — Lyra preset (square, pulsing placeholder). */
function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-xl bg-foreground/10", className)}
      {...props}
    />
  );
}

export { Skeleton };
