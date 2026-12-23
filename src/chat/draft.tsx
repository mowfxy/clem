import { createContext, useContext, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from "react";

/**
 * The text in the message box. It is held above the App, whose own drawing never reads it, so a key press draws the
 * box and its buttons again and not the whole window. It is ordinary React state: a draft set together with a move to
 * another chat still arrives in the same frame as the move.
 */
type Box = { /** The text as last drawn. */ now: RefObject<string>; set: Dispatch<SetStateAction<string>> };
const BoxContext = createContext<Box | null>(null), TextContext = createContext("");

export function DraftProvider({ children }: { children: ReactNode }) {
  const [text, set] = useState("");
  const now = useRef(text); now.current = text;
  const [box] = useState<Box>(() => ({ now, set }));
  return <BoxContext.Provider value={box}><TextContext.Provider value={text}>{children}</TextContext.Provider></BoxContext.Provider>;
}
/** The box itself, for reading or changing it when something happens. Never draws the caller again. */
export const useDraftBox = () => useContext(BoxContext)!;
/** What depends on the text while drawing: only this is drawn again on a key press. */
export const DraftText = ({ children }: { children: (text: string) => ReactNode }) => children(useContext(TextContext));
/** Runs its effects with the text (src/App.tsx keeps each chat's draft with it). */
export function DraftKeeper({ use }: { use: (text: string) => void }) { use(useContext(TextContext)); return null; }
