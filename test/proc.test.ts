import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { darwinArguments, darwinComm, parseArguments } from "../src/proc-darwin.ts";
import { hostAlive, isPrintMode, processIdentity } from "../src/proc.ts";
import { shortPath, windowsComm } from "../src/proc-win32.ts";
import { processReader } from "../src/wake-hook.ts";

const windows = process.platform === "win32";

test.if(windows)("reads this process, its parent and its start from kernel32", () => {
  const self = processIdentity(process.pid);
  expect(self?.name).toBe("bun");
  expect(self?.start).toMatch(/^\d+$/);
  expect(hostAlive(self)).toBe(true);
  if (!self) {
    throw new Error("no identity for this process");
  }
  expect(hostAlive({ ...self, start: "1" })).toBe(false);
  expect(processIdentity(process.ppid)?.pid).toBe(process.ppid);
});

test.if(windows)("a gone process is not alive while its parent still holds it", async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  await once(child, "spawn");
  // Past the process-table cache, so the child is in the table read below and still in it after it exits.
  await Bun.sleep(600);
  const id = processIdentity(child.pid!);
  expect(hostAlive(id)).toBe(true);
  child.kill();
  await once(child, "exit");
  expect(hostAlive(id)).toBe(false);
});

test.if(windows)("shortens a path with a space to a name a hook shell takes as one word", () => {
  const dir = mkdtempSync(join(tmpdir(), "swarmail-short-"));
  try {
    const spaced = join(dir, "Jane Doe");
    mkdirSync(spaced);
    const short = shortPath(spaced);
    expect(short).not.toContain(" ");
    expect(existsSync(short)).toBe(true);
    expect(shortPath(join(dir, "missing"))).toBe(join(dir, "missing"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.if(process.platform === "darwin")(
  "reads a macOS process's name, arguments and start, and a gone process as not alive",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "swarmail-proc-"));
    try {
      // Claude Code's own shape: the command is a link to a file named after its version.
      const command = join(dir, "claude");
      symlinkSync(process.execPath, command);
      const code = "setInterval(() => {}, 1000)";
      const before = Math.floor(Date.now() / 1000);
      const child = spawn(command, ["-e", code, "", "--print"]);
      await once(child, "spawn");
      const id = processIdentity(child.pid!);
      const startSeconds = Number(id?.start?.split(".")[0]);
      expect(startSeconds).toBeGreaterThanOrEqual(before);
      expect(startSeconds).toBeLessThanOrEqual(Date.now() / 1000);
      expect(id?.name).toBe("claude");
      expect(darwinArguments(child.pid!)).toEqual([command, "-e", code, "", "--print"]);
      expect(isPrintMode(id)).toBe(true);
      expect(processReader()(child.pid!)?.ppid).toBe(process.pid);
      expect(hostAlive(id)).toBe(true);
      expect(hostAlive({ ...id!, start: "1.1" })).toBe(false);
      child.kill();
      await once(child, "exit");
      expect(hostAlive(id)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test("macOS arguments start after the executable path and its padding, and keep empty ones", () => {
  const data = (count: number, text: string) =>
    new Uint8Array([count, 0, 0, 0, ...Buffer.from(text)]);
  const text = "/opt/claude/2.1.9\0\0\0\0claude\0-p\0\0say ok\0HOME=/Users/jo\0";
  expect(parseArguments(data(4, text))).toEqual(["claude", "-p", "", "say ok"]);
  expect(parseArguments(data(0, "/bin/x\0\0"))).toEqual([]);
  expect(darwinComm("2.1.9", ["/Users/jo/.local/bin/claude", "-p"])).toBe("claude");
  expect(darwinComm("codex", null)).toBe("codex");
});

test("a host recorded without a start time never reads as alive", () => {
  const gone = () => null;
  expect(hostAlive({ name: "claude", pid: 4242, start: undefined }, gone)).toBe(false);
  expect(hostAlive({ name: "claude", pid: 4242, start: "7" }, gone)).toBe(false);
  expect(
    hostAlive({ name: "claude", pid: 4242, start: "7" }, () => ({
      comm: "claude",
      ppid: 1,
      start: "7",
    })),
  ).toBe(true);
});

test("the Cursor CLI's node.exe on Windows reads as cursor-agent, and other Node programs keep their name", () => {
  const cursor = String.raw`C:\Users\Jo\AppData\Local\cursor-agent\versions\2026.10.01-e373342\node.exe`;
  expect(windowsComm("node", () => cursor)).toBe("cursor-agent");
  expect(windowsComm("node", () => String.raw`C:\Program Files\nodejs\node.exe`)).toBe("node");
  expect(windowsComm("node", () => undefined)).toBe("node");
  expect(windowsComm("claude", () => cursor)).toBe("claude");
});

const claude = { name: "claude", pid: 20, start: "2" };
const argv =
  (...args: string[]) =>
  () => ["/home/u/.local/bin/claude", ...args];

test("a Claude host run with a print-mode flag is a one-shot run", () => {
  for (const flag of ["-p", "--print"]) {
    expect(isPrintMode(claude, argv("--model", "haiku", flag, "say ok"))).toBe(true);
  }
});

test("--no-session-persistence alone does not mark a run as print mode", () => {
  expect(isPrintMode(claude, argv("--model", "haiku", "--no-session-persistence"))).toBe(false);
});

test("an interactive host is not a print-mode run, whatever its values look like", () => {
  const interactive = argv(
    "--output-format",
    "stream-json",
    "--input-format",
    "stream-json",
    "--verbose",
    "--resume=-p",
    "--allowedTools",
    "mcp__t3-code__*",
  );
  expect(isPrintMode(claude, interactive)).toBe(false);
  // A flag must be a whole argument, not part of another one.
  expect(isPrintMode(claude, argv("--print-timing", "x-p", "-nprod", "-dp", "-xp"))).toBe(false);
  // Text after `--` or after a text option is data.
  expect(isPrintMode(claude, argv("--", "--print"))).toBe(false);
  expect(isPrintMode(claude, argv("--system-prompt", "--print"))).toBe(false);
  expect(isPrintMode(claude, argv("--append-system-prompt", "-p", "--verbose"))).toBe(false);
  // Short flags clustered with -p count: `claude -pc`, `-cp`, `-pd`.
  for (const cluster of ["-pc", "-cp", "-pd", "-cvp", "-pn", "-pnprobe", "-pr"]) {
    expect(isPrintMode(claude, argv(cluster, "say ok"))).toBe(true);
  }
  // A flag before either still counts.
  expect(isPrintMode(claude, argv("-p", "--system-prompt", "x"))).toBe(true);
  expect(isPrintMode(claude, argv("--system-prompt", "x", "--print"))).toBe(true);
});

test("an unreadable command line, or no host, is not reported as a print-mode run", () => {
  expect(isPrintMode(claude, () => null)).toBe(false);
  expect(isPrintMode(claude, () => [])).toBe(false);
  expect(isPrintMode(null, argv("-p"))).toBe(false);
});
