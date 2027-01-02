// Measures one version of Swarmail for bench/metrics.json: `bun bench/metric.ts <checkout> <group>`. The checkout has
// its dependencies, and its binary at BINARY. It prints an object with the number of each row of the group. Linux only.
//   calls     the time of each tool call over HTTP, and the memory and storage of the server that answered them
//   commands  the time to start the server, the hooks and the commands, and the memory of a waiting hook and a new server
//   work      the processor instructions of the cases of scripts/count-case.ts
//   sizes     what is downloaded and installed
import { Database } from "bun:sqlite";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Bench } from "tinybench";
import { buildModules, countInstructions, onEachCore, TURNS } from "../scripts/lib/instructions.ts";

const BINARY = "node_modules/.cache/swarmail/swarmail";
type Values = Record<string, number>;

const [given = "", group = ""] = process.argv.slice(2);
const checkout = resolve(given);
const binary = join(checkout, BINARY);
// The path that git reports, where the temporary folder is a link.
const work = realpathSync.native(mkdtempSync(join(tmpdir(), "swarmail-metric-")));
const PROJECT = join(work, "project");
const DATABASE = join(work, "mail.sqlite3");
/** 40 agents: the adjectives and nouns are those the server accepts. */
const AGENTS = ["Red", "Blue", "Green", "Amber", "Coral", "Jade", "Gold", "Ivory"].flatMap(
  (first) => ["Stone", "Lake", "Creek", "Pond", "River"].map((last) => first + last),
);
const [SENDER = "", READER = "", SLEEPER = ""] = AGENTS;
const MESSAGES = 2000;
const WORDS =
  "the build of this branch fails in one test and I look at it before the next release".split(" ");

// On a processor with fast and slow cores, the same version would show two speeds.
const FAST_CORES = "/sys/devices/cpu_core/cpus";
if (existsSync(FAST_CORES)) {
  const cores = readFileSync(FAST_CORES, "utf8").trim();
  Bun.spawnSync(["taskset", "-a", "-c", "-p", cores, String(process.pid)]);
}

const port = (() => {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const free = probe.port;
  void probe.stop(true);
  return free;
})();
const base = `http://127.0.0.1:${port}`;
/** Nothing of the person who runs this: no settings, mail or sessions. */
const env = {
  PATH: process.env.PATH,
  HOME: work,
  XDG_STATE_HOME: join(work, "state"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  SWARMAIL_DB: DATABASE,
  SWARMAIL_PORT: String(port),
  SWARMAIL_RETIRE_DAYS: "0",
  SWARMAIL_ENABLE_MUTATIONS: "1",
  SWARMAIL_URL: `${base}/mcp/`,
  SWARMAIL_WAKE_URL: base,
};

async function rpc(method: string, params: object): Promise<any> {
  const response = await fetch(`${base}/mcp/`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "mcp-protocol-version": "2025-11-25", // without it, the server answers as it did for old clients
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const { result, error } = (await response.json()) as any;
  if (error || result.isError) {
    throw new Error(
      `${method} ${JSON.stringify(params).slice(0, 200)}: ${JSON.stringify(error ?? result)}`,
    );
  }
  return result;
}
/** Calls a tool, in the project of the benchmark unless `args` names another. */
const tool = async (name: string, args: object): Promise<any> => {
  const result = await rpc("tools/call", {
    name,
    arguments: { project_key: PROJECT, ...args },
  });
  return JSON.parse(result.content[0].text);
};

/** Starts the server and waits until it answers. */
async function startServer(): Promise<Bun.Subprocess> {
  const server = Bun.spawn([binary, "serve"], { env, stdout: "ignore", stderr: "inherit" });
  const latest = performance.now() + 30_000;
  for (;;) {
    try {
      const response = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(30_000) });
      await response.body?.cancel();
      return server;
    } catch (error) {
      if (server.exitCode !== null || performance.now() > latest) {
        await stopServer(server);
        throw error;
      }
      await Bun.sleep(1);
    }
  }
}
async function stopServer(server: Bun.Subprocess): Promise<void> {
  server.kill();
  await server.exited;
}

/** The most memory that a process has used, in MB. `maxRSS` starts at the peak of the process that started it. */
const peakMemory = (pid: number): number =>
  (Number(/^VmHWM:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1]) * 1024) / 1e6;

let sent = 0;
/** Sends a message of 60 words. One in 25 has the word that the search looks for. */
async function send(to: string[], more: object = {}): Promise<number> {
  sent += 1;
  const body = Array.from({ length: 60 }, (_, index) => WORDS[(index * sent) % WORDS.length]);
  const stored = await tool("send_message", {
    sender_name: SENDER,
    to,
    subject: `Message ${sent}`,
    body_md: `${body.join(" ")}${sent % 25 === 0 ? " heron" : ""}`,
    ...more,
  });
  return stored.deliveries?.[0]?.payload?.id ?? stored.id;
}
const sessionOf = (agent: string) => `session-${agent}`;

