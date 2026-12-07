#!/usr/bin/env bash
# ============================================================================
# 一键发布「scofenDoc」到生产环境
#
# 用法（在本机项目根目录执行）：
#   ./deploy/prod/deploy.sh             # 全量发布
#   ./deploy/prod/deploy.sh frontend    # 只发前端
#   ./deploy/prod/deploy.sh backend     # 只发后端
#   ./deploy/prod/deploy.sh collab      # 只发协同服务
#
# 前置条件：本机能免密 ssh 到 $HOST；服务器已装 JDK17 / Node20 / Maven / MySQL8。
# ============================================================================
set -euo pipefail

HOST="${HOST:-root@47.117.110.143}"
PUBLIC_BASE="${PUBLIC_BASE:-/scofendoc/}"
SSH="ssh -o BatchMode=yes"
TARGET="${1:-all}"

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$PROJECT_ROOT"

log() { printf '\n\033[1;36m==> %s\033[0m\n' "$1"; }

check_legacy_images() {
  if $SSH "$HOST" 'grep -Fq "return 404; # private document images" /etc/nginx/conf.d/scofendoc.locations 2>/dev/null'; then
    return
  fi
  if $SSH "$HOST" 'test -d /var/www/scofendoc-files && test -n "$(find /var/www/scofendoc-files -type f -print -quit)"'; then
    if [[ "$TARGET" != all || "${SECURE_MEDIA_READY:-}" != 1 ]]; then
      echo "首次启用私密图片前，请按 deploy/prod/SECURE-MEDIA.md 登记历史图片，然后执行全量发布。" >&2
      exit 1
    fi
  fi
}

deploy_frontend() {
  $SSH "$HOST" 'bash -s' < deploy/prod/install-drawio.sh
  log "构建前端（base=${PUBLIC_BASE}）"
  # MSYS_NO_PATHCONV=1：在 Git Bash 下避免把 /scofendoc/ 误转成 Windows 路径（会生成错误的 /C:/... 资源地址）
  ( cd frontend && MSYS_NO_PATHCONV=1 VITE_BASE="${PUBLIC_BASE}" npm run build )

  log "上传静态产物到 /var/www/scofendoc"
  rsync -az --delete --exclude /drawio/ -e "$SSH" frontend/dist/ "$HOST:/var/www/scofendoc/"
}

deploy_collab() {
  log "上传协同服务源码"
  rsync -az --exclude node_modules --exclude data -e "$SSH" collab/ "$HOST:/opt/scofendoc/collab/"

  log "安装协同服务依赖"
  $SSH "$HOST" 'cd /opt/scofendoc/collab && npm install --omit=dev --registry=https://registry.npmmirror.com 2>&1 | tail -3'
}

deploy_backend() {
  log "上传后端源码"
  rsync -az --exclude target -e "$SSH" backend/ "$HOST:/opt/scofendoc/src-backend/"

  log "服务器上构建 JAR（跳过测试）"
  $SSH "$HOST" 'bash -s' <<'EOS'
set -e
export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-17.0.20.0.8-1.1.0.2.1.al8.x86_64
export PATH=$JAVA_HOME/bin:/opt/maven/bin:$PATH
cd /opt/scofendoc/src-backend
MAVEN_OPTS="-Xmx400m -XX:MaxMetaspaceSize=192m" mvn -q -B -DskipTests clean package
cp target/scofen-doc-backend-0.1.0.jar /opt/scofendoc/app/scofen-doc-backend.jar
ls -lh /opt/scofendoc/app/scofen-doc-backend.jar
EOS
}

