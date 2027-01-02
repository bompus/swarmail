import { Database } from "bun:sqlite";
import { afterAll, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canary, httpWait, roundTrip } from "../src/canary.ts";
import { call } from "../src/mail.ts";
import { overdueRows } from "../src/overdue.ts";
import { createServer } from "../src/server.ts";
import { INBOX_NOTICE } from "../src/wake.ts";

const dir = mkdtempSync(join(tmpdir(), "swarmail-canary-"));
const { server, db } = createServer(join(dir, "mail.sqlite3"), 0);
const env = {
  SWARMAIL_URL: `http://127.0.0.1:${server.port}/mcp/`,
  SWARMAIL_WAKE_URL: `http://127.0.0.1:${server.port}`,
  XDG_STATE_HOME: join(dir, "state"),
};
afterAll(async () => {
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test("a run through the server passes, logs a line and keeps its agents", async () => {
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(await canary(env)).toBe(0);
    expect(await canary(env)).toBe(0);
  } finally {
    log.mockRestore();
  }
  const state = join(env.XDG_STATE_HOME, "swarmail-canary");
  const lines = readFileSync(join(state, "results.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  expect(lines.map((l) => l.ok)).toEqual([true, true]);
  expect(lines[1].wake_ms).toBeLessThan(2000);
  const names = JSON.parse(readFileSync(join(state, "agents.json"), "utf8"));
  const roster = await call(env, "list_agents", { project_key: `swarmail-canary:${names.id}` });
  expect(roster.map((a: { name: string }) => a.name).sort()).toEqual(
    [names.receiver, names.sender].sort(),
  );
});

const silent = async <T>(run: () => Promise<T>): Promise<T> => {
  const spies = (["log", "error"] as const).map((m) =>
    spyOn(console, m).mockImplementation(() => {}),
  );
  try {
    return await run();
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
};

test("unread mail left by one state directory's canary does not disturb another's", async () => {
  const other = { ...env, XDG_STATE_HOME: join(dir, "other-state") };
  await silent(async () => {
    expect(await canary(env)).toBe(0);
    expect(await canary(other)).toBe(0);
    const { id, sender, receiver } = JSON.parse(
      readFileSync(join(env.XDG_STATE_HOME, "swarmail-canary", "agents.json"), "utf8"),
    );
    await call(env, "send_message", {
      project_key: `swarmail-canary:${id}`,
      sender_name: sender,
      to: [receiver],
      subject: "left unread",
      body_md: "b",
      ack_required: true,
    });
    expect(await canary(other)).toBe(0);
    expect(await canary(other)).toBe(0);
  });
}, 60_000);

test("a canary whose state directory is inside a Git checkout stays out of that project", async () => {
  const home = join(dir, "git-home");
  mkdirSync(home);
  spawnSync("git", ["init", "-q"], { cwd: home });
  await call(env, "ensure_project", { human_key: home });
  await silent(async () =>
    expect(await canary({ ...env, XDG_STATE_HOME: join(home, ".local", "state") })).toBe(0),
  );
  expect(await call(env, "list_agents", { project_key: home })).toEqual([]);
});

test("overlapping runs take turns instead of replacing each other's wait", async () => {
  const shared = { ...env, XDG_STATE_HOME: join(dir, "overlap") };
  await silent(async () => {
    expect(await canary(shared)).toBe(0); // saves the id, so the runs below share one wake session
    expect(await Promise.all([canary(shared), canary(shared), canary(shared)])).toEqual([0, 0, 0]);
  });
});

test("a run that cannot get its turn fails and says why", async () => {
  const state = { ...env, XDG_STATE_HOME: join(dir, "held") };
  const folder = join(state.XDG_STATE_HOME, "swarmail-canary");
  mkdirSync(folder, { recursive: true });
  const holder = new Database(join(folder, "lock.sqlite3"), { create: true });
  holder.run("BEGIN EXCLUSIVE");
  try {
    await expect(canary(state, 50)).rejects.toThrow("another canary run");
  } finally {
    holder.close();
  }
  await silent(async () => expect(await canary(state, 50)).toBe(0));
});

test("names saved by an earlier version, without an id, are replaced", async () => {
  const state = { ...env, XDG_STATE_HOME: join(dir, "upgraded") };
  const folder = join(state.XDG_STATE_HOME, "swarmail-canary");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "agents.json");
  writeFileSync(path, JSON.stringify({ sender: "OldSender", receiver: "OldReceiver" }));
  await silent(async () => expect(await canary(state)).toBe(0));
  const saved = JSON.parse(readFileSync(path, "utf8"));
  expect(saved.id).toBeString();
  expect(saved.sender).not.toBe("OldSender");
});

test("the deadline check leaves a missed canary message to the canary's own report", async () => {
  await roundTrip(
    { id: "missed" },
    (name, args) => call(env, name, args),
    async () => null,
  );
  const rows = overdueRows(join(dir, "mail.sqlite3"), 0, 24, Date.now() + 1000);
  expect(rows.filter((r) => r.subject.startsWith("canary "))).toEqual([]);
});

test("a wait that never hints fails the run and names the message", async () => {
  const { result } = await roundTrip(
    { id: "no-hint" },
    (name, args) => call(env, name, args),
    async () => null,
  );
  expect(result.ok).toBe(false);
  expect(result.error).toContain("no wake hint");
  expect(result.message_id).toBeGreaterThan(0);
});

test("the wait endpoint comes from SWARMAIL_WAKE_URL, the way a wake hook finds it", async () => {
  const gone = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
  const deadUrl = `http://127.0.0.1:${gone.port}`;
  await gone.stop(true); // Nothing listens there now: if the canary used SWARMAIL_URL instead, this run would pass.
  const log = spyOn(console, "error").mockImplementation(() => {});
  try {
    expect(await canary({ ...env, SWARMAIL_WAKE_URL: deadUrl })).toBe(1);
  } finally {
    log.mockRestore();
  }
});

test("a wait that never answers is cut off after the wait time plus a grace period", async () => {
  const silent = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Promise(() => {}) });
  try {
    const started = performance.now();
    await expect(httpWait(`http://127.0.0.1:${silent.port}`, 100)("session", 0)).rejects.toThrow();
    expect(performance.now() - started).toBeLessThan(2000);
  } finally {
    await silent.stop(true);
  }
});

test("a trailing slash in SWARMAIL_WAKE_URL still reaches /wait", async () => {
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(await canary({ ...env, SWARMAIL_WAKE_URL: `${env.SWARMAIL_WAKE_URL}/` })).toBe(0);
  } finally {
    log.mockRestore();
  }
});

