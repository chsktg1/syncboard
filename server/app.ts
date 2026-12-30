import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { apply } from "../shared/core.js";
import { incoming, type Peer } from "../shared/schema.js";
import type { ServerMessage } from "../shared/protocol.js";
import { Store } from "./storage.js";

type Room = { doc: ReturnType<Store["create"]>; members: Map<WebSocket, Peer> };
const names = ["Indigo", "Coral", "Jade", "Azure", "Plum", "Amber"];
const inks = ["#5746ca", "#c13d26", "#008364", "#1666cd", "#a83486", "#ad6105"];
function send(ws: WebSocket, msg: ServerMessage) {
  if (ws.bufferedAmount > 2 ** 21) {
    ws.terminate();
    return;
  }
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function broadcast(room: Room, except: WebSocket, msg: ServerMessage) {
  for (const ws of room.members.keys()) if (ws !== except) send(ws, msg);
}
// Capability tokens are fixed-length hex; compare without early exit.
function tokenMatches(given: string, expected: string) {
  const a = Buffer.from(given),
    b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createApp(dir: string) {
  const store = new Store(dir);
  const rooms = new Map<string, Room>();
  let serial = 0;
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      if (req.method === "POST" && req.url === "/boards") {
        const { id, edit } = store.create();
        res
          .writeHead(201, { "Content-Type": "application/json" })
          .end(JSON.stringify({ id, edit }));
        return;
      }
      const path = req.url?.split("?")[0] || "";
      if (path === "/") {
        res.setHeader("Content-Type", "text/html");
        res.end(readFileSync("client/index.html"));
        return;
      }
      if (/^\/(main\.(css|js)|[\w.-]+\.woff2)$/.test(path)) {
        res.setHeader(
          "Content-Type",
          path.endsWith("js")
            ? "text/javascript"
            : path.endsWith("css")
              ? "text/css"
              : "font/woff2",
        );
        res.end(readFileSync("dist/public" + path));
        return;
      }
      res.writeHead(404).end();
    } catch {
      res.writeHead(500).end("Storage or build unavailable");
    }
  });
  const hub = new WebSocketServer({ server, path: "/sync", maxPayload: 16384 });
  const waiting = new Set<WebSocket>();
  const beat = setInterval(() => {
    for (const socket of hub.clients) {
      if (waiting.has(socket)) socket.terminate();
      else {
        waiting.add(socket);
        socket.ping();
      }
    }
  }, 15000);
  hub.on("close", () => clearInterval(beat));
  hub.on("connection", (ws) => {
    let room: Room | undefined,
      editor = false;
    const timeout = setTimeout(() => ws.close(1008, "Join required"), 8000);
    ws.on("error", () => ws.terminate());
    ws.on("pong", () => waiting.delete(ws));
    ws.on("close", () => {
      clearTimeout(timeout);
      waiting.delete(ws);
      const peer = room?.members.get(ws);
      if (!room || !peer) return;
      room.members.delete(ws);
      broadcast(room, ws, { type: "leave", id: peer.id });
      if (!room.members.size) rooms.delete(room.doc.id);
    });
    ws.on("message", (raw) => {
      let json: unknown;
      try {
        json = JSON.parse(raw.toString());
      } catch {
        ws.close(1008, "Invalid JSON");
        return;
      }
      const parsed = incoming.safeParse(json);
      if (!parsed.success) {
        send(ws, { type: "error", reason: "Invalid message" });
        return;
      }
      const msg = parsed.data;
      try {
        if (!room) {
          if (msg.type !== "join") {
            ws.close(1008, "Join required");
            return;
          }
          const active = rooms.get(msg.board);
          const doc = active?.doc ?? store.load(msg.board);
          if (
            !doc ||
            (!tokenMatches(msg.token, doc.edit) &&
              !tokenMatches(msg.token, doc.view))
          ) {
            ws.close(1008, "Invalid link");
            return;
          }
          clearTimeout(timeout);
          editor = tokenMatches(msg.token, doc.edit);
          room = active ?? { doc, members: new Map() };
          rooms.set(doc.id, room);
          const n = serial++,
            i = n % names.length;
          const self: Peer = {
            id: randomUUID(),
            name: names[i] + " " + (n + 1),
            color: inks[i],
            cursor: null,
            selection: null,
          };
          const access = editor
            ? { role: "edit" as const, viewToken: doc.view }
            : { role: "view" as const };
          send(ws, {
            type: "welcome",
            board: doc.board,
            self,
            others: [...room.members.values()],
            ...access,
          });
          room.members.set(ws, self);
          broadcast(room, ws, { type: "peer", peer: self });
          return;
        }
        if (msg.type === "join") {
          ws.close(1008, "Already joined");
          return;
        }
        if (msg.type === "presence") {
          const peer = room.members.get(ws)!;
          Object.assign(peer, msg.value);
          broadcast(room, ws, { type: "peer", peer });
          return;
        }
        if (!editor) {
          send(ws, { type: "error", reason: "View only" });
          return;
        }
        // No await between computing, committing and publishing a revision.
        const next = { ...room.doc, board: apply(room.doc.board, msg.op) };
        store.save(next);
        room.doc = next;
        broadcast(room, ws, msg);
        send(ws, { type: "ack", stamp: msg.op.stamp });
      } catch {
        ws.close(1011, "Storage unavailable");
      }
    });
  });
  return {
    server,
    close: () =>
      new Promise<void>((resolve) => {
        for (const ws of hub.clients) ws.terminate();
        hub.close();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