# 运行时环境变量：JWT 密钥只生成一次并长期复用。
# 换密钥会让所有人被迫重新登录、已签发的协同 token 全部失效，所以绝不每次发布重生成。
ensure_env() {
  log "校验运行时环境（JWT 密钥 / 数据库配置）"
  $SSH "$HOST" 'bash -s' <<'EOS'
set -e
mkdir -p /opt/scofendoc/app /opt/scofendoc/collab /opt/scofendoc/logs

SECRET_FILE=/opt/scofendoc/app/jwt.secret
if [ ! -s "$SECRET_FILE" ]; then
  # 只保留字母数字，避免 systemd EnvironmentFile 对特殊字符的解析歧义
  head -c 48 /dev/urandom | base64 | tr -d '\n=+/' > "$SECRET_FILE"
  chmod 600 "$SECRET_FILE"
  echo "JWT 密钥：新生成"
else
  echo "JWT 密钥：复用已有"
fi
SECRET=$(cat "$SECRET_FILE")

BE=/opt/scofendoc/app/backend.env
touch "$BE"
grep -q '^JAVA_HOME='   "$BE" || echo "JAVA_HOME=/usr/lib/jvm/java-17-openjdk-17.0.20.0.8-1.1.0.2.1.al8.x86_64" >> "$BE"
grep -q '^SERVER_PORT=' "$BE" || echo "SERVER_PORT=8081" >> "$BE"
grep -q '^DB_URL='      "$BE" || echo "DB_URL=jdbc:mysql://127.0.0.1:3306/scofen_doc?useUnicode=true&characterEncoding=utf8&useSSL=false&serverTimezone=Asia/Shanghai&allowPublicKeyRetrieval=true" >> "$BE"
grep -q '^DB_USER='     "$BE" || echo "DB_USER=scofendoc" >> "$BE"
grep -q '^DB_PASSWORD=' "$BE" || echo "DB_PASSWORD=ScofenDoc@2026" >> "$BE"
grep -q '^DB_POOL_SIZE=' "$BE" || echo "DB_POOL_SIZE=5" >> "$BE"
grep -q '^LOG_FILE='    "$BE" || echo "LOG_FILE=/opt/scofendoc/logs/backend.log" >> "$BE"
# 密钥每次都按密钥文件重写，确保后端与协同服务用的是同一个
sed -i '/^JWT_SECRET=/d' "$BE"
echo "JWT_SECRET=$SECRET" >> "$BE"
chmod 600 "$BE"

printf 'JWT_SECRET=%s\n' "$SECRET" > /opt/scofendoc/collab/collab.env
chmod 600 /opt/scofendoc/collab/collab.env
echo "环境变量就绪"
EOS
}

install_units_and_restart() {
  log "安装 systemd 单元与 Nginx 片段"  # -I（--ignore-times）：配置文件必须每次强制覆盖。
  # 默认 rsync 只比 size+mtime，曾出现过改了单元文件却没同步过去、
  # 导致协同服务拿不到 JWT_SECRET 的事故。
  rsync -azI -e "$SSH" deploy/prod/scofendoc-backend.service deploy/prod/scofendoc-collab.service deploy/prod/scofendoc.locations deploy/prod/backup.sh "$HOST:/opt/scofendoc/deploy/"

  $SSH "$HOST" 'bash -s' <<'EOS'
set -e
install -m 644 /opt/scofendoc/deploy/scofendoc-backend.service /etc/systemd/system/
install -m 644 /opt/scofendoc/deploy/scofendoc-collab.service /etc/systemd/system/
install -m 644 /opt/scofendoc/deploy/scofendoc.locations /etc/nginx/conf.d/scofendoc.locations
mkdir -p /opt/scofendoc/collab/data
systemctl daemon-reload
# enable 后才能扛住服务器重启，否则重启一次站点就再也起不来
systemctl enable scofendoc-backend scofendoc-collab >/dev/null 2>&1 || true
systemctl restart scofendoc-collab scofendoc-backend
nginx -t
systemctl reload nginx
EOS
}

health_check() {
  log "健康检查"
  $SSH "$HOST" 'bash -s' <<'EOS'
set -e
# 后端启动实测约 20s（JPA 建表 + 种子数据），这里轮询等待，最多 90s
for i in $(seq 1 45); do
  if curl -sf --max-time 3 http://127.0.0.1:8081/api/health >/dev/null 2>&1; then break; fi
  sleep 2
done
echo -n "后端 /api/health : "; curl -sS --max-time 8 http://127.0.0.1:8081/api/health; echo
echo -n "协同端点        : "; curl -sS -o /dev/null -w '%{http_code}\n' --max-time 8 http://127.0.0.1/scofendoc/collab
echo -n "前端首页        : "; curl -sS -o /dev/null -w '%{http_code}\n' --max-time 8 http://127.0.0.1/scofendoc/
# 接上 JWT 后这个接口应该返回 401 —— 401 恰恰说明权限已生效
echo -n "空间接口(应401) : "; curl -sS -o /dev/null -w '%{http_code}\n' --max-time 8 http://127.0.0.1:8081/api/workspaces
systemctl is-active scofendoc-backend scofendoc-collab nginx | paste -sd' '
EOS
}

case "$TARGET" in
  frontend) check_legacy_images; deploy_frontend ;;
  backend)  check_legacy_images; ensure_env; deploy_backend;  install_units_and_restart; health_check ;;
  collab)   check_legacy_images; ensure_env; deploy_collab;   install_units_and_restart; health_check ;;
  all)
    check_legacy_images
    ensure_env
    deploy_collab
    deploy_backend
    install_units_and_restart
    deploy_frontend
    health_check
    ;;
  *) echo "未知目标：$TARGET（可选 all|frontend|backend|collab）" >&2; exit 1 ;;
esac

log "发布完成：http://${HOST#*@}${PUBLIC_BASE}"
