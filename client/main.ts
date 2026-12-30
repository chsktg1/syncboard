import "./style.css";
import {
  createElement,
  Layers,
  Link,
  MousePointer2,
  Hand,
  StickyNote,
  Square,
  Circle,
  Pencil,
  BringToFront,
  SendToBack,
  Trash2,
  Minus,
  Plus,
  CircleHelp,
} from "lucide";
import { colors } from "../shared/palette.js";
import { type Fields, type Change, type Point } from "../shared/schema.js";
import { visible } from "../shared/core.js";
import { Channel } from "./channel.js";

const icons = {
  Layers,
  Link,
  MousePointer2,
  Hand,
  StickyNote,
  Square,
  Circle,
  Pencil,
  BringToFront,
  SendToBack,
  Trash2,
  Minus,
  Plus,
  CircleHelp,
};
for (const node of document.querySelectorAll<HTMLElement>("[data-lucide]")) {
  const key = node.dataset
    .lucide!.split("-")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("") as keyof typeof icons;
  node.replaceWith(createElement(icons[key]));
}
const el = (id: string) => document.getElementById(id)!;
const button = (id: string) => el(id) as HTMLButtonElement;
const dialog = (id: string) => el(id) as HTMLDialogElement;
const main = document.querySelector("main")!;
const output = document.querySelector("output")!;
const div = () => document.createElement("div");
let notice: number;
function toast(text: string) {
  output.hidden = false;
  output.textContent = text;
  clearTimeout(notice);
  notice = window.setTimeout(() => (output.hidden = true), 4000);
}
for (const b of document.querySelectorAll<HTMLButtonElement>("button[title]"))
  b.setAttribute("aria-label", b.title);

async function openBoard() {
  if (!location.hash) {
    const res = await fetch("/boards", { method: "POST" });
    if (!res.ok) throw Error("Could not create board");
    const { id, edit } = await res.json();
    history.replaceState(null, "", "#" + id + "/" + edit);
  }
  const [board, token] = location.hash.slice(1).split("/");
  if (!board || !token) throw Error("Invalid board link");
  return new Channel(board, token, update, toast);
}
const channel = await openBoard().catch((err) => {
  output.hidden = false;
  output.textContent = String(err);
  throw err;
});
const replica = channel.replica;
const rows = () => visible(replica.board);
let selected: string | null = null,
  pan = false,
  initial = true;
let scale = 1,
  left = 0,
  top = 0,
  cursor: Point | null = null;
let drag: { id: string | null; start: Point; origin: Point } | undefined;
const px = (n: number) => n + "px";
const bound = (n: number) => Math.max(-1e6, Math.min(1e6, Math.round(n)));
const point = (x: number, y: number) => ({ x: bound(x), y: bound(y) });
const position = (node: HTMLElement, p: Point) => {
  node.style.left = px(p.x);
  node.style.top = px(p.y);
};
const announce = () => channel.presence({ selection: selected, cursor });
function camera() {
  el("world").style.transform =
    "translate(" + px(left) + "," + px(top) + ") scale(" + scale + ")";
  main.style.backgroundSize = px(24 * scale) + " " + px(24 * scale);
  main.style.backgroundPosition = px(left) + " " + px(top);
  button("fit").textContent = Math.round(scale * 100) + "%";
}
function fit() {
  const list = rows();
  const x = list.length ? Math.min(...list.map((r) => r.position.x)) : 0;
  const y = list.length ? Math.min(...list.map((r) => r.position.y)) : 0;
  const w = Math.max(x + 220, ...list.map((r) => r.position.x + 220)) - x;
  const h =
    Math.max(
      y + 170,
      ...list.map((r) => r.position.y + (r.kind === "box" ? 66 : 180)),
    ) - y;
  scale = Math.max(
    0.15,
    Math.min(1.3, (main.clientWidth - 110) / w, (main.clientHeight - 150) / h),
  );
  left = (main.clientWidth - w * scale) / 2 - x * scale + 20;
  top = (main.clientHeight - h * scale) / 2 - y * scale - 14;
  camera();
}
function zoom(
  factor: number,
  x = main.clientWidth / 2,
  y = main.clientHeight / 2,
) {
  const next = Math.min(3, Math.max(0.15, scale * factor));
  left = x - ((x - left) * next) / scale;
  top = y - ((y - top) * next) / scale;
  scale = next;
  camera();
}
button("fit").onclick = fit;
button("plus").onclick = () => zoom(1.2);
button("minus").onclick = () => zoom(1 / 1.2);
main.onwheel = (e) => {
  if (e.target instanceof HTMLTextAreaElement) return;
  e.preventDefault();
  zoom(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY - main.offsetTop);
};
window.onresize = fit;

