import { afterAll, expect, spyOn, test } from "bun:test";
import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../src/mail.ts";
import {
  checkOverdue,
  notifyCommand,
  overdue,
  overdueRows,
  type Note,
  type Overdue,
  type OverdueState,
} from "../src/overdue.ts";
import { createServer } from "../src/server.ts";

const dir = mkdtempSync(join(tmpdir(), "swarmail-overdue-"));
const dbPath = join(dir, "mail.sqlite3");
const { server, db } = createServer(dbPath, 0, { retireIdleDays: 0 });
const env = { SWARMAIL_URL: `http://127.0.0.1:${server.port}/mcp/` };
const mcp = (name: string, args: Record<string, unknown>) => call(env, name, args);
const A = "/w/alpha";
afterAll(() => {
  void server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const row = (over: Partial<Overdue> = {}): Overdue => ({
  sender_retired: 0,
  id: 7,
  subject: "review please",
  project: A,
  sender: "BlueLake",
  recipient: "GreenCastle",
  created_ts: 0,
  ...over,
});

test("the deadline check reminds the recipient once, then tells the operator once, and forgets acknowledged mail", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const notes: Note[] = [];
  const pass = (rows: Overdue[], state: OverdueState, now: number, dryRun = false) =>
    checkOverdue({
      rows,
      call: async (name, args) => calls.push([name, args]),
      notify: (n) => notes.push(n),
      state,
      minutes: 30,
      now,
      dryRun,
    });
  const t0 = 40 * 60_000;
  const dry = await pass([row()], { nudged: {}, escalated: [] }, t0, true);
  expect(dry.actions).toHaveLength(1);
  expect(dry.state.nudged).toEqual({}); // a dry run records nothing
  expect(calls).toHaveLength(0);

  let { state, actions } = await pass([row()], { nudged: {}, escalated: [] }, t0);
  expect(actions).toHaveLength(1);
  expect(calls).toHaveLength(1);
  const [name, args] = calls[0]!;
  expect(name).toBe("reply_message");
  // Not the reply_message defaults: to the original sender, copying ack_required.
  expect(args).toMatchObject({
    message_id: 7,
    sender_name: "BlueLake",
    to: ["GreenCastle"],
    ack_required: false,
  });

  ({ state, actions } = await pass([row()], state, t0 + 10 * 60_000));
  expect(actions).toHaveLength(0);
  ({ state } = await pass([row()], state, t0 + 30 * 60_000));
  expect(notes).toHaveLength(1);
  expect(notes[0]).toMatchObject({ key: "swarmail-overdue:7:GreenCastle", severity: "warn" });
  ({ state, actions } = await pass([row()], state, t0 + 60 * 60_000));
  expect(actions).toHaveLength(0);
  expect(calls).toHaveLength(1);

  ({ state } = await pass([], state, t0 + 70 * 60_000));
  expect(state).toEqual({ nudged: {}, escalated: [] });
});

test("overdue rows skip acknowledged and retired recipients and mail outside the window", async () => {
  for (const name of ["BlueLake", "GreenCastle", "RedStone", "TanOwl"]) {
    await mcp("register_agent", { project_key: A, program: "t", model: "m", name });
  }
  const send = async (to: string[]) =>
    (
      await mcp("send_message", {
        project_key: A,
        sender_name: "BlueLake",
        to,
        subject: "ack me",
        body_md: "b",
        ack_required: true,
      })
    ).id;
  const id = await send(["GreenCastle", "RedStone", "TanOwl"]);
  await mcp("acknowledge_message", { project_key: A, agent_name: "RedStone", message_id: id });
  await mcp("retire_agent", { project_key: A, agent_name: "TanOwl" });
  const later = Date.now() + 40 * 60_000;
  expect(overdueRows(dbPath, 30, 24, later).map((r) => [r.id, r.recipient])).toEqual([
    [id, "GreenCastle"],
  ]);
  expect(overdueRows(dbPath, 30, 24, Date.now())).toEqual([]); // not 30 minutes old yet
  expect(overdueRows(dbPath, 30, 24, Date.now() + 25 * 3_600_000)).toEqual([]); // older than the window
});

test("overdue rows skip a delivery the sender withdrew", async () => {
  const P = "/w/withdrawn";
  for (const name of ["BlueLake", "GreenCastle", "RedStone"]) {
    await mcp("register_agent", { project_key: P, program: "t", model: "m", name });
  }
  const { id } = await mcp("send_message", {
    project_key: P,
    sender_name: "BlueLake",
    to: ["GreenCastle", "RedStone"],
    subject: "ack me",
    body_md: "b",
    ack_required: true,
  });
  db.run(
    `UPDATE message_recipients SET withdrawn_ts = 1 WHERE message_id = ?1
       AND agent_id = (SELECT a.id FROM agents a JOIN projects p ON p.id = a.project_id WHERE p.human_key = ?2 AND a.name = 'GreenCastle')`,
    [id, P],
  );
  const later = Date.now() + 40 * 60_000;
  expect(
    overdueRows(dbPath, 30, 24, later)
      .filter((r) => r.project === P)
      .map((r) => [r.id, r.recipient]),
  ).toEqual([[id, "RedStone"]]);
});

test("a reminder goes in the thread as the original sender, and a retired sender's goes to the operator instead", async () => {
  const P = "/w/gamma";
  for (const name of ["BlueLake", "GreenCastle", "PinkFox"]) {
    await mcp("register_agent", { project_key: P, program: "t", model: "m", name });
  }
  const ask = async (sender: string) =>
    await mcp("send_message", {
      project_key: P,
      sender_name: sender,
      to: ["GreenCastle"],
      subject: `from ${sender}`,
      body_md: "b",
      ack_required: true,
    });
  const live = await ask("BlueLake");
  const gone = await ask("PinkFox");
  await mcp("retire_agent", { project_key: P, agent_name: "PinkFox" });
  const notes: Note[] = [];
  const rows = overdueRows(dbPath, 30, 24, Date.now() + 40 * 60_000).filter((r) => r.project === P);
  const { state } = await checkOverdue({
    rows,
    call: mcp,
    notify: (n) => notes.push(n),
    state: { nudged: {}, escalated: [] },
    minutes: 30,
  });
  const inbox = await mcp("fetch_inbox", {
    project_key: P,
    agent_name: "GreenCastle",
    mark_read: false,
    include_bodies: true,
  });
  const reminders = inbox.filter((m: { subject: string }) =>
    m.subject.startsWith("Reminder (automatic):"),
  );
  expect(reminders).toHaveLength(1);
  expect(reminders[0]).toMatchObject({
    from: "BlueLake",
    thread_id: String(live.thread_id ?? live.id),
    ack_required: false,
  });
  expect(notes.map((n) => n.key)).toEqual([`swarmail-overdue:${gone.id}:GreenCastle`]);
  expect(state.escalated).toEqual([`${gone.id}:GreenCastle`]);
});

test("reminder retries after lost responses or lost local state create one durable reply", async () => {
  for (const failure of ["lost response", "lost state"]) {
    const project = `/w/reminder-${failure.replaceAll(" ", "-")}`;
    for (const name of ["RetrySender", "RetryReceiver"]) {
      await mcp("register_agent", { project_key: project, name, program: "test", model: "m" });
    }
    const original = await mcp("send_message", {
      project_key: project,
      sender_name: "RetrySender",
      to: ["RetryReceiver"],
      subject: "acknowledge once",
      body_md: "please acknowledge",
      ack_required: true,
    });
    const overdue = row({
      id: original.id,
      project,
      sender: "RetrySender",
      recipient: "RetryReceiver",
      created_ts: Date.now() * 1000,
    });
    const notes: Note[] = [];
    let loseResponse = failure === "lost response";
    const pass = (state: OverdueState, now: number) =>
      checkOverdue({
        rows: [overdue],
        state,
        minutes: 30,
        now,
        notify: (note) => notes.push(note),
        call: async (name, args) => {
          const result = await mcp(name, args);
          if (loseResponse) {
            loseResponse = false;
            throw new Error("response lost after acceptance");
          }
          return result;
        },
      });
    const now = Date.now() + 40 * 60000;
    await pass({ nudged: {}, escalated: [] }, now);
    // A process restart can lose the entire local pass even though the reply committed.
    const retried = await pass({ nudged: {}, escalated: [] }, now + 10 * 60000);
    const inbox = await mcp("fetch_inbox", {
      project_key: project,
      agent_name: "RetryReceiver",
      mark_read: false,
    });
    expect(
      inbox.filter((m: { subject: string }) => m.subject.startsWith("Reminder (automatic):")),
    ).toHaveLength(1);
    expect(retried.state.nudged[`${original.id}:RetryReceiver`]).toBe(now + 10 * 60000);
    expect(retried.actions).toHaveLength(1);
  }
});

test("repeated reminder failures retry sending but escalate only once across passes", async () => {
  const notes: Note[] = [];
  let calls = 0;
  let state: OverdueState = { nudged: {}, escalated: [] };
  for (const now of [40, 50, 60]) {
    ({ state } = await checkOverdue({
      rows: [row()],
      state,
      minutes: 30,
      now: now * 60000,
      call: async () => {
        calls++;
        throw new Error("server unavailable");
      },
      notify: (note) => notes.push(note),
    }));
  }
  expect(calls).toBe(3);
  expect(notes).toHaveLength(1);
  expect(state.escalated).toEqual(["7:GreenCastle"]);
});

/** Runs `fn` with console.log silenced; the command prints what it did. */
async function quiet<T>(fn: () => Promise<T>) {
  const log = console.log;
  console.log = () => {};
  try {
    return await fn();
  } finally {
    console.log = log;
  }
}

/** A server of its own, so the commands below see only the mail they send. */
async function overdueSetup(project: string) {
  const root = mkdtempSync(join(tmpdir(), "swarmail-overdue-run-"));
  const own = createServer(join(root, "mail.sqlite3"), 0, { retireIdleDays: 0 });
  const env = {
    SWARMAIL_DB: join(root, "mail.sqlite3"),
    SWARMAIL_URL: `http://127.0.0.1:${own.server.port}/mcp/`,
    XDG_STATE_HOME: join(root, "state"),
    // A deadline of zero minutes makes mail overdue the moment it exists, and a second pass escalates.
    SWARMAIL_OVERDUE_MINUTES: "0",
  };
  const m = (name: string, args: Record<string, unknown>) => call(env, name, args);
  for (const name of ["BlueLake", "GreenCastle"]) {
    await m("register_agent", { project_key: project, program: "t", model: "m", name });
  }
  const sent = await m("send_message", {
    project_key: project,
    sender_name: "BlueLake",
    to: ["GreenCastle"],
    subject: "ack me",
    body_md: "b",
    ack_required: true,
  });
  await Bun.sleep(5);
  const stop = () => {
    void own.server.stop(true);
    own.db.close();
    rmSync(root, { recursive: true, force: true });
  };
  return { root, env, id: sent.id, db: own.db, stop };
}

test("without SWARMAIL_NOTIFY an escalation runs nothing and is still recorded", async () => {
  const run = await overdueSetup("/w/notify");
  try {
    // The first pass reminds and the second escalates; neither may fail without a command to run.
    expect(await quiet(() => overdue([], run.env))).toBe(0);
    expect(await quiet(() => overdue([], run.env))).toBe(0);
    const state = JSON.parse(
      readFileSync(join(run.env.XDG_STATE_HOME, "swarmail-overdue", "state.json"), "utf8"),
    );
    expect(state.escalated).toEqual([`${run.id}:GreenCastle`]);
  } finally {
    run.stop();
  }
});

test.skipIf(process.platform === "win32")(
  "SWARMAIL_NOTIFY names the command that receives the escalation",
  async () => {
    const run = await overdueSetup("/w/notify-set");
    try {
      const out = join(run.root, "args.txt");
      const script = join(run.root, "notify.sh");
      writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(out)}\n`);
      chmodSync(script, 0o755);
      const env = { ...run.env, SWARMAIL_NOTIFY: script };
      await quiet(() => overdue([], env));
      expect(existsSync(out)).toBe(false); // the first pass only reminds
      await quiet(() => overdue([], env));
      const args = readFileSync(out, "utf8").trim().split("\n");
      expect(args.slice(0, 2)).toEqual(["--key", `swarmail-overdue:${run.id}:GreenCastle`]);
      expect(args).toContain("--source");
      expect(args[args.indexOf("--severity") + 1]).toBe("warn");
      expect(args[args.indexOf("--detail") + 1]).toBe("swarmail who /w/notify-set");
    } finally {
      run.stop();
    }
  },
);

test("the overdue command prints what it would do for --dry-run and records nothing", async () => {
  const run = await overdueSetup("/w/dry");
  try {
    const cli = join(import.meta.dir, "../src/cli.ts");
    // Not spawnSync: the command asks the server, which runs in this process.
    const res = Bun.spawn([process.execPath, cli, "overdue", "--dry-run"], {
      env: { ...process.env, ...run.env },
      stdout: "pipe",
    });
    const stdout = await new Response(res.stdout).text();
    expect(await res.exited).toBe(0);
    expect(stdout).toContain(`would remind GreenCastle about #${run.id} from BlueLake`);
    expect(existsSync(join(run.env.XDG_STATE_HOME, "swarmail-overdue", "state.json"))).toBe(false);
  } finally {
    run.stop();
  }
});

