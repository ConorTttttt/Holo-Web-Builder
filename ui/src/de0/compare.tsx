import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { BACKUP_LIMITS, buildBackup, readBackup, type BackupContent } from "../portable/backup";
import { generateStaticSite, previewDocument } from "../export/static-site";
import { FONT_STACKS } from "../project/schema";
import { validateProject } from "../project/validate";
import { Button } from "../ui/primitives";
import sample from "../workspace/example-project.json";
import { defaultTheme, resolveTheme, type Theme } from "./design";
import "../styles/tokens.css";
import "../styles/base.css";
import "../styles/components.css";
import "./study.css";

const initial = validateProject(sample);
if (!initial.ok) throw Error("Invalid example");
const example: BackupContent = { project: initial.project, name: "Example website", assets: [] };

const controls = [
  ["palette", "Palette", ["Paper", "Stone", "Ink"]],
  ["heading", "Heading font", Object.keys(FONT_STACKS)],
  ["body", "Body font", Object.keys(FONT_STACKS)],
  ["scale", "Type scale", ["Quiet", "Balanced", "Expressive"]],
  ["density", "Spacing", ["Compact", "Comfortable", "Spacious"]],
  ["width", "Container width", ["Narrow", "Standard", "Wide"]],
  ["radius", "Button corners", ["Square", "Soft", "Rounded"]],
] as const;

interface State {
  theme: Theme | null;
  resets: ReadonlySet<string>;
}

function Comparison() {
  const [base, setBase] = useState(example);
  const [past, setPast] = useState<State[]>([{ theme: null, resets: new Set() }]);
  const [index, setIndex] = useState(0);
  const current = past[index]!;
  const [draft, setDraft] = useState<State>(current);
  const [width, setWidth] = useState(960);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<{ state: State; base: BackupContent; doc: string }>();

  const candidate = useMemo(() => {
    try {
      const resolved = draft.theme ? resolveTheme(base.project, draft.theme, draft.resets) : undefined;
      return { project: resolved?.project ?? base.project, overrides: resolved?.overrides ?? [] };
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : "The proposal could not be prepared.", overrides: [] };
    }
  }, [base, draft]);

  useEffect(() => {
    let active = true;
    setError(candidate.error ?? "");
    async function generate() {
      const { project } = candidate;
      if (!project) return;
      const result = await generateStaticSite({ project, name: base.name, lang: "en", images: base.assets });
      if (!result.ok) throw Error("The website preview could not be generated.");
      if (active) setPreview({ state: draft, base, doc: previewDocument(result.site) });
    }
    void generate().catch((reason: Error) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [base, draft, candidate]);

  async function open(file: File) {
    setBusy(true);
    setError("");
    try {
      if (file.size > BACKUP_LIMITS.maxArchiveBytes) throw Error("Backup too large.");
      const result = await readBackup(new Uint8Array(await file.arrayBuffer()));
      if (!result.ok) throw Error("Choose a valid editable .openweb backup.");
      const fresh = { theme: null, resets: new Set<string>() };
      setBase(result.content);
      setPast([fresh]);
      setIndex(0);
      setDraft(fresh);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The backup could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    try {
      const project = current.theme ? resolveTheme(base.project, current.theme, current.resets).project : base.project;
      const result = await buildBackup({ ...base, project });
      if (!result.ok) throw Error("Could not create the backup.");
      const url = URL.createObjectURL(new Blob([new Uint8Array(result.backup.bytes)]));
      const link = document.createElement("a");
      link.href = url;
      link.download = "design-copy.openweb";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create the backup.");
    }
  }

  function restore(position: number) {
    const entry = past[position];
    if (!entry) return;
    setIndex(position);
    setDraft(entry);
  }

  return <div className="study">
    <header className="study-header">
      <h1>Website theme</h1>
      <label>Open editable backup <input disabled={busy} type="file" accept=".openweb" onChange={event => {
        const file = event.currentTarget.files?.[0];
        if (file) void open(file);
        event.currentTarget.value = "";
      }} /></label>
    </header>
    <div className="study-layout">
      <aside aria-label="Theme controls">
        <fieldset disabled={busy}>
          <legend>Visual direction</legend>
          {(["Architectural", "Editorial"] as const).map(direction =>
            <Button key={direction} aria-pressed={draft.theme?.direction === direction} onClick={() =>
              setDraft({ theme: defaultTheme(direction), resets: draft.resets })}>{direction}</Button>)}
        </fieldset>
        {draft.theme && <fieldset disabled={busy}>
          <legend>Design settings</legend>
          <p>{draft.theme.direction === "Editorial" ? "Centred headings and narrower paragraphs support reading." : "Left-aligned headings and a wide composition give content more space."}</p>
          {controls.map(([key, label, values]) => <label key={key}>{label}
            <select className="ow-select" value={draft.theme![key]} onChange={event =>
              setDraft({ ...draft, theme: { ...draft.theme!, [key]: event.currentTarget.value } })}>
              {values.map(value => <option key={value}>{value}</option>)}
            </select>
          </label>)}
        </fieldset>}
        {candidate.overrides.length > 0 && <details>
          <summary>Existing values ({candidate.overrides.length})</summary>
          <p>Existing values are retained until you choose to reset them. Section text and fill reset as a pair where both have existing values.</p>
          {candidate.overrides.map(({ id, type, property, value }) => {
            const key = id + ":" + property;
            return <label key={key}>
              <input type="checkbox" checked={draft.resets.has(key)} onChange={event => {
                const resets = new Set(draft.resets);
                if (event.currentTarget.checked) resets.add(key);
                else resets.delete(key);
                setDraft({ ...draft, resets });
              }} /> Reset {property} on {type.slice(3)} ({id}) · {value}
            </label>;
          })}
        </details>}
      </aside>
      <section aria-label="Website comparison">
        <h2>{base.name}</h2>
        <div className="ow-inline">
          <Button aria-pressed={!draft.theme} onClick={() => setDraft({ ...draft, theme: null })}>Original</Button>
          <Button aria-pressed={width === 960} onClick={() => setWidth(960)}>Desktop</Button>
          <Button aria-pressed={width === 320} onClick={() => setWidth(320)}>Mobile</Button>
        </div>
        <div className="study-preview">
          <iframe sandbox="" referrerPolicy="no-referrer" title="Website preview" srcDoc={preview?.base === base ? preview.doc : ""} style={{ width }} />
        </div>
        <div className="ow-inline">
          <Button variant="primary" disabled={busy || draft === current || preview?.state !== draft || preview?.base !== base || Boolean(error)}
            onClick={() => { setPast([...past.slice(0, index + 1), draft]); setIndex(index + 1); }}>Apply to copy</Button>
          <Button onClick={() => setDraft(current)}>Cancel</Button>
          <Button disabled={index === 0} onClick={() => restore(index - 1)}>Undo</Button>
          <Button disabled={index === past.length - 1} onClick={() => restore(index + 1)}>Redo</Button>
          <Button disabled={busy} onClick={() => void download()}>Download editable copy</Button>
        </div>
        <p role="status">{error || (preview?.state !== draft ? "Updating preview…" : "")}</p>
      </section>
    </div>
  </div>;
}

createRoot(document.getElementById("root")!).render(<Comparison />);
