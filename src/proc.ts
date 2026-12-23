// Process identity from /proc, kernel32 on Windows (proc-win32.ts) or libSystem on macOS (proc-darwin.ts): a PID plus
// its start time, so a reused PID never matches an old process.
import { readFileSync } from "node:fs";
import { darwinArguments, readDarwinProcess } from "./proc-darwin.ts";
import { readWindowsProcess } from "./proc-win32.ts";

/** The agent host process: its command name, PID and start time. */
export interface HostProcess {
  name: string;
  pid: number;
  start: string | undefined;
}

interface ProcStat {
  comm: string;
  ppid: number;
  start: string | undefined;
}

const HOST_COMM = /^(claude|codex|opencode|devin|cursor-agent|grok|agy|antigravity)/i;

/** `/proc/<pid>/stat`: the command name, parent and start time (clock ticks since boot). */
function readProcStat(pid: number): ProcStat | null {
  if (process.platform === "win32") {
    return readWindowsProcess(pid);
  }
  if (process.platform === "darwin") {
    return readDarwinProcess(pid);
  }
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, "utf8");
    const close = raw.lastIndexOf(")");
    const fields = raw.slice(close + 2).split(" ");
    return {
      comm: raw.slice(raw.indexOf("(") + 1, close),
      ppid: Number(fields[1]),
      start: fields[19],
    };
  } catch {
    return null;
  }
}

/**
 * The agent host process above this hook, found by walking parents to a known host binary.
 * Its PID and start time let a process started by the same session (a room boot, say) find
 * this session's state by its own ancestry, on hosts that put no session id in the shell
 * (OpenCode, Devin). The start time keeps a reused PID from matching an old session.
 */
export function hostProcess(pid = process.ppid, read = readProcStat): HostProcess | null {
  for (let hop = 0; pid > 1 && hop < 16; hop++) {
    const stat = read(pid);
    if (!stat) {
      return null;
    }
    if (HOST_COMM.test(stat.comm)) {
      return { name: stat.comm, pid, start: stat.start };
    }
    pid = stat.ppid;
  }
  return null;
}

/** `/proc/<pid>/cmdline`: the process's arguments. Null on Windows, or when the process is gone. */
function readProcArguments(pid: number): string[] | null {
  if (process.platform === "win32") {
    return null;
  }
  if (process.platform === "darwin") {
    return darwinArguments(pid);
  }
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").slice(0, -1);
  } catch {
    return null;
  }
}

// Claude Code accepts these only in print mode (`claude -p`), a one-shot run; its interactive sessions never pass them.
const PRINT_MODE_FLAGS = new Set(["-p", "--print"]);
// A cluster of short flags that includes -p, as in `-pc`, `-cp` or `-pn probe`. Only the boolean short flags (-c, -v,
// -h) may sit before the p; -d (its value is optional) comes only after it, and -n or -r (which take a value) end the
// cluster. So `-nprod` (--name prod) and `-dp` are not read as print.
const CLUSTER = /^-[cvh]*p[cvhdp]*(?:[nr].*)?$/;
// Options whose value is free text, which could spell a flag; the argument after one is data.
const TEXT_OPTIONS = new Set(["--system-prompt", "--append-system-prompt"]);

/**
 * Whether the agent host runs once for a single prompt, judged by its arguments; false when they cannot be read.
 * Arguments after `--` and the text after a text option are data, not flags.
 */
export function isPrintMode(
  host: HostProcess | null,
  read: (pid: number) => string[] | null = readProcArguments,
): boolean {
  const args = host === null ? null : read(host.pid);
  if (!args) {
    return false;
  }
  for (let index = 0; index < args.length && args[index] !== "--"; index++) {
    if (PRINT_MODE_FLAGS.has(args[index]!) || CLUSTER.test(args[index]!)) {
      return true;
    }
    if (TEXT_OPTIONS.has(args[index]!)) {
      index++;
    }
  }
  return false;
}

/** Identity of one exact process, including Bun/Swarmail children rather than only agent hosts. */
export function processIdentity(pid: number): HostProcess | null {
  const stat = readProcStat(pid);
  return stat ? { name: stat.comm, pid, start: stat.start } : null;
}

/** Whether a recorded host process is still the same running process. */
export function hostAlive(host: HostProcess | null | undefined, read = readProcStat): boolean {
  // A start time that could not be read cannot tell this process from a later one with its PID.
  if (!host?.pid || host.start === undefined) {
    return false;
  }
  return read(host.pid)?.start === host.start;
}

export const sameHost = (a?: HostProcess | null, b?: HostProcess | null) =>
  (a?.pid ?? null) === (b?.pid ?? null) && (a?.start ?? null) === (b?.start ?? null);
