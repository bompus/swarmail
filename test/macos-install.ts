// CI's check of a real macOS install, which the test suite cannot make: scripts/enable.sh's launchd agent, the setup
// scripts, and the hooks they install, run against the installed server. It writes to the real home directory, so it
// runs only on a CI machine: CI=true bun test/macos-install.ts
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";

if (process.platform !== "darwin" || !process.env.CI) {
  throw new Error("Runs only on a macOS CI machine: it changes the real home directory.");
}
const root = join(import.meta.dir, "..");
const home = homedir();
const label = "io.github.bompus.swarmail";
const plist = join(home, "Library/LaunchAgents", `${label}.plist`);
const service = `gui/${userInfo().uid}/${label}`;
const swarmail = join(home, ".local/bin/swarmail");

function run(argv: string[], options: { cwd?: string; env?: Record<string, string> } = {}): string {
  const { exitCode, stdout, stderr } = Bun.spawnSync(argv, {
    cwd: options.cwd ?? root,
    env: { ...process.env, ...options.env },
  });
  if (exitCode !== 0) {
    throw new Error(`${argv.join(" ")} exited ${exitCode}:\n${stdout}${stderr}`);
  }
  return stdout.toString();
}
function check(what: string, ok: boolean, detail: unknown = ""): void {
  if (!ok) {
    throw new Error(`${what}: ${String(detail)}`);
  }
  console.log(`ok: ${what}`);
}
const healthy = () =>
  fetch("http://127.0.0.1:18765/healthz", { signal: AbortSignal.timeout(2000) })
    .then((response) => response.ok)
    .catch(() => false);
const serverPid = () => Number(/^\s*pid = (\d+)$/m.exec(run(["launchctl", "print", service]))?.[1]);

const other = Bun.listen({ hostname: "127.0.0.1", port: 18765, socket: { data() {} } });
const blocked = Bun.spawnSync(["scripts/enable.sh"], { cwd: root });
other.stop(true);
check(
  "enable.sh stops when another program has the port",
  blocked.exitCode === 1 && blocked.stderr.toString().includes("Port 18765 is already in use"),
  `${blocked.exitCode} ${blocked.stderr}`,
);

try {
  run(["scripts/enable.sh"]);
} catch (error) {
  for (const argv of [
    [swarmail, "version"],
    ["launchctl", "print", service],
    ["cat", join(home, "Library/Logs/swarmail.log")],
  ]) {
    const { exitCode, signalCode, stdout, stderr } = Bun.spawnSync(argv);
    console.error(`$ ${argv.join(" ")} (${signalCode ?? exitCode})\n${stdout}${stderr}`);
  }
  throw error;
}
check("enable.sh starts the server under launchd", (await healthy()) && serverPid() > 0);

// The command docs/settings.md gives, on a file that has no such setting yet.
run(["plutil", "-replace", "EnvironmentVariables.SWARMAIL_RETIRE_DAYS", "-string", "9", plist]);
const before = serverPid();
run(["scripts/enable.sh"]);
check("a second run replaces the server", (await healthy()) && serverPid() !== before);
const loaded = run(["launchctl", "print", service]);
check("it keeps an added setting", loaded.includes("SWARMAIL_RETIRE_DAYS => 9"), loaded);

run(["plutil", "-remove", "EnvironmentVariables", plist]);
run(["scripts/enable.sh"]);
check("a run on a file without settings works", await healthy());

process.kill(serverPid(), "SIGKILL");
let restarted = false;
for (let i = 0; i < 60 && !restarted; i++) {
  await Bun.sleep(500);
  restarted = await healthy();
}
check("launchd restarts a server that was killed", restarted);

mkdirSync(join(home, ".claude"), { recursive: true });
run([process.execPath, "scripts/configure-mcp.ts"]);
run([process.execPath, "scripts/configure-hooks.ts"]);
const mcp = JSON.parse(readFileSync(join(home, ".claude.json"), "utf8"));
check("configure-mcp.ts registers the server", mcp.mcpServers.swarmail.url.includes(":18765/"));
const { hooks } = JSON.parse(readFileSync(join(home, ".claude/settings.json"), "utf8"));
const hook = (event: string): string => hooks[event][0].hooks[0].command;

// A stand-in Claude Code: like the real one, `claude` is a link to a file with another name.
const work = realpathSync(mkdtempSync(join(tmpdir(), "swarmail-macos-")));
const claude = join(work, "claude");
symlinkSync(process.execPath, claude);
const repo = join(work, "repo");
run(["git", "init", "-q", repo]);
const host = (event: string, session: string) =>
  Bun.spawn([claude, join(root, "test/fixtures/wake-host.ts")], {
    cwd: repo,
    env: {
      ...process.env,
      HOST_HOOK: JSON.stringify(["sh", "-c", hook(event)]),
      HOST_INPUT: JSON.stringify({
        session_id: session,
        hook_event_name: event,
        cwd: repo,
        transcript_path: join(home, ".claude/projects/repo", `${session}.jsonl`),
      }),
    },
    stdout: "pipe",
    stderr: "pipe",
  });
const names: string[] = [];
for (const session of ["mac-a", "mac-b"]) {
  const started = host("SessionStart", session);
  check(`the SessionStart hook of ${session} exits 0`, (await started.exited) === 0);
  const state = JSON.parse(
    readFileSync(join(home, ".local/state/swarmail-register", `${session}.json`), "utf8"),
  );
  check(
    `it registers ${session} under its claude process`,
    state.host?.name === "claude",
    state.host?.name,
  );
  names.push(state.name);
}
const [sender, recipient] = names as [string, string];
check(
  "who lists both sessions",
  names.every((name) => run([swarmail, "who"], { cwd: repo }).includes(name)),
);

const idle = host("Stop", "mac-b");
await Bun.sleep(2000);
check("the Stop hook waits for mail", idle.exitCode === null);
run([swarmail, "send", recipient, "hello from a Mac", "body text", "--as", sender], { cwd: repo });
const exit = await Promise.race([idle.exited, Bun.sleep(15_000).then(() => "still waiting")]);
const hint = await (exit === 2 ? new Response(idle.stderr).text() : "");
check(
  "mail ends the wait with exit 2 and a hint",
  exit === 2 && hint.includes("Swarmail: run swarmail inbox"),
  `${exit} ${hint}`,
);
const inbox = run([swarmail, "inbox", "--as", recipient], { cwd: repo });
check("the recipient reads the message", inbox.includes("hello from a Mac"), inbox);
