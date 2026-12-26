/**
 * The real build in dist/, served so a test can deploy over it (spec 43 §B).
 *
 * `vite preview` serves one build forever. Here each deploy gives the shell and
 * sw.js a new build id and the app's own scripts (the entry and the on-demand
 * panel, which import each other) new names, and, like the live host, stops
 * serving the scripts of the build before.
 */
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";

const TYPES: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};
const SCRIPTS = /\b((?:main|TrekDetail)-[\w-]{8})\.js/g;

export interface Deploys {
  url: string;
  /** Put a build live. With `broken`, its scripts cannot be fetched. */
  deploy(id: string, opts?: { broken?: boolean }): void;
  /** How many times a broken script was asked for. */
  refused(): number;
  close(): Promise<void>;
}

export async function serveDeploys(first: string): Promise<Deploys> {
  let live = first;
  let broken = false;
  let refused = 0;

  const read = async (path: string): Promise<Buffer | string> => {
    const file = path.endsWith("/") ? `${path}index.html` : path;
    const script = /^(assets\/.+)--(\w+)\.js$/.exec(file);
    if (script) {
      if (script[2] !== live) throw new Error("an earlier build");
      if (broken) {
        refused++;
        throw new Error("signal lost");
      }
      const code = await readFile(join("dist", `${script[1]}.js`), "utf8");
      return code.replace(SCRIPTS, `$1--${live}.js`);
    }
    const body = await readFile(join("dist", file));
    if (file === "index.html") {
      return body
        .toString()
        .replace(SCRIPTS, `$1--${live}.js`)
        .replace(/(name="trailward-build" content=")[^"]*/, `$1${live}`);
    }
    if (file === "sw.js") {
      return body.toString().replace(/const BUILD = "[^"]*"/, `const BUILD = "${live}"`);
    }
    return body;
  };

  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname.replace(/^\/trailward\//, "");
    read(path || "index.html").then(
      (body) => {
        const type = TYPES[extname(path) || ".html"] ?? "application/octet-stream";
        // As Pages does. The browser may reuse a shell for ten minutes, even offline.
        res.writeHead(200, { "content-type": type, "cache-control": "max-age=600" }).end(body);
      },
      () => res.writeHead(404).end(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/trailward/`,
    deploy: (id, opts = {}) => {
      live = id;
      broken = opts.broken ?? false;
    },
    refused: () => refused,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