/** 40 agents with a session and 4 reservations each, and 2,000 messages in 100 threads. */
async function fill(): Promise<void> {
  for (const name of AGENTS) {
    await tool("register_agent", {
      program: "claude-code",
      model: "model",
      name,
      task_description: `[claude:${sessionOf(name)} cwd:${PROJECT}] Work on the ${name} part`,
    });
    const paths = Array.from({ length: 4 }, (_, index) => `src/${name}/${index}/*.ts`);
    await tool("file_reservation_paths", { agent_name: name, paths });
  }
  for (let index = 0; index < MESSAGES; index++) {
    const to = AGENTS[index % AGENTS.length]!;
    await send([to === SLEEPER ? READER : to], { thread_id: `thread-${index % 100}` });
  }
}

type Case = {
  run: () => Promise<unknown>;
  /** Not in the time. */
  before?: () => Promise<unknown>;
  after?: () => Promise<unknown>;
};

type Samples = Record<string, number[]>;

/** The median time of each case in each round, in ms. The cases take turns, so that a busy moment of the machine does
 * not fall on one of them, and the first round only warms them up. */
async function times(
  cases: Readonly<Record<string, Case>>,
  { rounds, turns }: { rounds: number; turns: number },
): Promise<Samples> {
  const samples: Samples = {};
  for (let round = 0; round <= rounds; round++) {
    const bench = new Bench({ iterations: turns, time: 0, warmup: false, throws: true });
    for (const [name, { run, before, after }] of Object.entries(cases)) {
      const hook = (act?: () => Promise<unknown>) => async () => {
        await act?.();
      };
      bench.add(name, hook(run), { beforeEach: hook(before), afterEach: hook(after) });
    }
    await bench.run();
    for (const { name, result } of bench.tasks) {
      if (result.state !== "completed") {
        throw new Error(`${name}: Tinybench ended ${result.state}`);
      }
      if (round > 0) {
        (samples[name] ??= []).push(result.latency.p50);
      }
    }
  }
  return samples;
}

/** These vary in both directions, so their median is steadier. */
const MEDIAN = new Set([
  "server after its start",
  "server after the calls",
  "search messages",
  "read a thread",
]);
/** The lowest sample of each row, because other work on the machine only adds time, or its median. */
function valuesOf(samples: Samples): Values {
  return Object.fromEntries(
    Object.entries(samples).map(([name, all]) => {
      const sorted = all.toSorted((one, other) => one - other);
      return [name, sorted[MEDIAN.has(name) ? Math.floor(sorted.length / 2) : 0]!];
    }),
  );
}

