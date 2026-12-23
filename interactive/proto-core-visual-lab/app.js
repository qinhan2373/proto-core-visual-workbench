import { initCatalog } from "./catalog.js?v=soc-catalog-1";
import { initHome } from "./home.js?v=soc-a1";

initHome();

const catalog=initCatalog();
function restore() {
  let hash=location.hash;
  const isCatalog=/^#catalog(?:\/|$)/.test(hash);
  if(!isCatalog && hash!=="#home") hash="#home";
  if(hash!==location.hash) history.replaceState(null,"",hash);
  document.querySelector("#home-view").classList.toggle("hidden",isCatalog);
  document.querySelector("#catalog-view").classList.toggle("hidden",!isCatalog);
  document.querySelector("#catalog-side-nav").hidden=!isCatalog;
  document.querySelector("#breadcrumb-current").textContent=isCatalog?"模块列表":document.documentElement.lang==="en"?"Home":"首页";
  for(const link of document.querySelectorAll(".main-nav a")) {
    if(link.hash===(isCatalog?"#catalog/multi":"#home")) link.setAttribute("aria-current","page");
    else link.removeAttribute("aria-current");
  }
  if(isCatalog) catalog.open(hash); else catalog.leave();
}
const toggle=document.querySelector("#sidebar-collapse");
toggle.onclick=()=>{
  const small=document.body.classList.toggle("sidebar-collapsed");
  toggle.setAttribute("aria-expanded",String(!small));
  toggle.title=toggle.ariaLabel=small?"展开侧栏":"收起侧栏";
  toggle.textContent=small?"›":"‹";
};
document.querySelector("#catalog-view").addEventListener("click", event => {
  const tab=event.target.closest("a[data-catalog-page]");
  if (!tab || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (location.hash!==tab.hash) history.pushState(null,"",tab.hash);
  restore();
});
window.addEventListener("hashchange",restore);
restore();
