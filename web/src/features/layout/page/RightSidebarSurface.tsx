import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";
import {
  TOP_NAV_HEIGHT,
  VIEWPORT_HEIGHT_WITH_TOP_NAV,
} from "@/features/layout/page/constants";

type RightSidebarSurfaceProps = {
  width: number;
  children: ReactNode;
  className?: string;
};

export const RightSidebarSurface = ({
  width,
  children,
  className,
}: RightSidebarSurfaceProps) => (
  <div
    className={cn(
      "fixed right-0 z-30 h-screen border-l border-border/35 bg-background/95 backdrop-blur-sm",
      className
    )}
    style={{
      width,
      top: TOP_NAV_HEIGHT,
      height: VIEWPORT_HEIGHT_WITH_TOP_NAV,
    }}
  >
    {children}
  </div>
);
