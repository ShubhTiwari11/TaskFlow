import { useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  HashRouter,
  Link,
  NavLink,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import {
  LayoutDashboard,
  Workflow,
  PlayCircle,
  Server,
  Blocks,
  KeyRound,
  BookOpen,
  ExternalLink,
  PanelLeft,
  RefreshCw,
  LogOut,
  ChevronRight,
  Box,
  Radio,
} from "lucide-react";
import { Dashboard, Executions, Workers } from "./dashboard";
import { cache, useData, type Overview, type Settings } from "./data";
import { Button, Heading, State } from "./ui";
import { Workflows, Admin } from "./manage";
import { Builder, Details } from "./graph";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "@xyflow/react/dist/style.css";
import "./style.css";

const links = [
  ["Overview", "/", LayoutDashboard],
  ["Workflows", "/workflows", Workflow],
  ["Executions", "/executions", PlayCircle],
  ["Workers", "/workers", Server],
  ["Integrations", "/integrations", Blocks],
  ["API keys", "/keys", KeyRound],
] as const;
function Brand() {
  return (
    <Link to="/" className="brand">
      <svg viewBox="0 0 34 34" width="33" fill="none">
        <rect width="34" height="34" rx="9" fill="#4f46e5" />
        <path d="M9 10h9q7 0 7 7v7M9 10v14" stroke="white" strokeWidth="2.3" />
        {[
          [9, 10],
          [9, 24],
          [25, 24],
        ].map(([x, y]) => (
          <circle
            key={x + "-" + y}
            cx={x}
            cy={y}
            r="3.2"
            stroke="white"
            strokeWidth="2.3"
            fill="#4f46e5"
          />
        ))}
      </svg>
      TaskFlow
    </Link>
  );
}
function App() {
  const [menu, setMenu] = useState(false);
  const { pathname } = useLocation();
  const settings = useData<Settings>("admin/settings", 0);
  const info = useData<Overview>("overview", 4000);
  const [refresh, setRefresh] = useState(false);
  const [locked, lock] = useState(sessionStorage.getItem("locked") === "yes");
  function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    sessionStorage.setItem(
      "token",
      String(new FormData(e.currentTarget).get("token")),
    );
    sessionStorage.removeItem("locked");
    lock(false);
    cache.clear();
    location.reload();
  }
  if (locked || settings.error)
    return (
      <main className="signin card">
        <Brand />
        <h1>Workspace sign in</h1>
        <p>
          {settings.error?.message ?? "Enter your admin token to continue."}
        </p>
        <form onSubmit={login}>
          <input
            name="token"
            type="password"
            aria-label="Admin token"
            required
            placeholder="Admin token"
          />
          <Button variant="primary">Sign in</Button>
        </form>
      </main>
    );
  if (!settings.data || !info.data) return <State error={info.error} />;
  const title =
    links.find(
      ([, url]) =>
        url === pathname || (url !== "/" && pathname.startsWith(url + "/")),
    )?.[0] ?? "Workflow builder";
  const online = info.data.workers.filter((w) => w.healthy).length;
  return (
    <div className={"shell " + (menu ? "toggle" : "")}>
      <div className="shade" onClick={() => setMenu(false)} />
      <aside
        onClick={() => {
          if (innerWidth < 900) setMenu(false);
        }}
      >
        <Brand />
        <nav>
          {links.map(([label, path, Icon], i) => (
            <div key={path}>
              {i === 0 && <h4>Workspace</h4>}
              {i === 3 && <h4>Infrastructure</h4>}
              <NavLink to={path}>
                <Icon />
                {label}
              </NavLink>
            </div>
          ))}
        </nav>
        <div className="bottom">
          <Link to="/workers" className="health">
            <i className={online ? "dot" : "offline"} />
            {online} worker{online !== 1 ? "s" : ""} online
          </Link>
          <a href="/swagger-ui/index.html" target="_blank" rel="noreferrer">
            <BookOpen />
            API docs
            <ExternalLink />
          </a>
        </div>
        <div className="profile">
          <span>TF</span>
          <div>
            <b>Local admin</b>
            <small>Administrator</small>
          </div>
          <Button
            aria-label="Sign out"
            variant="ghost"
            onClick={() => {
              sessionStorage.removeItem("token");
              sessionStorage.setItem("locked", "yes");
              location.reload();
            }}
          >
            <LogOut />
          </Button>
        </div>
      </aside>
      <div className="workspace">
        <div className="top">
          <Button
            variant="ghost"
            aria-label="Toggle navigation"
            onClick={() => setMenu(!menu)}
          >
            <PanelLeft />
          </Button>
          <div className="crumb">
            <Box />
            Workspace
            <ChevronRight />
          </div>
          <b>{title}</b>
          <div className="live">
            <Radio />
            {info.error ? "Reconnecting" : "Live"}
          </div>
          <Button
            variant="ghost"
            aria-label="Refresh"
            onClick={async () => {
              setRefresh(true);
              await cache.invalidateQueries();
              setRefresh(false);
            }}
          >
            <RefreshCw className={refresh ? "spin" : ""} />
          </Button>
        </div>
        <main>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/workflows" element={<Workflows />} />
            <Route path="/executions" element={<Executions />} />
            <Route
              path="/executions/:id"
              element={<Details key={pathname} />}
            />
            <Route
              path="/builder/:id?"
              element={<Builder key={pathname} settings={settings.data} />}
            />
            <Route
              path="/workers"
              element={
                <>
                  <Heading
                    title="Workers"
                    sub="Capacity and recent heartbeats across the worker pool."
                  />
                  <Workers data={info.data} />
                </>
              }
            />
            {["keys", "integrations"].map((path) => (
              <Route
                key={path}
                path={"/" + path}
                element={
                  <Admin
                    key={path}
                    keys={path === "keys"}
                    settings={settings.data!}
                  />
                }
              />
            ))}
            <Route path="*" element={<Link to="/">Return to overview</Link>} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={cache}>
    <HashRouter>
      <App />
    </HashRouter>
  </QueryClientProvider>,
);
