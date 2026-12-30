import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";
import { fixture } from "./fixture.js";
import type { ServerMessage } from "../shared/protocol.js";
import { visible } from "../shared/core.js";

async function setup(t: TestContext) {
  const f = await fixture();
  t.after(() => f.cleanup());
  const make = async () =>
    (await (await fetch(f.url + "/boards", { method: "POST" })).json()) as {
      id: string;
      edit: string;
    };
  const { id, edit } = await make();
  async function connect(token = edit, board = id) {
    const ws = new WebSocket(f.url.replace("http", "ws") + "/sync");
    // Install inbox before joining so fast local responses are never missed.
    const inbox: ServerMessage[] = [];
    let wake: undefined | (() => void);
    ws.on("message", (raw) => {
      inbox.push(JSON.parse(raw.toString()));
      wake?.();
    });
    async function next<K extends ServerMessage["type"]>(type: K) {
      if (!inbox.length)
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(Error("Timed out waiting for " + type)),
            2000,
          );
          wake = () => {
            clearTimeout(timer);
            wake = undefined;
            resolve();
          };
        });
      const msg = inbox.shift()!;
      assert.equal(msg.type, type);
      return msg as Extract<ServerMessage, { type: K }>;
    }
    const send = (msg: unknown) => ws.send(JSON.stringify(msg));
    await once(ws, "open");
    send({ type: "join", board, token });
    return { ws, next, send };
  }
  const a = await connect();
  const hello = await a.next("welcome");
  assert.equal(hello.role, "edit");
  const card = visible(hello.board)[0];
  const write = {
    type: "op",
    op: {
      type: "patch",
      id: card.id,
      stamp: { time: 50, actor: "tester" },
      fields: { text: "changed" },
    },
  };
  return { f, connect, a, hello, write, make, edit };
}
test("viewer cannot write or obtain editor capability; links are board-scoped", async (t) => {
  const { connect, a, hello, write, make, edit } = await setup(t);
  const b = await connect(hello.viewToken);
  const view = await b.next("welcome");
  assert.equal(view.role, "view");
  assert.ok(!JSON.stringify(view).includes(edit));
  await a.next("peer");
  b.send(write);
  assert.equal((await b.next("error")).reason, "View only");
  const c = await connect();
  assert.deepEqual((await c.next("welcome")).board, hello.board);
  const wrong = await connect(edit, (await make()).id);
  assert.equal((await once(wrong.ws, "close"))[0], 1008);
});
test("presence joins, cursor and selection update, then leave; never snapshotted", async (t) => {
  const { connect, a, hello, write } = await setup(t);
  const b = await connect(hello.viewToken);
  const welcome = await b.next("welcome");
  assert.deepEqual(welcome.others, [hello.self]);
  assert.deepEqual((await a.next("peer")).peer, welcome.self);
  const value = { cursor: { x: 33, y: 82 }, selection: write.op.id };
  b.send({ type: "presence", value });
  assert.deepEqual((await a.next("peer")).peer, { ...welcome.self, ...value });
  b.ws.close();
  assert.equal((await a.next("leave")).id, welcome.self.id);
  assert.deepEqual((await (await connect()).next("welcome")).others, [
    hello.self,
  ]);
});
test("validated edits fan out, survive restart, and can be retried after ACK loss", async (t) => {
  const { connect, a, write, f, hello } = await setup(t);
  const b = await connect(hello.viewToken);
  await b.next("welcome");
  await a.next("peer");
  a.send({ type: "op", op: { ...write.op, fields: { unknown: true } } });
  await a.next("error");
  a.send(write);
  assert.deepEqual(await b.next("op"), write);
  assert.deepEqual((await a.next("ack")).stamp, write.op.stamp);
  await f.restart();
  const c = await connect();
  const saved = await c.next("welcome");
  assert.deepEqual(saved.others, []);
  assert.equal(visible(saved.board)[0].text, "changed");
  c.send(write);
  await c.next("ack");
  const d = await connect(hello.viewToken);
  assert.deepEqual((await d.next("welcome")).board, saved.board);
});
