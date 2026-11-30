/**
 * Editable project JSON (GrapesJS project data) with the validation boundary
 * in front of loadProjectData. Invalid or unsafe JSON is rejected with plain
 * explanations; the editor content is left unchanged.
 */
import type { Editor } from "grapesjs";
import { useEffect, useState, type ReactNode } from "react";
import { LIMITS } from "../project/schema";
import { ISSUE_TEXT, parseProjectJson, validateProject, type ValidationIssue } from "../project/validate";
import { Button, Dialog, Notice } from "../ui/primitives";

type Outcome = { kind: "applied"; components: number } | { kind: "valid"; components: number } | { kind: "rejected"; issues: ValidationIssue[] } | null;

export function ProjectJsonDialog({ open, editor, onClose, onApplied }: { open: boolean; editor: Editor | null; onClose: () => void; onApplied: (components: number) => void }): ReactNode {
  const [text, setText] = useState("");
  const [outcome, setOutcome] = useState<Outcome>(null);

  const refresh = (): void => {
    if (editor === null) return;
    setText(JSON.stringify(editor.getProjectData(), null, 2));
    setOutcome(null);
  };
  useEffect(() => {
    if (open) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const check = (): ReturnType<typeof parseProjectJson> => {
    const r = parseProjectJson(text);
    setOutcome(r.ok ? { kind: "valid", components: r.stats.components } : { kind: "rejected", issues: r.issues });
    return r;
  };

  const apply = (): void => {
    if (editor === null) return;
    const r = check();
    if (!r.ok) return;
    const before = validateProject(editor.getProjectData());
    editor.loadProjectData(structuredClone(r.project.data) as never);
    // Defence in depth: what GrapesJS now holds must still validate.
    const after = validateProject(editor.getProjectData());
    if (!after.ok) {
      if (before.ok) editor.loadProjectData(structuredClone(before.project.data) as never);
      setOutcome({ kind: "rejected", issues: after.issues });
      return;
    }
    setOutcome({ kind: "applied", components: r.stats.components });
    onApplied(r.stats.components);
  };

  const bytes = new TextEncoder().encode(text).length;
  return (
    <Dialog
      open={open}
      wide
      title="Project JSON"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={refresh}>
            Reload from editor
          </Button>
          <Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(text)}>
            Copy
          </Button>
          <Button variant="secondary" onClick={() => check()} data-testid="json-validate">
            Check
          </Button>
          <Button variant="primary" onClick={apply} data-testid="json-apply">
            Apply to editor
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <p className="ow-muted">
        This is your page as editable data (GrapesJS project format). Edit it or paste project JSON, then choose <strong>Apply to editor</strong>. Everything is checked first: scripts, event handlers, unsafe links, external resources and unsupported elements are refused. Copying it here is not a backup and does not save anything.
      </p>
      <label className="ow-field__label" htmlFor="project-json">
        Project JSON <span className="ow-muted">({(bytes / 1024).toFixed(1)} KiB of {LIMITS.maxProjectBytes / 1024} KiB)</span>
      </label>
      <textarea id="project-json" className="ow-textarea ow-json" data-testid="json-text" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} rows={16} />
      <div aria-live="polite" data-testid="json-outcome">
        {outcome?.kind === "applied" ? (
          <Notice tone="success" title="Applied.">
            The editor now shows this project ({outcome.components} elements). Use Undo to go back.
          </Notice>
        ) : null}
        {outcome?.kind === "valid" ? (
          <Notice tone="success" title="Looks good.">
            This project JSON is valid ({outcome.components} elements).
          </Notice>
        ) : null}
        {outcome?.kind === "rejected" ? (
          <Notice tone="danger" title="Not applied. This project contains content OpenWeb Studio does not allow.">
            <ul className="ow-issues" data-testid="json-issues">
              {outcome.issues.map((i, n) => (
                <li key={n}>
                  {ISSUE_TEXT[i.code]} <span className="ow-mono ow-muted">({i.path})</span>
                </li>
              ))}
            </ul>
            Your page was not changed.
          </Notice>
        ) : null}
      </div>
    </Dialog>
  );
}