/** The samples of one server with a new database. */
async function callsOfOneServer(): Promise<Samples> {
  sent = 0;
  const server = await startServer();
  try {
    await fill();
    // The mailbox that gets the new mail of every turn is not one that a case reads: reading it would take longer in
    // each round.
    const [RECEIVER = "", VISITOR = ""] = AGENTS.slice(3);
    await tool("fetch_inbox", { agent_name: VISITOR, limit: 100 });
    await send([VISITOR]);
    let id = 0;
    let key = 0;
    const sendOne = (more?: object) => async () => {
      id = await send([RECEIVER], more);
    };
    const mine = { agent_name: SENDER };
    const paths = ["docs/a.md", "docs/b/*.md"];
    const reserve = () => tool("file_reservation_paths", { ...mine, paths });
    const release = () => tool("release_file_reservations", { ...mine, paths });
    const guest = { agent_name: "SilverFox" };
    const join = () =>
      tool("register_agent", { program: "claude-code", model: "model", name: guest.agent_name });
    await join();
    let notice: Promise<Response> | undefined;
    const quick = await times(
      {
        "list tools": { run: () => rpc("tools/list", {}) },
        "send a message": { run: sendOne() },
        "reply to a message": {
          before: sendOne(),
          run: () =>
            tool("reply_message", {
              sender_name: RECEIVER,
              message_id: id,
              body_md: "It is done.",
            }),
        },
        "read an inbox": {
          run: () => tool("fetch_inbox", { agent_name: READER, limit: 20, mark_read: false }),
        },
        "read new mail of a session": {
          run: () =>
            tool("fetch_session_inbox", {
              project_key: undefined,
              host: "claude",
              session_id: sessionOf(VISITOR),
              mark_read: false,
            }),
        },
        "mark a message as read": {
          before: sendOne(),
          run: () => tool("mark_message_read", { agent_name: RECEIVER, message_id: id }),
        },
        "acknowledge a message": {
          before: sendOne({ ack_required: true }),
          run: () => tool("acknowledge_message", { agent_name: RECEIVER, message_id: id }),
        },
        "withdraw a message": {
          before: sendOne(),
          run: () =>
            tool("withdraw_message", {
              sender_name: SENDER,
              message_id: id,
              idempotency_key: `withdraw-${(key += 1)}`,
            }),
        },
        "list agents": { run: () => tool("list_agents", {}) },
        "look up an agent": { run: () => tool("whois", mine) },
        "start a session": {
          run: () =>
            tool("macro_start_session", {
              project_key: undefined,
              human_key: PROJECT,
              program: "claude-code",
              model: "model",
              agent_name: READER,
            }),
        },
        "retire an agent": { before: join, run: () => tool("retire_agent", guest) },
        "renew reservations": { run: () => tool("renew_file_reservations", mine) },
        "release paths": { before: reserve, run: release },
        "list reservations": { run: () => tool("list_file_reservations", {}) },
      },
      { rounds: 4, turns: 200 },
    );
    const slower = await times(
      {
        "send a message to 20 agents": { run: () => send(AGENTS.slice(20)) },
        "search messages": { run: () => tool("search_messages", { query: "heron", limit: 50 }) },
        "read a thread": { run: () => tool("summarize_thread", { thread_id: "thread-7" }) },
        "reserve paths": { run: reserve, after: release },
      },
      { rounds: 4, turns: 60 },
    );
    const wake = await times(
      {
        "wake a waiting session": {
          before: async () => {
            notice = fetch(`${base}/wait?session=${sessionOf(SLEEPER)}&timeout=30`);
            notice.catch(() => {}); // when the case fails first
            await Bun.sleep(2); // until the server has the request
          },
          run: async () => {
            await send([SLEEPER]);
            const response = await notice!;
            if (response.status !== 200 || !(await response.text())) {
              throw new Error(`The wait ended with ${response.status}.`);
            }
          },
          after: () => tool("fetch_inbox", { agent_name: SLEEPER, limit: 20, mark_read: true }),
        },
      },
      { rounds: 4, turns: 20 },
    );
    // Together over 4 MB, so that SQLite moves its log into the database in every turn.
    const body_md = "A line of a long report, as an agent writes it.\n".repeat(4400);
    const large = await times(
      {
        "send 25 messages of 200 kB": {
          run: async () => {
            for (let count = 0; count < 25; count++) {
              await send([RECEIVER], { body_md });
            }
          },
        },
      },
      { rounds: 4, turns: 1 },
    );
    const memory = peakMemory(server.pid);
    const tools = Buffer.byteLength(JSON.stringify(await rpc("tools/list", {})));
    await stopServer(server);
    // The server leaves its last writes in the log.
    const database = new Database(DATABASE);
    database.run("PRAGMA wal_checkpoint(TRUNCATE)");
    database.close();
    return {
      ...quick,
      ...slower,
      ...wake,
      ...large,
      "server after the calls": [memory],
      "database after the calls": [statSync(DATABASE).size / 1e6],
      "tool list that an agent loads": [tools / 1e3],
    };
  } finally {
    await stopServer(server);
  }
}

/** Two starts of the same server differ more than two rounds of calls to one. */
async function calls(): Promise<Values> {
  const samples: Samples = {};
  for (let server = 0; server < 4; server++) {
    for (const [name, all] of Object.entries(await callsOfOneServer())) {
      (samples[name] ??= []).push(...all);
    }
    for (const end of ["", "-wal", "-shm"]) {
      rmSync(`${DATABASE}${end}`, { force: true });
    }
  }
  return valuesOf(samples);
}

