import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectFor, repositoryKey, repositoryName } from "../src/checkout.ts";
import { openDatabase } from "../src/db.ts";
import { branch } from "../src/location.ts";
import { pruneGoneProjects } from "../src/server.ts";
import type { Args } from "../src/store.ts";
import { createTools } from "../src/tools.ts";

test("every clone and protocol of a repository names it the same", () => {
  const same = [
    "https://github.com/bompus/swarmail.git",
    "https://user:token@GitHub.com/Bompus/SwarmAil",
    "git@github.com:bompus/swarmail.git",
    "ssh://git@github.com:22/bompus/swarmail/",
    "git://github.com/bompus/swarmail.git",
  ];
  for (const url of same) {
    expect(repositoryName(url)).toBe("git:github.com/bompus/swarmail");
  }
  expect(repositoryName("https://github.com/bompus/other")).toBe("git:github.com/bompus/other");
  // IPv6 hosts keep their brackets in every spelling; a one-letter host is a host, not a drive.
  expect(repositoryName("git@[2001:db8::1]:team/repo.git")).toBe("git:[2001:db8::1]/team/repo");
  expect(repositoryName("ssh://git@[2001:db8::1]/team/repo.git")).toBe(
    "git:[2001:db8::1]/team/repo",
  );
  expect(repositoryName("git@a:team/repo.git")).toBe("git:a/team/repo");
  // git sends a URL's escapes decoded, so both spellings reach one repository.
  expect(repositoryName("ssh://git@git.example.com/team/my%20repo.git")).toBe(
    repositoryName("git@git.example.com:/team/my repo.git"),
  );
  expect(repositoryName("https://git.example.com/team/100%.git")).toBe(
    "git:git.example.com/team/100%",
  );
  // A literal # or ? in an ssh path is part of the path git sends, so it keeps repositories apart.
  expect(repositoryName("ssh://git@git.example.com/acme/repo#one.git")).not.toBe(
    repositoryName("ssh://git@git.example.com/acme/repo#two.git"),
  );
  // A path on this machine names no repository that another machine could share.
  for (const url of ["/srv/git/repo.git", "file:///srv/repo.git", "C:\\work\\repo", ""]) {
    expect(repositoryName(url)).toBeNull();
  }
});

function repo(dir: string, name: string, origin?: string): string {
  const path = join(dir, name);
  Bun.spawnSync(["git", "init", "-q", path]);
  if (origin) {
    Bun.spawnSync(["git", "-C", path, "remote", "add", "origin", origin]);
  }
  return realpathSync.native(path);
}

