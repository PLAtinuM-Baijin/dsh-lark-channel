#!/usr/bin/env bash
# dsh-lark-channel 部署脚本：dsh runtime + lark profile + systemd 服务。
# 前提：Linux + systemd、Node.js >= 20、pnpm、git；仓库位于 $ROOT/channel。
# 用法：./deploy/install.sh（可重复执行；首次生成 env 后停下，填好凭据重跑）
set -euo pipefail

DEFAULT_DSH_VERSION=0.2.1-rc.5
DSH_VERSION="${DSH_VERSION:-}"
ROOT="${DSH_LARK_ROOT:-$HOME/dsh-lark}"
SERVICE="${DSH_LARK_SERVICE:-dsh-lark}"
PORT="${DSH_LARK_PORT:-3080}"
PROFILE=lark

log() { printf '\n==> %s\n' "$*"; }
die() { printf '错误：%s\n' "$*" >&2; exit 1; }

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

[ "$(id -u)" -eq 0 ] && die "请不要用 sudo 运行本脚本（内部按需调用 sudo）"
command -v node >/dev/null 2>&1 || die "未安装 Node.js（需要 >= 20）"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || die "Node.js 版本过低，需要 >= 20"
command -v npm >/dev/null 2>&1 || die "未安装 npm"
command -v pnpm >/dev/null 2>&1 || die "未安装 pnpm（npm install -g pnpm）；dsh plugin 会转发给它"
[ "$REPO_DIR" = "$ROOT/channel" ] || die "请把仓库放在 $ROOT/channel（当前在 $REPO_DIR）。例如：git clone <repo-url> $ROOT/channel，然后重跑"

log "目录：$ROOT"
mkdir -p "$ROOT"/{runtime,data/dsh,data/memory,data/history,workspace,inbox}

# 1) dsh runtime：固定在 $ROOT/runtime，版本写进 package.json。
#    升级 = DSH_VERSION=x.y.z ./deploy/install.sh；不带变量重跑会沿用已装版本。
#    allowScripts：npm 11.19+ 默认拦截依赖构建脚本，这里放行 dsh 需要的四个包
#    （node-pty 的 spawn-helper 权限、dsh-spawn 辅助文件等）。
RUNTIME_VERSION="$DEFAULT_DSH_VERSION"
if [ -f "$ROOT/runtime/package.json" ]; then
  existing="$(node -p "require('$ROOT/runtime/package.json').dependencies?.['@deepseek-ai/dsh'] || ''" 2>/dev/null || true)"
  [ -n "$existing" ] && RUNTIME_VERSION="$existing"
fi
[ -n "$DSH_VERSION" ] && RUNTIME_VERSION="$DSH_VERSION"
cat > "$ROOT/runtime/package.json" <<EOF
{
  "name": "dsh-lark-runtime",
  "private": true,
  "dependencies": { "@deepseek-ai/dsh": "$RUNTIME_VERSION" },
  "allowScripts": {
    "node-pty": true,
    "koffi": true,
    "protobufjs": true,
    "@deepseek-ai/dsh-subprocess-local": true
  }
}
EOF
log "安装 dsh $RUNTIME_VERSION"
(cd "$ROOT/runtime" && npm install --no-audit --no-fund)
DSH_BIN="$ROOT/runtime/node_modules/.bin/dsh"
[ -x "$DSH_BIN" ] || die "dsh 安装失败（$DSH_BIN 不存在）"

# 2) profile：web 模板初始化，再把本仓库注册为 bundle（dsh plugin 转发 pnpm）。
export DSH_HOME="$ROOT/data/dsh"
if [ ! -d "$DSH_HOME/profiles/$PROFILE" ]; then
  log "初始化 profile $PROFILE（模板 web）"
  "$DSH_BIN" --profile "$PROFILE" --from-default-profile web --dump-config >/dev/null
fi
log "注册 channel bundle"
"$DSH_BIN" plugin --profile "$PROFILE" add "$ROOT/channel" >/dev/null

# 3) bundle 自身依赖（tsx / MCP SDK / zod / 飞书 SDK）：link 装的包不会被 profile 代装。
#    没有必需的构建脚本；--ignore-scripts 避免 pnpm 对 ignored-builds 报错退出。
log "安装 channel 运行时依赖"
(cd "$ROOT/channel" && pnpm install --prod --lockfile=false --ignore-scripts >/dev/null)

# 4) 工作目录守则（已存在不覆盖；不用 cp -n：coreutils 9.3+ 会对 -n 发移植性警告）
[ -e "$ROOT/workspace/AGENTS.md" ] || cp "$ROOT/channel/AGENTS.md" "$ROOT/workspace/AGENTS.md"
[ -e "$ROOT/workspace/POWER.md" ] || cp "$ROOT/channel/POWER.md" "$ROOT/workspace/POWER.md"

# 5) 入站附件目录：代码里固定是 ~/lark-history/files，软链进 $ROOT/inbox。
if [ -L "$HOME/lark-history" ]; then
  ln -sfn "$ROOT/inbox" "$HOME/lark-history"
elif [ -e "$HOME/lark-history" ]; then
  log "注意：$HOME/lark-history 已存在且不是软链，跳过（附件会落在旧目录，不随 $ROOT 管理）"
else
  ln -s "$ROOT/inbox" "$HOME/lark-history"
fi

# 6) env：首次生成模板；永远不覆盖已有文件。
ENV_FILE="$ROOT/env"
if [ ! -e "$ENV_FILE" ]; then
  sed "s|@ROOT@|$ROOT|g" "$ROOT/channel/deploy/env.example" > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
fi
missing=""
for k in LARK_APP_ID LARK_APP_SECRET DEEPSEEK_API_KEY; do
  grep -qE "^$k=.+" "$ENV_FILE" || missing="$missing $k"
done
if [ -n "$missing" ]; then
  log "还差必填项：$missing"
  printf '请编辑 %s 填入凭据，然后重跑本脚本（会安装并启动 systemd 服务）。\n' "$ENV_FILE"
  exit 0
fi

# 7) systemd
command -v systemctl >/dev/null 2>&1 || die "没有 systemd；可前台运行：set -a; . $ENV_FILE; set +a; $DSH_BIN --profile $PROFILE --no-open --port $PORT"
log "安装 systemd 服务 $SERVICE"
sed -e "s|@USER@|$(id -un)|g" -e "s|@ROOT@|$ROOT|g" -e "s|@PORT@|$PORT|g" \
  "$ROOT/channel/deploy/dsh-lark.service.in" | sudo tee "/etc/systemd/system/$SERVICE.service" >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE" >/dev/null 2>&1
sudo systemctl restart "$SERVICE"

log "完成。服务已启动（面板只监听 127.0.0.1:$PORT）"
printf '  状态：  sudo systemctl status %s\n' "$SERVICE"
printf '  日志：  sudo journalctl -u %s -f\n' "$SERVICE"
printf '  面板：  sudo journalctl -u %s | grep "dsh web:" | tail -1（登录 token 在链接里，勿外传）\n' "$SERVICE"
