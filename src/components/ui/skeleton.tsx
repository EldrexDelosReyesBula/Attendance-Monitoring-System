import { cn } from "@/lib/utils";

/** shadcn/ui Skeleton — Lyra preset (square, pulsing placeholder). */
function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("animate-pulse rounded-none bg-muted", className)}
      {...props}
    />
  );
}

export { Skeleton };
