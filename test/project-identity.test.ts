import { expect, test } from "bun:test";
import { repositoryName } from "../src/checkout.ts";
import { openDatabase } from "../src/db.ts";
import { trimKey, windowsKey } from "../src/project-key.ts";
import { type Args, MailStore } from "../src/store.ts";
import { leadingTag } from "../src/tag.ts";
import { createTools } from "../src/tools.ts";

const store = (db = openDatabase(":memory:")) => new MailStore(db);

test("project keys that slugify alike stay separate projects", () => {
  const s = store();
  const first = s.ensureProject("/work/my_app");
  const second = s.ensureProject("/work/my-app");
  const third = s.ensureProject("/work-my/app");
  expect(second.human_key).toBe("/work/my-app");
  expect(new Set([first.id, second.id, third.id]).size).toBe(3);
  expect(new Set([first.slug, second.slug, third.slug]).size).toBe(3);
  // Each key keeps finding its own project, and a slug is not a key.
  expect(s.ensureProject("/work/my_app").id).toBe(first.id);
  expect(s.ensureProject("/work/my-app").id).toBe(second.id);
  expect(s.project("/work/my-app").id).toBe(second.id);
  expect(() => s.project(first.slug)).toThrow("not found");
});

test("two projects that slugify alike each register their own agent of one name", () => {
  const s = store();
  const a = s.ensureProject("/work/my_app");
  const b = s.ensureProject("/work/my-app");
  const agent = (project: typeof a) =>
    s.register(project, { program: "claude-code", model: "m", name: "BlueLake" });
  expect(agent(a).project_id).toBe(a.id);
  expect(agent(b).project_id).toBe(b.id);
});

test("a Windows drive path is one project however its case and slashes are written", () => {
  const s = store();
  const first = s.ensureProject("C:\\Work\\Repo");
  expect(s.ensureProject("c:/work/repo").id).toBe(first.id);
  expect(s.project("C:/WORK/repo").id).toBe(first.id);
  expect(s.ensureProject("C:\\Work\\Repo2").id).not.toBe(first.id);
  // Elsewhere a different case is a different directory.
  expect(s.ensureProject("/work/Repo").id).not.toBe(s.ensureProject("/work/repo").id);
});

test("a trailing separator on a project key names the same project", () => {
  const db = openDatabase(":memory:");
  const s = store(db);
  const repo = s.ensureProject("/work/repo");
  expect(s.ensureProject("/work/repo/").id).toBe(repo.id);
  expect(s.project("/work/repo//").id).toBe(repo.id);
  const win = s.ensureProject("C:\\Work\\Repo\\");
  expect(win.human_key).toBe("C:\\Work\\Repo");
  expect(s.ensureProject("c:/work/repo").id).toBe(win.id);
  // A key stored with its slash by an earlier build is still found.
  db.run("INSERT INTO projects (slug, human_key, created_at) VALUES ('old', '/old/repo/', 1)");
  expect(s.ensureProject("/old/repo").slug).toBe("old");
  expect(s.ensureProject("/old/repo/").slug).toBe("old");
  expect(s.ensureProject("/").human_key).toBe("/");
});

test("a trailing backslash is part of a POSIX name, and a Windows share compares like a drive", () => {
  const s = store();
  expect(s.ensureProject("/work/repo\\").id).not.toBe(s.ensureProject("/work/repo").id);
  const share = s.ensureProject("\\\\Server\\Share\\Repo");
  expect(s.ensureProject("\\\\server\\share\\repo\\").id).toBe(share.id);
  expect(s.ensureProject("//Server/Share/Repo").id).toBe(share.id);
});

test("a Windows path compares letters beyond ASCII without regard to case", () => {
  const s = store();
  const first = s.ensureProject("C:/CAFÉ/Repo");
  expect(s.ensureProject("c:/café/repo").id).toBe(first.id);
  expect(s.ensureProject("c:/cafe/repo").id).not.toBe(first.id);
});

