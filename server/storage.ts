import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { apply, empty, type Board } from "../shared/core.js";
import { colors, type Fields } from "../shared/schema.js";

function seed() {
  const cards: [Fields["kind"], string, number, number, number][] = [
    ["box", "01   Discover", 0, 0, 4],
    ["box", "02   Design", 270, 0, 2],
    ["box", "03   Launch", 540, 0, 1],
    ["note", "Interview five first-time users", 0, 102, 0],
    ["note", "Sketch a simpler welcome flow", 270, 102, 2],
    ["note", "Invite the first 20 beta teams", 540, 102, 1],
    ["note", "Where do people drop off?", 0, 300, 4],
    ["note", "Test a one-click workspace setup", 270, 300, 5],
    ["note", "Measure time to first board", 540, 300, 0],
  ];
  return cards.reduce<Board>(
    (b, [kind, text, x, y, c], i) =>
      apply(b, {
        type: "create",
        id: randomUUID(),
        stamp: { time: i + 1, actor: "seed" },
        fields: { kind, text, position: { x, y }, color: colors[c], z: i },
      }),
    empty(),
  );
}
type Snapshot = { id: string; edit: string; view: string; board: Board };
const token = () => randomBytes(24).toString("hex");
export class Store {
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  create(): Snapshot {
    const doc = {
      id: randomUUID(),
      edit: token(),
      view: token(),
      board: seed(),
    };
    this.save(doc);
    return doc;
  }
  load(id: string): Snapshot | undefined {
    const path = join(this.dir, id + ".json");
    if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8"));
  }
  save(doc: Snapshot) {
    const path = join(this.dir, doc.id + ".json");
    writeFileSync(path + ".tmp", JSON.stringify(doc), {
      mode: 0o600,
      flush: true,
    });
    renameSync(path + ".tmp", path);
  }
}
