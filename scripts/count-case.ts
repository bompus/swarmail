// Repeats one case many times, for scripts/count.ts, which counts the instructions of this process. It uses the built
// modules of any version: `<folder> <case> <turns>`. With 0 turns, it only prepares the case.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Turn = () => Promise<string>;
type Call = (method: string, params?: object) => Promise<string>;
type Tool = (name: string, args: object) => Promise<string>;

const [dist = "", name = "", turns = "0"] = process.argv.slice(2);
const work = mkdtempSync(join(tmpdir(), "swarmail-count-"));
const PROJECT = join(work, "project");
const AGENTS = ["GreenLake", "BlueRiver", "RedStone", "PinkCreek", "GrayField", "GoldHill"];
const WORDS =
  "the build of this branch fails in one test and I look at it before the next release".split(" ");

/** Starts the server on an empty database, without a request over the network. */
async function start(): Promise<Call> {
  const { createServer } = await import(join(dist, "server.js"));
  const { server } = createServer(join(work, "mail.sqlite3"), 0);
  return async (method, params) => {
    const response: Response = await server.fetch(
      new Request("http://127.0.0.1/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
    const text = await response.text();
    if (!response.ok || text.includes('"isError":true') || text.includes('"error":{')) {
      throw new Error(`${method}: ${text}`);
    }
    return text;
  };
}

let sent = 0;
const send = (tool: Tool) => {
  sent += 1;
  const body = Array.from({ length: 60 }, (_, index) => WORDS[(index * sent) % WORDS.length]);
  return tool("send_message", {
    project_key: PROJECT,
    sender_name: AGENTS[sent % 5],
    to: ["GoldHill"],
    subject: `Message ${sent}`,
    body_md: `${body.join(" ")}${sent % 25 === 0 ? " heron" : ""}`,
  });
};

/** A server with six agents, 500 messages and 60 reservations. */
async function filled(): Promise<Tool> {
  const call = await start();
  const tool: Tool = (tool, args) => call("tools/call", { name: tool, arguments: args });
  await tool("ensure_project", { human_key: PROJECT });
  for (const agent of AGENTS) {
    await tool("register_agent", { project_key: PROJECT, program: "p", model: "m", name: agent });
    await tool("file_reservation_paths", {
      project_key: PROJECT,
      agent_name: agent,
      paths: Array.from({ length: 10 }, (_, index) => `src/${agent}/${index}/*.ts`),
    });
  }
  for (let index = 0; index < 500; index++) {
    await send(tool);
  }
  return tool;
}

/** A case that only loads a module, which every new process does. */
const loads = (file: string) => async (): Promise<Turn> => async () =>
  Object.keys(await import(join(dist, file))).join();
const calls = (toolName: string, args: object) => async (): Promise<Turn> => {
  const tool = await filled();
  return () => tool(toolName, { project_key: PROJECT, ...args });
};

/** Each case prepares its server and returns one turn. */
const CASES: Readonly<Record<string, () => Promise<Turn>>> = {
  "start the server": async () => async () => (await start())("tools/list"),
  "load the wake hook": loads("wake-hook.js"),
  "load the commit guard": loads("guard.js"),
  "load the mail command": loads("mail.js"),
  "list tools": async () => {
    const call = await start();
    return () => call("tools/list");
  },
  "send a message": async () => {
    const tool = await filled();
    return () => send(tool);
  },
  "read an inbox": calls("fetch_inbox", { agent_name: "GoldHill", limit: 20, mark_read: false }),
  "search messages": calls("search_messages", { query: "heron", limit: 50 }),
  "list agents": calls("list_agents", {}),
  "reserve paths": calls("file_reservation_paths", {
    agent_name: "RedStone",
    paths: ["src/GreenLake/3/a.ts", "docs/a.md"],
  }),
  "start a session": calls("macro_start_session", {
    project_key: undefined,
    human_key: PROJECT,
    program: "p",
    model: "m",
    agent_name: "PinkCreek",
  }),
};

try {
  mkdirSync(PROJECT);
  const turn = await CASES[name]?.();
  if (turn === undefined) {
    throw new Error(`There is no case "${name}".`);
  }
  for (let count = 0; count < Number(turns); count++) {
    if ((await turn()) === "") {
      throw new Error("The case did nothing.");
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit();
