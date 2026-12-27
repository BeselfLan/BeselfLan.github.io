import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { Model } from "./model.ts";

const config = loadConfig(process.env);
const model = new Model({
  program: config.GPT2_PROGRAM,
  weights: config.GPT2_WEIGHTS,
});
const app = createApp({ config, model });
const server = app.listen(config.PORT, (err) => {
  // Express 5 hands listen errors to this callback instead of raising them.
  if (err) throw err;
  console.info(`gpt2 listening on ${config.PORT}`);
});
// Longer than Caddy keeps an idle connection, or a POST now and then meets one
// that has just been closed and becomes a 502.
server.keepAliveTimeout = 125_000;

// A container stop sends SIGTERM. With the connections and the child gone,
// Node has nothing left to do and ends.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => {
    server.close();
    server.closeAllConnections();
    void model.stop();
  });
}
