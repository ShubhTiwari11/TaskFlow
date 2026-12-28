import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  CircleX,
  Plus,
  Workflow as Flow,
  GitBranch,
  Server,
  CalendarDays,
} from "lucide-react";
import { date, duration, useData, type Overview, type Run } from "./data";
import { Badge, Button, Filter, Heading, Pager, State } from "./ui";

export function Create() {
  return (
    <Button variant="primary" asChild>
      <Link to="/builder">
        <Plus />
        Create workflow
      </Link>
    </Button>
  );
}
function Chart({
  data,
  hours,
  set,
}: {
  data: Overview;
  hours: number;
  set: (h: number) => void;
}) {
  const parts = [
    { name: "Completed", value: data.completed, fill: "#22b47c" },
    { name: "Running", value: data.running, fill: "#4179f4" },
    { name: "Failed", value: data.failed, fill: "#f26464" },
    { name: "Cancelled", value: data.cancelled, fill: "#cbd5e1" },
  ];
  const total = parts.reduce((n, p) => n + p.value, 0);
  const span =
    Date.parse(data.volume.at(-1)!.stamp) - Date.parse(data.volume[0].stamp);
  const format = (x: string) =>
    new Date(x).toLocaleString(
      "en-US",
      span > 86400000
        ? { month: "short", day: "numeric" }
        : {
            hour: "2-digit",
            minute: "2-digit",
            second: span < 360000 ? "2-digit" : undefined,
            hour12: false,
          },
    );
  return (
    <section className="charts">
      <article className="card volume">
        <div className="between">
          <h2>Execution volume</h2>
          <label className="range">
            <CalendarDays />
            <select
              aria-label="Time range"
              value={hours}
              onChange={(e) => set(+e.target.value)}
            >
              {[
                [0, "All time"],
                [1, "Last hour"],
                [24, "Last 24 hours"],
                [168, "Last 7 days"],
                [720, "Last 30 days"],
              ].map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="legend">
          <span>
            <i />
            Completed
          </span>
          <span>
            <i />
            Failed
          </span>
        </div>
        <div className="plot">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={data.volume}
              margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            >
              <defs>
                {[
                  ["done", "#6366f1"],
                  ["error", "#f87171"],
                ].map(([id, color]) => (
                  <linearGradient id={id} key={id} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={color} stopOpacity=".24" />
                    <stop offset="100%" stopColor={color} stopOpacity=".015" />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid
                stroke="#e6eaf2"
                vertical={false}
                strokeDasharray="4 4"
              />
              <XAxis
                dataKey="stamp"
                tickFormatter={format}
                minTickGap={28}
                axisLine={false}
                tickLine={false}
                tickMargin={10}
              />
              <YAxis
                width={30}
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
                tickMargin={10}
              />
              <Tooltip
                labelFormatter={(x) => date(String(x))}
                contentStyle={{ borderRadius: 8 }}
              />
              <Area
                type="monotone"
                dataKey="completed"
                name="Completed"
                strokeWidth={2.4}
                stroke="#5a54eb"
                fill="url(#done)"
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                dataKey="failed"
                name="Failed"
                strokeWidth={2}
                stroke="#f87171"
                fill="url(#error)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </article>
      <article className="card distribution">
        <h2>Execution status</h2>
        <div className="donut">
          <PieChart width={164} height={164}>
            <Pie
              data={
                total
                  ? parts.filter((x) => x.value)
                  : [{ value: 1, fill: "#eef2f7" }]
              }
              dataKey="value"
              innerRadius={59}
              outerRadius={77}
              paddingAngle={2}
              stroke="none"
              startAngle={90}
              endAngle={-270}
              isAnimationActive={false}
            />
          </PieChart>
          <div>
            <strong>{total}</strong>
            <small>Total runs</small>
          </div>
        </div>
        <div className="breakdown">
          {parts.map((p) => (
            <Link
              to={"/executions?status=" + p.name.toUpperCase()}
              key={p.name}
            >
              <i style={{ background: p.fill }} />
              {p.name}
              <b>{p.value}</b>
            </Link>
          ))}
        </div>
      </article>
    </section>
  );
}
export function Dashboard() {
  const [hours, set] = useState(0);
  const { data, error } = useData<Overview>("overview?hours=" + hours);
  if (!data) return <State error={error} />;
  const metrics = [
    ["Total workflows", data.workflows, Flow, "purple", "/workflows"],
    [
      "Running executions",
      data.running,
      Activity,
      "blue",
      "/executions?status=RUNNING",
    ],
    [
      "Success rate",
      data.success === null ? "—" : data.success + "%",
      CheckCircle2,
      "green",
      "/executions?status=COMPLETED",
    ],
    [
      "Failed executions",
      data.failed,
      CircleX,
      "red",
      "/executions?status=FAILED",
    ],
  ] as const;
  return (
    <>
      <Heading
        title="Overview"
        sub="Monitor your workflows and execution activity."
      >
        <Create />
      </Heading>
      <div className="metrics">
        {metrics.map(([name, value, Icon, color, to]) => (
          <Link className="card metric" to={to} key={name}>
            <div>
              <p>{name}</p>
              <strong>{value}</strong>
            </div>
            <span className={"tile " + color}>
              <Icon />
            </span>
          </Link>
        ))}
      </div>
      <Chart data={data} hours={hours} set={set} />
      <Executions recent />
      <Workers data={data} />
    </>
  );
}
export function Workers({ data }: { data: Overview }) {
  return (
    <section className="card">
      <div className="bar between">
        <h2>Worker health</h2>
        <small>{data.workers.filter((w) => w.healthy).length} online</small>
      </div>
      {data.workers.map((w) => (
        <div key={w.id} className="worker">
          <Server />
          <code title={w.id}>{w.id.slice(0, 15)}</code>
          <span className={w.healthy ? "online" : "bad"}>
            {w.healthy ? "Online" : "Offline"}
          </span>
          <span>
            {w.active} / {w.capacity} active tasks
          </span>
          <small>Last heartbeat · {date(w.heartbeat)}</small>
        </div>
      ))}
      {!data.workers.length && <State empty="Waiting for workers" />}
    </section>
  );
}
export function Executions({ recent = false }: { recent?: boolean }) {
  const [q, setQ] = useState(""),
    [status, setStatus] = useState(
      recent
        ? ""
        : new URLSearchParams(location.hash.split("?")[1]).get("status") || "",
    ),
    [page, setPage] = useState(0);
  const navigate = useNavigate();
  const { data, error } = useData<Run[]>(
    `executions?size=${recent ? 6 : 15}&page=${page}&status=${status}&q=${encodeURIComponent(q)}`,
    2000,
  );
  return (
    <>
      {!recent && (
        <>
          <Heading
            title="Executions"
            sub="Search workflow runs and inspect task history."
          />
          <Filter
            q={q}
            status={status}
            change={(q, s) => {
              setQ(q);
              setStatus(s);
              setPage(0);
            }}
            options={["RUNNING", "COMPLETED", "FAILED", "CANCELLED"]}
          />
        </>
      )}
      <section className="card tableCard">
        {recent && (
          <div className="bar between">
            <h2>Recent executions</h2>
            <Link className="accent" to="/executions">
              View all <ArrowRight />
            </Link>
          </div>
        )}
        {!data?.length ? (
          <State
            error={error}
            empty={data ? "No executions found" : undefined}
          />
        ) : (
          <div className="scroller">
            <table>
              <thead>
                <tr>
                  <th>Workflow</th>
                  <th>Execution ID</th>
                  <th>Status</th>
                  <th>Started at</th>
                  <th>Duration</th>
                  <th>Tasks</th>
                  {!recent && <th>Retries</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => navigate("/executions/" + r.id)}
                  >
                    <td>
                      <Link to={"/executions/" + r.id} className="name">
                        <span
                          className={
                            "mini " +
                            ["purple", "blue", "teal", "amber"][r.workflow % 4]
                          }
                        >
                          <GitBranch />
                        </span>
                        {r.name}
                      </Link>
                    </td>
                    <td>
                      <code>EX-{String(r.id).padStart(4, "0")}</code>
                    </td>
                    <td>
                      <Badge status={r.status} />
                    </td>
                    <td>{date(r.started)}</td>
                    <td>{duration(r.started, r.finished)}</td>
                    <td>
                      {r.completed}/{r.total}
                    </td>
                    {!recent && <td>{r.retries}</td>}
                    <td>
                      <ChevronRight />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!recent && (
          <Pager page={page} set={setPage} more={data?.length === 15} />
        )}
      </section>
    </>
  );
}
