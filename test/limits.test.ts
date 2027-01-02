import { expect, test } from "bun:test";
import { openDatabase } from "../src/db.ts";
import { MAX_HOLDERS, MAX_PATHS, MAX_RECIPIENTS, MAX_SEARCH_WORDS } from "../src/limits.ts";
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