const nodes = new Map<string, HTMLDivElement>();
function draw() {
  const list = rows();
  const ids = new Set(list.map((r) => r.id));
  for (const [id, node] of nodes)
    if (!ids.has(id)) {
      node.remove();
      nodes.delete(id);
    }
  if (selected && !ids.has(selected)) {
    selected = null;
    announce();
  }
  list.forEach((r, index) => {
    let node = nodes.get(r.id);
    if (!node) {
      node = div();
      nodes.set(r.id, node);
      node.dataset.id = r.id;
      node.ondblclick = () => edit(r.id);
      el("items").append(node);
    }
    node.className = "item " + r.kind + (selected === r.id ? " selected" : "");
    if (!node.querySelector("textarea")) node.textContent = r.text;
    node.style.backgroundColor = r.color;
    node.style.zIndex = String(index);
    if (drag?.id !== r.id) position(node, r.position);
  });
  const current = list.find((r) => r.id === selected);
  el("inspect").hidden = !current || !channel.editor;
  for (const swatch of el("colors").children)
    swatch.classList.toggle(
      "chosen",
      swatch.getAttribute("data-color") === current?.color,
    );
  drawPeers();
}
function drawPeers() {
  const peers = el("peers");
  peers.replaceChildren();
  peers.style.position = "absolute";
  peers.style.zIndex = String(nodes.size + 1);
  for (const p of channel.peers.values()) {
    const item = p.selection && nodes.get(p.selection);
    if (item) {
      const border = div();
      border.className = "outline";
      position(border, { x: item.offsetLeft - 3, y: item.offsetTop - 3 });
      border.style.width = px(item.offsetWidth + 6);
      border.style.height = px(item.offsetHeight + 6);
      border.style.borderColor = p.color;
      peers.append(border);
    }
    if (!p.cursor) continue;
    const tag = div();
    tag.className = "cursor";
    tag.textContent = p.name;
    tag.style.backgroundColor = p.color;
    position(tag, { x: p.cursor.x + 13, y: p.cursor.y + 16 });
    peers.append(tag);
  }
}
function status() {
  const n = replica.pending.size;
  const b = button("status");
  b.textContent =
    (channel.live ? (n ? "Saving" : "Synced") : "Offline") +
    (n ? " · " + n : "");
  b.classList.toggle("live", channel.live && !n);
  b.disabled = !channel.self;
}
function roster() {
  const people = el("people");
  people.replaceChildren();
  for (const p of [channel.self, ...channel.peers.values()]) {
    if (!p) continue;
    const badge = document.createElement("span");
    badge.title = p.name + (p === channel.self ? " (you)" : "");
    badge.textContent = p.name[0] + p.name.split(" ")[1];
    badge.style.background = p.color;
    people.append(badge);
  }
}
function update(event: "join" | "board" | "presence" | "status") {
  if (event === "status") return status();
  if (event === "presence") {
    if (el("people").childElementCount !== channel.peers.size + 1) roster();
    drawPeers();
    return;
  }
  if (event === "join") {
    if (initial) {
      fit();
      initial = false;
    }
    for (const id of ["note", "box", "circle"])
      button(id).disabled = !channel.editor;
    el("role").textContent = channel.editor ? "" : "View only";
    button("share").disabled = false;
    roster();
    status();
  }
  draw();
}
function commit(change: Parameters<typeof replica.local>[0]) {
  if (!channel.editor) return;
  channel.push(replica.local(change));
  draw();
  status();
}
function patch(fields: Partial<Change>, id = selected) {
  if (id) commit({ type: "patch", id, fields });
}
function select(id: string | null) {
  selected = id;
  announce();
  draw();
}
function edit(id: string) {
  const node = nodes.get(id);
  if (!node || !channel.editor || node.querySelector("textarea")) return;
  select(id);
  const input = document.createElement("textarea");
  const original = node.textContent ?? "";
  input.value = original;
  input.maxLength = 240;
  input.setAttribute("aria-label", "Item text");
  node.replaceChildren(input);
  input.focus();
  input.select();
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      input.value = original;
      input.blur();
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      input.blur();
    }
  };
  input.onblur = () => {
    input.remove();
    if (input.value !== original && nodes.has(id))
      patch({ text: input.value }, id);
    else draw();
  };
}
function tool(hand: boolean) {
  pan = hand;
  button("select").classList.toggle("active", !pan);
  button("hand").classList.toggle("active", pan);
  main.style.cursor = pan ? "grab" : "default";
  el("items").style.pointerEvents = pan ? "none" : "auto";
  if (pan) select(null);
}
const highest = () => Math.max(0, ...rows().map((r) => r.z)) + 1;
function add(kind: Fields["kind"]) {
  if (!channel.editor) return;
  tool(false);
  const id = crypto.randomUUID();
  const position = point(
    (main.clientWidth / 2 - left) / scale - 110,
    (main.clientHeight / 2 - top) / scale - 60,
  );
  commit({
    type: "create",
    id,
    fields: {
      kind,
      position,
      color: colors[kind === "note" ? 0 : 4],
      text: "New " + (kind === "box" ? "rectangle" : kind),
      z: highest(),
    },
  });
  edit(id);
}
for (const kind of ["note", "box", "circle"] as const) {
  button(kind).disabled = true;
  button(kind).onclick = () => add(kind);
}
for (const [index, color] of colors.entries()) {
  const swatch = document.createElement("button");
  swatch.dataset.color = color;
  swatch.style.background = color;
  swatch.title = ["Honey", "Mint", "Lilac", "Peach", "Sky", "Rose"][index];
  swatch.setAttribute("aria-label", swatch.title);
  swatch.onclick = () => patch({ color });
  el("colors").append(swatch);
}
button("select").onclick = () => tool(false);
button("hand").onclick = () => tool(true);
button("front").onclick = () => patch({ z: highest() });
button("back").onclick = () =>
  patch({ z: Math.min(0, ...rows().map((r) => r.z)) - 1 });
