import { createApp } from "./app.js";
const port = Number(process.env.PORT ?? 3000);
const app = createApp(process.env.DATA_DIR ?? "data");
app.server.listen(port, "127.0.0.1", () =>
  console.log("Syncboard: http://127.0.0.1:" + port),
);
