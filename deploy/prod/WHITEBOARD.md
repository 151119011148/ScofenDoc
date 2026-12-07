# 可编辑画板

文档正文输入 `/画板`（或 `/huaban`）插入画板，点击“开始绘制画板”或“编辑”进入绘图界面，点击“保存并返回”保存源图与 PNG 预览。支持下载 `.drawio` 源图和 PNG；Word、打印/PDF 使用预览；Markdown 保留 `drawio` 源码与预览，重新导入后仍可编辑。

编辑器是自托管的 [draw.io](https://github.com/jgraph/drawio)，不是飞书的专有组件。固定版本 `v32.8.2`，上游许可证见 [LICENSE](https://github.com/jgraph/drawio/blob/v32.8.2/LICENSE)。编辑器运行在无同源权限的 sandbox iframe 内，不接收用户登录凭证。用户画板数据保存在现有 Yjs 文档中，受文档权限、版本历史、回收与副本机制管理。

同一画板使用版本校验保存；其他人已保存或文档版本已切换时返回冲突，保留当前编辑窗口并允许下载草稿。当前不提供画板内部的多人实时共同绘制。每项源图/预览最多 1 MiB 字符，PNG 解码后最多 768 KiB、1600 万像素，超限会提示精简画板。

## 部署

1. 在服务器执行 `bash deploy/prod/install-drawio.sh`，安装到 `/var/www/scofendoc/drawio/v32.8.2/`。脚本验证固定 SHA-256；可预先把上游 `draw.war` 放到 `/var/tmp/scofendoc-drawio-v32.8.2.war`。
2. 发布 Java 后端、协同服务与前端，应用 `scofendoc.locations` 的画板静态目录规则并检查 Nginx 配置。`deploy.sh` 已包含安装步骤，并在同步前端时保留 `/drawio/`。
3. 验证 `/scofendoc/drawio/v32.8.2/index.html` 返回 HTML，缺失画板资源返回 404，静态资源带 `Access-Control-Allow-Origin: *`。此响应头只用于编辑器静态目录。

本地开发需要将同版本 WAR 的静态文件解压到 `frontend/public/drawio/v32.8.2/`，排除 `WEB-INF`、`META-INF`、JSP/Java/Class 文件。此目录不提交 Git。构建前先准备资源，或生产环境使用独立安装脚本。

## 验证

- `node --test collab/whiteboards.test.js`
- `frontend`: `node node_modules/vue-tsc/bin/vue-tsc.js -b`
- `backend`: `mvn -DskipTests package`
- 隔离的后端、协同服务、数据库和 Vite 启动后执行 `node tools/verify-browser/whiteboard-check.cjs`。默认 API `19281`、UI `15193`；可用 `API_BASE`、`UI_BASE`、`CHROME_PATH` 覆盖。该脚本会创建测试账号/文档，只用于隔离环境，测试真实编辑器、权限、冲突、历史恢复、副本与导出。
