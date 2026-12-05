import { createContext, useContext } from "react";
import type { PaneId } from "@/lib/panes";

export interface PaneInfo {
  paneId: PaneId;
  /** True for the pane that has the user's focus; only that pane's editor owns global commands. */
  focused: boolean;
}

/** The default keeps editors outside any pane (single layout, mobile) behaving as one focused pane. */
export const PaneContext = createContext<PaneInfo>({ paneId: "p1", focused: true });

export function usePane(): PaneInfo {
  return useContext(PaneContext);
}
