import { catalog } from "./catalog-model.js?v=reader-b2";
import { renderSymbol } from "./module-symbols.js?v=reader-b2";

export function initHome() {
  if (document.documentElement.lang === "en") {
    for (const el of document.querySelectorAll("[data-home-en]")) {
      el.firstChild.textContent = el.dataset.homeEn + (el.childElementCount ? " " : "");
    }
  }
  for (const element of document.querySelectorAll("[data-home-symbol]")) {
    const module = catalog.find(
      (entry) => entry.id === element.dataset.homeSymbol,
    );
    element.innerHTML = renderSymbol(module, { labels: false });
  }
}