test("the overdue command rejects an argument it does not know and does nothing", async () => {
  const run = await overdueSetup("/w/typo");
  try {
    const cli = join(import.meta.dir, "../src/cli.ts");
    const res = spawnSync(process.execPath, [cli, "overdue", "--dry-runn"], {
      encoding: "utf8",
      env: { ...process.env, ...run.env },
    });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("--dry-runn");
    expect(res.stdout).toBe("");
    expect(existsSync(join(run.env.XDG_STATE_HOME, "swarmail-overdue", "state.json"))).toBe(false);
  } finally {
    run.stop();
  }
});

test("a failing operator command is retried alone, and the rest of the pass is kept", async () => {
  const rows = [row({ id: 7 }), row({ id: 8 }), row({ id: 9 })];
  const t0 = 40 * 60_000;
  const calls: unknown[] = [];
  let failing = true;
  const pass = (state: OverdueState, now: number) =>
    checkOverdue({
      rows,
      state,
      minutes: 30,
      now,
      call: async (name, args) => calls.push(args.message_id),
      notify: (note) => {
        if (failing && note.key.endsWith("8:GreenCastle")) {
          throw new Error("notifier down");
        }
      },
    });
  let { state } = await pass({ nudged: {}, escalated: [] }, t0);
  expect(calls).toEqual([7, 8, 9]);
  const second = await pass(state, t0 + 30 * 60_000);
  // The failure is reported, not thrown, so the other two reports and the state still count.
  expect(second.failures).toHaveLength(1);
  expect(second.failures[0]).toContain("8:GreenCastle");
  expect(second.state.escalated).toEqual(["7:GreenCastle", "9:GreenCastle"]);
  expect(Object.keys(second.state.nudged).sort()).toEqual([
    "7:GreenCastle",
    "8:GreenCastle",
    "9:GreenCastle",
  ]);
  failing = false;
  const third = await pass(second.state, t0 + 40 * 60_000);
  expect(third.failures).toEqual([]);
  expect(third.state.escalated).toHaveLength(3);
});

