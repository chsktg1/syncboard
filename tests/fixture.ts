import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { createApp } from "../server/app.js";

export async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "syncboard-"));
  async function start(port = 0) {
    const app = createApp(dir);
    app.server.listen(port, "127.0.0.1");
    await once(app.server, "listening");
    const addr = app.server.address();
    if (!addr || typeof addr === "string") throw Error("No port");
    return { url: "http://127.0.0.1:" + addr.port, close: app.close };
  }
  let app = await start();
  return {
    get url() {
      return app.url;
    },
    async restart(duringOutage?: () => Promise<void>) {
      const port = Number(new URL(app.url).port);
      await app.close();
      try {
        await duringOutage?.();
      } finally {
        app = await start(port);
      }
    },
    async cleanup() {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
