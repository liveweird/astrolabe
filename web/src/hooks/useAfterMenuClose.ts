import { useState } from "react";

/** One action waiting for a menu to finish closing. */
class Pending {
  private run: (() => void) | null = null;
  set = (run: () => void): void => {
    this.run = run;
  };
  take = (): (() => void) | null => {
    const run = this.run;
    this.run = null;
    return run;
  };
}

/**
 * A menu item that opens an editor or removes the row it sits on must wait until the menu has FINISHED closing (`RowActionsMenu`'s `onClosed`): Mantine
 * returns the focus to the menu's trigger as the dropdown leaves, which would blur the editor just opened (committing it) or land on a row that is gone.
 * `later(run)` is the item's `onClick`; `closed` is the menu's `onClosed`: it runs what an item left, else `otherwise` (the focus back to the trigger).
 */
export function useAfterMenuClose(otherwise?: () => void) {
  const [pending] = useState(() => new Pending());
  return {
    later: (run: () => void) => () => pending.set(run),
    closed: () => {
      const run = pending.take();
      if (run === null) otherwise?.();
      else run();
    },
  };
}
