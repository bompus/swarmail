// `swarmail overdue [--dry-run]`, meant to run on a timer (every 10 minutes works): finds ack_required mail that a live
// recipient has not acknowledged after the deadline. The recipient gets one automatic reminder in the thread, sent as
// the original sender so a reply goes back to them; if the deadline passes again, the operator is told through the
// command SWARMAIL_NOTIFY names when it is set, and the line is always printed. State lives in
// $XDG_STATE_HOME/swarmail-overdue/state.json. docs/overdue.md has the setup.
import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { CANARY_PROGRAM } from "./canary.ts";
import { renameOver } from "./files.ts";
import { call as mcpCall } from "./mail.ts";
import { databasePath, isLoopbackUrl, stateHome, swarmailUrl } from "./paths.ts";
import { reminderKey } from "./wake-notices.ts";

type Call = (name: string, args: Record<string, unknown>) => Promise<any>;
export interface Note {
  key: string;
  title: string;
  body: string;
  severity: "info" | "warn" | "critical";
  detail?: string;
}
type Notify = (note: Note) => void;

export interface Overdue {
  id: number;
  subject: string;
  project: string;
  sender: string;
  recipient: string;
  created_ts: number;
  /** 1 when the sender is retired or its T3 thread is closed, so it could not receive the reply to a reminder. */
  sender_retired: number;
}

/** ack_required mail unacknowledged by a live recipient, sent between `windowH` hours and `minutes` ago. */
export function overdueRows(
  dbPath: string,
  minutes: number,
  windowH: number,
  now = Date.now(),
): Overdue[] {
  const db = new Database(dbPath, { readonly: true });
  try {
    const version = db
      .query<{ user_version: number }, []>("PRAGMA user_version")
      .get()!.user_version;
    // A withdrawn delivery no longer asks its recipient for anything; databases before schema 6 cannot withdraw.
    const live = version >= 6 ? "AND r.withdrawn_ts IS NULL" : "";
    // A T3 thread known to be settled, archived or deleted takes no mail. Databases before schema 4 do not record it.
    const closed = (agent: string) =>
      version >= 4
        ? `EXISTS (SELECT 1 FROM session_lifecycle l WHERE l.profile = ${agent}.lifecycle_profile
             AND l.thread_id = ${agent}.lifecycle_thread AND l.state <> 'active')`
        : "0";
    return db
      .query<Overdue, [number, number]>(
        `SELECT m.id, m.subject, p.human_key AS project, s.name AS sender, a.name AS recipient, m.created_ts,
                (s.retired_at IS NOT NULL OR ${closed("s")}) AS sender_retired
           FROM message_recipients r JOIN messages m ON m.id = r.message_id JOIN agents a ON a.id = r.agent_id
           JOIN agents s ON s.id = m.sender_id JOIN projects p ON p.id = m.project_id
          WHERE m.ack_required = 1 AND r.ack_ts IS NULL AND a.retired_at IS NULL AND NOT ${closed("a")} ${live}
            AND a.program <> '${CANARY_PROGRAM}' -- a missed canary fails its own run
            AND m.created_ts < ?1 AND m.created_ts > ?2
          ORDER BY m.id`,
      )
      .all((now - minutes * 60_000) * 1000, (now - windowH * 3_600_000) * 1000);
  } finally {
    db.close();
  }
}

export interface OverdueState {
  /** `<message id>:<recipient>` → when the reminder went out (ms). */
  nudged: Record<string, number>;
  escalated: string[];
}

