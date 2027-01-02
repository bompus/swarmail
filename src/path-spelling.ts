// One spelling for a repository-relative path, so that `./src//a.ts` and `src/a.ts` are the same reservation.

/** A `/` with the empty and `.` steps that follow it. */
const STEPS = /\/+(?:\.(?:\/+|$))*/g;
/** The same, or a character set such as `[a/b]`, which has to stay as it is. */
const SETS_AND_STEPS = /(\[!?[^][^\]]*\])|\/+(?:\.(?:\/+|$))*/g;

/** `path` without `.` steps and doubled `/`. Leaves `..` and character sets as they are; one of only `.` steps is `./`. */
export const onePath = (path: string): string => {
  const rest = path.replace(/^(?:\.\/+)+/, "");
  // No set begins after the last `]`; looking for one from each `[` there would take long.
  const end = rest.lastIndexOf("]") + 1;
  return (
    rest.slice(0, end).replace(SETS_AND_STEPS, (_, set) => set ?? "/") +
      rest.slice(end).replace(STEPS, "/") || path.slice(0, 2)
  );
};
