// One hyperfine run: start a product on empty storage, wait for its health check, then kill its process tree and
// wait until the port is free again. Killing skips each server's graceful shutdown, so the timing covers start to
// healthy plus this wrapper. "none" loads the same modules and exits, which measures the wrapper alone.
// --prepare is hyperfine's untimed step: it empties the storage and runs the product's own setup, if it has one.
// Usage: bun startup.ts [--prepare] <product|none> <storage-dir>
import { rmSync } from "node:fs";
import { PORT, portFree, product, start, tree } from "./products.ts";

const args = process.argv.slice(2);
const prepare = args[0] === "--prepare";
const [name, dir] = prepare ? args.slice(1) : args;
if (!name || !dir) {
  throw new Error("requires product and storage-dir");
}
if (prepare) {
  rmSync(dir, { recursive: true, force: true });
  if (name !== "none") {
    product(name).prepare?.(dir);
  }
} else if (name !== "none") {
  const { server } = await start(product(name), dir, PORT, false);
  for (const pid of tree(server.pid).toReversed()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  await server.exited;
  while (!portFree(PORT)) {
    await Bun.sleep(1);
  }
}
