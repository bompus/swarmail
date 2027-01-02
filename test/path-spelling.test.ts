import { expect, test } from "bun:test";
import { openDatabase } from "../src/db.ts";
import { covers } from "../src/glob.ts";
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

test("reserving a path again joins the spellings that an earlier version stored apart", () => {
  const { db, tools, reserve, held } = fixture();
  const [first, second] = reserve("BlueLake", "src/a.ts", "src/b.ts").granted;
  const later = first.expires_ts.replace(/^\d+/, (year: string) => String(Number(year) + 1));
  db.run("UPDATE file_reservations SET path_pattern = './src/a.ts', expires_ts = ? WHERE id = ?", [
    Date.parse(later) * 1000,
    second.id,
  ]);
  expect(held()).toEqual(["src/a.ts", "src/a.ts"]);
  const shared = (agent_name: string) =>
    tools.file_reservation_paths!({
      project_key,
      agent_name,
      paths: ["src/a.ts"],
      exclusive: false,
    });
  const { granted } = shared("BlueLake");
  expect(Date.parse(granted[0].expires_ts)).toBe(Date.parse(later));
  expect(held()).toEqual([]);
  expect(shared("GreenCastle").granted).toHaveLength(1);
});

test("the repository itself covers every path in it", () => {
  for (const root of [".", "./", ".//./"]) {
    for (const path of ["src/a.ts", "./src/a.ts", "*.md", ".env", "..a", ".", "./"]) {
      for (const [first, second] of [
        [root, path],
        [path, root],
      ]) {
        const { reserve } = fixture();
        reserve("BlueLake", first!);
        expect([first, second, reserve("GreenCastle", second!).conflicts.length]).toEqual([
          first,
          second,
          1,
        ]);
      }
    }
    const { reserve } = fixture();
    reserve("BlueLake", root);
    expect(reserve("GreenCastle", "/srv/a", "../a.ts", "..").conflicts).toEqual([]);
    // The guard asks this for each file of a commit.
    expect(covers(onePath(root), "src/a.ts")).toBe(true);
  }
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
