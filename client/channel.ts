import type { ClientMessage, Peer, Presence, Op } from "../shared/schema.js";
import type { ServerMessage } from "../shared/protocol.js";
import { Replica } from "./replica.js";

export class Channel {
  readonly replica = new Replica(crypto.randomUUID());
  readonly peers = new Map<string, Peer>();
  self?: Peer;
  viewToken = "";
  editor = false;
  live = false;
  paused = false;
  private socket?: WebSocket;
  private retry = 500;
  private timer?: number;
  private last: Presence = { selection: null, cursor: null };
  constructor(
    readonly board: string,
    readonly token: string,
    private update: (event: "board" | "presence" | "status" | "join") => void,
    private error: (msg: string) => void,
  ) {}
  private send(msg: ClientMessage) {
    if (this.socket?.readyState === WebSocket.OPEN)
      this.socket.send(JSON.stringify(msg));
  }
  push(op: Op) {
    if (this.live) this.send({ type: "op", op });
  }
  presence(value: Presence) {
    this.last = value;
    if (this.live) this.send({ type: "presence", value });
  }
  toggle() {
    this.paused = !this.paused;
    clearTimeout(this.timer);
    if (this.paused) {
      this.socket?.close();
      this.socket = undefined;
      this.disconnected();
    } else this.connect();
  }
  private disconnected() {
    this.live = false;
    this.peers.clear();
    this.update("presence");
    this.update("status");
  }
  connect() {
    const ws = (this.socket = new WebSocket(
      (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        "/sync",
    ));
    ws.onopen = () =>
      this.send({ type: "join", board: this.board, token: this.token });
    ws.onclose = (e) => {
      if (ws !== this.socket) return;
      this.disconnected();
      if (e.code === 1008) {
        this.error(e.reason);
        return;
      }
      this.timer = window.setTimeout(() => this.connect(), this.retry);
      this.retry = Math.min(this.retry * 2, 8000);
    };
    ws.onmessage = (e) => {
      if (ws !== this.socket) return;
      const msg: ServerMessage = JSON.parse(e.data);
      switch (msg.type) {
        case "welcome": {
          this.retry = 500;
          this.live = true;
          this.editor = msg.role === "edit";
          this.viewToken = msg.role === "edit" ? msg.viewToken : this.token;
          this.self = msg.self;
          this.replica.restore(msg.board);
          for (const peer of msg.others) this.peers.set(peer.id, peer);
          for (const op of this.replica.pending.values()) this.push(op);
          this.presence(this.last);
          this.update("join");
          break;
        }
        case "op":
          this.replica.receive(msg.op);
          this.update("board");
          break;
        case "ack":
          this.replica.ack(msg.stamp);
          this.update("status");
          break;
        case "leave":
          this.peers.delete(msg.id);
          this.update("presence");
          break;
        case "peer":
          this.peers.set(msg.peer.id, msg.peer);
          this.update("presence");
          break;
        case "error":
          this.error(msg.reason);
          break;
      }
    };
  }
}
