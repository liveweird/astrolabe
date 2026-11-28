import { createContext, useContext } from "react";

/** The keys of the row being dragged and of everything under it, or `null`: those rows draw half transparent while the run is held (the rows themselves never move). */
export const OutlineHeldRunContext = createContext<ReadonlySet<string> | null>(null);

export const useOutlineHeldRun = (): ReadonlySet<string> | null => useContext(OutlineHeldRunContext);
