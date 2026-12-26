/**
 * Names the build's on-demand files in the app shell (spec 43 §A).
 *
 * The service worker precaches what index.html references, and prunes the rest.
 * A chunk reached only by import() is in neither list: opening a trek offline
 * would fail. A <meta>, not a prefetch link, because the browser must not fetch
 * these yet: the app decides when, and `check:size` must not count them as part
 * of the first paint. Space-separated, which is where the worker's scan stops.
 */

/** The parts of a Rollup bundle entry this reads. */
export interface BuiltFile {
  type: "chunk" | "asset";
  imports?: string[];
  dynamicImports?: string[];
  viteMetadata?: { importedCss: Set<string>; importedAssets: Set<string> };
}

/** Every file reached only by import() from `entry`, sorted. */
export function onDemandFiles(bundle: Record<string, BuiltFile>, entry: string): string[] {
  const reach = (start: string, follow: (f: BuiltFile) => string[]): Set<string> => {
    const seen = new Set<string>();
    const walk = (name: string): void => {
      if (seen.has(name) || !bundle[name]) return;
      seen.add(name);
      for (const next of follow(bundle[name])) walk(next);
    };
    walk(start);
    return seen;
  };
  const eager = (f: BuiltFile): string[] => [
    ...(f.imports ?? []),
    ...(f.viteMetadata?.importedCss ?? []),
    ...(f.viteMetadata?.importedAssets ?? []),
  ];
  const first = reach(entry, eager);
  const all = reach(entry, (f) => [...eager(f), ...(f.dynamicImports ?? [])]);
  return [...all].filter((name) => !first.has(name)).sort();
}

export function nameOnDemandFiles(shellHtml: string, files: string[], base: string): string {
  if (files.length === 0) return shellHtml;
  if (!shellHtml.includes("</head>")) throw new Error("[build] the shell has no </head>");
  const urls = files.map((f) => base + f).join(" ");
  return shellHtml.replace(
    "</head>",
    `    <meta name="trailward-on-demand" content="${urls}" />\n  </head>`,
  );
}
