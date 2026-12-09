# dsh-lark-channel

> 维护者文档见 [DEVELOPMENT.md](DEVELOPMENT.md)。

dsh-lark-channel，即 **Deepseek Harness 与 Lark（飞书）的桥接通道**，该插件需要安装在服务器上的 dsh 中，配置完成后，你可以在飞书上遥控服务器的 dsh，同时借由内置的 dsh-lark-mcp 赋予 dsh 操作飞书的能力，包括但不限于使用飞书文档、wiki、日历，加入飞书群聊等。

## 功能概览

- **私聊与群聊接入**，回答按 Markdown 渲染，可用飞书卡片流式输出。其中群聊默认仅 at 回复。
- **富媒体**：支持文本、富文本、图片、文件、语音、视频、引用消息、合并转发。
- **会话隔离**：每个 chat 用独立 Session，并按天轮换。
- **撤回同步**：消息被撤回后，服务端落库文件也删除，且模型会收到撤回信号并纠正回答。
- **追加消息**：本轮未结束时再发送的新消息会被追加到本轮中。
- **长期记忆**：自定义 `lark_memory` 工具支持每晚自动整理记忆，使隔天新会话可接续。
- **发文件**：（仅在 owner 私聊里）把服务器上 30MB 以下的文件、10MB 以下的图片发到飞书。
- **网页-飞书同步**：在 dsh web 面板里对主人私聊的飞书会话发消息，消息会同步到飞书。
- **控制面板**：web 面板侧栏注册的控制面板，支持概览、会话、定时任务、记忆、工具挂载和设置。
- **飞书 MCP**：（仅在 owner 私聊里）支持飞书 MCP 的 49 个工具，包括文档、日历、任务、wiki、通讯录、消息查取。
- **主动发言、定时任务**等其他功能。

## 安装

需要：支持 systemd 的 Linux 系统、Node.js ≥ 20、`pnpm`，以及一个已订阅长连接的飞书应用（详见 **飞书开发者平台配置** ）。

### 1.脚本

```sh
git clone https://github.com/PLAtinuM-Baijin/dsh-lark-channel.git ~/dsh-lark/channel
cd ~/dsh-lark/channel
./deploy/install.sh
```

`install.sh` 是可重复执行的安装脚本。它将帮你完成：
1. 把固定版本的 dsh 装进 `~/dsh-lark/runtime`
2. 用 web 模板初始化 `lark` profile 并把本仓库注册为 bundle
3. 装好 bundle 自身依赖
4. 生成 `~/dsh-lark/env`
5. 安装 `dsh-lark` systemd 服务

首次运行该脚本，会在生成 env 后停下。请你按照脚本在命令行打出的指示，填好 env 中的 `LARK_APP_ID` / `LARK_APP_SECRET` / `DEEPSEEK_API_KEY` ，然后再跑一次 `./deploy/install.sh` 以启动服务。

第二次运行该脚本后，预期看到 **Done!** 与一些快捷指令。此时机器人仍未可用，需要先私聊发机器人发一条消息，或群聊 **at 机器人**发一条消息日志会出现一行：

```text
dsh-lark-channel: ignored message chat=oc_xxx chat_type=p2p sender=ou_xxx (not allowlisted)
```

私聊：chat 填进 LARK_OWNER_CHAT_ID，sender 填进 LARK_ALLOWED_OPEN_IDS。
群聊：chat 填进 LARK_ALLOWED_CHAT_IDS。
然后 `sudo systemctl restart dsh-lark` 即可。

若升级 dsh 本体，请运行 `DSH_VERSION=<新版本号> ./deploy/install.sh`。

### 2.手动安装

```sh
export DSH_HOME=~/dsh-lark/data/dsh

# 1. 建一个独立 profile（别用 desktop），模板取 web，只初始化，未启动
dsh --profile lark --from-default-profile web --dump-config >/dev/null

# 2. 把本仓库装成 bundle（同时写进 dsh.profile.bundles）
dsh plugin --profile lark add ~/dsh-lark/channel

# 3. link 安装不会代装依赖，去仓库目录补装
(cd ~/dsh-lark/channel && pnpm install --prod --lockfile=false --ignore-scripts)

# 4. 把两份守则放进工作目录
mkdir -p ~/dsh-lark/workspace
cp ~/dsh-lark/channel/AGENTS.md ~/dsh-lark/channel/POWER.md ~/dsh-lark/workspace/
```

