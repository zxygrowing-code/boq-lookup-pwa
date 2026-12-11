# 查价助手（iPhone 离线 PWA 版）

基于本地桌面端「型号报价定价自动化助手」的移动端查物料 / 查价伴侣应用，采用 **「极简空壳 HTTPS + 本地离线数据包导入」** 架构。

## 核心安全与隐私架构

- **纯静态空壳**：本仓库只包含 HTML / CSS / JS / PWA 清单与图标，**不包含任何产品库、价格数据、Excel 表格或 `.boqpack` 数据包**。
- **零网络上传**：手机端除首次加载本壳子静态资源外，不发起任何 API 请求、不接任何统计埋点；所有查询、解压与解密全部在 iPhone 本地完成。
- **本机 IndexedDB 存储**：导入的 `.boqpack` 数据仅缓存在当前 iPhone 的 IndexedDB 中，断网 / 飞行模式均可毫秒级查价。
- **可选口令加密**：桌面端导出时支持可选 AES-256-GCM 口令加密（默认关闭，需要通过微信/网盘中转时可勾选开启）。

---

## 一、GitHub 推送前安全检查（必做）

本仓库已内置严格 `.gitignore`（拦截 `data/`、`*.boqpack`、`*.xlsx`、`*.xls`、`*.csv`、`*_catalog.json` 等）。每次 `git push` 前，请先运行一键安检脚本：

```powershell
powershell -ExecutionPolicy Bypass -File .\check-safe-to-push.ps1
```

仅当提示 `[PASS]` 时再执行推送。

---

## 二、免费部署到 GitHub Pages（HTTPS）

1. 在 GitHub 新建一个仓库（例如 `boq-lookup-pwa`，设为 Public 即可免费启用 GitHub Pages；仓库中不含任何价格数据）。
2. 将本目录（`boq-mobile-pwa`）内文件推送到仓库 `main` 分支根目录：
   ```bash
   git init
   git add .
   git commit -m "init mobile lookup pwa shell"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/<仓库名>.git
   git push -u origin main
   ```
3. 打开仓库 **Settings → Pages**：
   - **Source**：选择 `Deploy from a branch`
   - **Branch**：选择 `main`、文件夹选择 `/ (root)`，点击 **Save**。
4. 等待约 1 分钟，即可获得专属 HTTPS 地址：
   `https://<你的用户名>.github.io/<仓库名>/`

---

## 三、桌面端导出与 iPhone 17 使用流程

### 1. 电脑桌面端导出离线数据包
1. 打开桌面端「型号报价定价自动化助手」。
2. 在 **「基础产品库管理」** 或 **「查物料 / 查价」** 顶部点击 **「📱 导出手机离线数据包」**。
3. （可选）如果通过微信文件传输助手/邮箱/网盘中转，建议勾选 **「口令保护（AES-256 加密）」**；默认不加密（仅 Gzip 压缩）。
4. 点击导出，本地生成 `PricePack_YYYYMMDD_HHMM.boqpack`（约 2 MB）。

### 2. iPhone 安装到主屏幕（推荐）
1. 用 **iPhone Safari** 打开你的 GitHub Pages 地址。
2. 点击底部 **「分享」按钮** → **「添加到主屏幕」** → 点击 **「添加」**。
3. 之后**从桌面「查价助手」图标打开**（全屏独立运行，且可避免 iOS 普通 Safari 标签页 7 天自动清理本地存储）。

### 3. 导入与更新数据包
1. 把 `.boqpack` 传到 iPhone（隔空投送 / iCloud Drive / 微信 →「用其他应用打开」→「存储到文件」）。
2. 在「查价助手」里点击 **「数据包 → 导入 / 覆盖更新数据包」**，选中该 `.boqpack` 文件（若导出时设了口令，输入一次口令即可）。
3. 后续底库每周更新时，桌面端重新导出新包，手机端再次点击导入即可 **一键无缝覆盖更新**。
