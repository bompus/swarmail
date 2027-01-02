import { expect, test } from "bun:test";
import { openDatabase } from "../src/db.ts";
import {
  MAX_HOLDERS,
  MAX_PATHS,
  MAX_REASON,
  MAX_RECIPIENTS,
  MAX_SEARCH_WORDS,
} from "../src/limits.ts";
import { ToolError, type Args } from "../src/store.ts";
import { createTools } from "../src/tools.ts";

const project_key = "/work/limits";

function fixture(agents = ["BlueLake", "GreenCastle"]) {
  const tools = createTools(openDatabase(":memory:"), { databasePath: ":memory:" }) as Record<
    string,
    (a: Args) => any
  >;
  for (const name of agents) {
    tools.register_agent!({ project_key, name, program: "codex", model: "test" });
  }
  return tools;
}

const refusal = (run: () => unknown): ToolError => {
  try {
    run();
  } catch (error) {
    if (error instanceof ToolError) {
      return error;
    }
    throw error;
  }
  throw new Error("the request was not refused");
};

const many = (count: number, name: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => name(i));

test("a reservation request takes up to its limit of paths, each counted once", () => {
  const reserve = (paths: string[]) =>
    fixture().file_reservation_paths!({ project_key, agent_name: "BlueLake", paths });
  const full = many(MAX_PATHS, (i) => `src/${i}.ts`);
  expect(reserve([...full, ...full]).granted).toHaveLength(MAX_PATHS);
  const refused = refusal(() => reserve([...full, "src/more.ts"]));
  expect(refused.type).toBe("INVALID_ARGUMENT");
  expect(refused.data).toEqual({ field: "paths", limit: MAX_PATHS });
  expect(refused.message).toContain(`this request has ${MAX_PATHS + 1}`);
});

test("the answer to a request stays small when it conflicts with very many patterns", () => {
  const tools = fixture();
  const hold = (agent_name: string, paths: string[]) =>
    tools.file_reservation_paths!({ project_key, agent_name, paths });
  hold(
    "BlueLake",
    many(MAX_PATHS, (i) => `${"*a".repeat(480)}*b${i}*`),
  );
  const { granted, conflicts } = hold(
    "GreenCastle",
    many(MAX_PATHS, (i) => `${"*a".repeat(480)}*c${i}*`),
  );
  expect(granted.length + conflicts.length).toBe(MAX_PATHS);
  expect(conflicts.length).toBeGreaterThan(0);
  for (const { holders } of conflicts) {
    expect(holders.length).toBeLessThanOrEqual(MAX_HOLDERS);
  }
  const plain = hold("GreenCastle", ["src/plain.ts", `${"a".repeat(480)}b0`]);
  expect(plain.granted).toHaveLength(1);
  expect(plain.conflicts).toHaveLength(1);
});

test("a message takes up to its limit of recipients over to, cc and bcc, and a refused one stores nothing", () => {
  const letter = (i: number) => String.fromCharCode(97 + i);
  const names = many(
    MAX_RECIPIENTS + 1,
    (i) => `BlueL${letter(Math.floor(i / 26))}${letter(i % 26)}`,
  );
  const tools = fixture(names);
  const send = (to: string[], cc: string[]) =>
    tools.send_message!({ project_key, sender_name: names[0], to, cc, subject: "s", body_md: "b" });
  const refused = refusal(() => send(names.slice(0, 60), names.slice(60)));
  expect(refused.data).toEqual({ field: "to", limit: MAX_RECIPIENTS });
  expect(tools.search_messages!({ project_key, query: "b" }).result).toHaveLength(0);
  const sent = send(names.slice(0, 60), names.slice(60, MAX_RECIPIENTS));
  expect(sent.to).toHaveLength(60);
});

test("a recipient named twice in one list is stored once, and counts once over all lists", () => {
  const names = many(
    40,
    (i) => `Green${String.fromCharCode(65 + (i % 26))}${i < 26 ? "ab" : "cd"}`,
  );
  const tools = fixture(names);
  const send = (lists: Args) =>
    tools.send_message!({
      project_key,
      sender_name: names[0],
      subject: "s",
      body_md: "b",
      ...lists,
    });
  const first = names[0]!;
  expect(send({ to: many(500, (i) => (i % 2 ? first : first.toLowerCase())) }).to).toEqual([first]);
  const sent = send({ to: names, cc: names, bcc: names });
  expect([sent.to, sent.cc, sent.bcc]).toEqual([names, names, names]);
});

test("a search takes up to its limit of words", () => {
  const tools = fixture();
  const search = (count: number) =>
    tools.search_messages!({ project_key, query: many(count, () => "word").join(" ") });
  expect(search(MAX_SEARCH_WORDS).result).toEqual([]);
  expect(refusal(() => search(MAX_SEARCH_WORDS + 1)).data).toEqual({
    field: "query",
    limit: MAX_SEARCH_WORDS,
  });
});

test("a reservation takes a reason up to its limit, and a refused one stores nothing", () => {
  const tools = fixture();
  const reserve = (reason: string, paths = ["src/a.ts", "src/b.ts"]) =>
    tools.file_reservation_paths!({ project_key, agent_name: "BlueLake", paths, reason });
  const start = (agent_name: string, file_reservation_reason: string) =>
    tools.macro_start_session!({
      human_key: project_key,
      program: "codex",
      model: "test",
      agent_name,
      file_reservation_paths: ["src/c.ts"],
      file_reservation_reason,
    });
  const held = () => tools.list_file_reservations!({ project_key });
  const full = "r".repeat(MAX_REASON);

  const refused = refusal(() => reserve(`${full}r`));
  expect(refused.type).toBe("INVALID_ARGUMENT");
  expect(refused.data).toEqual({ field: "reason", limit: MAX_REASON });
  expect(refusal(() => start("RedStone", `${full}r`)).data).toEqual({
    field: "file_reservation_reason",
    limit: MAX_REASON,
  });
  expect(held()).toHaveLength(0);
  expect(refusal(() => tools.whois!({ project_key, agent_name: "RedStone" })).type).toBe(
    "NOT_FOUND",
  );

  expect(reserve(full).granted.map((g: Args) => g.reason)).toEqual([full, full]);
  expect(start("RedStone", full).file_reservations.granted[0].reason).toBe(full);
});

test("a longer reason that an earlier version stored stays until the reservation gets a new one", () => {
  const db = openDatabase(":memory:");
  const tools = createTools(db, { databasePath: ":memory:" }) as Record<string, (a: Args) => any>;
  tools.register_agent!({ project_key, name: "BlueLake", program: "codex", model: "test" });
  const reserve = (reason?: string) =>
    tools.file_reservation_paths!({
      project_key,
      agent_name: "BlueLake",
      paths: ["src/a.ts"],
      ...(reason === undefined ? {} : { reason }),
    }).granted[0].reason;
  reserve("short");
  const stored = "r".repeat(MAX_REASON + 1);
  db.run("UPDATE file_reservations SET reason = ?", [stored]);
  expect(tools.list_file_reservations!({ project_key })[0].reason).toBe(stored);
  expect(reserve()).toBe(stored);
  expect(reserve("new")).toBe("new");
});
