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

// Overview paths and markers are styled by a shared sheet. Check both the
// direct pipeline load and the Multi-Cycle entry points that import it.
const visual = new URL("../", import.meta.url);
const pipeline = await readFile(new URL("pipeline.html", visual), "utf8");
const sharedStyle = pipeline.match(/href="(css\/architecture-workbench\.css\?[^"]+)"/)[1];
for (const name of ["multi-cycle.html", "index.html"]) {
  const page = await readFile(new URL(name, visual), "utf8");
  const cycleStyle = page.match(/href="(css\/multi-cycle\.css\?[^"]+)"/)[1];
  const url = new URL(cycleStyle, visual);
  const css = await readFile(url, "utf8");
  const imported = css.match(/@import url\("([^"]*architecture-workbench\.css\?[^"]+)"\)/)[1];
  assert.equal(new URL(imported, url).href, new URL(sharedStyle, visual).href,
    name + " must load the same architecture stylesheet as pipeline.html");
}
