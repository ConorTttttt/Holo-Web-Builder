import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useConnection } from "./launcher/useConnection";
import { DashboardScreen } from "./screens/DashboardScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { WelcomeScreen } from "./screens/WelcomeScreen";
import { EditorScreen } from "./editor/EditorScreen";

export type Route = { name: "welcome" } | { name: "websites" } | { name: "settings" } | { name: "editor"; workspaceId: string };

function parseRoute(pathname: string): Route {
  if (pathname === "/websites") return { name: "websites" };
  if (pathname === "/settings") return { name: "settings" };
  const m = /^\/editor\/(tmp-[0-9a-f]{8})$/.exec(pathname);
  if (m?.[1] !== undefined) return { name: "editor", workspaceId: m[1] };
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
      return `/editor/${r.workspaceId}`;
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
    case "editor":
      return <EditorScreen key={route.workspaceId} workspaceId={route.workspaceId} connection={connection} navigate={navigate} />;
  }
}
