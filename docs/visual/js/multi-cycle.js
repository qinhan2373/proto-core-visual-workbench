import { startArchitectureWorkbench } from "./architecture-workbench.js?v=pd-visible-row-1";
import { multiCycle } from "./multi-architecture.js?v=5e832a8284d1e9ce";

startArchitectureWorkbench(multiCycle).then(() => document.getElementById("boot")?.remove()).catch(error => {
  const target = document.getElementById("boot") ?? document.getElementById("status");
  target.classList.add("load-error");
  target.textContent = "架构加载失败 · " + error.message;
  console.error(error);
});
