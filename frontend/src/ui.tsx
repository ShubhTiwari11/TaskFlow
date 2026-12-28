import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  CircleCheck,
  CircleX,
  LoaderCircle,
  Clock3,
  RotateCcw,
  X,
  Play,
  Search,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import { twMerge } from "tailwind-merge";
import { clsx } from "clsx";
import { useNavigate } from "react-router-dom";
import { api } from "./data";

const button = cva("btn", {
  variants: {
    variant: { primary: "primary", outline: "outlineBtn", ghost: "ghost" },
  },
  defaultVariants: { variant: "outline" },
});
export function Button({
  variant,
  asChild,
  className,
  ...props
}: ComponentProps<"button"> & {
  asChild?: boolean;
  variant?: "primary" | "outline" | "ghost";
}) {
  const Component = asChild ? Slot : "button";
  return (
    <Component
      className={twMerge(clsx(button({ variant }), className))}
      {...props}
    />
  );
}
export function Heading({
  title,
  sub,
  children,
}: {
  title: string;
  sub: string;
  children?: ReactNode;
}) {
  return (
    <header className="heading">
      <div>
        <h1>{title}</h1>
        <p>{sub}</p>
      </div>
      <div className="actions">{children}</div>
    </header>
  );
}
export function State({
  error,
  empty,
}: {
  error?: Error | null;
  empty?: string;
}) {
  return (
    <div className={"state " + (error ? "bad" : "")}>
      {error?.message ?? empty ?? "Loading…"}
    </div>
  );
}
export function Badge({ status }: { status: string }) {
  const Icon =
    (
      {
        SUCCEEDED: CircleCheck,
        COMPLETED: CircleCheck,
        FAILED: CircleX,
        RUNNING: LoaderCircle,
        RETRYING: RotateCcw,
      } as Record<string, typeof Clock3>
    )[status] ?? Clock3;
  return (
    <span className={"badge " + status}>
      <Icon />
      {status[0] + status.slice(1).toLowerCase().replace("_", " ")}
    </span>
  );
}
export function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} onCancel={close}>
      <div className="between">
        <h2>{title}</h2>
        <Button variant="ghost" aria-label="Close" onClick={close}>
          <X />
        </Button>
      </div>
      {children}
    </dialog>
  );
}
export function Launch({
  id,
  version,
  close,
}: {
  id: number;
  version: number;
  close: () => void;
}) {
  const navigate = useNavigate();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <Dialog title={`Run workflow · v${version}`} close={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const input = JSON.parse(
              String(new FormData(e.currentTarget).get("input")),
            );
            const run = await api<{ id: number }>("executions", {
              workflow: id,
              version,
              input,
            });
            close();
            navigate("/executions/" + run.id);
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        <label>
          Workflow input (JSON)
          <textarea name="input" rows={7} defaultValue="{}" />
        </label>
        <small>Sensitive fields are redacted. Do not include secrets.</small>
        <p className="bad">{error}</p>
        <Button variant="primary" disabled={busy}>
          <Play />
          Start execution
        </Button>
      </form>
    </Dialog>
  );
}
export function Filter({
  q,
  status,
  change,
  options,
}: {
  q: string;
  status: string;
  change: (q: string, s: string) => void;
  options: string[];
}) {
  return (
    <div className="actions filters">
      <label className="search">
        <Search />
        <input
          placeholder="Search by name"
          value={q}
          onChange={(e) => change(e.target.value, status)}
        />
      </label>
      <select
        aria-label="Filter status"
        value={status}
        onChange={(e) => change(q, e.target.value)}
      >
        <option value="">All statuses</option>
        {options.map((x) => (
          <option key={x} value={x}>
            {x[0] + x.slice(1).toLowerCase()}
          </option>
        ))}
      </select>
    </div>
  );
}
export function Pager({
  page,
  set,
  more,
}: {
  page: number;
  set: (p: number) => void;
  more: boolean;
}) {
  return (
    <div className="actions pager">
      <Button disabled={!page} onClick={() => set(page - 1)}>
        <ChevronLeft /> Previous
      </Button>
      Page {page + 1}
      <Button disabled={!more} onClick={() => set(page + 1)}>
        Next <ChevronRight />
      </Button>
    </div>
  );
}
