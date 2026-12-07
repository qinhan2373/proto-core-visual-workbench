// Resolve the local module graph as the browser would, including import-map aliases.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";

for (const name of ["multi-cycle", "pipeline"]) {
  const page = new URL("../" + name + ".html", import.meta.url);
  const html = await readFile(page, "utf8");
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  const aliases = new Map(Object.entries(map).map(([key, value]) =>
    [new URL(key, page).href, new URL(value, page).href]));
  const entry = html.match(/<script type="module" src="([^"]+)"/)[1];
  const pending = [new URL(entry, page).href], versions = new Map();
  while (pending.length) {
    const request = pending.pop(), url = new URL(aliases.get(request) ?? request);
    const file = fileURLToPath(url);
    if (versions.has(file)) {
      assert.equal(versions.get(file), url.search, name + " loads two versions of " + file);
      continue;
    }
    versions.set(file, url.search);
    const source = await readFile(file, "utf8");
    for (const dependency of source.matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*)["'](\.[^"']+)["']/g))
      pending.push(new URL(dependency[1], url).href);
  }
  console.log(name + ": " + versions.size + " reachable modules, one version per file");
}
