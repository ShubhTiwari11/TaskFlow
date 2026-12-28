import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Archive,
  ArchiveRestore,
  Copy,
  Play,
  Plus,
  Trash2,
  Workflow as Flow,
} from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { api, date, useData, type Settings, type Workflow } from "./data";
import { Button, Dialog, Filter, Heading, Launch, Pager, State } from "./ui";
import { Create } from "./dashboard";
export function Workflows() {
  const [q, search] = useState(""),
    [status, filter] = useState(""),
    [page, setPage] = useState(0),
    [launch, set] = useState<Workflow>(),
    [error, fail] = useState("");
  const result = useData<Workflow[]>(
    `workflows?page=${page}&status=${status}&q=${encodeURIComponent(q)}`,
  );
  const rows = result.data;
  async function change(w: Workflow, duplicate = false) {
    try {
      fail("");
      if (duplicate)
        await api("workflows", {
          ...w.spec,
          name: w.spec.name.slice(0, 93) + " copy",
        });
      else if (confirm(`${w.archived ? "Restore" : "Archive"} ${w.spec.name}?`))
        await api(
          `workflows/${w.id}/archive?archived=${!w.archived}&revision=${w.revision}`,
          undefined,
          "PUT",
        );
    } catch (e) {
      fail((e as Error).message);
    }
  }
  return (
    <>
      <Heading
        title="Workflows"
        sub="Manage definitions, versions and dependencies."
      >
        <Create />
      </Heading>
      <Filter
        q={q}
        status={status}
        options={["ACTIVE", "ARCHIVED"]}
        change={(q, s) => {
          search(q);
          filter(s);
          setPage(0);
        }}
      />
      {error && <p className="bad">{error}</p>}
      <section className="card">
        {!rows?.length && (
          <State
            error={result.error}
            empty={rows ? "No matching workflows" : undefined}
          />
        )}
        {rows?.map((w) => (
          <div className="record" key={w.id}>
            <span className="tile purple">
              <Flow />
            </span>
            <div className="grow">
              <Link to={"/builder/" + w.id}>
                <b>{w.spec.name}</b>
              </Link>
              <p>
                v{w.version} · {w.spec.tasks.length} tasks · {date(w.created)}{" "}
                {w.archived && " · Archived"}
              </p>
            </div>
            <div className="actions">
              {!w.archived && (
                <Button onClick={() => set(w)}>
                  <Play />
                  Run
                </Button>
              )}
              <Button
                onClick={() => change(w, true)}
                aria-label="Duplicate"
                title="Duplicate"
              >
                <Copy />
              </Button>
              <Button
                onClick={() => change(w)}
                aria-label={w.archived ? "Restore" : "Archive"}
                title={w.archived ? "Restore" : "Archive"}
              >
                {w.archived ? <ArchiveRestore /> : <Archive />}
              </Button>
            </div>
          </div>
        ))}
        <Pager page={page} set={setPage} more={result.data?.length === 50} />
      </section>
      {launch && <Launch {...launch} close={() => set(undefined)} />}
    </>
  );
}
const schema = z.object({
  name: z
    .string()
    .regex(/^[\w.-]{1,64}$/, "Enter a short identifier without spaces"),
  endpoint: z.string().optional(),
});
export function Admin({
  settings,
  keys,
}: {
  settings: Settings;
  keys: boolean;
}) {
  const [secret, show] = useState(""),
    [error, fail] = useState("");
  const { register, handleSubmit, formState, reset } = useForm({
    resolver: zodResolver(schema),
  });
  async function submit(data: z.infer<typeof schema>) {
    try {
      fail("");
      if (keys)
        show((await api<{ secret: string }>("admin/keys", data)).secret);
      else await api("admin/destinations", data);
      reset();
    } catch (e) {
      fail((e as Error).message);
    }
  }
  return (
    <>
      <Heading
        title={keys ? "API keys" : "Integrations"}
        sub={
          keys
            ? "Issue and revoke credentials for trusted API clients."
            : "Register a service from your server’s approved destinations."
        }
      />
      <form className="card form" onSubmit={handleSubmit(submit)}>
        <label>
          Name
          <input placeholder="service-name" {...register("name")} />
        </label>
        {!keys && (
          <label>
            Approved endpoint
            <select required {...register("endpoint")}>
              <option value="">Select destination</option>
              {settings.allowed.map((url) => (
                <option key={url}>{url}</option>
              ))}
            </select>
          </label>
        )}
        <Button variant="primary" disabled={formState.isSubmitting}>
          <Plus />
          {keys ? "Generate API key" : "Register service"}
        </Button>
        <p className="bad">{formState.errors.name?.message || error}</p>
      </form>
      <section className="card">
        {keys
          ? settings.keys.map((k) => (
              <div className="record" key={k.id}>
                <b>{k.name}</b>
                <small className="grow">{date(k.created)}</small>
                <Button
                  onClick={async () => {
                    if (confirm("Revoke this API key?"))
                      try {
                        await api("admin/keys/" + k.id, undefined, "DELETE");
                      } catch (e) {
                        fail((e as Error).message);
                      }
                  }}
                >
                  <Trash2 />
                  Revoke
                </Button>
              </div>
            ))
          : settings.destinations.map((d) => (
              <div key={d.name} className="record">
                <b>{d.name}</b>
                <code>{d.endpoint}</code>
              </div>
            ))}
        {!(keys ? settings.keys : settings.destinations).length && (
          <State
            empty={keys ? "No API keys yet" : "No registered destinations"}
          />
        )}
      </section>
      {secret && (
        <Dialog title="Copy this key now" close={() => show("")}>
          <p>It will not be displayed again.</p>
          <pre>{secret}</pre>
          <Button onClick={() => show("")}>Done</Button>
        </Dialog>
      )}
    </>
  );
}
