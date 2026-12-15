# 衣模 YIMU — 一键部署到 Cloudflare Pages
# 用法：
#   $env:CLOUDFLARE_API_TOKEN="你的token"; pwsh -File tools\deploy-cf.ps1 -AccountId "32位账号ID"
# 或者：
#   pwsh -File tools\deploy-cf.ps1 -Token "你的token" -AccountId "32位账号ID"
#
# 说明：只授了 Account → Cloudflare Pages → Edit 的最小权限 token，
#       调用 /accounts 会返回空数组（token 没有账号读取权限），所以本脚本
#       优先用 -AccountId 参数；没传时才尝试从 API 读，读不到会明确提示你
#       去 dashboard 地址栏复制那串 32 位十六进制。
#
# token 与账号 ID 只在当前进程的环境变量里用，不写入任何文件。

param(
  [string]$Token = $env:CLOUDFLARE_API_TOKEN,
  [string]$AccountId = $env:CLOUDFLARE_ACCOUNT_ID,
  [string]$Project = "yimu-model-studio",
  [string]$Branch = "main"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not $Token) {
  Write-Host "缺少 token。先设置环境变量 CLOUDFLARE_API_TOKEN，或用 -Token 传入。" -ForegroundColor Yellow
  exit 1
}
$env:CLOUDFLARE_API_TOKEN = $Token

Write-Host "[1/4] 打包 dist/ ..." -ForegroundColor Cyan
node "tools\build-cf.js"
if ($LASTEXITCODE -ne 0) { Write-Host "构建失败" -ForegroundColor Red; exit 1 }

Write-Host "[2/4] 确定账号 ID ..." -ForegroundColor Cyan
if ($AccountId) {
  Write-Host ("      使用传入的账号：" + $AccountId)
} else {
  try {
    $accounts = Invoke-RestMethod -Uri "https://api.cloudflare.com/client/v4/accounts" -Headers @{ Authorization = "Bearer $Token" } -TimeoutSec 25
    if ($accounts.result -and $accounts.result.Count -gt 0) {
      $AccountId = $accounts.result[0].id
      Write-Host ("      从 API 读到账号：" + $accounts.result[0].name)
    }
  } catch { }
  if (-not $AccountId) {
    Write-Host "      这个 token 没有账号读取权限（Pages:Edit 不含 Account:Read）。" -ForegroundColor Yellow
    Write-Host "      去 dash.cloudflare.com 打开 Workers & Pages，地址栏里 / 后面那段 32 位十六进制就是账号 ID，" -ForegroundColor Yellow
    Write-Host "      然后加参数重跑： pwsh -File tools\deploy-cf.ps1 -AccountId <32位ID>" -ForegroundColor Yellow
    exit 1
  }
}
$env:CLOUDFLARE_ACCOUNT_ID = $AccountId

$wrangler = Join-Path $env:USERPROFILE "cf-tool\node_modules\wrangler\bin\wrangler.js"
if (-not (Test-Path -LiteralPath $wrangler)) {
  Write-Host "找不到 wrangler：" -ForegroundColor Red; Write-Host $wrangler
  Write-Host "安装： npm install wrangler@3 --prefix `"$env:USERPROFILE\cf-tool`""
  exit 1
}

Write-Host "[3/4] 创建（或复用）Pages 项目 ..." -ForegroundColor Cyan
node $wrangler pages project create $Project --production-branch=$Branch 2>&1 | ForEach-Object { "      $_" }

Write-Host "[4/4] 上传部署 ..." -ForegroundColor Cyan
node $wrangler pages deploy "dist" --project-name=$Project --branch=$Branch --commit-dirty=true

Write-Host ""
Write-Host ("完成，线上地址： https://" + $Project + ".pages.dev") -ForegroundColor Green
Write-Host ("接口自检：       https://" + $Project + ".pages.dev/api/health")
