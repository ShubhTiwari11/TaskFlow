import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ReactFlow,
  Controls,
  Handle,
  Position,
  Background,
  MarkerType,
  useNodesState,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import {
  Clock,
  Globe,
  Braces,
  Box,
  Plus,
  Play,
  Trash2,
  Download,
  Upload,
  Network,
  Save,
  Square,
  RotateCw,
  X,
} from "lucide-react";
import {
  api,
  date,
  duration,
  useData,
  type Task,
  type Spec,
  type Settings,
  type Workflow,
  type Run,
  type Attempt,
  type Work,
} from "./data";
import { Badge, Button, Dialog, Heading, Launch, State } from "./ui";

const icons = {
  DELAY: Clock,
  JSON_TRANSFORM: Braces,
  HTTP_REQUEST: Globe,
  NO_OP: Box,
};
const types = Object.keys(icons) as Task["type"][];
function status(t?: Work) {
  return t?.status === "READY" && t.attempt > 0 ? "RETRYING" : t?.status;
}
function TaskNode({ data }: NodeProps) {
  const task = data.task as Task,
    work = data.work as Work | undefined,
    Icon = icons[task.type],
    state = status(work);
  return (
    <div className={`taskNode ${state ?? ""} ${data.active ? "selected" : ""}`}>
      <Handle type="target" position={Position.Left} />
      <div className="flex items-center gap-2">
        <span className="mini">
          <Icon />
        </span>
        <b>{task.key}</b>
      </div>
      <div className="between">
        {state ? (
          <Badge status={state} />
        ) : (
          <small>{task.type.replaceAll("_", " ")}</small>
        )}
        <small>
          {work
            ? duration(work.started, work.finished)
            : task.retries
              ? `${task.retries} retries`
              : ""}
        </small>
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { task: TaskNode };
export function layout(tasks: Task[]) {
  const depth = new Map<string, number>(),
    next = new Map<string, string[]>(),
    degrees = new Map<string, number>();
  const queue = tasks.filter((t) => !t.dependsOn.length).map((t) => t.key);
  for (const t of tasks) {
    degrees.set(t.key, t.dependsOn.length);
    for (const key of t.dependsOn) {
      if (!next.has(key)) next.set(key, []);
      next.get(key)!.push(t.key);
    }
  }
  const layers: string[][] = [];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i],
      d = depth.get(id) ?? 0;
    (layers[d] ??= []).push(id);
    for (const child of next.get(id) ?? []) {
      degrees.set(child, degrees.get(child)! - 1);
      if (!degrees.get(child)) {
        depth.set(child, d + 1);
        queue.push(child);
      }
    }
  }
  if (queue.length !== tasks.length)
    throw Error("Connection would create a cycle or missing dependency");
  return new Map(
    layers.flatMap((layer, x) =>
      layer.map(
        (key, y) =>
          [key, { x: x * 290, y: (y - (layer.length - 1) / 2) * 155 }] as const,
      ),
    ),
  );
}
type GraphProps = {
  tasks: Task[];
  selected: string;
  select: (s: string) => void;
  work?: Work[];
  change?: (t: Task[]) => void;
  fail?: (s: string) => void;
};
function Graph({ tasks, selected, select, work, change, fail }: GraphProps) {
  const positions = useMemo(() => layout(tasks), [tasks]);
  const [flow, setFlow] = useState<ReactFlowInstance<Node>>();
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [reset, relayout] = useState(0),
    [fitted, setFitted] = useState("");
  const keys = JSON.stringify(tasks.map((t) => [t.key, t.dependsOn]));
  useEffect(() => {
    setNodes(
      tasks.map((task) => ({
        id: task.key,
        position: positions.get(task.key)!,
        type: "task",
        data: { task },
      })),
    );
  }, [keys, reset, setNodes]);
  const panelOpen = !!selected;
  useEffect(() => {
    if (!flow) return;
    const fit = () =>
      flow.fitView({ padding: "7%", maxZoom: 1.1 }).then(() => setFitted(keys));
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(fit);
    });
    window.addEventListener("resize", fit);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", fit);
    };
  }, [flow, keys, reset, panelOpen]);
  const byKey = new Map(work?.map((w) => [w.key, w]));
  const byTask = new Map(tasks.map((t) => [t.key, t]));
  const edges = tasks.flatMap((t) =>
    t.dependsOn.map((p) => {
      const color =
        byKey.get(p)?.status === "SUCCEEDED"
          ? "#31ac7a"
          : work
            ? "#b6c1d0"
            : "#817cec";
      return {
        id: p + ":" + t.key,
        source: p,
        target: t.key,
        style: { stroke: color, strokeWidth: 2 },
        markerEnd: { type: MarkerType.ArrowClosed, color },
        animated: byKey.get(t.key)?.status === "RUNNING",
      };
    }),
  );
  return (
    <div className="canvas" aria-busy={fitted !== keys}>
      <ReactFlow
        forceColorMode="light"
        nodes={nodes.map((n) => ({
          ...n,
          data: {
            task: byTask.get(n.id) ?? n.data.task,
            work: byKey.get(n.id),
            active: n.id === selected,
          },
        }))}
        edges={edges}
        nodeTypes={nodeTypes}
        onInit={setFlow}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => select(n.id)}
        nodesConnectable={!!change}
        nodesDraggable={!!change}
        deleteKeyCode={null}
        minZoom={0.05}
        maxZoom={2}
        onConnect={({ source, target }) => {
          if (!change || !source || !target) return;
          const updated = tasks.map((t) =>
            t.key === target
              ? { ...t, dependsOn: [...new Set([...t.dependsOn, source])] }
              : t,
          );
          try {
            layout(updated);
            change(updated);
            fail?.("");
          } catch (e) {
            fail?.((e as Error).message);
          }
        }}
      >
        <Background gap={19} size={1.2} color="#d6dcea" />
        <Controls
          showInteractive={false}
          fitViewOptions={{ padding: "7%", maxZoom: 1.1 }}
        />
      </ReactFlow>
      {change && (
        <Button className="auto" onClick={() => relayout(reset + 1)}>
          <Network />
          Auto-layout
        </Button>
      )}
    </div>
  );
}
export function Builder({ settings }: { settings: Settings }) {
  const { id } = useParams(),
    versions = useData<Workflow[]>(id ? "workflows/" + id : "", 0);
  const [version, set] = useState(0);
  if (id && !versions.data?.length)
    return (
      <State
        error={versions.error}
        empty={versions.data ? "Unknown workflow" : undefined}
      />
    );
  return (
    <Editor
      key={version}
      current={versions.data?.[version]}
      settings={settings}
      history={versions.data ?? []}
      version={version}
      choose={set}
    />
  );
}
const fresh = (n: number): Task => ({
  key: `task-${n}`,
  type: "DELAY",
  delayMs: 1000,
  retries: 0,
  timeoutMs: 30000,
  dependsOn: [],
});
function Editor({
  current,
  settings,
  history,
  version,
  choose,
}: {
  current?: Workflow;
  settings: Settings;
  history: Workflow[];
  version: number;
  choose: (n: number) => void;
}) {
  const [spec, set] = useState<Spec>(
    current?.spec ?? { name: "Untitled workflow", tasks: [fresh(1)] },
  );
  const { name, tasks } = spec;
  const [selected, select] = useState(tasks[0].key),
    [error, fail] = useState(""),
    [busy, setBusy] = useState(false),
    [launch, start] = useState<{ id: number; version: number }>(),
    [json, edit] = useState<string>();
  const navigate = useNavigate(),
    task = tasks.find((t) => t.key === selected);
  const change = (tasks: Task[]) => set({ name, tasks });
  function update(p: Partial<Task>) {
    change(tasks.map((t) => (t === task ? { ...t, ...p } : t)));
  }
  function rename(key: string) {
    if (!key || tasks.some((t) => t.key === key)) return;
    change(
      tasks.map((t) => ({
        ...t,
        key: t.key === selected ? key : t.key,
        dependsOn: t.dependsOn.map((p) => (p === selected ? key : p)),
        source: t.source === selected ? key : t.source,
      })),
    );
    select(key);
  }
  async function save(run: boolean) {
    setBusy(true);
    fail("");
    try {
      const saved =
        current && JSON.stringify(current.spec) === JSON.stringify(spec)
          ? current
          : await api<{ id: number; version: number }>(
              current ? `workflows/${current.id}/versions` : "workflows",
              spec,
            );
      if (run) start(saved);
      else navigate("/workflows");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function add() {
    let i = tasks.length + 1;
    while (tasks.some((t) => t.key === `task-${i}`)) i++;
    const node = fresh(i);
    change([...tasks, node]);
    select(node.key);
  }
  return (
    <>
      <Heading
        title="Workflow builder"
        sub="Connect a task’s right handle to the next task’s left handle."
      >
        <Button onClick={() => edit(JSON.stringify(spec, null, 2))}>
          <Upload />
          Import JSON
        </Button>
        <Button asChild>
          <a
            href={
              "data:application/json;charset=utf-8," +
              encodeURIComponent(JSON.stringify(spec, null, 2))
            }
            download="workflow.json"
          >
            <Download />
            Export
          </a>
        </Button>
        <Button onClick={() => save(false)} disabled={busy}>
          <Save />
          Save{current ? " version" : ""}
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => save(true)}>
          <Play />
          Run
        </Button>
      </Heading>
      <section className="card">
        <div className="record">
          <input
            className="grow"
            aria-label="Workflow name"
            value={name}
            onChange={(e) => set({ ...spec, name: e.target.value })}
          />
          {current && (
            <select
              aria-label="Version history"
              value={version}
              onChange={(e) => choose(+e.target.value)}
            >
              {history.map((v, i) => (
                <option key={i} value={i}>
                  v{v.version} · {date(v.created)}
                </option>
              ))}
            </select>
          )}
          <Button onClick={add}>
            <Plus />
            Add task
          </Button>
        </div>
        {error && (
          <div role="alert" className="bad bar">
            {error}
          </div>
        )}
        <div className="graph">
          <Graph {...{ tasks, selected, select, change, fail }} />
          {task && (
            <div className="inspector form" key={selected}>
              <div className="between">
                <h2>Task settings</h2>
                <Button
                  variant="ghost"
                  aria-label="Delete task"
                  disabled={tasks.length === 1}
                  onClick={() => {
                    const remaining = tasks
                      .filter((t) => t !== task)
                      .map((t) => ({
                        ...t,
                        dependsOn: t.dependsOn.filter((x) => x !== selected),
                        source: t.source === selected ? "" : t.source,
                      }));
                    change(remaining);
                    select(remaining[0].key);
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
              <label>
                Task key
                <input
                  defaultValue={task.key}
                  onBlur={(e) => {
                    rename(e.target.value);
                    e.target.value = task.key;
                  }}
                />
              </label>
              <label>
                Type
                <select
                  value={task.type}
                  onChange={(e) =>
                    update({
                      type: e.target.value as Task["type"],
                      operation: "WRAP",
                    })
                  }
                >
                  {types.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              {task.type === "HTTP_REQUEST" && (
                <label>
                  POST destination
                  <select
                    value={task.integration ?? ""}
                    onChange={(e) => update({ integration: e.target.value })}
                  >
                    <option value="">Select integration</option>
                    {settings.destinations.map((d) => (
                      <option key={d.name}>{d.name}</option>
                    ))}
                  </select>
                </label>
              )}
              {task.type === "JSON_TRANSFORM" && (
                <label>
                  Operation
                  <select
                    value={task.operation}
                    onChange={(e) => update({ operation: e.target.value })}
                  >
                    {["WRAP", "COUNT", "KEYS"].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
              )}
              {(["delayMs", "timeoutMs", "retries"] as const).map((k) =>
                k === "delayMs" && task.type !== "DELAY" ? null : (
                  <label key={k}>
                    {
                      {
                        delayMs: "Delay (ms)",
                        timeoutMs: "Timeout (ms)",
                        retries: "Max retries",
                      }[k]
                    }
                    <input
                      type="number"
                      value={task[k] ?? (k === "timeoutMs" ? 30000 : 0)}
                      onChange={(e) => update({ [k]: +e.target.value })}
                    />
                  </label>
                ),
              )}
              <label>
                Input
                <select
                  value={task.source ?? ""}
                  onChange={(e) => update({ source: e.target.value })}
                >
                  <option value="">Workflow input</option>
                  {task.dependsOn.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              <label>Dependencies</label>
              {!task.dependsOn.length && <small>No prerequisites</small>}
              {task.dependsOn.map((p) => (
                <Button
                  key={p}
                  onClick={() =>
                    update({
                      dependsOn: task.dependsOn.filter((x) => x !== p),
                      source: task.source === p ? "" : task.source,
                    })
                  }
                >
                  {p}
                  <X />
                </Button>
              ))}
            </div>
          )}
        </div>
      </section>
      {launch && <Launch {...launch} close={() => start(undefined)} />}
      {json !== undefined && (
        <Dialog title="Import workflow" close={() => edit(undefined)}>
          <textarea
            rows={13}
            value={json}
            onChange={(e) => edit(e.target.value)}
          />
          <p className="bad">{error}</p>
          <Button
            onClick={async () => {
              try {
                const parsed = JSON.parse(json) as Spec;
                await api("validate", parsed);
                const tasks = parsed.tasks.map((t) => ({
                  ...t,
                  dependsOn: t.dependsOn ?? [],
                }));
                layout(tasks);
                set({ ...parsed, tasks });
                select(tasks[0].key);
                edit(undefined);
                fail("");
              } catch (e) {
                fail((e as Error).message);
              }
            }}
          >
            Load definition
          </Button>
        </Dialog>
      )}
    </>
  );
}

export function Details() {
  const { id } = useParams(),
    result = useData<Run>("executions/" + id, 1000);
  const [selected, select] = useState(""),
    [error, fail] = useState("");
  const r = result.data,
    t = r?.tasks.find((t) => t.key === selected);
  const attempts = useData<Attempt[]>(
    t ? "tasks/" + t.id + "/attempts" : "",
    1500,
  );
  if (!r) return <State error={result.error} />;
  const input = t?.config.source
    ? r.tasks.find((w) => w.key === t.config.source)?.output
    : r.input;
  return (
    <>
      <Heading
        title={r.name}
        sub={`EX-${String(id).padStart(4, "0")}  ·  Version ${r.version}  ·  ${date(r.started)}`}
      >
        <Badge status={r.status} />
        {r.status === "RUNNING" && (
          <Button
            onClick={async () => {
              if (confirm("Cancel active execution?"))
                try {
                  await api("executions/" + id + "/cancel", {});
                } catch (e) {
                  fail((e as Error).message);
                }
            }}
          >
            <Square />
            Cancel
          </Button>
        )}
      </Heading>
      {error && <p className="bad">{error}</p>}
      <section className="card">
        <div className="bar between">
          <h2>Execution graph</h2>
          <small>
            {r.completed}/{r.total} tasks · {duration(r.started, r.finished)} ·{" "}
            {r.retries} {r.retries === 1 ? "retry" : "retries"}
          </small>
        </div>
        <div className="graph">
          <Graph
            tasks={r.tasks.map((t) => t.config)}
            work={r.tasks}
            {...{ selected, select }}
          />
          {t && (
            <div className="inspector form">
              <div className="between">
                <h2>{t.key}</h2>
                <Button
                  variant="ghost"
                  aria-label="Close details"
                  onClick={() => select("")}
                >
                  <X />
                </Button>
              </div>
              <div className="between">
                <Badge status={status(t)!} />
                <code>{duration(t.started, t.finished)}</code>
              </div>
              <p>
                {t.config.type} · {Math.max(t.attempt - 1, 0)}/
                {t.config.retries} retries
              </p>
              {status(t) === "RETRYING" && (
                <small>Next attempt {date(t.due)}</small>
              )}
              {t.error && <p className="bad">{t.error}</p>}
              <b>Input</b>
              <pre>{JSON.stringify(input, null, 2)}</pre>
              <b>Output</b>
              <pre>{JSON.stringify(t.output, null, 2)}</pre>
              <h2>Attempt history</h2>
              {attempts.data?.map((a) => (
                <div key={a.number}>
                  <div className="between">
                    <b>#{a.number}</b>
                    <Badge status={a.status} />
                    <small>{duration(a.started, a.finished)}</small>
                  </div>
                  <small>{date(a.started)}</small>
                  <p className="bad">{a.error}</p>
                </div>
              ))}
              {!attempts.data?.length && (
                <State error={attempts.error} empty="No attempts yet" />
              )}
            </div>
          )}
        </div>
      </section>
      <section className="card">
        <div className="bar">
          <h2>Tasks</h2>
        </div>
        {r.tasks.map((w) => (
          <button
            className="record taskrow"
            key={w.key}
            onClick={() => select(w.key)}
          >
            <b className="grow">{w.key}</b>
            <Badge status={status(w)!} />
            <span>
              <RotateCw />
              {w.attempt} {w.attempt === 1 ? "attempt" : "attempts"}
            </span>
            <code>{duration(w.started, w.finished)}</code>
          </button>
        ))}
      </section>
    </>
  );
}
