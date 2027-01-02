// How much one request may name. Each limit is far above what sessions send, and keeps one call from holding up the rest.
import { unreservable } from "./glob.ts";
import { onePath } from "./path-spelling.ts";
import { list, ToolError } from "./store.ts";

/** Most paths one reservation request takes. */
export const MAX_PATHS = 500;
/** Most holders a conflict names, so the answer stays small when many reservations match. */
export const MAX_HOLDERS = 10;
/** Most recipients one message takes, `to`, `cc` and `bcc` together. */
export const MAX_RECIPIENTS = 100;
/** Most words one search takes. */
export const MAX_SEARCH_WORDS = 200;

/** Most characters the reason of a reservation takes, counted like those of a path. */
export const MAX_REASON = 4000;

/** Refuses more than `max` of what `field` names, and says how many the request has. */
export function atMost(count: number, max: number, field: string, what: string): void {
  if (count > max) {
    throw new ToolError(
      "INVALID_ARGUMENT",
      `${field} takes at most ${max} ${what}; this request has ${count}`,
      { field, limit: max },
    );
  }
}

/** The names of a recipient list, each once: like the lookup of an agent, this takes `BlueLake` and `bluelake` for one. */
export function eachOnce(names: unknown): string[] {
  const seen = new Set<string>();
  return list(names).filter((name) => {
    const key = name.toLowerCase();
    return !seen.has(key) && seen.add(key);
  });
}

/** The paths of a reservation request, each once. */
export function requestedPaths(value: unknown): string[] {
  const paths = [...new Set(list(value).map(onePath))];
  atMost(paths.length, MAX_PATHS, "paths", "paths");
  if (paths.length === 0 || paths.some(unreservable)) {
    throw new ToolError("INVALID_ARGUMENT", "paths needs non-empty paths up to 1024 characters", {
      field: "paths",
    });
  }
  return paths;
}

/** The first reservations that `holds` is true for, up to MAX_HOLDERS. */
export function firstHolders<T>(reservations: T[], holds: (reservation: T) => boolean): T[] {
  const found: T[] = [];
  for (const reservation of reservations) {
    if (holds(reservation) && found.push(reservation) === MAX_HOLDERS) {
      break;
    }
  }
  return found;
}
