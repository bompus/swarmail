// The servers under test, the shared corpus and the HTTP client the stages use. Every timed or loaded request is
// built as a plain Req first, so the driver's own calls and the oha load test send the same bytes.
// Locations come from SWARMAIL_BIN, AM_BIN, MCP_AGENT_MAIL_PYTHON (with MCP_AGENT_MAIL_REV), AGENT_INBOX_BIN,
// AGENTBUS_PYTHON (with AGENTBUS_REV) and PROJECT_RELAY_CLI (with PROJECT_RELAY_REV and NODE_BIN).
import { AsyncLocalStorage } from "node:async_hooks";
import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const PORT = 18767;
export const PROJECT = "/bench/project";
export const TERM = "coordination";
// Words present in both mcp_agent_mail word lists, so every product accepts the same names.
const ADJECTIVES = ["Red", "Blue", "Green", "Amber", "Coral", "Jade", "Gold", "Ivory"];
const NOUNS = ["Stone", "Lake", "Creek", "Pond", "River"];
export const AGENTS = ADJECTIVES.flatMap((a) => NOUNS.map((n) => a + n));
export const SEED_MESSAGES = 250;
export const SENDER = AGENTS[0]!;
export const RECIPIENT = AGENTS[1]!;
export const seedMessages = Array.from({ length: SEED_MESSAGES }, (_, i) => ({
  from: AGENTS[i % AGENTS.length]!,
  // Messages carrying the term go to the recipient, whom the caller-scoped Python search runs as; project-wide
  // searches see the same 25.
  to: i % 10 === 0 ? RECIPIENT : AGENTS[(i * 7 + 3) % AGENTS.length]!,
  subject: `Seed ${i}`,
  // Every tenth message carries the search term: 25 hits.
  body:
    i % 10 === 0
      ? `Seed body ${i} about ${TERM} of shared work.`
      : `Seed body ${i} about routine status.`,
}));
export const EXPECTED_HITS = seedMessages.filter((m) => m.body.includes(TERM)).length;
export const BENCH_SEND = {
  from: SENDER,
  to: RECIPIENT,
  subject: "bench",
  body: "benchmark body text",
} as const;

export const hash = (value: unknown) =>
  new Bun.CryptoHasher("sha256").update(JSON.stringify(value)).digest("hex");
export const fileHash = (path: string) =>
  new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");
let hz = 0;

/** The server process and its descendants, so multi-process servers are charged in full. */
export function tree(root: number): number[] {
  const parents = new Map<number, number[]>();
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) {
      continue;
    }
    try {
      const text = readFileSync(`/proc/${entry}/stat`, "utf8");
      const ppid = Number(text.slice(text.lastIndexOf(")") + 2).split(" ")[1]);
      parents.set(ppid, [...(parents.get(ppid) ?? []), Number(entry)]);
    } catch {}
  }
  const pids = [root];
  for (let i = 0; i < pids.length; i++) {
    pids.push(...(parents.get(pids[i]!) ?? []));
  }
  return pids;
}
const statusKb = (pid: number, key: string) => {
  try {
    const line = readFileSync(`/proc/${pid}/status`, "utf8")
      .split("\n")
      .find((l) => l.startsWith(`${key}:`));
    return Number(line?.split(/\s+/)[1] ?? 0);
  } catch {
    return 0;
  }
};
export const treeKb = (root: number, key: string) =>
  tree(root).reduce((sum, pid) => sum + statusKb(pid, key), 0);
export const treeThreads = (root: number) =>
  tree(root).reduce((sum, pid) => sum + statusKb(pid, "Threads"), 0);
export const treeCpu = (root: number) => {
  hz ||= Number(spawnSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).stdout);
  return tree(root).reduce((sum, pid) => {
    try {
      const text = readFileSync(`/proc/${pid}/stat`, "utf8");
      const f = text.slice(text.lastIndexOf(")") + 2).split(" ");
      return sum + (Number(f[11]) + Number(f[12]) + Number(f[13]) + Number(f[14])) / hz;
    } catch {
      return sum;
    }
  }, 0);
};
export const treeFds = (root: number) =>
  tree(root).reduce((sum, pid) => {
    try {
      return sum + readdirSync(`/proc/${pid}/fd`).length;
    } catch {
      return sum;
    }
  }, 0);

