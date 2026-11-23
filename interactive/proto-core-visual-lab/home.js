import { catalog } from "./catalog-model.js";
import { renderSymbol } from "./module-symbols.js";

export function initHome() {
  for (const element of document.querySelectorAll("[data-home-symbol]")) {
    const module = catalog.find(
      (entry) => entry.id === element.dataset.homeSymbol,
    );
    element.innerHTML = renderSymbol(module, { labels: false });
  }
}
