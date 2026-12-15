/* 衣模 YIMU — 渲染进程预加载脚本
   在页面脚本运行前注入桌面环境标识与云端接口地址；
   页面通过 window.YIMU_DESKTOP 识别自己运行在桌面应用内。 */
const { contextBridge, ipcRenderer } = require("electron");

const CLOUD_ORIGIN = "https://yimu-model-studio.pages.dev";
const CLOUD_API = CLOUD_ORIGIN + "/api";

// 备用：把接口基址写进本机存储，工作台健康检查与生成请求会优先读取
try {
  window.localStorage.setItem("yimu.apiBase", CLOUD_API);
} catch (e) {
  /* 存储不可用时忽略，config.js 仍会读取 YIMU_DESKTOP.apiBase */
}

contextBridge.exposeInMainWorld("YIMU_DESKTOP", {
  isDesktop: true,
  apiBase: CLOUD_API,
  cloudOrigin: CLOUD_ORIGIN,
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke("app:getInfo")
});