/** `path` as one word of a command the operator can paste into a shell. */
const shellWord = (path: string): string =>
  /^[\w@%+=:,./-]+$/.test(path)
    ? path
    : process.platform === "win32"
      ? `"${path}"`
      : `'${path.replaceAll("'", `'\\''`)}'`;

/** One pass of the deadline check; returns what it did (or, with dryRun, would do). */
export async function checkOverdue({
  rows,
  call,
  notify,
  state,
  minutes,
  now = Date.now(),
  dryRun = false,
}: {
  rows: Overdue[];
  call: Call;
  notify: Notify;
  state: OverdueState;
  minutes: number;
  now?: number;
  dryRun?: boolean;
}): Promise<{ actions: string[]; state: OverdueState; failures: string[] }> {
  const actions: string[] = [];
  const failures: string[] = [];
  const live = new Set(rows.map((r) => `${r.id}:${r.recipient}`));
  // Acknowledged, retired or aged-out entries leave the state.
  const next: OverdueState = {
    nudged: Object.fromEntries(Object.entries(state.nudged).filter(([k]) => live.has(k))),
    escalated: state.escalated.filter((k) => live.has(k)),
  };
  const escalate = (r: Overdue, key: string, why: string) => {
    if (next.escalated.includes(key)) {
      return;
    }
    actions.push(`notify the operator: ${r.recipient} has not acknowledged #${r.id} ${why}`);
    if (!dryRun) {
      // A failed report stays out of `escalated`, so the next pass sends it again; the rest of this pass still counts.
      try {
        notify({
          key: `swarmail-overdue:${key}`,
          title: `Unacknowledged: ${r.recipient} on "${r.subject}"`,
          body: `${r.sender}'s message #${r.id} in ${basename(r.project)} is unacknowledged ${why}.`,
          severity: "warn",
          detail: `swarmail who ${shellWord(r.project)}`,
        });
        next.escalated.push(key);
      } catch (e) {
        failures.push(`${key}: ${(e as Error).message}`);
      }
    }
  };
  for (const r of rows) {
    const key = `${r.id}:${r.recipient}`;
    const age = Math.round((now - r.created_ts / 1000) / 60_000);
    const sent = next.nudged[key];
    if (sent === undefined && r.sender_retired) {
      if (!next.escalated.includes(key)) {
        escalate(
          r,
          key,
          `after ${age} min, and its sender is retired or closed, so no reminder was sent`,
        );
      }
    } else if (sent === undefined) {
      actions.push(
        `remind ${r.recipient} about #${r.id} from ${r.sender} (${age} min old) in ${r.project}`,
      );
      if (dryRun) {
        continue;
      }
      try {
        await call("reply_message", {
          project_key: r.project,
          message_id: r.id,
          idempotency_key: reminderKey(r.id, r.recipient),
          sender_name: r.sender,
          // reply_message defaults to the original sender and copies ack_required; neither fits a reminder.
          to: [r.recipient],
          ack_required: false,
          importance: "normal",
          // Mail to a T3 thread is quiet by default, and a quiet reminder would reach no idle recipient.
          notification_policy: "wake",
          subject_prefix: "Reminder (automatic):",
          body_md:
            `Automatic reminder from the Swarmail deadline check, sent in ${r.sender}'s name: this thread's ` +
            `message #${r.id} asked for an acknowledgement and has none from you. Read it with ` +
            "fetch_inbox and call acknowledge_message.",
        });
        next.nudged[key] = now;
      } catch (e) {
        escalate(
          r,
          key,
          `after ${age} min, and no reminder could be sent (${(e as Error).message})`,
        );
      }
    } else if (!next.escalated.includes(key) && now - sent >= minutes * 60_000) {
      escalate(
        r,
        key,
        `${age} min after sending, ${Math.round((now - sent) / 60_000)} min after a reminder`,
      );
    }
  }
  return { actions, state: next, failures };
}

/**
 * Runs the command SWARMAIL_NOTIFY names for each escalation, with `--key`, `--title`, `--body`, `--severity`,
 * `--source swarmail` and, when there is one, `--detail`. Unset, nothing runs: the escalation is printed and recorded.
 * A command still running after `timeoutMs` is killed and its report failed, so it cannot hold up every later pass.
 */
