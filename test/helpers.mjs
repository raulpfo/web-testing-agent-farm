import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDemoServer } from "../examples/demo-site/server.mjs";

/** Starts the demo site on a free port. Returns { url, close, stats() }. */
export async function startDemoSite() {
  const server = createDemoServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    stats: async () => (await fetch(url + "/__stats")).json(),
    close: () => new Promise((r) => server.close(r)),
  };
}

// The tests must not depend on the library of whoever runs them (~/.web-testing-agent-farm/library.json).
process.env.FARM_LIBRARY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "farm-lib-")), "library.json");
fs.writeFileSync(process.env.FARM_LIBRARY, "{}");