/** Items of a list-shaped result, whichever envelope a product uses. */
const items = (value: any): any[] =>
  Array.isArray(value)
    ? value
    : (value?.result ?? value?.messages ?? value?.agents ?? value?.items ?? value?.hits ?? []);

/** rpc marks a JSON-RPC request to the product's MCP endpoint; oha ignores it. */
export type Req = {
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: string;
  rpc?: boolean;
};
export type Op = "send" | "fetch" | "list" | "search";

// The server a call goes to, its MCP path and the MCP session it uses.
type Target = { base: string; session: string | null; mcpPath?: string };
const current = new AsyncLocalStorage<Target>();
export const withTarget = <T>(target: Target, fn: () => T) => current.run(target, fn);
const target = () => {
  const t = current.getStore();
  if (!t) {
    throw new Error("No target server");
  }
  return t;
};

/** Sends a Req and returns the parsed result, throwing on HTTP, JSON-RPC and tool errors. */
export async function call(req: Req): Promise<any> {
  const response = await fetch(`${target().base}${req.path}`, {
    method: req.method,
    headers: req.headers,
    body: req.body,
  });
  return parse(req, response.status, response.headers.get("content-type"), await response.text());
}
export function parse(req: Req, status: number, type: string | null, text: string): any {
  if (!req.rpc) {
    if (status < 200 || status >= 300) {
      throw new Error(`${req.method} ${req.path} failed: ${status} ${text.slice(0, 500)}`);
    }
    return JSON.parse(text);
  }
  const json = type?.includes("text/event-stream")
    ? JSON.parse(
        text
          .split("\n")
          .findLast((l) => l.startsWith("data:"))!
          .slice(5),
      )
    : JSON.parse(text);
  if (status !== 200 || json.error || json.result?.isError) {
    throw new Error(`MCP call failed: ${status} ${text.slice(0, 500)}`);
  }
  const result = json.result;
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  const content = result.content?.[0]?.text;
  if (content === undefined) {
    return result;
  }
  try {
    return JSON.parse(content);
  } catch {
    return content;
  }
}

const mcpHeaders = (session: string | null): Record<string, string> => ({
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  ...(session ? { "mcp-session-id": session } : {}),
});
// A fixed request id: every request is a self-contained POST, and oha repeats one body. extra carries per-caller
// headers such as a bearer token.
const rpcReq = (method: string, params: object, extra: Record<string, string> = {}): Req => ({
  method: "POST",
  path: target().mcpPath ?? "/mcp/",
  headers: { ...mcpHeaders(target().session), ...extra },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  rpc: true,
});
const toolReq = (name: string, args: object, extra?: Record<string, string>) =>
  rpcReq("tools/call", { name, arguments: args }, extra);

/** The standard MCP client handshake, done before any timed call; returns the session the server issued, if any. */
export async function initialize(
  base: string,
  path = "/mcp/",
  extra: Record<string, string> = {},
): Promise<string | null> {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { ...mcpHeaders(null), ...extra },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "swarmail-comparison", version: "2" },
      },
    }),
  });
  if (!response.ok) {
    throw new Error(`initialize failed: ${response.status} ${await response.text()}`);
  }
  await response.text();
  const issued = response.headers.get("mcp-session-id");
  await (
    await fetch(`${base}${path}`, {
      method: "POST",
      headers: { ...mcpHeaders(issued), ...extra },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    })
  ).text();
  return issued;
}

