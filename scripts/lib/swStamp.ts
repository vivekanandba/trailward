/**
 * The build id shared by the app shell and its service worker (spec 43 §B).
 *
 * A browser finds an update by comparing sw.js byte for byte. Unstamped it was
 * the same file on every deploy, so no update was ever found, nobody was told,
 * and the activate handler that prunes old assets never ran again.
 *
 * The id is taken from the hashed asset URLs the shell references, so it is
 * the same for the same code and moves only when the app does. The commit SHA
 * or the build time would move on every weekly data deploy, which needs no
 * reload: data reaches an open app on its own (spec 43 §A).
 */
import { createHash } from "node:crypto";

const ASSET_RE = /\/trailward\/assets\/[^"' )]+/g;
const PLACEHOLDER = 'const BUILD = "dev";';

/** 12 hex characters naming the code in this built index.html. */
export function buildId(shellHtml: string): string {
  const assets = [...new Set(shellHtml.match(ASSET_RE) ?? [])].sort();
  if (assets.length === 0) throw new Error("[sw] the built shell references no hashed assets");
  return createHash("sha256").update(assets.join("\n")).digest("hex").slice(0, 12);
}

/** sw.js carrying the id. Refuses a worker it cannot stamp. */
export function stampWorker(source: string, id: string): string {
  const parts = source.split(PLACEHOLDER);
  if (parts.length !== 2) {
    throw new Error(`[sw] expected one placeholder \`${PLACEHOLDER}\`, found ${parts.length - 1}`);
  }
  return parts.join(`const BUILD = "${id}";`);
}

/** index.html carrying the id, so a page can tell which build it is. */
export function markShell(shellHtml: string, id: string): string {
  if (!shellHtml.includes("</head>")) throw new Error("[sw] the built shell has no </head>");
  return shellHtml.replace(
    "</head>",
    `    <meta name="trailward-build" content="${id}" />\n  </head>`,
  );
}
