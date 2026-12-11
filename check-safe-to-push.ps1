# check-safe-to-push.ps1 — GitHub 推送前本地安全扫描脚本
# 检查是否存在任何价格数据、离线数据包、Excel 表格、大文件或敏感 JSON 字段

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

$ForbiddenDirs = @("data")
$ForbiddenExts = @(".boqpack", ".xlsx", ".xls", ".xlsm", ".csv", ".gz", ".enc", ".zip", ".7z", ".rar")
$ForbiddenJsonNames = @("country_catalog.json", "master_catalog.json", "status_catalog.json", "distribution_rules.json")
$MaxFileBytes = 512 * 1024
$PriceKeywords = @('"fobC"', '"minP"', '"areaP"', '"stdP"', '"accountRecords"', '"FOB C(USD)"')

$Issues = New-Object System.Collections.Generic.List[string]
$ScannedCount = 0

Get-ChildItem -Path $Root -Recurse -Force | ForEach-Object {
    $full = $_.FullName
    $rel = $full.Substring($Root.Length).TrimStart('\', '/')
    if (-not $rel) { return }

    # 跳过 .git 目录本身
    if ($rel -match '(^|[\\/])\.git([\\/]|$)') { return }

    if ($_.PSIsContainer) {
        $dirName = $_.Name.ToLowerInvariant()
        if ($ForbiddenDirs -contains $dirName) {
            $Issues.Add("[禁止目录] $rel")
        }
        return
    }

    $ScannedCount++
    $ext = $_.Extension.ToLowerInvariant()
    $nameLow = $_.Name.ToLowerInvariant()

    if ($ForbiddenExts -contains $ext) {
        $Issues.Add("[禁止后缀] $rel ($ext)")
    }
    if (($ForbiddenJsonNames -contains $nameLow) -or ($nameLow -match '_(catalog|meta|prev)\.json$')) {
        $Issues.Add("[禁止数据文件] $rel")
    }
    if ($_.Length -gt $MaxFileBytes) {
        $kb = [Math]::Round($_.Length / 1024.0, 1)
        $Issues.Add("[文件过大 > 512KB] $rel (${kb} KB)")
    }

    if ($ext -eq ".json" -or $ext -eq ".webmanifest") {
        try {
            $raw = [System.IO.File]::ReadAllText($full, [System.Text.Encoding]::UTF8)
            foreach ($kw in $PriceKeywords) {
                if ($raw.IndexOf($kw, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
                    $Issues.Add("[疑似含价格字段 $kw] $rel")
                    break
                }
            }
        } catch {
            $Issues.Add("[无法读取校验 JSON] $rel : $($_.Exception.Message)")
        }
    }
}

Write-Host "========================================" -ForegroundColor Cyan
Write-Host " 查价助手 PWA 推送前安全安检" -ForegroundColor Cyan
Write-Host " 扫描目录: $Root" -ForegroundColor Gray
Write-Host " 已扫描文件数: $ScannedCount" -ForegroundColor Gray
Write-Host "========================================" -ForegroundColor Cyan

if ($Issues.Count -gt 0) {
    Write-Host "`n[拦截] 发现 $($Issues.Count) 项安全风险，严禁推送到 GitHub：" -ForegroundColor Red
    foreach ($item in $Issues) {
        Write-Host "  - $item" -ForegroundColor Red
    }
    exit 1
}

Write-Host "`n[PASS] 未发现任何价格数据、Excel、数据包或超大文件，可安全推送到 GitHub！" -ForegroundColor Green
exit 0
