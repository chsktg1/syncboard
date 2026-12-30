import { apply, empty, type Board } from "../shared/core.js";
import type { Op, Stamp } from "../shared/schema.js";

// A fresh actor per page, not per connection. Only this page owns its outbox.
export class Replica {
  board = empty();
  readonly pending = new Map<number, Op>();
  constructor(readonly actor: string) {}
  local(
    change:
      | Omit<Extract<Op, { type: "create" }>, "stamp">
      | Omit<Extract<Op, { type: "patch" }>, "stamp">
      | Omit<Extract<Op, { type: "delete" }>, "stamp">,
  ) {
    const op: Op = {
      ...change,
      stamp: { actor: this.actor, time: this.board.clock + 1 },
    };
    this.pending.set(op.stamp.time, op);
    this.receive(op);
    return op;
  }
  receive(op: Op) {
    this.board = apply(this.board, op);
  }
  restore(snapshot: Board) {
    // Never re-stamp offline writes: reconnect order must not decide conflicts.
    this.board = [...this.pending.values()].reduce(apply, snapshot);
  }
  ack(stamp: Stamp) {
    if (stamp.actor === this.actor) this.pending.delete(stamp.time);
  }
}
