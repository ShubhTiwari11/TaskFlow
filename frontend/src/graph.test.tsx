// @vitest-environment jsdom
import { test, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { layout } from "./graph";
import { Badge } from "./ui";
import type { Task } from "./data";
test("layout puts joins after both parents and rejects cycles", () => {
  const tasks: Task[] = ["a", "b", "c"].map((key) => ({
    key,
    type: "NO_OP",
    dependsOn: key === "c" ? ["a", "b"] : [],
  }));
  const pos = layout(tasks);
  expect(pos.get("a")!.x).toBeLessThan(pos.get("c")!.x);
  expect(pos.get("b")!.y).not.toBe(pos.get("a")!.y);
  tasks[0].dependsOn = ["c"];
  expect(() => layout(tasks)).toThrow(/cycle/);
});
test("retrying status is accessible without color", () => {
  render(<Badge status="RETRYING" />);
  expect(screen.getByText("Retrying")).toBeTruthy();
});