// A server stub that wakes the receiver and accepts every call, so each check after the wake can fail on its own.
const stub = ({ inbox, receipt }: { inbox: { id: number }[]; receipt: Record<string, unknown> }) =>
  roundTrip(
    { id: "stub" },
    async (name, args) => {
      if (name === "register_agent") {
        return {
          name: String(args.task_description).includes("swarmail-canary-rx")
            ? "receiver"
            : "sender",
        };
      }
      if (name === "send_message") {
        return { id: 7 };
      }
      if (name === "fetch_inbox") {
        return inbox;
      }
      if (name === "acknowledge_message") {
        return {};
      }
      return { recipients: [{ recipient: "receiver", ...receipt }] };
    },
    async () => INBOX_NOTICE,
  );

test("a wake without the sent message in the receiver's inbox fails the run", async () => {
  const { result } = await stub({ inbox: [], receipt: { read_at: "t", acknowledged: true } });
  expect(result.ok).toBe(false);
  expect(result.error).toContain("missing from the receiver's inbox");
});

test("a receipt that is not both read and acknowledged fails the run", async () => {
  for (const receipt of [
    { read_at: null, acknowledged: true },
    { read_at: "t", acknowledged: false },
  ]) {
    const { result } = await stub({ inbox: [{ id: 7 }], receipt });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("not read and acknowledged");
  }
  const ok = await stub({ inbox: [{ id: 7 }], receipt: { read_at: "t", acknowledged: true } });
  expect(ok.result.ok).toBe(true);
});
