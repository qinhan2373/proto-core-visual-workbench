import { initCatalog } from "./catalog.js?v=5e832a8284d1e9ce";
import { initHome } from "./home.js?v=5e832a8284d1e9ce";

initHome();

const dev=document.documentElement.hasAttribute("data-development") && new URLSearchParams(location.search).get("dev")==="1";
const catalog=initCatalog({allowSingle:dev});
if(dev){
  const tab=document.createElement("a");
  tab.href="#catalog/single-issue";
  tab.dataset.catalogPage="single-issue";
  tab.textContent="Single-Issue";
  document.querySelector(".catalog-pages").append(tab);
}
function restore() {
  let hash=location.hash;
  const isCatalog=/^#catalog(?:\/|$)/.test(hash);
  if(!isCatalog && hash!=="#home") hash="#home";
  if(!dev && /^#catalog\/single-issue(?:\/|$)/.test(hash)) hash="#catalog/multi";
  if(hash!==location.hash) history.replaceState(null,"",hash);
  document.querySelector("#home-view").classList.toggle("hidden",isCatalog);
  document.querySelector("#catalog-view").classList.toggle("hidden",!isCatalog);
  document.querySelector("#catalog-side-nav").hidden=!isCatalog;
  document.querySelector("#breadcrumb-current").textContent=isCatalog?"模块列表":"首页";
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
window.addEventListener("hashchange",restore);
restore();
