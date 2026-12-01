# HTTPS 与私密图片上线

为实际域名配置 DNS 和证书。复制 `scofendoc-https.conf.example` 为独立的 Nginx server 配置，替换其中的域名和证书路径。用 `nginx -t` 检查后加载。前端按访问协议自动选择 WSS。旧 IP 入口如与其他站点共用，单独在旧 server 中为 ScofenDoc 路径设置到新域名的重定向，保留原路径和查询参数。

## 历史图片切换

新图存放在附件目录下的 `_images`，由文档权限控制。历史静态文件留在原存储目录，登记后由后端按照原始文档引用提供读取。已备份的历史图片仍可随数据目录恢复。

1. 用 `backup.sh create` 备份。安排维护窗口，停止用户访问及导入，先停止后端，再停止协同服务并等待写入落盘。
2. 将新版 `collab/register-legacy-images.js` 和 `collab/document-content.js` 放在服务器协同目录中，与已有 Yjs 依赖一起使用。从数据库导出未永久删除的文档房间，再执行下例生成登记 SQL。软删除的文档也要登记，恢复后才能读取原图。
3. 核对命令成功后将登记 SQL 导入同一数据库。脚本扫描当前正文和保留的历史快照，并预建历史图片登记表。Flyway 会在启动新版后端时继续完成 V7 的剩余迁移。
4. 从项目根目录执行 `SECURE_MEDIA_READY=1 ./deploy/prod/deploy.sh all`。新版 Nginx 会关闭 `/scofendoc/files/` 的静态读取。验证有权用户能看见新旧图片，读者不能上传，撤销权限后无法重新取图，旧公开地址返回 404。验收后恢复用户访问。
5. 以后从可信存档批量导入历史图片时，在管理员控制的停写窗口将对应文档的房间清单交给登记脚本。用户在正文中填写历史路径不能自行新增登记。

```bash
mysql --defaults-extra-file=/root/scofendoc-mysql.cnf --batch --raw --skip-column-names scofen_doc \
  -e 'SELECT id,collab_key FROM doc WHERE purged=0' > /path/to/rooms.tsv
node /opt/scofendoc/collab/register-legacy-images.js /opt/scofendoc/collab/data \
  < /path/to/rooms.tsv > /path/to/legacy-images.sql
mysql --defaults-extra-file=/root/scofendoc-mysql.cnf scofen_doc < /path/to/legacy-images.sql
```

生产申请证书和切换 DNS 需使用实际域名。先在隔离实例演练，恢复时要一起恢复数据库、协同数据、附件和旧图片目录。
