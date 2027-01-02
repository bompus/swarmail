import { expect, test } from "bun:test";
import { openDatabase } from "../src/db.ts";
import { onePath } from "../src/path-spelling.ts";
import type { Args } from "../src/store.ts";
import { createTools } from "../src/tools.ts";

const project_key = "/work/spelling";

function fixture() {
  const db = openDatabase(":memory:");
  const tools = createTools(db, { databasePath: ":memory:" }) as Record<string, (a: Args) => any>;
  for (const name of ["BlueLake", "GreenCastle"]) {
    tools.register_agent!({ project_key, name, program: "codex", model: "test" });
  }
  const reserve = (agent_name: string, ...paths: string[]) =>
    tools.file_reservation_paths!({ project_key, agent_name, paths });
  const held = () =>
    tools.list_file_reservations!({ project_key }).map((r: Args) => r.path_pattern);
  return { db, tools, reserve, held };
}

test("a path has one spelling, and what a pattern or .. means stays", () => {
  for (const [given, clean] of [
    ["./src/a.ts", "src/a.ts"],
    [".//././src/a.ts", "src/a.ts"],
    ["src//a.ts", "src/a.ts"],
    ["src/./././/a.ts", "src/a.ts"],
    ["src/.", "src/"],
    ["./src/**//*.ts", "src/**/*.ts"],
    ["./app/[slug]/./page.tsx", "app/[slug]/page.tsx"],
    ["app/[x/./y.ts", "app/[x/y.ts"],
    ["//srv/a", "/srv/a"],
    [".//./", "./"],
    ["a[]" + "/".repeat(900), "a[]/"],
  ]) {
    expect(onePath(given!)).toBe(clean!);
  }
  for (const path of [
    "../src/a.ts",
    "src/../a.ts",
    "./",
    ".",
    "",
    ".env",
    "src/.env",
    "src/...",
    "a./b",
    "a[/./]b",
    "[]/./]",
    "[!]/./]",
  ]) {
    expect(onePath(path)).toBe(path);
  }
});

test("two spellings of one path are one reservation", () => {
  for (const [first, second] of [
    ["./src/a.ts", "src/a.ts"],
    ["src/a.ts", "src//a.ts"],
    ["./src/**", "src/./a.ts"],
  ]) {
    const { reserve, held, tools } = fixture();
    expect(reserve("BlueLake", first!, first!.replace("./", "")).granted).toHaveLength(1);
    expect(reserve("GreenCastle", second!).conflicts[0].holders[0].agent).toBe("BlueLake");
    expect(reserve("BlueLake", first!).granted).toHaveLength(1);
    expect(held()).toEqual([onePath(first!)]);
    const own = { project_key, agent_name: "BlueLake", paths: [`./${first}`] };
    expect(tools.renew_file_reservations!(own).renewed).toBe(1);
    expect(tools.release_file_reservations!(own).released).toBe(1);
  }
});

test("a reservation stored with another spelling counts like any other", () => {
  const { db, reserve, held, tools } = fixture();
  reserve("BlueLake", "src/a.ts");
  db.run("UPDATE file_reservations SET path_pattern = './src//a.ts'");
  expect(held()).toEqual(["src/a.ts"]);
  expect(reserve("GreenCastle", "src/a.ts").conflicts).toHaveLength(1);
  expect(reserve("BlueLake", "src/a.ts").granted[0].path_pattern).toBe("src/a.ts");
  expect(db.query("SELECT count(*) AS n FROM file_reservations").get()).toEqual({ n: 1 });
  const released = tools.release_file_reservations!({
    project_key,
    agent_name: "BlueLake",
    paths: ["./src//a.ts"],
  });
  expect(released.released).toBe(1);
});

test("paths that end in long runs of / are compared as quickly as others", () => {
  const { db, reserve } = fixture();
  const long = (name: string) =>
    Array.from({ length: 500 }, (_, i) => `${name}/d${i}${"/".repeat(1000)}`);
  for (const part of ["a", "b", "c"]) {
    reserve("BlueLake", ...long(`lib${part}`));
  }
  // As an earlier version stored them.
  db.run("UPDATE file_reservations SET path_pattern = rtrim(path_pattern, '/') || ?", [
    "/".repeat(1000),
  ]);
  const start = performance.now();
  expect(reserve("GreenCastle", ...long("src")).granted).toHaveLength(500);
  expect(performance.now() - start).toBeLessThan(1500);
  expect(reserve("GreenCastle", "liba/d7/x.ts").conflicts).toHaveLength(1);
});