button("edit").onclick = () => selected && edit(selected);
button("delete").onclick = () => {
  if (selected) commit({ type: "delete", id: selected });
};
button("status").onclick = () => {
  channel.toggle();
  if (channel.paused)
    toast("Offline. Keep this tab open. Click Offline to reconnect.");
};
button("help").onclick = () => dialog("guide").showModal();
button("share").onclick = () => {
  const links = el("links");
  links.replaceChildren();
  for (const role of channel.editor ? ["edit", "view"] : ["view"]) {
    const b = document.createElement("button");
    b.textContent = "Copy " + role + " link";
    b.onclick = async () => {
      const url =
        location.origin +
        location.pathname +
        "#" +
        channel.board +
        "/" +
        (role === "view" ? channel.viewToken : channel.token);
      try {
        await navigator.clipboard.writeText(url);
        b.textContent = "Copied " + role + " link";
      } catch {
        window.prompt("Copy " + role + " link", url);
      }
    };
    links.append(b);
  }
  dialog("sharing").showModal();
};
window.onkeydown = (e) => {
  if (
    document.querySelector("dialog[open]") ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.target instanceof HTMLTextAreaElement
  )
    return;
  const key = (
    {
      n: "note",
      c: "circle",
      r: "box",
      h: "hand",
      v: "select",
      Delete: "delete",
      Backspace: "delete",
    } as Record<string, string>
  )[e.key];
  if (key) button(key).click();
  if (e.key === "Escape") select(null);
  if (e.key === "Enter" && selected && !(e.target instanceof HTMLButtonElement))
    edit(selected);
};
main.onpointerdown = (e) => {
  if (e.button !== 0 || e.target instanceof HTMLTextAreaElement) return;
  if (document.activeElement instanceof HTMLElement)
    document.activeElement.blur();
  const item = (e.target as Element).closest<HTMLElement>(".item");
  const id = item?.dataset.id ?? null;
  select(id);
  if (id && !channel.editor) return;
  drag = {
    id,
    start: { x: e.clientX, y: e.clientY },
    origin: item
      ? { x: item.offsetLeft, y: item.offsetTop }
      : { x: left, y: top },
  };
  (item ?? main).setPointerCapture(e.pointerId);
};
let last = 0;
main.onpointermove = (e) => {
  if (drag) {
    const dx = e.clientX - drag.start.x,
      dy = e.clientY - drag.start.y;
    if (!drag.id) {
      left = drag.origin.x + dx;
      top = drag.origin.y + dy;
      camera();
    } else {
      const node = nodes.get(drag.id);
      if (node)
        position(
          node,
          point(drag.origin.x + dx / scale, drag.origin.y + dy / scale),
        );
    }
  }
  cursor = point(
    (e.clientX - left) / scale,
    (e.clientY - main.offsetTop - top) / scale,
  );
  if (performance.now() - last > 35) {
    announce();
    last = performance.now();
  }
};
main.onpointerup = () => {
  const d = drag;
  drag = undefined;
  if (!d?.id) return;
  const node = nodes.get(d.id);
  if (node && (d.origin.x !== node.offsetLeft || d.origin.y !== node.offsetTop))
    patch({ position: { x: node.offsetLeft, y: node.offsetTop } }, d.id);
  else draw();
};
main.onpointercancel = () => {
  drag = undefined;
  draw();
};
main.onpointerleave = () => {
  cursor = null;
  announce();
};
window.onbeforeunload = (e) => {
  if (replica.pending.size) {
    e.preventDefault();
    e.returnValue = true;
  }
};
window.onhashchange = () => location.reload();
channel.connect();
