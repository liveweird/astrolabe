import type { ReactNode } from "react";
import classes from "../theme.module.css";

/** A figure with its unit ("33.5 man-days") that a sentence never breaks across two lines: put it in an `EntitySentence` slot, or around a figure in running text. */
export default function NoBreak({ children }: { children: ReactNode }) {
  return <span className={classes.noBreak}>{children}</span>;
}
