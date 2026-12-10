import { useEffect } from "react";

// Browser tab titles (owner, set B round 3): always English, whatever the UI language, parts joined with
// " · " and ending with "Grovi", e.g. "Map · MAEKHA-DEMO · Grovi". index.html starts with "Grovi".
export const APP_TITLE = "Grovi";

/** "Map", "MAEKHA-DEMO" → "Map · MAEKHA-DEMO · Grovi" (empty parts are skipped). */
export const docTitle = (...parts: (string | null | undefined | false)[]): string =>
  [...parts.filter((p): p is string => Boolean(p && p.trim())), APP_TITLE].join(" · ");

/** Sets the tab title while mounted (null: leave it to a child); back to "Grovi" when the page goes away. */
export function useDocumentTitle(title: string | null) {
  useEffect(() => {
    if (title !== null) document.title = title;
  }, [title]);
  useEffect(
    () => () => {
      document.title = APP_TITLE;
    },
    [],
  );
}

/** The same as an element, for routes whose page component does not set a title itself. */
export function DocumentTitle({ title }: { title: string }) {
  useDocumentTitle(title);
  return null;
}