test.skipIf(process.platform === "win32")(
  "the command saves its state and exits 1 when the SWARMAIL_NOTIFY command fails",
  async () => {
    const run = await overdueSetup("/w/notify-fails");
    try {
      const script = join(run.root, "fail.sh");
      writeFileSync(script, "#!/bin/sh\nexit 3\n");
      chmodSync(script, 0o755);
      const env = { ...run.env, SWARMAIL_NOTIFY: script };
      expect(await quiet(() => overdue([], env))).toBe(0); // the reminder pass
      expect(await quiet(() => overdue([], env))).toBe(1); // the report fails
      // A command that cannot start is a failed report too, not a crash.
      expect(
        await quiet(() => overdue([], { ...env, SWARMAIL_NOTIFY: join(run.root, "missing") })),
      ).toBe(1);
      const state = JSON.parse(
        readFileSync(join(env.XDG_STATE_HOME, "swarmail-overdue", "state.json"), "utf8"),
      );
      expect(Object.keys(state.nudged)).toEqual([`${run.id}:GreenCastle`]);
      expect(state.escalated).toEqual([]);
    } finally {
      run.stop();
    }
  },
);

const stateFile = (env: { XDG_STATE_HOME: string }) =>
  join(env.XDG_STATE_HOME, "swarmail-overdue", "state.json");

