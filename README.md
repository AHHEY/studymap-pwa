# StudyMap · 智图复习本（PWA 手机复习 App）

一个零依赖、纯静态、离线可用的移动端优先复习 App，把你的思维导图、易错纠错、高频考点、对比速查表、记忆闪卡、自测刷题和个人笔记打包进手机。

## 目录结构

- `index.html` / `styles.css`：移动端优先界面壳与深浅色主题
- `manifest.webmanifest` / `sw.js` / `icons/`：PWA 桌面图标与离线缓存
- `js/storage.js`：本地书库、学习进度、星标、备注、错题本与备份恢复
- `js/importer.js`：统一导入器（支持 JSON 知识包、备份 JSON、` ```json ` 代码块、Markdown 大纲）
- `js/mindmap.js`：支持双指缩放、拖拽平移、搜索与节点定位的交互导图引擎
- `js/app.js`：五大底部标签页主逻辑
- `data/ch5-sql.json`：内置示例包（第5章 SQL 数据更新与查询，含批注纠错、对比表、10 张闪卡、10 道自测题）
- `PACK_SCHEMA.md`：以后生成新章节知识包时使用的统一格式说明

## 一、在电脑启动并让手机局域网预览

在 `e:\workspace\Antig\studymap-pwa` 目录下运行：

```powershell
python -m http.server 8787 --bind 0.0.0.0
```

然后让手机和电脑连同一个 Wi-Fi，在手机浏览器打开：

```text
http://<电脑的局域网IP>:8787
```

（用 `ipconfig` 查看电脑的 IPv4 地址即可。）

> 注意：iOS Safari / Android Chrome 的 **Service Worker 离线缓存和“安装到主屏幕”** 完整特性要求 `HTTPS` 或 `localhost`。局域网 HTTP 可以正常预览和使用全部功能，想要离线安装到桌面建议走下面免费的 HTTPS 托管方式。

## 二、部署成公网 HTTPS 网址（推荐，免开电脑）

### 方式 A：Cloudflare Pages（最快，国内访问一般不错）
1. 注册并登录 Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Upload assets**；
2. 运行 `npm run build:www`，只上传生成的 `www/`，不要上传项目目录、私人资料或签名文件。
3. 部署完会得到一个 `https://xxx.pages.dev` 网址。

### 方式 B：GitHub Pages（最稳，方便以后直接更新）
1. 建立公开站点仓库，只发布 `npm run build:www` 生成的 `www/` 目录内的文件。
2. 打开仓库 **Settings → Pages**，Source 选择 `Deploy from a branch`，分支选 `main` / `/ (root)`，保存；
3. 约 1 分钟后得到 `https://<用户名>.github.io/<仓库名>/`。

## 三、把网址安装到手机桌面

- **Android（Chrome / Edge / 夸克等）**：打开网址 → 浏览器菜单（或右上角「安装 App」按钮）→ **添加到主屏幕 / 安装应用**。
- **iPhone（Safari）**：用 Safari 打开网址 → 点击底部 **分享** 按钮 → **添加到主屏幕** → 以后点图标就能全屏打开。

## 四、用 GitHub Actions 云端一键打包 Android APK（无需装 Android Studio）

仓库已经内置了 `package.json`、`capacitor.config.json`、`scripts/prepare-www.mjs` 和 `.github/workflows/build-apk.yml`：

1. 在仓库 Actions Secrets 中设置 `STUDYMAP_KEYSTORE`（Base64 编码的 PKCS12，别名 studymap）及 `STUDYMAP_STORE_PASSWORD`（密钥与库使用相同密码）。后续版本需要沿用这份签名。
2. 推送源代码、锁文件、测试和工作流到 main，提交前检查文件清单，排除 private-packs、个人备份和密钥。
3. 打开仓库的 **Actions** 标签页，会自动开始运行 **Build Android APK**（也可以点进去手动点 **Run workflow**）；
4. 等大约 3~5 分钟变成绿色对勾后，点进这次运行记录 → 在页面底部 **Artifacts** 里下载 `StudyMap-Android-APK`；
5. 解压安装 `StudyMap-Plus.apk`。智图复习+ 使用独立包名，可与旧版并存。先从旧版「进度」导出完整 JSON，再在新版「进度」导入，核实资料后再考虑卸载旧版。若旧版无法导出，请保留旧版。

> 说明：App 已自动在原生 Capacitor 环境跳过 Service Worker 注册；以后增加新章节**不需要重新打 APK**，直接在 App 里点 **书库 → ＋ 导入新大纲** 导入即可。

## 五、以后怎么导入新章节？

1. 打开 App 点 **书库 → ＋ 导入新大纲 → 复制 AI 提示词**；
2. 把提示词连同新章节的讲义照片或笔记发给任意 AI，它就会输出规范的 ` ```json ... ``` ` 知识包；
3. 回到手机 App 的导入弹窗，直接粘贴进去（或选择 `.json` / `.md` 文件），点 **解析并导入** 即可！

> 所有自定义知识包、掌握进度、星标、个人备注和错题本都保存在本机浏览器 / App 本地存储里，换手机或卸载重装前记得在 **进度 → 导出完整备份 JSON** 留一份备份。
