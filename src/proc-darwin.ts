// The macOS process table through libSystem, in place of /proc: proc_pidinfo gives a process's parent and start time,
// and the KERN_PROCARGS2 sysctl its arguments. macOS can refuse either for another user's process, which reads as gone;
// an agent host runs as the user.
import { dlopen, FFIType } from "bun:ffi";
import { basename } from "node:path";

const PROC_PIDTBSDINFO = 3;
// sizeof(struct proc_bsdinfo), and the offsets of the fields read from it.
const BSDINFO_SIZE = 136;
const PARENT_AT = 16;
const COMM_AT = 48;
const COMM_SIZE = 16;
const START_SECONDS_AT = 120;
const START_MICROSECONDS_AT = 128;
const CTL_KERN = 1;
const KERN_PROCARGS2 = 49;
// macOS's limit on arguments and environment together (kern.argmax). A smaller buffer gets the end, not the start.
const ARG_MAX = 1024 * 1024;

const symbols = {
  proc_pidinfo: {
    args: [FFIType.i32, FFIType.i32, FFIType.u64, FFIType.ptr, FFIType.i32],
    returns: FFIType.i32,
  },
  sysctl: {
    args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.u64],
    returns: FFIType.i32,
  },
} as const;

let libSystem: ReturnType<typeof dlopen<typeof symbols>>["symbols"] | null = null;
const lib = () => (libSystem ??= dlopen("libSystem.B.dylib", symbols).symbols);

let argumentBuffer: Uint8Array | null = null;

/** The arguments in a KERN_PROCARGS2 result: a count, the executable's path, padding NULs, then each argument. */
export function parseArguments(data: Uint8Array): string[] {
  const count = new DataView(data.buffer, data.byteOffset).getInt32(0, true);
  let at = data.indexOf(0, 4);
  while (data[at] === 0) {
    at++;
  }
  const args: string[] = [];
  while (args.length < count && at < data.length) {
    const end = data.indexOf(0, at);
    args.push(Buffer.from(data.subarray(at, end < 0 ? data.length : end)).toString("utf8"));
    at = end < 0 ? data.length : end + 1;
  }
  return args;
}

/** A process's arguments, or null when it is gone or belongs to another user. */
export function darwinArguments(pid: number): string[] | null {
  argumentBuffer ??= new Uint8Array(ARG_MAX);
  const size = new BigUint64Array([BigInt(ARG_MAX)]);
  const name = new Int32Array([CTL_KERN, KERN_PROCARGS2, pid]);
  if (lib().sysctl(name, name.length, argumentBuffer, size, null, 0) !== 0) {
    return null;
  }
  return parseArguments(argumentBuffer.subarray(0, Number(size[0])));
}

/**
 * The name a process goes by: its first argument's file name. The kernel's own name is the file a symlink led to, so
 * Claude Code, which `~/.local/bin/claude` links to `versions/<version>`, would read as its version number.
 */
export const darwinComm = (kernelName: string, args: string[] | null): string =>
  basename(args?.[0] ?? "") || kernelName;

/** One process's name, parent and start (seconds and microseconds since 1970), in the shape proc.ts reads from /proc. */
export function readDarwinProcess(
  pid: number,
): { comm: string; ppid: number; start: string } | null {
  const info = new Uint8Array(BSDINFO_SIZE);
  if (lib().proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, info, BSDINFO_SIZE) !== BSDINFO_SIZE) {
    return null;
  }
  const view = new DataView(info.buffer);
  const kernelName = Buffer.from(info.subarray(COMM_AT, COMM_AT + COMM_SIZE))
    .toString("utf8")
    .split("\0")[0]!;
  return {
    comm: darwinComm(kernelName, darwinArguments(pid)),
    ppid: view.getUint32(PARENT_AT, true),
    start: `${view.getBigUint64(START_SECONDS_AT, true)}.${view.getBigUint64(START_MICROSECONDS_AT, true)}`,
  };
}
