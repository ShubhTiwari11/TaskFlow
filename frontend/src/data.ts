import { QueryClient, useQuery } from "@tanstack/react-query";
export const cache = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
export async function api<T>(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
): Promise<T> {
  const token = sessionStorage.getItem("token");
  const res = await fetch("/api/v1/" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 401 || res.status === 403)
      throw Error("Sign in with your admin token");
    let message = "";
    try {
      message = JSON.parse(text).detail;
    } catch {
      message = "API unavailable";
    }
    throw Error(message || `Request failed (${res.status})`);
  }
  if (method !== "GET") void cache.invalidateQueries();
  return text && JSON.parse(text);
}
export function useData<T>(path: string, interval = 3000) {
  return useQuery<T>({
    queryKey: [path],
    queryFn: () => api<T>(path),
    refetchInterval: interval || false,
    enabled: !!path,
  });
}
export type Task = {
  key: string;
  type: "NO_OP" | "DELAY" | "HTTP_REQUEST" | "JSON_TRANSFORM";
  dependsOn: string[];
  delayMs?: number;
  retries?: number;
  timeoutMs?: number;
  source?: string;
  integration?: string;
  operation?: string;
};
export type Spec = { name: string; tasks: Task[] };
export type Workflow = {
  id: number;
  spec: Spec;
  version: number;
  created: string;
  archived: boolean;
  revision: number;
};
export type Attempt = {
  number: number;
  worker: string;
  started: string;
  finished?: string;
  status: string;
  error?: string;
};
export type Work = Attempt & {
  id: number;
  key: string;
  config: Task;
  output: unknown;
  attempt: number;
  due: string;
};
export type Run = {
  id: number;
  name: string;
  workflow: number;
  version: number;
  status: string;
  started: string;
  finished?: string;
  total: number;
  completed: number;
  retries: number;
  tasks: Work[];
  input: unknown;
};
export type Settings = {
  allowed: string[];
  destinations: { name: string; endpoint: string }[];
  keys: { id: number; name: string; created: string }[];
};
export type Overview = {
  workflows: number;
  running: number;
  failed: number;
  completed: number;
  cancelled: number;
  success: number | null;
  volume: { stamp: string; total: number; completed: number; failed: number }[];
  workers: {
    id: string;
    healthy: boolean;
    capacity: number;
    heartbeat: string;
    active: number;
  }[];
};
export const date = (stamp: string) =>
  new Date(stamp).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
export function duration(start: string, end?: string) {
  if (!start) return "—";
  const ms = Math.max(
    0,
    (end ? Date.parse(end) : Date.now()) - Date.parse(start),
  );
  return ms < 1000
    ? ms + "ms"
    : ms < 60000
      ? (ms / 1000).toFixed(2) + "s"
      : Math.floor(ms / 60000) + "m " + Math.floor((ms % 60000) / 1000) + "s";
}
