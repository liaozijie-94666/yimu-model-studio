/* 衣模 YIMU — 站点运行配置
   apiBase 留空 = 演示模式（结果用示例图代替）
   填入接口地址后，工作台会把请求 POST 到 apiBase + /tryon
   "/api" = 同源函数（Cloudflare Pages Worker 已内置 /api/tryon、/api/health）

   supabaseUrl / supabaseAnonKey 留空 = 不启用云端存档：
   生成记录只存在本机浏览器（IndexedDB），不接登录模块。
   接入步骤见 README「Supabase 存档与登录」一节。 */
window.YIMU_CONFIG = {
  apiBase: (window.YIMU_DESKTOP && window.YIMU_DESKTOP.apiBase) || "/api",
  maxGarments: 5,
  maxFileMB: 8,
  maxEdge: 1600,
  supabaseUrl: "https://gnzdyabwcxectkymelqj.supabase.co",
  supabaseAnonKey: "sb_publishable_pv3Y8Tmtpe0GF2pTZVvVGA_4o1uHvHa"
};
