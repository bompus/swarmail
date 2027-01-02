// Where git keeps the state of a checkout, read without starting git.
import { closeSync, constants, fstatSync, openSync, readSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/** Far above what git writes into `.git` and `HEAD`, which hold one path or one ref. */
const MAX_POINTER = 64 * 1024;

/** The one line of a small ordinary file. Throws for anything else, without waiting for a pipe that nobody writes to. */
export function pointer(path: string): string {
  // Windows has no such flag, and no pipes among its files.
  const fd = openSync(path, process.platform === "win32" ? "r" : constants.O_NONBLOCK);
  try {
    // Counts what is read, because some files report a size of 0 and still have much to read.
    const text = Buffer.allocUnsafe(MAX_POINTER + 1);
    const length = fstatSync(fd).isFile() ? readSync(fd, text) : 0;
    if (length === 0 || length > MAX_POINTER) {
      throw new Error(`${path} is not a small file`);
    }
    return text.toString("utf8", 0, length).trim();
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