test("a key an earlier build stored with several trailing slashes is still found", () => {
  const db = openDatabase(":memory:");
  const s = store(db);
  db.run("INSERT INTO projects (slug, human_key, created_at) VALUES ('old', '/old/repo//', 1)");
  for (const key of ["/old/repo//", "/old/repo/", "/old/repo"]) {
    expect(s.ensureProject(key).slug).toBe("old");
  }
});

test("a Windows path folds case one character at a time, as Windows does", () => {
  const s = store();
  const sigma = s.ensureProject("C:/WORK/ΟΣ");
  expect(s.ensureProject("c:/work/οσ").id).toBe(sigma.id);
  expect(s.ensureProject("c:/work/ος").id).toBe(sigma.id);
  const dotted = s.ensureProject("C:/work/İ");
  expect(s.ensureProject("C:/work/i\u0307").id).not.toBe(dotted.id);
});

test("the filesystem root is one project however many slashes name it", () => {
  const s = store();
  expect(s.ensureProject("///").id).toBe(s.ensureProject("/").id);
});

test("a long run of separators inside a key, an address or a tag is read in linear time", () => {
  const run = "/".repeat(100_000);
  const start = performance.now();
  expect(trimKey(`/a${run}b/`)).toBe(`/a${run}b`);
  expect(windowsKey(`C:/a${run}b/`)).toBe(`C:/A${run}B`);
  expect(repositoryName(`https://host/a${run}b/`)).toBe(`git:host/a${run}b`);
  expect(leadingTag(`[${":".repeat(100_000)}`)).toBeUndefined();
  expect(performance.now() - start).toBeLessThan(500);
});

const callable = (db = openDatabase(":memory:")) =>
  createTools(db, { databasePath: ":memory:" }) as Record<string, (a: Args) => any>;

/** Whether a session that names its project `first` and one that names it `second` see each other's reservation. */
function meet(first: string, second: string): boolean {
  const tools = callable();
  const reserve = (project_key: string, name: string) => {
    tools.register_agent!({ project_key, name, program: "codex", model: "test" });
    return tools.file_reservation_paths!({ project_key, agent_name: name, paths: ["src/a.ts"] });
  };
  reserve(first, "BlueLake");
  return reserve(second, "RedStone").conflicts.length === 1;
}

test("sessions that spell one Windows share differently meet in one project, whoever comes first", () => {
  const spellings = [
    "//Server/Share/repo",
    "\\\\Server\\Share\\repo",
    "//server/share/REPO",
    "//Server/Share/repo/",
    "//Server\\Share\\repo",
    "\\/Server/Share/repo",
  ];
  for (const first of spellings) {
    for (const second of spellings) {
      expect([first, second, meet(first, second)]).toEqual([first, second, true]);
    }
  }
  expect(meet("//Server/Share/repo", "\\\\Server\\Share\\other")).toBe(false);
});

test("paths that are no Windows share stay apart", () => {
  for (const [first, second] of [
    ["//X", "//x"],
    ["//X//", "//x"],
    ["\\\\X", "//x"],
    ["/work/repo", "//work/repo"],
    ["//work/repo", "/work/repo"],
    ["/Work/repo", "/work/repo"],
    ["///Work/repo", "///work/repo"],
  ] as const) {
    expect([first, second, meet(first, second)]).toEqual([first, second, false]);
  }
  expect(windowsKey("//X//")).toBeNull();
  expect(trimKey("//X\\")).toBe("//X\\");
});

test("two projects that an earlier version made for one share each keep their own spelling", () => {
  const db = openDatabase(":memory:");
  const keys = ["//Server/Share/repo", "\\\\Server\\Share\\repo"];
  const add = db.query<{ id: number }, [string, string]>(
    "INSERT INTO projects (slug, human_key, created_at) VALUES (?, ?, 1) RETURNING id",
  );
  const ids = keys.map((key, i) => add.get(`share-${i}`, key)!.id);
  const tools = callable(db);
  const project = (human_key: string) => tools.ensure_project!({ human_key }).id;
  expect(keys.map(project)).toEqual(ids);
  expect(project("//server/share/repo")).toBe(ids[0]!);
  expect(project("\\\\server\\share\\repo")).toBe(ids[0]!);
});
