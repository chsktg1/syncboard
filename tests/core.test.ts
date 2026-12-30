import { test } from "node:test";
import assert from "node:assert/strict";
import { apply, empty, visible } from "../shared/core.js";
import { colors, type Op } from "../shared/schema.js";
import { Replica } from "../client/replica.js";

const create: Op = {
  id: "card",
  stamp: { actor: "seed", time: 1 },
  type: "create",
  fields: {
    kind: "note",
    text: "draft",
    color: colors[0],
    position: { x: 1, y: 2 },
    z: 1,
  },
};
const seed = apply(empty(), create);
test("patch before creation is invisible, then composes; delete is permanent", () => {
  const patch: Op = {
    type: "patch",
    id: "card",
    stamp: { actor: "a", time: 4 },
    fields: { text: "later" },
  };
  const partial = apply(empty(), patch);
  assert.deepEqual(visible(partial), []);
  assert.equal(visible(apply(partial, create))[0].text, "later");
  const del: Op = {
    type: "delete",
    stamp: { actor: "b", time: 2 },
    id: "card",
  };
  assert.deepEqual(
    [del, patch, create].reduce(apply, empty()),
    [create, patch, del].reduce(apply, empty()),
  );
  assert.equal(visible(apply(seed, del)).length, 0);
  assert.equal(visible(seed)[0].text, "draft");
});
test("offline peers exchange edits in different orders; tie is ASCII actor order, not arrival", () => {
  const a = new Replica("a"),
    b = new Replica("b");
  a.restore(seed);
  b.restore(seed);
  const edit = a.local({
    type: "patch",
    id: "card",
    fields: { text: "alpha" },
  });
  const move = a.local({
    type: "patch",
    id: "card",
    fields: { position: { x: 42, y: 5 } },
  });
  const other = b.local({
    type: "patch",
    id: "card",
    fields: { text: "bravo" },
  });
  const tint = b.local({
    type: "patch",
    id: "card",
    fields: { color: colors[2] },
  });
  a.receive(tint);
  a.receive(other);
  b.receive(edit);
  b.receive(move);
  b.receive(edit);
  assert.deepEqual(a.board, b.board);
  assert.deepEqual(visible(a.board), [
    {
      id: "card",
      ...create.fields,
      text: "bravo",
      position: { x: 42, y: 5 },
      color: colors[2],
    },
  ]);
  assert.equal(a.local({ type: "delete", id: "card" }).stamp.time, 4);
});
test("reconnect replays unacknowledged writes without retimestamping, even after lost ACK", () => {
  const a = new Replica("a");
  a.restore(seed);
  const op = a.local({
    type: "patch",
    id: "card",
    fields: { text: "unacked" },
  });
  const remote = apply(seed, {
    type: "patch",
    id: "card",
    stamp: { time: 25, actor: "b" },
    fields: { z: 10 },
  });
  a.restore(remote);
  assert.deepEqual(a.board, apply(remote, op));
  a.restore(apply(remote, op));
  assert.equal(a.board.clock, 25);
  assert.equal(a.pending.size, 1);
  a.ack({ actor: "b", time: 2 });
  assert.equal(a.pending.size, 1);
  a.ack(op.stamp);
  assert.equal(a.pending.size, 0);
  assert.equal(a.local({ type: "delete", id: "card" }).stamp.time, 26);
});
test("property: seeded histories converge under permutations and duplicate delivery", () => {
  for (let seed = 1; seed <= 200; seed++) {
    let state = seed;
    const rand = (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    };
    const ops: Op[] = [];
    const actors = [new Replica("a"), new Replica("b"), new Replica("c")];
    for (let i = 0; i < 12; i++)
      ops.push({
        ...create,
        id: "n" + i,
        stamp: { time: i + 1, actor: "seed" },
      });
    for (const a of actors) a.restore(ops.reduce(apply, empty()));
    for (let i = 0; i < 100; i++) {
      const actor = actors[rand(3)],
        id = "n" + rand(12);
      if (rand(2)) actor.receive(ops[rand(ops.length)]);
      const fields = [
        { text: "t" + rand(100) },
        { position: { x: rand(20), y: rand(50) } },
        { color: colors[rand(6)] },
        { z: rand(30) },
      ][rand(4)];
      ops.push(
        actor.local(
          rand(25) ? { type: "patch", id, fields } : { type: "delete", id },
        ),
      );
    }
    const expected = ops.reduce(apply, empty());
    for (let n = 0; n < 4; n++) {
      const order = [...ops, ...ops.slice(5, 25)];
      for (let i = order.length - 1; i > 0; i--) {
        const j = rand(i + 1);
        [order[i], order[j]] = [order[j], order[i]];
      }
      assert.deepEqual(
        order.reduce(apply, empty()),
        expected,
        "seed " + seed + " shuffle " + n,
      );
    }
  }
});
