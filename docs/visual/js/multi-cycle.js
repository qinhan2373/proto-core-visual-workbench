import { startArchitectureWorkbench } from "./architecture-workbench.js";
import { multiCycle } from "./multi-architecture.js";

startArchitectureWorkbench(multiCycle).catch(error => {
  const target = document.getElementById("status") ?? document.getElementById("boot");
  target.textContent = "架构加载失败 · " + error.message;
  console.error(error);
});
