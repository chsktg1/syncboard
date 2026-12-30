import { z } from "zod";
import { colors } from "./palette.js";
export { colors };
const id = z.string().regex(/^[a-z0-9-]{1,64}$/);
const coordinate = z.number().min(-1e6).max(1e6);
const point = z.strictObject({ x: coordinate, y: coordinate });
const fields = z.strictObject({
  kind: z.enum(["note", "box", "circle"]),
  position: point,
  text: z.string().max(240),
  color: z.enum(colors),
  z: z.int(),
});
const stamp = z.strictObject({
  time: z
    .int()
    .positive()
    .max(2 ** 48),
  actor: id,
});
const base = z.strictObject({ id, stamp });
export const operation = z.discriminatedUnion("type", [
  base.extend({ type: z.literal("create"), fields }),
  base.extend({
    type: z.literal("patch"),
    fields: fields
      .omit({ kind: true })
      .partial()
      .refine((p) => Object.keys(p).length > 0),
  }),
  base.extend({ type: z.literal("delete") }),
]);
export type Fields = z.infer<typeof fields>;
export type Stamp = z.infer<typeof stamp>;
export type Op = z.infer<typeof operation>;
export type Change = Omit<Fields, "kind">;
export type Point = z.infer<typeof point>;
export const presence = z.strictObject({
  cursor: point.nullable(),
  selection: id.nullable(),
});
export type Presence = z.infer<typeof presence>;
export type Peer = Presence & { id: string; name: string; color: string };
export const incoming = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("join"),
    board: z.uuid(),
    token: z.string().length(48),
  }),
  z.strictObject({ type: z.literal("op"), op: operation }),
  z.strictObject({ type: z.literal("presence"), value: presence }),
]);
export type ClientMessage = z.infer<typeof incoming>;
