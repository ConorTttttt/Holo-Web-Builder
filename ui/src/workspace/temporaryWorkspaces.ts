/**
 * Websites that have never been saved ("temporary workspaces").
 *
 * Held in memory in this browser tab. Lost on reload or close. Never written
 * to localStorage or disk, and never presented as saved. Created only by an
 * explicit user action, never as a silent fallback. The first Save creates the
 * private website in Holochain (idempotently, by `siteId`) and the workspace is
 * then discarded.
 */
import { useSyncExternalStore } from "react";
import { validateProject, type ValidatedProject } from "../project/validate";
import exampleProject from "./example-project.json";

export interface TemporaryWorkspace {
  readonly id: string;
  readonly storage: "temporary-memory";
  /** UUID v4 chosen now, so the first save is idempotent (retries never create two websites). */
  readonly siteId: string;
  name: string;
  createdAt: number;
  /** Last validated snapshot taken when leaving the editor. */
  project: ValidatedProject;
  hasChanges: boolean;
}

const EMPTY_PROJECT = { assets: [], styles: [], pages: [{ frames: [{ component: { type: "wrapper", components: [] } }], type: "main" }], symbols: [], dataSources: [] };

let workspaces: TemporaryWorkspace[] = [];
const listeners = new Set<() => void>();
const emit = (): void => {
  workspaces = [...workspaces];
  for (const l of listeners) l();
};

function validated(data: unknown): ValidatedProject {
  const r = validateProject(data);
  if (!r.ok) throw new Error("built-in template failed validation");
  return r.project;
}

export function createTemporaryWorkspace(name: string, template: "blank" | "example"): TemporaryWorkspace {
  const ws: TemporaryWorkspace = {
    id: `tmp-${crypto.randomUUID().slice(0, 8)}`,
    storage: "temporary-memory",
    siteId: crypto.randomUUID(),
    name: name.trim().slice(0, 120) || "Untitled website",
    createdAt: Date.now(),
    // Built-in templates go through the same validation boundary as imports.
    project: validated(template === "example" ? exampleProject : EMPTY_PROJECT),
    hasChanges: false,
  };
  workspaces = [ws, ...workspaces];
  emit();
  return ws;
}

export function getWorkspace(id: string): TemporaryWorkspace | undefined {
  return workspaces.find((w) => w.id === id);
}

export function updateWorkspace(id: string, patch: Partial<Pick<TemporaryWorkspace, "name" | "project" | "hasChanges">>): void {
  workspaces = workspaces.map((w) => (w.id === id ? { ...w, ...patch } : w));
  emit();
}

export function discardWorkspace(id: string): void {
  workspaces = workspaces.filter((w) => w.id !== id);
  emit();
}

export function useTemporaryWorkspaces(): readonly TemporaryWorkspace[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => workspaces,
  );
}