test.skipIf(process.platform === "win32")(
  "a SWARMAIL_NOTIFY command that never exits is stopped and counts as a failed report",
  async () => {
    const run = await overdueSetup("/w/notify-hangs");
    try {
      const script = join(run.root, "hang.sh");
      // The child keeps the output pipes open after the script itself is killed.
      writeFileSync(script, "#!/bin/sh\ntrap '' TERM\nsleep 5 &\nwait\nsleep 5\n");
      chmodSync(script, 0o755);
      const notify = notifyCommand({ SWARMAIL_NOTIFY: script }, 200);
      const started = performance.now();
      expect(() => notify({ key: "k", title: "t", body: "b", severity: "warn" })).toThrow(
        "did not exit within 0.2 s",
      );
      expect(performance.now() - started).toBeLessThan(3000);
    } finally {
      run.stop();
    }
  },
);

test.each([
  ["SWARMAIL_OVERDUE_MINUTES", "30m"],
  ["SWARMAIL_OVERDUE_MINUTES", "-5"],
  ["SWARMAIL_OVERDUE_MINUTES", "Infinity"],
  ["SWARMAIL_OVERDUE_WINDOW_HOURS", "24h"],
  ["SWARMAIL_OVERDUE_WINDOW_HOURS", "0"],
])("%s=%s is refused and the saved state is kept", async (name, value) => {
  const run = await overdueSetup("/w/settings");
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    await quiet(() => overdue([], run.env));
    const before = readFileSync(stateFile(run.env), "utf8");
    expect(before).toContain(`${run.id}:GreenCastle`);
    expect(await quiet(() => overdue([], { ...run.env, [name]: value }))).toBe(2);
    expect(error.mock.calls.flat().join("\n")).toContain(name);
    expect(readFileSync(stateFile(run.env), "utf8")).toBe(before);
  } finally {
    error.mockRestore();
    run.stop();
  }
});