export type Product = {
  label: string;
  /** MCP servers get the initialize handshake; agent-inbox is plain HTTP. */
  mcp: boolean;
  /** The MCP endpoint path, "/mcp/" unless set. */
  mcpPath?: string;
  /** Headers the initialize handshake needs, such as a bearer token. */
  auth?: () => Record<string, string>;
  /** Untimed setup on empty storage before the server starts, such as issuing credentials. */
  prepare?: (dir: string) => void;
  /** Messages one inbox read returns; null where that is not 20. */
  inboxSize: number | null;
  command: (dir: string, port: number) => { argv: string[]; env: Record<string, string> };
  /** The health check that ends the startup timing: the first one after which the server answers tool calls. */
  ready: string;
  /** A later readiness check to wait for before anything else is measured. mcp_agent_mail_rust answers calls about
   * 0.2 s after launch but reports ready about 9 s later, after a delayed index backfill. */
  settled?: string;
  identity: () => string;
  setup: () => Promise<void>;
  register: (name: string) => Promise<void>;
  send: (from: string, to: string, subject: string, body: string) => Req;
  sendId: (value: any) => unknown;
  fetch: () => Req;
  fetchIds: (value: any) => unknown[];
  list: () => Req;
  listNames: (value: any) => string[];
  /** Absent where the product has no search tool. */
  search?: () => Req;
  searchIds?: (value: any) => unknown[];
  /** Stored messages, read from the server's database after it stops. */
  count: (dir: string) => number;
};

