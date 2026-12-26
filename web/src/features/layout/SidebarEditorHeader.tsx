import { X } from "lucide-react";
import { JOINT_LIST_SIDEBAR_PARAMS } from "@/features/layout/jointListSidebarParams";

export const jointEditorTitle = (name: string) => `Joint Editor (${name})`;

export function SidebarEditorHeader({ title, onClose }: { title: string; onClose?: () => void }) {
  return (
    <div className={JOINT_LIST_SIDEBAR_PARAMS.classNames.sidebarSectionHeader}>
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-foreground/90 truncate pr-2" title={title}>
          {title}
        </span>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground transition-colors rounded p-0.5 hover:bg-muted/40"
            title="Close editor"
            aria-label="Close editor"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