test("a setting of only spaces counts as unset", async () => {
  const run = await overdueSetup("/w/blank");
  try {
    const env = { ...run.env, SWARMAIL_OVERDUE_MINUTES: " ", SWARMAIL_OVERDUE_WINDOW_HOURS: " " };
    expect(await quiet(() => overdue([], env))).toBe(0);
    // The default 30-minute deadline applies, not one of zero minutes.
    expect(JSON.parse(readFileSync(stateFile(env), "utf8")).nudged).toEqual({});
  } finally {
    run.stop();
  }
});

test("a window no longer than the deadline is refused, because no mail could ever be overdue", async () => {
  const run = await overdueSetup("/w/window");
  const error = spyOn(console, "error").mockImplementation(() => {});
  try {
    const env = {
      ...run.env,
      SWARMAIL_OVERDUE_MINUTES: "120",
      SWARMAIL_OVERDUE_WINDOW_HOURS: "2",
    };
    expect(await quiet(() => overdue([], env))).toBe(2);
    expect(error.mock.calls.flat().join("\n")).toContain("SWARMAIL_OVERDUE_WINDOW_HOURS");
  } finally {
    error.mockRestore();
    run.stop();
  }
});

test("a reminder is not the original sender's activity", async () => {
  const run = await overdueSetup("/w/activity");
  try {
    const sender = () =>
      run.db
        .query("SELECT last_active_ts, session_ended_ts FROM agents WHERE name = 'BlueLake'")
        .get();
    run.db.run(
      "UPDATE agents SET last_active_ts = 5, session_ended_ts = 6 WHERE name = 'BlueLake'",
    );
    await quiet(() => overdue([], run.env));
    expect(readFileSync(stateFile(run.env), "utf8")).toContain(`${run.id}:GreenCastle`); // it was sent
    expect(sender()).toEqual({ last_active_ts: 5, session_ended_ts: 6 });
  } finally {
    run.stop();
  }
});

