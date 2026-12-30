import type { Fields, Op, Stamp } from "./schema.js";
type Entry =
  | { values: Partial<Fields>; versions: Partial<Record<keyof Fields, Stamp>> }
  | { deleted: true };
export type Board = { clock: number; entries: Record<string, Entry> };
export const empty = (): Board => ({ clock: 0, entries: {} });

// Actor IDs are ASCII. Don't use localeCompare: replicas may have different locales.
function wins(a: Stamp, b?: Stamp) {
  return !b || a.time > b.time || (a.time === b.time && a.actor > b.actor);
}

// One actor must never reuse a timestamp for two different writes.
export function apply(board: Board, op: Op): Board {
  const clock = Math.max(board.clock, op.stamp.time);
  const prev = Object.hasOwn(board.entries, op.id)
    ? board.entries[op.id]
    : undefined;
  if (prev && "deleted" in prev) return { ...board, clock };
  const put = (entry: Entry): Board => ({
    clock,
    entries: { ...board.entries, [op.id]: entry },
  });
  if (op.type === "delete") return put({ deleted: true });
  // Keep partial rows, even before creation; only a create supplies kind.
  const values = { ...prev?.values },
    versions = { ...prev?.versions };
  function write<K extends keyof Fields>(key: K, value: Fields[K]) {
    if (wins(op.stamp, versions[key])) {
      values[key] = value;
      versions[key] = op.stamp;
    }
  }
  for (const key of Object.keys(op.fields) as (keyof Fields)[]) {
    const value: Fields[keyof Fields] | undefined = (
      op.fields as Partial<Fields>
    )[key];
    if (value !== undefined) write(key, value);
  }
  return put({ values, versions });
}
export function visible(board: Board) {
  return Object.entries(board.entries)
    .flatMap(([id, row]) =>
      "deleted" in row || !row.values.kind
        ? []
        : [{ id, ...(row.values as Fields) }],
    )
    .sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
}
