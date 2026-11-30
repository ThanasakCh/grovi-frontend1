import { useEffect, useRef } from "react";

/** Set document.title while mounted; restore the title that was there before on unmount. */
export function useDocumentTitle(title: string) {
  const previous = useRef<string | null>(null);
  useEffect(() => {
    previous.current = document.title;
    return () => {
      if (previous.current !== null) document.title = previous.current;
    };
  }, []);
  useEffect(() => {
    document.title = title;
  }, [title]);
}
