import { createContext } from "react";

export const TutorialContext = createContext<{
  openLibrary: (trigger: HTMLElement | null) => void;
  startCurrent?: (trigger: HTMLButtonElement) => void;
  active: boolean;
} | null>(null);