test("a remote server files mail under the repository name; this machine's server keeps the path", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  try {
    const clone = repo(dir, "clone", "git@github.com:bompus/swarmail.git");
    const bare = repo(dir, "bare");
    expect(repositoryKey(clone)).toBe("git:github.com/bompus/swarmail");
    expect(repositoryKey(bare)).toBeNull();
    expect(projectFor(clone, "http://100.64.0.1:18765/mcp/")).toBe(
      "git:github.com/bompus/swarmail",
    );
    expect(projectFor(clone, "http://127.0.0.1:18765/mcp/")).toBe(clone);
    // A clone without an origin cannot be named to a remote server, and says so instead of sending a path.
    expect(projectFor(bare, "http://100.64.0.1:18765/mcp/")).toBeNull();
    expect(projectFor(dir, "http://100.64.0.1:18765/mcp/")).toBeNull();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a repository name reaches the checkout this machine holds, and a checkout taken later joins the project", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  const db = openDatabase(join(dir, "mail.sqlite"));
  try {
    const tools = createTools(db, { databasePath: join(dir, "mail.sqlite") }) as Record<
      "ensure_project" | "register_agent" | "send_message" | "fetch_inbox",
      (a: Args) => any
    >;
    const name = "git:github.com/bompus/swarmail";
    const hub = repo(dir, "hub", "https://github.com/bompus/swarmail.git");
    const local = tools.register_agent({
      project_key: hub,
      name: "BlueLake",
      program: "codex",
      model: "t",
    });
    // A laptop's session files under the name and lands in the hub's project.
    const remote = tools.register_agent({
      project_key: name,
      name: "RedPine",
      program: "claude-code",
      model: "t",
    });
    expect(remote.project_id).toBe(local.project_id);
    tools.send_message({
      project_key: name,
      sender_name: "RedPine",
      to: ["BlueLake"],
      subject: "hello",
      body_md: "from the laptop",
    });
    const inbox = tools.fetch_inbox({ project_key: hub, agent_name: "BlueLake" });
    expect(inbox.map((m: { subject: string }) => m.subject)).toEqual(["hello"]);
    expect(tools.ensure_project({ human_key: name }).human_key).toBe(hub);

    // With no checkout of a repository here, the name is the project, until a checkout appears.
    const other = "git:github.com/bompus/other";
    const first = tools.register_agent({
      project_key: other,
      name: "GreenHill",
      program: "claude-code",
      model: "t",
    });
    expect(tools.ensure_project({ human_key: other }).human_key).toBe(other);
    tools.send_message({
      project_key: other,
      sender_name: "GreenHill",
      to: ["GreenHill"],
      subject: "note",
      body_md: "to self",
    });
    const checkout = repo(dir, "other", "ssh://git@github.com/bompus/other.git");
    const taken = tools.ensure_project({ human_key: checkout });
    expect(taken.id).toBe(first.project_id);
    expect(taken.human_key).toBe(checkout);
    expect(tools.ensure_project({ human_key: other }).id).toBe(first.project_id);
    expect(db.query("SELECT count(*) AS n FROM projects").get()).toEqual({ n: 2 });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("removing a project removes the names that pointed at it", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  const db = openDatabase(join(dir, "mail.sqlite"));
  try {
    const tools = createTools(db, { databasePath: join(dir, "mail.sqlite") }) as Record<
      "ensure_project",
      (a: Args) => any
    >;
    const hub = repo(dir, "hub", "https://github.com/bompus/swarmail.git");
    tools.ensure_project({ human_key: hub });
    tools.ensure_project({ human_key: "git:github.com/bompus/swarmail" });
    expect(db.query("SELECT count(*) AS n FROM project_aliases").get()).toEqual({ n: 1 });
    rmSync(hub, { recursive: true });
    expect(pruneGoneProjects(db, { home: realpathSync.native(dir) })).toBe(1);
    expect(db.query("SELECT count(*) AS n FROM project_aliases").get()).toEqual({ n: 0 });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the key follows the URL git uses, so a rewritten remote names the repository it reaches", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  try {
    const clone = repo(dir, "clone", "https://github.com/bompus/swarmail");
    Bun.spawnSync([
      "git",
      "-C",
      clone,
      "config",
      "url.https://git.example.com/.insteadOf",
      "https://github.com/",
    ]);
    expect(repositoryKey(clone)).toBe("git:git.example.com/bompus/swarmail");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("repositories whose names differ only in punctuation stay separate projects", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  const db = openDatabase(join(dir, "mail.sqlite"));
  try {
    const tools = createTools(db, { databasePath: join(dir, "mail.sqlite") }) as Record<
      "ensure_project",
      (a: Args) => any
    >;
    const dashed = tools.ensure_project({ human_key: "git:github.com/acme/foo-bar" });
    const underscored = tools.ensure_project({ human_key: "git:github.com/acme/foo_bar" });
    expect(underscored.id).not.toBe(dashed.id);
    expect(tools.ensure_project({ human_key: "git:github.com/acme/foo-bar" }).id).toBe(dashed.id);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a remembered checkout stops answering for a repository its origin no longer names", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  const db = openDatabase(join(dir, "mail.sqlite"));
  try {
    const tools = createTools(db, { databasePath: join(dir, "mail.sqlite") }) as Record<
      "ensure_project",
      (a: Args) => any
    >;
    const a = "git:github.com/acme/a";
    const b = "git:github.com/acme/b";
    const hub = repo(dir, "hub", "https://github.com/acme/a");
    const project = tools.ensure_project({ human_key: hub });
    expect(tools.ensure_project({ human_key: a }).id).toBe(project.id);
    Bun.spawnSync(["git", "-C", hub, "remote", "set-url", "origin", "https://github.com/acme/b"]);
    // The clone now holds b; a has no checkout here, so it gets its own project.
    expect(tools.ensure_project({ human_key: b }).id).toBe(project.id);
    const separate = tools.ensure_project({ human_key: a });
    expect(separate.id).not.toBe(project.id);
    expect(separate.human_key).toBe(a);
    // The project the checkout adopted keeps the name's slug; removing the checkout still lets the name get a project.
    rmSync(hub, { recursive: true });
    expect(tools.ensure_project({ human_key: a }).id).toBe(separate.id);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a repository's mailbox survives its hub checkout being away for a while", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  const db = openDatabase(join(dir, "mail.sqlite"));
  try {
    const tools = createTools(db, { databasePath: join(dir, "mail.sqlite") }) as Record<
      "ensure_project",
      (a: Args) => any
    >;
    const name = "git:github.com/acme/a";
    const hub = repo(dir, "hub", "https://github.com/acme/a");
    const project = tools.ensure_project({ human_key: hub });
    expect(tools.ensure_project({ human_key: name }).id).toBe(project.id);
    rmSync(hub, { recursive: true });
    // Another remote session arrives while the checkout is away; it joins the same mailbox, not a second one.
    expect(tools.ensure_project({ human_key: name }).id).toBe(project.id);
    repo(dir, "hub", "https://github.com/acme/a");
    expect(tools.ensure_project({ human_key: hub }).id).toBe(project.id);
    expect(tools.ensure_project({ human_key: name }).id).toBe(project.id);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("looking a repository up reads only; registering remembers the checkout; an unreadable origin forgets nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  const db = openDatabase(join(dir, "mail.sqlite"));
  try {
    const tools = createTools(db, { databasePath: join(dir, "mail.sqlite") }) as Record<
      "ensure_project" | "list_agents",
      (a: Args) => any
    >;
    const name = "git:github.com/acme/a";
    const hub = repo(dir, "hub", "https://github.com/acme/a");
    const project = tools.ensure_project({ human_key: hub });
    const aliases = () => (db.query("SELECT COUNT(*) AS n FROM project_aliases").get() as any).n;
    const changes = () => (db.query("SELECT total_changes() AS n").get() as any).n;
    const before = changes();
    expect(tools.list_agents({ project_key: name })).toEqual([]);
    expect(aliases()).toBe(0);
    expect(changes()).toBe(before);
    expect(tools.ensure_project({ human_key: name }).id).toBe(project.id);
    expect(aliases()).toBe(1);
    // Git cannot read the clone's configuration for a moment: the mailbox stays where it was.
    writeFileSync(join(hub, ".git", "config"), "[broken\n");
    expect(tools.ensure_project({ human_key: name }).id).toBe(project.id);
    expect(aliases()).toBe(1);
    // Origin set to a path on this machine: the clone no longer names the repository.
    writeFileSync(
      join(hub, ".git", "config"),
      '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = /srv/git/other.git\n',
    );
    expect(tools.ensure_project({ human_key: name }).id).not.toBe(project.id);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a session cannot take a retired session's name by asking for it", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  const db = openDatabase(join(dir, "mail.sqlite"));
  try {
    const tools = createTools(db, { databasePath: join(dir, "mail.sqlite") }) as Record<
      "register_agent" | "retire_agent",
      (a: Args) => any
    >;
    const project_key = "git:github.com/acme/a";
    const register = (tag: string, name?: string) =>
      tools.register_agent({
        project_key,
        name,
        program: "test",
        model: "test",
        task_description: `${tag} work`,
      });
    const hub = register("[codex:hub-session]");
    tools.retire_agent({ project_key, agent_name: hub.name });
    expect(() => register("[claude:laptop-session]", hub.name)).toThrow("retired session");
    // The session itself, and a request for a fresh name, still work.
    expect(register("[codex:hub-session]", hub.name).name).toBe(hub.name);
    expect(register("[claude:laptop-session]").name).not.toBe(hub.name);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a name whose project a checkout adopted still gets its own project after the checkout moves on", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  const db = openDatabase(join(dir, "mail.sqlite"));
  try {
    const tools = createTools(db, { databasePath: join(dir, "mail.sqlite") }) as Record<
      "ensure_project",
      (a: Args) => any
    >;
    const a = "git:github.com/acme/a";
    const waiting = tools.ensure_project({ human_key: a });
    const hub = repo(dir, "hub", "https://github.com/acme/a");
    expect(tools.ensure_project({ human_key: hub }).id).toBe(waiting.id);
    Bun.spawnSync(["git", "-C", hub, "remote", "set-url", "origin", "https://github.com/acme/b"]);
    const second = tools.ensure_project({ human_key: a });
    expect(second.id).not.toBe(waiting.id);
    expect(second.human_key).toBe(a);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a lookup by repository name notices a changed origin", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  const db = openDatabase(":memory:");
  try {
    const tools = createTools(db, { databasePath: ":memory:" }) as Record<
      "ensure_project" | "list_agents",
      (a: Args) => any
    >;
    const first = repo(dir, "first", "https://host.example/team/first.git");
    const plain = repo(dir, "plain");
    for (const human_key of [first, plain]) {
      tools.ensure_project({ human_key });
    }
    const list = (repository: string) =>
      tools.list_agents({ project_key: `git:host.example/team/${repository}` });
    expect(() => list("other")).toThrow("not found");
    expect(list("first")).toEqual([]);
    Bun.spawnSync(["git", "-C", first, "remote", "set-url", "origin", "git@host.example:team/new"]);
    Bun.spawnSync(["git", "-C", plain, "remote", "add", "origin", "git@host.example:team/plain"]);
    expect(() => list("first")).toThrow("not found");
    expect(list("new")).toEqual([]);
    expect(list("plain")).toEqual([]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a remembered checkout never makes a second project for its repository", () => {
  const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
  const db = openDatabase(":memory:");
  const { PATH, GIT_CONFIG_GLOBAL } = process.env;
  const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { env: process.env });
  try {
    const config = join(dir, "config");
    process.env.GIT_CONFIG_GLOBAL = config;
    const tools = createTools(db, { databasePath: ":memory:" }) as Record<
      "ensure_project" | "list_agents",
      (a: Args) => any
    >;
    const ensure = (human_key: string) => tools.ensure_project({ human_key }).human_key;
    const island = join(dir, "island");
    ensure(island);
    const main = repo(dir, "main", "https://host.example/team/one.git");
    git(
      "-C",
      main,
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "x",
    );
    git("-C", main, "worktree", "add", "-q", island);

    // Git cannot be started for the first look.
    process.env.PATH = dir;
    expect(() => tools.list_agents({ project_key: "git:host.example/team/one" })).toThrow();
    process.env.PATH = PATH;
    expect(tools.list_agents({ project_key: "git:host.example/team/one" })).toEqual([]);
    // The configuration of a linked worktree is that of its repository.
    git("-C", main, "remote", "set-url", "origin", "https://host.example/team/two.git");
    expect(ensure("git:host.example/team/two")).toBe(island);
    // The user's own configuration can change what an origin reaches.
    expect(() => tools.list_agents({ project_key: "git:mirror.example/team/two" })).toThrow();
    git("config", "--global", "url.https://mirror.example/.insteadOf", "https://host.example/");
    expect(ensure("git:mirror.example/team/two")).toBe(island);
    // A file that this configuration includes is not watched, but no project is made and no mail filed on an old answer.
    const included = join(dir, "included");
    git("config", "--global", "include.path", included);
    expect(() => tools.list_agents({ project_key: "git:other.example/two" })).toThrow();
    git(
      "config",
      "--file",
      included,
      "url.https://other.example/.insteadOf",
      "https://host.example/team/",
    );
    expect(() => tools.list_agents({ project_key: "git:mirror.example/team/two" })).toThrow();
    expect(ensure("git:other.example/two")).toBe(island);
    expect(db.query("SELECT count(*) AS n FROM projects").get()).toEqual({ n: 1 });
  } finally {
    process.env.PATH = PATH;
    if (GIT_CONFIG_GLOBAL === undefined) {
      delete process.env.GIT_CONFIG_GLOBAL;
    } else {
      process.env.GIT_CONFIG_GLOBAL = GIT_CONFIG_GLOBAL;
    }
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.skipIf(process.platform === "win32")(
  "looking for a repository that is not here asks git about each checkout once",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
    const db = openDatabase(":memory:");
    const { PATH } = process.env;
    try {
      const tools = createTools(db, { databasePath: ":memory:" }) as Record<
        "ensure_project" | "list_agents",
        (a: Args) => any
      >;
      for (const name of ["one", "two"]) {
        tools.ensure_project({
          human_key: repo(dir, name, `https://host.example/team/${name}.git`),
        });
      }
      const bin = join(dir, "bin");
      const log = join(dir, "log");
      mkdirSync(bin);
      writeFileSync(log, "");
      writeFileSync(
        join(bin, "git"),
        `#!/bin/sh\necho run >> "${log}"\nPATH="${PATH}" exec git "$@"\n`,
        { mode: 0o755 },
      );
      process.env.PATH = `${bin}:${PATH}`;
      const runs = (project_key: string) => {
        const before = readFileSync(log, "utf8").length;
        try {
          tools.list_agents({ project_key });
        } catch {
          // Not found, which is what some of these look-ups are for.
        }
        return (readFileSync(log, "utf8").length - before) / "run\n".length;
      };
      expect(runs("git:host.example/team/three")).toBe(2);
      expect(runs("git:host.example/team/four")).toBe(0);
      // A match is always confirmed by git.
      expect(runs("git:host.example/team/two")).toBe(1);
      // So is every checkout before a project is made.
      tools.ensure_project({ human_key: "git:host.example/team/five" });
      expect(readFileSync(log, "utf8")).toBe("run\n".repeat(5));
    } finally {
      process.env.PATH = PATH;
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test.skipIf(process.platform === "win32")(
  "a checkout whose HEAD or .git is no small ordinary file has no known branch",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "repo-key-"));
    try {
      const clone = repo(dir, "clone");
      const head = join(clone, ".git", "HEAD");
      writeFileSync(head, "ref: refs/heads/topic\n");
      expect(branch(clone)).toBe("topic");
      const linked = join(dir, "linked");
      mkdirSync(linked);
      writeFileSync(join(linked, ".git"), `gitdir: ${join(clone, ".git")}\n`);
      expect(branch(linked)).toBe("topic");
      writeFileSync(head, "ref: refs/heads/" + "a".repeat(100_000));
      expect(branch(clone)).toBeNull();
      for (const file of [head, join(linked, ".git")]) {
        rmSync(file);
        Bun.spawnSync(["mkfifo", file]);
      }
      expect(branch(clone)).toBeNull();
      expect(branch(linked)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
