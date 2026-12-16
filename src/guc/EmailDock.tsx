// The composer over a conversation, for an email opened from its card; the GUC hub draws its own.
import { lazy, Suspense } from "react";
import { useDraft } from "./draft";

const Compose = lazy(() => import("./Compose").then((m) => ({ default: m.Compose })));
export function EmailDock({ onToast }: { onToast: (message: string) => void }) {
  const d = useDraft();
  return d.open && d.card ? <Suspense><Compose onToast={onToast} /></Suspense> : null;
}
