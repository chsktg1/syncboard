# syncboard

A shared canvas with a hand-written, operation-based CRDT. Drag notes, sketch with rectangles and circles, and compare two replicas while the server is unreachable. All sample content and participant names are synthetic.


## Run locally

Use Node.js 20.19+ and npm from the extracted project root.

```sh
npm ci
npm run build
npm start
```

Open [127.0.0.1:3000](http://127.0.0.1:3000). The Node process serves the browser bundle, font, HTML and WebSocket endpoint. No account, API key, cloud database or external runtime service is required. The default listener is loopback only. Set PORT or DATA_DIR to change the port or storage directory. Build again after editing sources.

**Keep the URL.** Opening the bare root creates a new seeded board, not a public directory of existing ones. Share → Copy edit link opens the same board in a second window on this machine. A view link allows live presence and inspection, but not writes. Bookmark the full fragment URL to return after a restart.

## A three-minute demo

1. Open the same edit link twice. Move a pointer and select a note. Watch the second window for the named cursor and selection outline.
2. Click Synced in both windows. Each closes its own socket. In A, double-click a sticky, change its text and press Enter. In B, recolor that sticky and drag it. Add a circle with C.
3. Click Offline in B, then A. Wait for both to say Synced. Text, color, position and the new shape survive. Repeat in reverse order. For a deliberate conflict, start from a synced state, disconnect both and edit the same text once per window. Both replicas choose one string, not a combination.
4. Open a view link. Try the creation tools. Stop and restart the Node process, leaving the tabs open. Committed objects return from disk; open editors replay their unacknowledged changes.
5. Drag empty space to pan, scroll to zoom, and click the percentage to fit. V selects, H pans, N adds a note, R a rectangle. The selection bar controls color, edit, stacking and delete. Enter saves text, Shift+Enter adds a line, Escape cancels. Drag commits on release, not on every pointer event.

## Architecture

```text
 browser A                                      browser B
 DOM / camera                                   DOM / camera
 Replica + outbox                               Replica + outbox
      |  join, presence, op           welcome, peer, op, ack  |
      +---------------- WebSocket /sync ---------------------+
                              |
                 single Node process (ws)
                 role gate + room roster
                              |
                  apply(board, operation)
                              |
             flush temp file -> rename -> fan out + ACK
```

- **shared/core.ts** is a pure reducer plus a sorted visible projection. It imports only types. No WebSocket, wall clock, random generator, database or third-party CRDT runs inside it.
- **shared/schema.ts and protocol.ts** define validated inbound messages and typed server responses. Zod checks bounds, allowed keys and shapes at the server boundary. The client imports the palette separately to keep validation code out of the browser bundle.
- **client/replica.ts** owns the Lamport high-water mark via board.clock and the unacknowledged operations. **client/channel.ts** owns socket lifetime, retry and presence. **client/main.ts** handles DOM rendering and camera transforms. The camera and local drafts are private.
- **server/app.ts** handles joins, capabilities, liveness, fan-out and commit ordering. **server/storage.ts** seeds and snapshots boards. Empty rooms are evicted, not deleted from disk.

## Merge rules and invariants

Each operation names an object and a stamp (time, actor). Each page generates a random UUID actor. Local writes increment the largest observed counter. Receiving an operation takes the maximum counter; the next local event increments it. Counters measure logical order, not milliseconds. The same actor must never issue two different operations with the same counter.

| Operation | Merge |
| --- | --- |
| create | Supply all fields: kind, position, text, color and z. Each field independently keeps the larger stamp. |
| patch | Supply only changed fields. The position pair is one register, so a move cannot combine x from one drag and y from another. Kind cannot be patched. |
| delete | Replace the row with a permanent tombstone. Ignore all subsequent writes for that ID, even higher-clock writes. Recreating an object needs a fresh ID. |

Example: Alice writes text at (12,a) and Bob changes color at (12,b). Both survive. If Bob instead writes text, (12,b) wins the ASCII tie. Equal z values are sorted by object ID. An update before create stays invisible until kind arrives. Rows are keyed by ID; JSON key insertion order is not part of state.

**Why this converges:** for valid histories each register computes a maximum under a total order. Maximum is commutative, associative and idempotent. The clock also takes a maximum. A tombstone absorbs every write to that ID. Delivery order and duplicates therefore do not affect the resulting map once replicas have seen the same operations. A single Lamport counter costs less metadata than a vector but cannot distinguish concurrency from causality. This design chooses convergence, not conflict detection.

## Wire protocol and recovery

1. POST /boards returns the new board ID and edit capability. The client sets #board/token locally. URL fragments are not part of the HTTP request. The token travels in the first WebSocket join message. Only the server chooses the role.
2. A welcome carries the full snapshot, self, peers and role. Editors also receive the view token. There is no endpoint for upgrading a viewer. A second join on the same socket is rejected.
3. An editor applies an op optimistically and keeps it in a per-page outbox. After validation and authorization the server applies it, persists the next snapshot, publishes to other sockets and ACKs its stamp to the sender. Acknowledgment means committed, not necessarily the winning value. Before save succeeds, the in-memory room still points to the previous state.
4. On disconnect, retry backs off from 500 ms to 8 s. On welcome replace the replica with the snapshot, reapply pending operations and resend them with their original stamps. Lost ACKs cause duplicate delivery, not duplicate objects. No arbitrary replay window or operation-log cursor is required.
5. Presence is ephemeral. Cursor coordinates are board-relative and throttled during movement. Peer updates include selection. Close removes the peer; ping/pong detects stalled connections. A reconnect gets a new display identity but retains the page's Lamport actor. Slow sockets with large queued buffers are disconnected to resync.

Example client message (synthetic):

```json
{"type":"op","op":{"type":"patch","id":"card-7","stamp":{"actor":"a","time":42},"fields":{"position":{"x":80,"y":12},"color":"#ffe484"}}}
```

## Persistence and honest limits

- **Storage:** one JSON file per board in data/, including stamps, tombstones and both random 192-bit capabilities. A synchronous write to a sibling temporary file, file flush and rename replace the old snapshot before ACK. This makes normal process restart simple and inspectable. It is not a database transaction across boards, a backup, or a power-loss guarantee: there is no parent-directory fsync, corruption repair, migration or multi-process lock.
- **Offline:** the outbox lives in memory for the open tab. Keep it open until Synced. Reloading, closing or crashing before ACK can lose unsent work. No offline cold start. Uncommitted text and in-progress drags are not operations. For crash-safe local drafts, persist the actor, clock and outbox together transactionally before applying edits.
- **LWW:** concurrent whole-text changes overwrite each other. A far-ahead counter can dominate disconnected edits. Delete wins even over newer edits. No history or undo. A text sequence CRDT would change this tradeoff.
- **Trust:** capability links are bearer secrets, not accounts. Tokens are stored in plaintext on disk and in browser history; do not commit data/. Anyone with an edit link can forward it. The server validates inputs but trusts editors to issue unique stamps and reasonable clock values. No token rotation, origin policy, quotas, TLS, rate limiting or hostile-editor protection. Do not expose this demo publicly as-is.
- **Scale:** single process, no horizontal scaling. Synchronous O(board size) copying, serialization and file flush per edit block unrelated rooms first under write load. Large boards pay for full reconnect snapshots, sorting and DOM work. Dense rooms generate roughly quadratic cursor fan-out. Tombstones and inactive files never expire.

## Verification

```sh
npm test
npx playwright install chromium --only-shell
npm run smoke
```

Build before smoke. Unit and socket tests need no browser. Browser tests use headless Chromium and a temporary local server. All fixtures use isolated temporary directories and ephemeral ports; tests never touch demo boards.

- **tests/core.test.ts** uses a deterministic generator with replayable seeds, multiple independent actors, partial delivery, shuffled histories and duplicates. It compares full maps including versions, tombstones and clocks. Example assertions also check expected winners so a reducer that discards every operation cannot pass by convergence alone.
- **tests/server.test.ts** exercises real sockets, forged viewer writes, cross-board links, presence, invalid payloads, retries and restart.
- **tests/browser.ts** exercises independent browser contexts including clipboard sharing, deliberate disconnects, server removal and restoration, and reload.

## Interview discussion

- **What if the server crashes between rename and ACK?** The snapshot may already include the write. Replaying the same stamp is harmless. Retimestamping it could overwrite a legitimate competing edit.
- **Why not broadcast every drag event as a write?** It would amplify disk I/O. For smoother remote dragging, add lossy drag previews to presence and retain a single committed release.
- **What changes at scale?** Measure event-loop delay, commit latency, snapshot bytes, reconnect rate and pending socket bytes. Move commits to a serialized per-board append log with periodic checkpoints, batch presence, virtualize the viewport, then partition boards by owner. Simply adding a second server would introduce competing writers and split rosters.
- **Can tombstones be garbage-collected?** Not safely with arbitrarily old offline replicas. Introduce membership watermarks or an epoch protocol that forces stale replicas to rebase before reclaiming deletes.
