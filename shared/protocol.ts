import type { Board } from "./core.js";
import type { Peer, Op, Stamp } from "./schema.js";
export type ServerMessage =
  | {
      type: "welcome";
      board: Board;
      self: Peer;
      others: Peer[];
      role: "edit";
      viewToken: string;
    }
  | { type: "welcome"; board: Board; self: Peer; others: Peer[]; role: "view" }
  | { type: "peer"; peer: Peer }
  | { type: "leave"; id: string }
  | { type: "op"; op: Op }
  | { type: "ack"; stamp: Stamp }
  | { type: "error"; reason: string };