test("a reply in a retired or active agent's name counts as activity unless it is the reminder itself", async () => {
  const run = await overdueSetup("/w/reminder-key");
  try {
    const reply = (idempotency_key: string) =>
      call(run.env, "reply_message", {
        project_key: "/w/reminder-key",
        message_id: run.id,
        sender_name: "BlueLake",
        to: ["GreenCastle"],
        body_md: "b",
        idempotency_key,
      });
    const sender = () =>
      run.db
        .query<{ last_active_ts: number; retired_at: number | null }, []>(
          "SELECT last_active_ts, retired_at FROM agents WHERE name = 'BlueLake'",
        )
        .get()!;
    const age = (retired: number | null) =>
      run.db.run("UPDATE agents SET last_active_ts = 5, retired_at = ? WHERE name = 'BlueLake'", [
        retired,
      ]);
    age(null);
    await reply("swarmail-overdue:my own key");
    expect(sender().last_active_ts).toBeGreaterThan(5);
    // Retired after the check listed it: it comes back, so GreenCastle can answer.
    age(6);
    await reply(`swarmail-overdue:${run.id}:GreenCastle`);
    expect(sender().retired_at).toBeNull();
  } finally {
    run.stop();
  }
});

test("a T3 thread closed since the server last looked gets neither a reminder nor a report", async () => {
  const root = mkdtempSync(join(tmpdir(), "swarmail-overdue-t3-"));
  const source = new Database(join(root, "t3.sqlite"), { create: true });
  source.run(
    "CREATE TABLE orchestration_v2_projection_metadata (projection_name TEXT PRIMARY KEY, schema_version INTEGER, last_sequence INTEGER)",
  );
  source.run(
    "INSERT INTO orchestration_v2_projection_metadata VALUES ('thread-projections', 2, 1)",
  );
  source.run(
    "CREATE TABLE orchestration_events (sequence INTEGER PRIMARY KEY, event_id TEXT UNIQUE)",
  );
  source.run("INSERT INTO orchestration_events VALUES (1, 'event-1')");
  source.run(
    "CREATE TABLE orchestration_v2_projection_threads (thread_id TEXT PRIMARY KEY, archived_at TEXT, deleted_at TEXT, payload_json TEXT)",
  );
  source.run(
    `INSERT INTO orchestration_v2_projection_threads VALUES ('thread-one', NULL, NULL, '{"settledAt":null,"settledOverride":null}')`,
  );
  const own = createServer(join(root, "mail.sqlite3"), 0, {
    retireIdleDays: 0,
    t3Lifecycle: {
      profile: "local",
      databasePath: join(root, "t3.sqlite"),
      eventTable: "orchestration_events",
    },
  });
  const run = {
    SWARMAIL_DB: join(root, "mail.sqlite3"),
    SWARMAIL_URL: `http://127.0.0.1:${own.server.port}/mcp/`,
    XDG_STATE_HOME: join(root, "state"),
    SWARMAIL_OVERDUE_MINUTES: "0",
  };
  try {
    const agent = { project_key: "/w/t3-late", program: "t", model: "m" };
    await call(run, "register_agent", { ...agent, name: "BlueLake" });
    await call(run, "register_agent", {
      ...agent,
      name: "GreenCastle",
      task_description: "[t3:thread-one codex:native-one]",
    });
    await call(run, "send_message", {
      project_key: "/w/t3-late",
      sender_name: "BlueLake",
      to: ["GreenCastle"],
      subject: "ack me",
      body_md: "b",
      ack_required: true,
    });
    await Bun.sleep(5);
    source.run("INSERT INTO orchestration_events VALUES (2, 'event-2')");
    source.run("UPDATE orchestration_v2_projection_metadata SET last_sequence = 2");
    source.run(
      "UPDATE orchestration_v2_projection_threads SET archived_at = '2026-10-06T00:00:00Z'",
    );
    expect(await quiet(() => overdue([], run))).toBe(0);
    expect(JSON.parse(readFileSync(stateFile(run), "utf8"))).toEqual({ nudged: {}, escalated: [] });
  } finally {
    void own.server.stop(true);
    own.db.close();
    source.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("a reminder to a T3 recipient wakes it", async () => {
  const run = await overdueSetup("/w/t3-wake");
  try {
    await call(run.env, "register_agent", {
      project_key: "/w/t3-wake",
      program: "t",
      model: "m",
      name: "GreenCastle",
      task_description: "[t3:receiver-thread codex:receiver-session]",
    });
    await quiet(() => overdue([], run.env));
    expect(
      run.db
        .query(
          "SELECT notification_policy FROM messages WHERE subject LIKE 'Reminder (automatic):%'",
        )
        .all(),
    ).toEqual([{ notification_policy: "wake" }]);
  } finally {
    run.stop();
  }
});

test("a closed T3 thread is skipped as a recipient and counts as a retired sender", async () => {
  const run = await overdueSetup("/w/t3-closed");
  const rows = () => overdueRows(run.env.SWARMAIL_DB, 0, 24, Date.now() + 1000);
  const bind = (name: string, state: string) => {
    run.db.run(
      "UPDATE agents SET lifecycle_profile = 'local', lifecycle_thread = ?1 WHERE name = ?1",
      [name],
    );
    run.db.run("INSERT OR REPLACE INTO session_lifecycle VALUES ('local', ?, ?, 1)", [name, state]);
  };
  try {
    for (const state of ["settled", "archived", "deleted"]) {
      bind("GreenCastle", state);
      expect(rows()).toEqual([]);
    }
    bind("GreenCastle", "active");
    expect(rows()).toMatchObject([{ id: run.id, sender_retired: 0 }]);
    bind("BlueLake", "archived");
    expect(rows()).toMatchObject([{ id: run.id, sender_retired: 1 }]);
    // A thread T3 has not confirmed yet is not known to be closed.
    run.db.run("DELETE FROM session_lifecycle");
    expect(rows()).toMatchObject([{ id: run.id, sender_retired: 0 }]);
  } finally {
    run.stop();
  }
});

test("a state write that is cut short leaves the earlier state readable", async () => {
  const run = await overdueSetup("/w/atomic");
  try {
    await quiet(() => overdue([], run.env));
    const earlier = statSync(stateFile(run.env), { bigint: true }).ino;
    await quiet(() => overdue([], run.env)); // writes a longer state
    // Another file took its place by a rename; the first was not rewritten.
    expect(statSync(stateFile(run.env), { bigint: true }).ino).not.toBe(earlier);
    expect(JSON.parse(readFileSync(stateFile(run.env), "utf8")).escalated).toHaveLength(1);
    expect(readdirSync(join(run.env.XDG_STATE_HOME, "swarmail-overdue"))).toEqual(["state.json"]);
  } finally {
    run.stop();
  }
});

test("the operator report quotes a project path a shell would split", async () => {
  const notes: Note[] = [];
  for (const project of ["/home/me/my repo", "/home/me/it's", "/w/alpha"]) {
    await checkOverdue({
      rows: [row({ project, sender_retired: 1 })],
      call: async () => {},
      notify: (n) => notes.push(n),
      state: { nudged: {}, escalated: [] },
      minutes: 30,
    });
  }
  const quoted =
    process.platform === "win32"
      ? [`"/home/me/my repo"`, `"/home/me/it's"`]
      : [`'/home/me/my repo'`, `'/home/me/it'\\''s'`];
  expect(notes.map((n) => n.detail)).toEqual(
    [...quoted, "/w/alpha"].map((path) => `swarmail who ${path}`),
  );
});
