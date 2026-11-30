import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ACTION_HASH_PATTERN } from "../../shared/launcher-api";
import type { ProjectId } from "./domain/types";
import { useConnection } from "./launcher/useConnection";
import { DashboardScreen } from "./screens/DashboardScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { WelcomeScreen } from "./screens/WelcomeScreen";
import { EditorScreen } from "./editor/EditorScreen";

/** What the editor opens: a never-saved workspace in this tab, or a saved website. */
export type EditorTarget = { kind: "workspace"; id: string } | { kind: "site"; id: ProjectId };

export type Route =
  | { name: "welcome" }
  | { name: "websites" }
  | { name: "settings" }
  | { name: "editor"; target: EditorTarget; /** Keeps one editor mounted across a URL change. */ key?: string };

function parseRoute(pathname: string): Route {
  if (pathname === "/websites") return { name: "websites" };
  if (pathname === "/settings") return { name: "settings" };
  const m = /^\/editor\/(tmp-[0-9a-f]{8})$/.exec(pathname);
  if (m?.[1] !== undefined) return { name: "editor", target: { kind: "workspace", id: m[1] } };
  const s = /^\/sites\/([A-Za-z0-9_-]+)$/.exec(pathname);
  if (s?.[1] !== undefined && ACTION_HASH_PATTERN.test(s[1])) return { name: "editor", target: { kind: "site", id: s[1] as ProjectId } };
  return { name: "welcome" };
}

function routePath(r: Route): string {
  switch (r.name) {
    case "welcome":
      return "/";
    case "websites":
      return "/websites";
    case "settings":
      return "/settings";
    case "editor":
      return r.target.kind === "workspace" ? `/editor/${r.target.id}` : `/sites/${r.target.id}`;
  }
}

export function App(): ReactNode {
  const connection = useConnection();
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.pathname));

  useEffect(() => {
    const onPop = (): void => setRoute(parseRoute(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((r: Route) => {
    window.history.pushState(null, "", routePath(r));
    setRoute(r);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const titles: Record<Route["name"], string> = { welcome: "Welcome", websites: "Your websites", settings: "Settings", editor: "Editor" };
    document.title = `${titles[route.name]} — OpenWeb Studio (development)`;
  }, [route]);

  switch (route.name) {
    case "welcome":
      return <WelcomeScreen connection={connection} navigate={navigate} />;
    case "websites":
      return <DashboardScreen connection={connection} navigate={navigate} />;
    case "settings":
      return <SettingsScreen connection={connection} navigate={navigate} />;
    case "editor": {
      const key = route.key ?? route.target.id;
      // First save of a new website: same editor, new address (/sites/<id>).
      const onConverted = (id: ProjectId): void => {
        const next: Route = { name: "editor", target: { kind: "site", id }, key };
        window.history.replaceState(null, "", routePath(next));
        setRoute(next);
      };
      return <EditorScreen key={key} target={route.target} connection={connection} navigate={navigate} onConverted={onConverted} />;
    }
  }
}
