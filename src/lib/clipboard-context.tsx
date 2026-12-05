"use client";

import { createContext, useContext } from "react";

export interface ClipboardItem {
  kind: "library" | "folder" | "list";
  id: string;
  name: string;
  fromLearnerName: string;
  wordCount: number;
}

export interface ClipboardValue {
  clip: ClipboardItem | null;
  setClip: (item: ClipboardItem | null) => void;
}

/** Lives in AppShell (above the per-learner SectionView) so a copied item survives switching learners. */
export const ClipboardContext = createContext<ClipboardValue>({ clip: null, setClip: () => {} });

export function useClipboard() {
  return useContext(ClipboardContext);
}
