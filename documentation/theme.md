# Theme System

> Part of the project docs — index in [CLAUDE.md](../CLAUDE.md).

## Theme System

Theme values: `"dark" | "light" | "system"`. Stored in `localStorage` (`vite-ui-theme`) and in the `themeAPI` Redux slice (`src/API/GUI-api/theme.slice.ts`).

**Pattern for third-party libraries that need live theme updates:** watch the `<html>` class via `MutationObserver` rather than the Redux selector — imperative libraries like Mermaid and Monaco can't subscribe to the store, so DOM observation is more direct.

```tsx
const [isDark, setIsDark] = useState(
  document.documentElement.classList.contains("dark")
);
useEffect(() => {
  const observer = new MutationObserver(() =>
    setIsDark(document.documentElement.classList.contains("dark"))
  );
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
}, []);
```

This pattern is already used in `canvas-editor.tsx` (Mermaid themes `"dark"`/`"default"`) and `monaco-editor.tsx` (`monaco.editor.setTheme("vs-dark"/"vs")`).