export function notifyCommand(env: NodeJS.ProcessEnv, timeoutMs = 30_000): Notify {
  const bin = env.SWARMAIL_NOTIFY;
  if (!bin) {
    return () => {};
  }
  return (note) => {
    const args = ["--key", note.key, "--title", note.title, "--body", note.body];
    args.push("--severity", note.severity, "--source", "swarmail");
    if (note.detail) {
      args.push("--detail", note.detail);
    }
    const res = spawnSync(bin, args, {
      encoding: "utf8",
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });
    const failure: NodeJS.ErrnoException | undefined = res.error;
    if (failure?.code === "ETIMEDOUT") {
      throw new Error(`SWARMAIL_NOTIFY command did not exit within ${timeoutMs / 1000} s`);
    }
    if (res.status !== 0) {
      // Bun leaves stderr undefined when the command could not start.
      const why = (res.stderr as string | undefined)?.trim() || failure?.message || "no output";
      throw new Error(`SWARMAIL_NOTIFY command exited ${res.status}: ${why}`);
    }
  };
}

/**
 * Has the server read T3's thread states again, which it otherwise does only when a tool call or a wait needs them, so
 * a thread closed since then is seen as closed. Best effort: with the server down, the states it last recorded are used.
 */
async function refreshThreadStates(env: NodeJS.ProcessEnv): Promise<void> {
  try {
    const res = await fetch(new URL("/lifecycle/reconcile", swarmailUrl(env)), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    await res.body?.cancel();
  } catch {
    // The reminder calls below report a server that does not answer.
  }
}

export async function overdue(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  // A mistyped --dry-run must not turn into a live pass.
  const unknown = args.filter((a) => a !== "--dry-run");
  if (unknown.length > 0) {
    console.error(
      `swarmail overdue: unknown argument ${unknown.join(" ")}; usage: swarmail overdue [--dry-run]`,
    );
    return 2;
  }
  // It reads this machine's records and answers through the server, so the two must be the same machine.
  if (!isLoopbackUrl(swarmailUrl(env))) {
    console.error(
      "swarmail overdue: SWARMAIL_URL names a remote server; run it on the machine that runs the server",
    );
    return 2;
  }
  const dbPath = databasePath(env);
  const statePath = join(stateHome(env), "swarmail-overdue", "state.json");
  const minutes = Number(env.SWARMAIL_OVERDUE_MINUTES?.trim() || 30);
  const windowH = Number(env.SWARMAIL_OVERDUE_WINDOW_HOURS?.trim() || 24);
  // Either mistake would match no mail, which reads as "nothing is overdue" and empties the saved state.
  if (!Number.isFinite(minutes) || minutes < 0) {
    console.error(
      `swarmail overdue: SWARMAIL_OVERDUE_MINUTES must be a number of minutes, such as 30; got "${env.SWARMAIL_OVERDUE_MINUTES}"`,
    );
    return 2;
  }
  if (!Number.isFinite(windowH) || windowH * 60 <= minutes) {
    console.error(
      `swarmail overdue: SWARMAIL_OVERDUE_WINDOW_HOURS must be a number of hours longer than the ${minutes}-minute deadline, such as 24; got "${env.SWARMAIL_OVERDUE_WINDOW_HOURS || windowH}"`,
    );
    return 2;
  }
  const dryRun = args.includes("--dry-run");
  let state: OverdueState = { nudged: {}, escalated: [] };
  try {
    state = { ...state, ...JSON.parse(readFileSync(statePath, "utf8")) };
  } catch {
    // First run.
  }
  await refreshThreadStates(env);
  const result = await checkOverdue({
    rows: overdueRows(dbPath, minutes, windowH),
    call: (name, a) => mcpCall(env, name, a),
    notify: notifyCommand(env),
    state,
    minutes,
    dryRun,
  });
  for (const line of result.actions) {
    console.log(dryRun ? `would ${line}` : line);
  }
  if (!dryRun) {
    mkdirSync(dirname(statePath), { recursive: true });
    // Renamed into place, so an interrupted pass leaves the earlier state rather than a cut-off file.
    const next = `${statePath}.${process.pid}.tmp`;
    writeFileSync(next, JSON.stringify(result.state) + "\n");
    renameOver(next, statePath);
  }
  for (const failure of result.failures) {
    console.error(`swarmail overdue: operator report failed for ${failure}`);
  }
  return result.failures.length > 0 ? 1 : 0;
}