## 飞书开发者平台配置

- 飞书应用需要开启长连接并订阅`im.message.receive_v1`与`im.message.recalled_v1`
- 需要在开发者后台开通相关权限，你可以直接 copy 以下 JSON 来批量导入。

```json
{
  "scopes": {
    "tenant": [
      "cardkit:card:read",
      "cardkit:card:write",
      "docs:document.comment:create",
      "docs:document.comment:read",
      "docs:document.comment:write_only",
      "im:message.group_at_msg.include_bot:readonly",
      "im:message.p2p_msg:readonly",
      "im:message:readonly",
      "im:message:send_as_bot",
      "im:resource",
      "wiki:wiki"
    ],
    "user": [
      "calendar:calendar.event:create",
      "calendar:calendar.event:delete",
      "calendar:calendar.event:read",
      "calendar:calendar.event:reply",
      "calendar:calendar.event:update",
      "calendar:calendar.free_busy:read",
      "calendar:calendar:read",
      "contact:user:search",
      "docs:document.media:download",
      "docs:document.media:upload",
      "docs:document:copy",
      "docs:document:export",
      "docx:document:create",
      "docx:document:readonly",
      "docx:document:write_only",
      "drive:drive.metadata:readonly",
      "drive:file:download",
      "drive:file:upload",
      "offline_access",
      "search:docs:read",
      "search:message",
      "space:document:delete",
      "space:document:move",
      "space:document:retrieve",
      "task:task:read",
      "task:task:write",
      "task:task:writeonly",
      "task:tasklist:read",
      "task:tasklist:write",
      "wiki:member:create",
      "wiki:node:copy",
      "wiki:node:create",
      "wiki:node:move",
      "wiki:node:read",
      "wiki:node:retrieve",
      "wiki:space:read",
      "wiki:space:retrieve",
      "wiki:space:write_only",
      "wiki:wiki"
    ]
  }
}
```

## 权限模型概览

插件将根据会话类型分配 preset。

| 会话 | preset | 能力 |
|---|---|---|
| owner 私聊 | `lark-power` | bash、文件读写、文件搜索、联网、后台任务、todo、skill、子代理、发文件、主动发消息、定时任务、飞书 API 工具（文档、日历、任务、wiki、通讯录、消息读取）、读写全局记忆与本会话记忆 |
| 群聊与其他私聊 | `lark` | 仅对话、本会话记忆 |
| 记忆整理 | `lark-curator` | 仅记忆整理工具 |

## 你可能用得到的

### 目录结构

| 路径 | 内容 |
|---|---|
| `~/dsh-lark/channel` | 本仓库源码 |
| `~/dsh-lark/runtime` | dsh 本体 |
| `~/dsh-lark/data/dsh` | `DSH_HOME`，含profile、会话、凭据 |
| `~/dsh-lark/data/memory`、`data/history` | 记忆、聊天历史 |
| `~/dsh-lark/data/files` | 收到的文件归档 |
| `~/dsh-lark/data/schedules.json` | 定时任务 |
| `~/dsh-lark/workspace` | agent 工作目录（`LARK_CWD`，放 `AGENTS.md` / `POWER.md`） |
| `~/dsh-lark/env` | 环境变量与密钥 |


### 快捷命令
```sh
sudo systemctl status dsh-lark   #状态
sudo systemctl restart dsh-lark  #重启
sudo journalctl -u dsh-lark -f   #日志
```

### 注意
- 首次获取群 id 时，请 **at 机器人**，否则日志不会记录。
- web 的新建会话建的是普通会话，不会生成 `lark-<chat>` 会话，也不会被镜像；要接着聊飞书对话，请打开对应的 lark 会话。
- web 面板上重启会中断进行中的回合。
- 面板只支持部分可热修改的参数，密钥与结构性字段只能改配置文件后重启，改工具挂载后请重启。
- 群聊 preset 不能使用飞书 MCP。飞书 MCP 详情请见 vendor/dsh-lark-mcp/README.md
- 本插件不会自动清理飞书发到服务器上的文件，除非在飞书上被撤回。