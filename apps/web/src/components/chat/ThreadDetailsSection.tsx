import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "../../lib/utils";

export function ThreadDetailsSection({
  headingId,
  title,
  actions,
  separated = true,
  showHeading = true,
  collapse,
  children,
  ...props
}: Omit<ComponentProps<"section">, "className" | "style" | "title" | "aria-labelledby"> & {
  headingId: string;
  title: string;
  actions?: ReactNode;
  separated?: boolean;
  showHeading?: boolean;
  /** Turns the heading into a toggle; `summary` sits beside the title while collapsed. */
  collapse?: {
    readonly collapsed: boolean;
    readonly onCollapsedChange: (collapsed: boolean) => void;
    readonly summary?: ReactNode;
  };
}) {
  const collapsed = collapse?.collapsed === true;
  return (
    <section
      {...props}
      aria-labelledby={showHeading ? headingId : undefined}
      aria-label={showHeading ? undefined : title}
      // A row can still render nothing (a fresh draft quiets Git actions), so an empty section
      // collapses, and a divider only follows a section that has content.
      className={cn(
        "px-2 pt-2 pb-2.5 has-[>div:last-child:empty]:hidden",
        separated && "border-border/65 [section:not(:has(>div:last-child:empty))~&]:border-t",
      )}
    >
      <div
        className={cn(
          "mb-1 flex min-h-8 min-w-0 items-center justify-between gap-2 px-2.5",
          !showHeading && "hidden",
        )}
      >
        <h3
          id={headingId}
          className="min-w-0 truncate text-2xs font-medium text-muted-foreground select-none"
        >
          {collapse ? (
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={() => collapse.onCollapsedChange(!collapsed)}
              className="-mx-1 flex cursor-pointer items-center gap-1 rounded-sm px-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
            >
              <span className="min-w-0 truncate">{title}</span>
              {collapsed && collapse.summary !== undefined ? " " : null}
              {collapsed && collapse.summary !== undefined ? (
                <span className="shrink-0 tabular-nums text-muted-foreground/70">
                  {collapse.summary}
                </span>
              ) : null}
              <ChevronDownIcon
                aria-hidden
                className={cn("size-3 shrink-0 transition-transform", collapsed && "-rotate-90")}
              />
            </button>
          ) : (
            title
          )}
        </h3>
        {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
      </div>
      {collapsed ? null : children}
    </section>
  );
}