/** Runs a command to its end, with `input` as standard input. */
async function command(argv: string[], input = "", more: object = {}): Promise<string> {
  const child = Bun.spawn(argv, {
    cwd: PROJECT,
    env: { ...env, ...more },
    stdin: new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, error, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) {
    throw new Error(`${argv.slice(1).join(" ")} ended with ${code}: ${out}${error}`);
  }
  return out;
}

async function commands(): Promise<Values> {
  await command(["git", "init", "--quiet"]);
  mkdirSync(join(PROJECT, "docs"));
  writeFileSync(join(PROJECT, "docs/a.md"), "text\n");
  await command(["git", "add", "."]);
  let server = await startServer();
  try {
    await fill();
    const as = { SWARMAIL_AGENT: READER };
    const list = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    const expect = (out: string, part: string) => {
      if (!out.includes(part)) {
        throw new Error(`Expected "${part}" in: ${out.slice(0, 500)}`);
      }
    };
    // A guard that checks nothing ends with 0 too.
    const taken = `src/${SENDER}/0/taken.ts`;
    mkdirSync(join(PROJECT, `src/${SENDER}/0`), { recursive: true });
    writeFileSync(join(PROJECT, taken), "");
    await command(["git", "add", taken]);
    const refusal = await command([binary, "guard", "pre-commit"], "", as).catch(String);
    expect(refusal, "ended with 1");
    expect(refusal, taken);
    await command(["git", "rm", "--quiet", "--cached", taken]);
    const values = await times(
      {
        "swarmail inbox": {
          run: async () =>
            expect(await command([binary, "inbox", "--peek", "--all"], "", as), "Message "),
        },
        "swarmail send": {
          run: async () =>
            expect(await command([binary, "send", SENDER, "Subject", "Text"], "", as), SENDER),
        },
        "swarmail search": {
          run: async () =>
            expect(await command([binary, "search", "heron"], "", as), ">>>heron<<<"),
        },
        "commit guard": { run: () => command([binary, "guard", "pre-commit"], "", as) },
        "hook that reports new mail": {
          before: async () => {
            await tool("fetch_inbox", { agent_name: SLEEPER, limit: 20, mark_read: true });
            await send([SLEEPER]);
          },
          run: async () =>
            expect(
              await command(
                [binary, "hook", "context", "cursor"],
                JSON.stringify({ conversation_id: sessionOf(SLEEPER) }),
              ),
              "swarmail inbox",
            ),
        },
        "npm relay, one request": {
          run: async () =>
            expect(
              await command(["node", join(checkout, "packages/mcp-relay/index.mjs")], `${list}\n`),
              "send_message",
            ),
        },
      },
      { rounds: 6, turns: 6 },
    );

    await tool("fetch_inbox", { agent_name: SLEEPER, limit: 20, mark_read: true });
    const hook = Bun.spawn([binary, "hook", "wake", "cursor", "60"], {
      env,
      stdin: new Blob([JSON.stringify({ conversation_id: sessionOf(SLEEPER) })]),
      stdout: "pipe",
    });
    await Bun.sleep(1000);
    if (hook.exitCode !== null) {
      throw new Error("The wake hook did not wait.");
    }
    const waiting = peakMemory(hook.pid);
    hook.kill();
    await hook.exited;

    await stopServer(server);
    const memory: number[] = [];
    const started = await times(
      {
        "start the server": {
          run: async () => {
            server = await startServer();
          },
          after: async () => {
            if (server.killed) {
              return; // it did not start
            }
            memory.push(peakMemory(server.pid));
            await stopServer(server);
          },
        },
      },
      { rounds: 6, turns: 6 },
    );
    return valuesOf({
      ...values,
      ...started,
      "waiting wake hook": [waiting],
      "server after its start": memory,
    });
  } finally {
    await stopServer(server);
  }
}

/** Starting Bun and preparing the case is left out. */
async function instructions(): Promise<Values> {
  const dist = join(work, "dist");
  await buildModules(checkout, dist);
  const counts = Object.entries(TURNS).map(([name, turns]) => ({
    name,
    turns,
    all: [] as number[],
    start: [] as number[],
  }));
  await onEachCore(
    counts
      .flatMap((it) => Array.from({ length: 4 }, () => it))
      .flatMap((it) => [
        async (core) => {
          it.all.push(await countInstructions(dist, it.name, it.turns, core));
        },
        async (core) => {
          it.start.push(await countInstructions(dist, it.name, 0, core));
        },
      ]),
  );
  return Object.fromEntries(
    counts.map(({ name, turns, all, start }) => [
      name,
      (Math.min(...all) - Math.min(...start)) / turns / 1e6,
    ]),
  );
}

async function sizes(): Promise<Values> {
  const relay = join(checkout, "packages/mcp-relay");
  // npm also packs it for the release.
  const pack = ["npm", "pack", "--dry-run", "--json", "--ignore-scripts"];
  const packed = Bun.spawnSync(pack, { cwd: relay, env });
  if (!packed.success) {
    throw new Error(`The npm package could not be packed: ${packed.stderr}`);
  }
  return {
    program: statSync(binary).size / 1e6,
    "npm relay package": JSON.parse(packed.stdout.toString())[0].size / 1e3,
  };
}

const GROUPS: Readonly<Record<string, () => Promise<Values>>> = {
  calls,
  commands,
  work: instructions,
  sizes,
};
try {
  mkdirSync(PROJECT);
  const measure = GROUPS[group];
  if (!given || !measure) {
    throw new Error(`usage: bun bench/metric.ts <checkout> <${Object.keys(GROUPS).join("|")}>`);
  }
  const build = await import(join(checkout, "scripts/build.ts"));
  if (build.binarySource(binary) !== build.sourceHash()) {
    throw new Error(`${binary} is missing or from other code: build it again.`);
  }
  console.log(JSON.stringify(await measure()));
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit();
