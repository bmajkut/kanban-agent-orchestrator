import { useRef, useState } from "react";

// Drag-to-resize width for a sidebar panel, clamped and persisted per browser (per storageKey)
// so each resizable panel remembers its own width independently.
export function useSidebarWidth(storageKey: string, defaultWidth: number, min = 220, max = 480) {
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(storageKey));
      return saved >= min && saved <= max ? saved : defaultWidth;
    } catch {
      return defaultWidth;
    }
  });
  const widthRef = useRef(width);
  widthRef.current = width;

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = widthRef.current;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (ev: MouseEvent) => {
      setWidth(Math.min(max, Math.max(min, startWidth + (ev.clientX - startX))));
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      try {
        localStorage.setItem(storageKey, String(widthRef.current));
      } catch {
        /* localStorage unavailable — resize still works, just won't persist */
      }
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  };

  return { width, startResize };
}
