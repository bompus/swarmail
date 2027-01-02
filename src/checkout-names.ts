// Which repository each stored checkout belongs to, remembered so that looking for one that is not here starts no git.
import { statSync } from "node:fs";
import { join } from "node:path";
import { git, repositoryKey } from "./checkout.ts";
import { configFiles } from "./git-dir.ts";
import { homeDir } from "./paths.ts";

/** How long an answer counts while the configuration it came from stays the same. */
const KNOWN_MS = 10 * 60_000;
/** The same for a folder whose configuration is unknown, and for a checkout for which git took too long. */
const RECENT_MS = 60_000;

const known = new Map<string, { name: string | null; config: string; until: number }>();

/** Changes when one of the files is written, as `git remote` and `git config` do. */
const stamp = (files: string[]): string =>
  files
    .map((file) => {
      try {
        const { ino, mtimeMs, size } = statSync(file);
        return `${ino}:${mtimeMs}:${size}`;
      } catch {
        return "";
      }
    })
    .join(" ");

/** The user's own git configuration, which can rewrite the address of every origin. */
const userConfig = (): string[] => [
  process.env.GIT_CONFIG_GLOBAL || join(homeDir(), ".gitconfig"),
  join(process.env.XDG_CONFIG_HOME || join(homeDir(), ".config"), "git", "config"),
];

/**
 * Whether a checkout holds the repository `name`, for a lookup that stores nothing. A no can be up to 10 minutes old,
 * which hides a checkout for that long at most; a yes always comes from git now, because mail is filed by it.
 */
export function finder(name: string): (checkout: string) => boolean {
  const user = stamp(userConfig());
  return (checkout) => {
    const files = configFiles(checkout);
    const config = `${user} ${stamp(files)}`;
    const last = known.get(checkout);
    if (last?.config === config && performance.now() < last.until && last.name !== name) {
      return false;
    }
    let failure: string | undefined;
    const found = repositoryKey(checkout, (args) => {
      try {
        return git(args);
      } catch (error) {
        const { code, status } = error as { code?: string; status?: number | null };
        failure = typeof status === "number" ? undefined : (code ?? "stopped");
        throw error;
      }
    });
    if (failure === undefined || failure === "ETIMEDOUT") {
      const lasts = failure || files.length === 0 ? RECENT_MS : KNOWN_MS;
      known.set(checkout, { name: found, config, until: performance.now() + lasts });
    } else {
      // Git could not be started or was stopped, which says nothing about the checkout.
      known.delete(checkout);
    }
    return found === name;
  };
}
