import { catalog } from "./catalog-model.js?v=5e832a8284d1e9ce";
import { renderSymbol } from "./module-symbols.js?v=5e832a8284d1e9ce";

export function initHome() {
  for (const element of document.querySelectorAll("[data-home-symbol]")) {
    const module = catalog.find(
      (entry) => entry.id === element.dataset.homeSymbol,
    );
    element.innerHTML = renderSymbol(module, { labels: false });
  }
}
