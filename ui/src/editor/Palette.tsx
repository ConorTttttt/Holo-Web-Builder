import type { Editor } from "grapesjs";
import type { ReactNode } from "react";
import { BLOCK_TYPES, LABELS, type BlockType } from "../project/schema";
import { Icon, type IconName } from "../ui/primitives";
import { insertBlock, type OpResult } from "./operations";

const ICONS: Record<BlockType, IconName> = {
  "ow-section": "section",
  "ow-container": "container",
  "ow-heading": "heading",
  "ow-paragraph": "paragraph",
  "ow-image": "image",
  "ow-button": "button",
  "ow-columns": "columns",
  "ow-spacer": "spacer",
  "ow-divider": "divider",
};

/**
 * Component list. Two equivalent ways to add: drag onto the canvas, or
 * activate (click / Enter / Space) to insert next to the current selection.
 */
export function Palette({ editor, onResult }: { editor: Editor | null; onResult: (r: OpResult) => void }): ReactNode {
  return (
    <div className="ow-palette">
      <p className="ow-panel__hint" id="palette-hint">
        Drag onto the page, or press Enter to add after the selected element.
      </p>
      <ul className="ow-palette__grid" aria-describedby="palette-hint">
        {BLOCK_TYPES.map((t) => (
          <li key={t}>
            <button
              type="button"
              className="ow-palette__item"
              draggable={editor !== null}
              disabled={editor === null}
              data-testid={`add-${t.slice(3)}`}
              aria-label={`Add ${LABELS[t]}`}
              onClick={() => editor !== null && onResult(insertBlock(editor, t))}
              // Native HTML5 drag: GrapesJS 0.23.9's own BlockView uses
              // __startDrag/__drag/__endDrag. The public startDrag/endDrag pair
              // is for pointer-driven custom drags and tracks `pointermove`,
              // which browsers suppress during native drag and drop.
              onDragStart={(e) => {
                const block = editor?.Blocks.get(t);
                if (editor === null || block === undefined) return;
                e.dataTransfer.effectAllowed = "copy";
                editor.Blocks.__startDrag(block, e.nativeEvent);
              }}
              onDrag={(e) => editor?.Blocks.__drag(e.nativeEvent)}
              onDragEnd={() => editor?.Blocks.__endDrag()}
            >
              <Icon name={ICONS[t]} />
              <span>{LABELS[t]}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
