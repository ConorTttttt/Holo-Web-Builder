import type { Component, Editor } from "grapesjs";
import type { ReactNode } from "react";
import { isOwType, labelOf, typeOf } from "./operations";

interface Row {
  c: Component;
  depth: number;
  label: string;
  setSize: number;
  pos: number;
}

function rows(editor: Editor): Row[] {
  const out: Row[] = [];
  const walk = (parent: Component, depth: number): void => {
    const kids = parent.components().filter((k: Component) => isOwType(typeOf(k)));
    kids.forEach((k: Component, i: number) => {
      out.push({ c: k, depth, label: labelOf(k), setSize: kids.length, pos: i + 1 });
      walk(k, depth + 1);
    });
  };
  const w = editor.getWrapper();
  if (w !== undefined) walk(w, 1);
  return out;
}

/** Outline of the page. Each row is a button: Tab/Shift+Tab to move, Enter to select. */
export function Layers({ editor, selected }: { editor: Editor | null; selected: Component | undefined; version: number }): ReactNode {
  if (editor === null) return null;
  const list = rows(editor);
  if (list.length === 0) return <p className="ow-panel__hint">The page is empty. Add a component to start.</p>;
  return (
    <ol className="ow-layers" aria-label="Page structure">
      {list.map((r) => {
        const isSel = r.c === selected;
        const preview = typeOf(r.c) === "ow-heading" || typeOf(r.c) === "ow-paragraph" || typeOf(r.c) === "ow-button" ? r.c.getEl()?.textContent?.trim().slice(0, 28) : undefined;
        return (
          <li key={r.c.cid} style={{ paddingLeft: `calc(${r.depth - 1} * var(--ow-space-4))` }}>
            <button
              type="button"
              className="ow-layers__row"
              aria-current={isSel ? "true" : undefined}
              aria-label={`${r.label}${preview ? `: ${preview}` : ""}, item ${r.pos} of ${r.setSize}, level ${r.depth}`}
              data-testid="layer-row"
              onClick={() => {
                editor.select(r.c);
                r.c.getEl()?.scrollIntoView({ block: "nearest" });
              }}
            >
              <span className="ow-layers__name">{r.label}</span>
              {preview ? <span className="ow-layers__preview">{preview}</span> : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