/** The absolute path env names, or the fallback command found on PATH. */
const bin = (env: string, fallback: string) => {
  const path = process.env[env] ? resolve(process.env[env]) : Bun.which(fallback);
  if (!path) {
    throw new Error(`Set ${env}: ${fallback} is not on PATH`);
  }
  return path;
};
const version = (argv: string[]) => {
  const run = spawnSync(argv[0]!, argv.slice(1), { encoding: "utf8" });
  return `${run.stdout}${run.stderr}`.trim().split("\n")[0]!;
};
const messageId = (value: any) => {
  const id = value?.deliveries?.[0]?.payload?.id ?? value?.id ?? value?.message?.id;
  if (id === undefined || id === null) {
    throw new Error(`Send returned no message ID: ${JSON.stringify(value).slice(0, 300)}`);
  }
  return id;
};
const countRows = (path: string, table: string) => {
  const db = new Database(path, { readonly: true });
  try {
    return (db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  } finally {
    db.close();
  }
};

// The mcp_agent_mail tool API, shared by the Rust and Python implementations.
// The Python fetch_inbox has no mark_read argument: it never marks messages read.
const agentMail = (
  listAgents: () => Req,
  listNames: (value: any) => string[],
  readOnlyFetch: object = { mark_read: false },
  searchAs: object = {},
  requiresTokens = false,
): Omit<Product, "label" | "command" | "ready" | "identity" | "count"> => {
  const tokens = new Map<string, string>();
  return {
    mcp: true,
    inboxSize: 20,
    setup: async () => {
      await call(toolReq("ensure_project", { human_key: PROJECT }));
    },
    register: async (name) => {
      const registered = await call(
        toolReq("register_agent", { project_key: PROJECT, program: "bench", model: "m", name }),
      );
      if (requiresTokens) {
        if (typeof registered.registration_token !== "string") {
          throw new Error("Registration returned no agent token");
        }
        tokens.set(name, registered.registration_token);
      }
    },
    send: (from, to, subject, body) =>
      toolReq("send_message", {
        project_key: PROJECT,
        sender_name: from,
        to: [to],
        subject,
        body_md: body,
        ...(requiresTokens ? { sender_token: tokens.get(from) } : {}),
      }),
    sendId: messageId,
    fetch: () =>
      toolReq("fetch_inbox", {
        project_key: PROJECT,
        agent_name: RECIPIENT,
        limit: 20,
        ...readOnlyFetch,
        ...(requiresTokens ? { registration_token: tokens.get(RECIPIENT) } : {}),
      }),
    fetchIds: (value) => items(value).map((m) => m.id),
    list: listAgents,
    listNames,
    search: () =>
      toolReq("search_messages", {
        project_key: PROJECT,
        query: TERM,
        limit: 50,
        ...searchAs,
        ...(requiresTokens ? { registration_token: tokens.get(RECIPIENT) } : {}),
      }),
    searchIds: (value) =>
      items(value)
        .map((m) => m.id)
        .sort((a, b) => a - b),
  };
};
const agentNames = (value: any) =>
  items(value)
    .map((a) => a.name)
    .sort();

// The Python server needs SQLAlchemy's async SQLite driver named in its URL.
const peerEnv = (dir: string, scheme = "sqlite") => ({
  STORAGE_ROOT: join(dir, "root"),
  DATABASE_URL: `${scheme}:///${join(dir, "root", "db.sqlite3")}`,
  XDG_CONFIG_HOME: join(dir, "config"),
  CONTACT_ENFORCEMENT_ENABLED: "false",
});

// agent-inbox has one global roster, lower-case names and an ActivityStreams HTTP API; its MCP server is a client of
// this API. Every request names its caller in X-Agent-Name.
const lower = (name: string) => name.toLowerCase();
const inboxReq = (method: string, path: string, caller: string, body?: object): Req => ({
  method,
  path,
  headers: { "content-type": "application/json", "x-agent-name": caller },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const inbox: Product = {
  label: "agent-inbox",
  mcp: false,
  inboxSize: null,
  command: (dir, port) => ({
    argv: [bin("AGENT_INBOX_BIN", "agent-inbox"), "serve"],
    env: {
      AGENT_INBOX_HOST: "127.0.0.1",
      AGENT_INBOX_PORT: String(port),
      AGENT_INBOX_DB: join(dir, "inbox.sqlite3"),
    },
  }),
  ready: "/health",
  identity: () => version([bin("AGENT_INBOX_BIN", "agent-inbox"), "--version"]),
  setup: async () => {},
  register: async (name) => {
    await call(inboxReq("POST", "/actors", lower(name), { preferredUsername: lower(name) }));
  },
  send: (from, to, subject, body) =>
    inboxReq("POST", `/actors/${lower(from)}/outbox`, lower(from), {
      type: "Create",
      object: { type: "Note", to: [lower(to)], summary: subject, content: body },
    }),
  sendId: (value) => value.id,
  fetch: () => inboxReq("GET", `/actors/${lower(RECIPIENT)}/inbox`, lower(RECIPIENT)),
  fetchIds: (value) => value.items.map((m: any) => m.id),
  list: () => inboxReq("GET", "/actors", lower(RECIPIENT)),
  listNames: (value) => value.items.map((a: any) => a.preferredUsername).sort(),
  search: () =>
    inboxReq("GET", `/actors/${lower(RECIPIENT)}/search?q=${TERM}&limit=25`, lower(RECIPIENT)),
  searchIds: (value) => value.results.map((m: any) => m.id).sort(),
  count: (dir) => countRows(join(dir, "inbox.sqlite3"), "objects"),
};

/** The whole environment a server starts with: an empty HOME and none of the caller's variables, so no server reads or
 * changes the settings or state (XDG_STATE_HOME, SWARMAIL_*, git config) of the account running the benchmark. */
const cleanEnv = (dir: string) => ({
  PATH: process.env.PATH,
  HOME: join(dir, "home"),
  GIT_CONFIG_GLOBAL: "/dev/null",
});

// agentbus returns tool results as text, which the SDK may also wrap as {"result": text}.
const busText = (value: any): string => (typeof value === "string" ? value : value?.result);
const busJson = (value: any) => {
  const text = busText(value);
  if (typeof text !== "string" || text.startsWith("error:")) {
    throw new Error(`agentbus: ${JSON.stringify(value).slice(0, 300)}`);
  }
  return JSON.parse(text);
};
// agentbus has no register step, page size or search. Agents name themselves with as_agent, and recv returns every
// message after a sequence number. The read passes the sequence number that leaves the recipient's newest 20, which
// sendId tracks. Its 60-sends-a-minute limit per sender would refuse the measured sends, and the CLI does not expose
// it, so the launcher raises the constructor default before starting the CLI.
const busToRecipient: number[] = [];
const BUS_LAUNCHER = [
  "import sys",
  "from agentbus.bus import Bus",
  "Bus.__init__.__kwdefaults__['rate_limit'] = 10**9",
  "from agentbus.cli import main",
  "sys.exit(main(sys.argv[1:]))",
].join("; ");
const agentbus: Product = {
  label: "agentbus",
  mcp: true,
  mcpPath: "/mcp",
  inboxSize: 20,
  command: (dir, port) => ({
    argv: [
      bin("AGENTBUS_PYTHON", "python3"),
      "-c",
      BUS_LAUNCHER,
      "serve",
      "--port",
      String(port),
      "--db",
      join(dir, "bus.db"),
    ],
    env: {},
  }),
  ready: "/health",
  identity: () => process.env.AGENTBUS_REV ?? "unknown revision",
  setup: async () => {},
  register: async () => {},
  send: (from, to, subject, body) =>
    toolReq("send", { target: to, text: `${subject}\n\n${body}`, as_agent: from }),
  sendId: (value) => {
    const sent = /^sent #(\d+) to (\S+)$/.exec(String(busText(value)));
    if (!sent) {
      throw new Error(`agentbus send: ${JSON.stringify(value).slice(0, 300)}`);
    }
    const seq = Number(sent[1]);
    if (sent[2] === RECIPIENT) {
      busToRecipient.push(seq);
    }
    return seq;
  },
  fetch: () =>
    toolReq("recv", { wait_seconds: 0, since: busToRecipient.at(-21) ?? 0, as_agent: RECIPIENT }),
  fetchIds: (value) => busJson(value).messages.map((m: any) => m.seq),
  list: () => toolReq("peers", { as_agent: RECIPIENT }),
  listNames: (value) =>
    busJson(value)
      .agents.map((a: any) => a.agent)
      .sort(),
  count: (dir) => countRows(join(dir, "bus.db"), "messages"),
};

// Project Relay issues one bearer credential per agent when a project is initialized, before the server starts.
// Agent IDs are lower-case and the credential names the caller. Its inbox pages forward from a sequence number, so
// the read passes the one that leaves the recipient's newest 20, as for agentbus; includeAcked keeps the read
// unchanged by acknowledgements, which the driver never sends.
const relayCli = () => bin("PROJECT_RELAY_CLI", "cli.js");
const relayNode = () => bin("NODE_BIN", "node");
const relayTokens = new Map<string, string>();
const relayToRecipient: number[] = [];
const relayAuth = (name: string) => ({ authorization: `Bearer ${relayTokens.get(lower(name))}` });
// Every tool result arrives as {protocolVersion, ok, data}.
const relayData = (value: any) => {
  if (value?.ok !== true) {
    throw new Error(`Project Relay: ${JSON.stringify(value).slice(0, 300)}`);
  }
  return value.data;
};
const relay: Product = {
  label: "Project Relay",
  mcp: true,
  mcpPath: "/mcp",
  auth: () => relayAuth(RECIPIENT),
  prepare: (dir) => {
    mkdirSync(join(dir, "project"), { recursive: true });
    const init = spawnSync(
      relayNode(),
      [
        relayCli(),
        "init",
        "--project",
        join(dir, "project"),
        "--name",
        "bench",
        "--agents",
        AGENTS.map(lower).join(","),
        "--state",
        join(dir, "state"),
      ],
      { encoding: "utf8", env: cleanEnv(dir) },
    );
    if (init.status !== 0) {
      throw new Error(`Project Relay init exited ${init.status}: ${init.stderr.slice(0, 500)}`);
    }
    relayTokens.clear();
    for (const { agentId, identityFile } of JSON.parse(init.stdout).connections) {
      relayTokens.set(agentId, JSON.parse(readFileSync(identityFile, "utf8")).token);
    }
    if (relayTokens.size !== AGENTS.length) {
      throw new Error(`Project Relay issued ${relayTokens.size} credentials`);
    }
  },
  inboxSize: 20,
  command: (dir, port) => ({
    argv: [relayNode(), relayCli(), "serve", "--state", join(dir, "state"), "--port", String(port)],
    env: {},
  }),
  ready: "/health",
  identity: () => process.env.PROJECT_RELAY_REV ?? "unknown revision",
  setup: async () => {},
  register: async () => {},
  send: (from, to, subject, body) =>
    toolReq("relay_send", { to: lower(to), topic: subject, body }, relayAuth(from)),
  sendId: (value) => {
    const sent = relayData(value);
    if (sent.recipient === lower(RECIPIENT)) {
      relayToRecipient.push(sent.seq);
    }
    return messageId(sent);
  },
  fetch: () =>
    toolReq(
      "relay_inbox",
      { after: relayToRecipient.at(-21) ?? 0, limit: 20, includeAcked: true, waitMs: 0 },
      relayAuth(RECIPIENT),
    ),
  fetchIds: (value) => items(relayData(value)).map((m) => m.id),
  list: () => toolReq("relay_status", {}, relayAuth(RECIPIENT)),
  listNames: (value) => items(relayData(value)).map((a) => a.id),
  count: (dir) => countRows(join(dir, "state", "relay.sqlite"), "messages"),
};

const swarmailBin = () => bin("SWARMAIL_BIN", "swarmail");
const amBin = () => bin("AM_BIN", "am");
export const PRODUCTS: Record<string, Product> = {
  inbox,
  agentbus,
  relay,
  swarmail: {
    label: "Swarmail",
    command: (dir, port) => ({
      argv: [swarmailBin(), "serve"],
      env: {
        SWARMAIL_DB: join(dir, "mail.sqlite3"),
        SWARMAIL_PORT: String(port),
        SWARMAIL_RETIRE_DAYS: "0",
        SWARMAIL_SYNCHRONOUS: "normal",
      },
    }),
    ready: "/healthz",
    identity: () => version([swarmailBin(), "version"]),
    count: (dir) => countRows(join(dir, "mail.sqlite3"), "messages"),
    ...agentMail(() => toolReq("list_agents", { project_key: PROJECT }), agentNames),
  },
  rust: {
    label: "mcp_agent_mail_rust",
    command: (dir, port) => ({
      argv: [amBin(), "serve-http", "--port", String(port), "--no-tui", "--no-auth"],
      env: peerEnv(dir),
    }),
    ready: "/health/liveness",
    settled: "/health/readiness",
    identity: () => version([amBin(), "--version"]),
    count: (dir) => countRows(join(dir, "root", "db.sqlite3"), "messages"),
    ...agentMail(() => toolReq("list_agents", { project_key: PROJECT, limit: 250 }), agentNames),
  },
  python: {
    label: "mcp_agent_mail",
    command: (dir, port) => ({
      argv: [
        bin("MCP_AGENT_MAIL_PYTHON", "python3"),
        "-m",
        "mcp_agent_mail",
        "serve-http",
        "--port",
        String(port),
      ],
      env: peerEnv(dir, "sqlite+aiosqlite"),
    }),
    ready: "/health/liveness",
    settled: "/health/readiness",
    identity: () => process.env.MCP_AGENT_MAIL_REV ?? "unknown revision",
    count: (dir) => countRows(join(dir, "root", "db.sqlite3"), "messages"),
    ...agentMail(
      () => rpcReq("resources/read", { uri: `resource://agents/${encodeURIComponent(PROJECT)}` }),
      (value) => agentNames(JSON.parse(value.contents[0].text)),
      {},
      { agent_name: RECIPIENT },
      true,
    ),
  },
};

export const product = (name: string) => {
  if (!Object.hasOwn(PRODUCTS, name)) {
    throw new Error(`Unknown product ${name}`);
  }
  return PRODUCTS[name]!;
};
// A trial bind, because under WSL mirrored networking a Windows listener holds the port without showing in ss.
export const portFree = (port: number) => {
  try {
    Bun.listen({ hostname: "127.0.0.1", port, socket: { data() {} } }).stop(true);
    return true;
  } catch {
    return false;
  }
};

/** Starts a product on empty storage under dir and waits for its health check. prepare is false when the caller
 * already ran the product's untimed setup. */
export async function start(p: Product, dir: string, port: number, prepare = true) {
  if (!portFree(port)) {
    throw new Error(`Port ${port} is occupied`);
  }
  for (const sub of ["root", "config", "home"]) {
    mkdirSync(join(dir, sub), { recursive: true });
  }
  if (prepare) {
    p.prepare?.(dir);
  }
  const { argv, env } = p.command(dir, port);
  const base = `http://127.0.0.1:${port}`;
  const began = performance.now();
  const server = Bun.spawn(argv, {
    cwd: dir,
    env: { ...cleanEnv(dir), ...env },
    stdout: Bun.file(join(dir, "server.log")),
    stderr: Bun.file(join(dir, "server.err")),
  });
  try {
    while (
      !(await fetch(`${base}${p.ready}`)
        .then((r) => r.ok)
        .catch(() => false))
    ) {
      if (server.exitCode !== null || performance.now() - began > 30_000) {
        throw new Error(`${p.label} did not become ready`);
      }
      await Bun.sleep(5);
    }
  } catch (error) {
    await stop(server);
    throw error;
  }
  return { server, base, argv, readyMs: performance.now() - began };
}
/** Waits for the later readiness check of a server that has one. */
export async function settle(p: Product, base: string) {
  const deadline = performance.now() + 30_000;
  while (
    p.settled &&
    !(await fetch(`${base}${p.settled}`)
      .then((r) => r.ok)
      .catch(() => false))
  ) {
    if (performance.now() > deadline) {
      throw new Error(`${p.label} did not settle`);
    }
    await Bun.sleep(50);
  }
}
/** SIGTERM, then SIGKILL for the whole tree after ten seconds: uvicorn's graceful shutdown waits on open requests. */
export async function stop(server: Bun.Subprocess) {
  if (server.exitCode !== null) {
    return;
  }
  const pids = tree(server.pid);
  server.kill("SIGTERM");
  if (
    (await Promise.race([server.exited, Bun.sleep(10_000).then(() => "timeout")])) === "timeout"
  ) {
    for (const pid of pids.toReversed()) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
    await server.exited;
  }
}

/** Registers the corpus agents and loads the seed messages; returns the elapsed milliseconds. */
export async function seed(p: Product) {
  const began = performance.now();
  await p.setup();
  for (const name of AGENTS) {
    await p.register(name);
  }
  for (const m of seedMessages) {
    p.sendId(await call(p.send(m.from, m.to, m.subject, m.body)));
  }
  return performance.now() - began;
}

/** Signatures that must match the corpus before any timing is kept; returns what they found. */
export async function identity(p: Product) {
  const roster = p.listNames(await call(p.list())).map(lower);
  const corpus = new Set(AGENTS.map(lower));
  // Every corpus agent must be listed; only agent-inbox may add its reserved actors, which are recorded.
  const extras = roster.filter((name) => !corpus.has(name));
  if (
    new Set(roster).size !== roster.length ||
    roster.length - extras.length !== corpus.size ||
    (p.mcp && extras.length > 0)
  ) {
    throw new Error(`Roster mismatch: ${JSON.stringify(roster)}`);
  }
  const hits = p.search ? p.searchIds!(await call(p.search())).length : null;
  if (hits !== null && hits !== EXPECTED_HITS) {
    throw new Error(`Search returned ${hits}, expected ${EXPECTED_HITS}`);
  }
  const inbox = p.fetchIds(await call(p.fetch())).length;
  if (p.inboxSize !== null && inbox !== p.inboxSize) {
    throw new Error(`Inbox returned ${inbox}, expected ${p.inboxSize}`);
  }
  return { roster: roster.length, roster_extras: extras, hits, inbox };
}

/** The request for a measured operation; send always carries the same message. */
export const request = (p: Product, op: Op) =>
  op === "send"
    ? p.send(BENCH_SEND.from, BENCH_SEND.to, BENCH_SEND.subject, BENCH_SEND.body)
    : p[op]!();
