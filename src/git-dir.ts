// Where git keeps the state of a checkout, read without starting git.
import { closeSync, constants, fstatSync, openSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/** Far above what git writes into `.git`, `HEAD` and `commondir`, which hold one path or one ref. */
const MAX_POINTER = 64 * 1024;

/** The one line of a small ordinary file. Throws for anything else, without waiting for a pipe that nobody writes to. */
export function pointer(path: string): string {
  // Windows has no such flag, and no pipes among its files.
  const fd = openSync(path, process.platform === "win32" ? "r" : constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_POINTER) {
      throw new Error(`${path} is not a small file`);
    }
    return readFileSync(fd, "utf8").trim();
  } finally {
    closeSync(fd);
  }
}

/** The git directory of a checkout: `.git` itself, or the one it names in a linked worktree. Throws without one. */
export function gitDir(checkout: string): string {
  const dotgit = join(checkout, ".git");
  if (statSync(dotgit).isDirectory()) {
    return dotgit;
  }
  const line = pointer(dotgit);
  if (!line.startsWith("gitdir: ")) {
    throw new Error(`${dotgit} names no git directory`);
  }
  return resolve(checkout, line.slice(8));
}

/** The files in which a checkout's own configuration can stand; empty for a folder that is no checkout. */
export function configFiles(checkout: string): string[] {
  try {
    const dir = gitDir(checkout);
    let common = dir;
    try {
      // A linked worktree shares the configuration of the repository it belongs to.
      common = resolve(dir, pointer(join(dir, "commondir")));
    } catch {
      // Every other checkout has its own.
    }
    return [join(common, "config"), join(dir, "config.worktree")];
  } catch {
    return [];
  }
}
