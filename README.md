# dsh-lark-channel

把 dsh 变成常驻的飞书机器人：**WS 长连接收消息 → 白名单过滤 → 按 chat 路由到独立 Session → 在本进程里跑一轮 agent → 把回答发回飞书**。
不经过 MCP，不轮询，不需要 `dsh-headless` 子进程。

> 维护者文档（文件结构、内部协议、扩展与排障细节）见 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 功能一览

- 私聊与群聊接入（群聊默认只回 @ 消息），回答按 Markdown 渲染
- 流式卡片（飞书端打字机效果），权限/网络异常自动退回普通消息
- 富媒体：文本、富文本、图片（模型直接看图）、文件、语音、视频、引用消息、合并转发
- 会话隔离：每个 chat 独立 Session、按天轮换；运行中的新消息作为追加消息并入同一轮
- 撤回提醒：消息被撤回后模型会收到提示并纠正回答
- 长期记忆：`lark_memory` 工具 + 每晚自动整理，重启/轮换不丢
- 主动发言 + 定时任务：`lark_send_text` / `lark_schedule`（仅 owner 私聊）
- 发文件：owner 私聊里可把服务器上的文件/图片发回飞书（图片 ≤10MB，其他 ≤30MB）
- 发送方式可选：默认直发新消息，需要时模型可引用某条消息回复
- 网页→飞书镜像：在 dsh web 面板里对主人私聊的飞书会话发消息，会同步到飞书
- 控制面板：web 面板侧栏「飞书」整页（概览 / 会话 / 定时任务 / 记忆 / 工具挂载 / 设置）
- owner 私聊内置飞书 MCP（49 个工具：文档、日历、任务、wiki、通讯录、消息读取）

## 安装

前置条件：Linux（systemd）、Node.js ≥ 20、`pnpm`（`npm install -g pnpm`），以及一个已开启「长连接」的飞书自建应用（所需权限与事件订阅见「配置」一节的表格）。

```sh
git clone <repo-url> ~/dsh-lark/channel
cd ~/dsh-lark/channel
./deploy/install.sh
```

脚本可重复执行，依次完成：把固定版本的 dsh 装进 `~/dsh-lark/runtime`；用 web 模板初始化 `lark` profile 并把本仓库注册为 bundle；装好 bundle 自身依赖（内置 MCP 用的 tsx / MCP SDK / zod）；生成 `~/dsh-lark/env` 并安装 `dsh-lark` systemd 服务。

首次运行会在生成 env 后停下：先留空白名单，填好 `LARK_APP_ID` / `LARK_APP_SECRET` / `DEEPSEEK_API_KEY` 后再跑一次 `./deploy/install.sh` 启动服务。随后给机器人发一条消息（群里 @ 它），按「配置」一节从日志里拿 id 填进白名单。

升级 dsh 本体：`DSH_VERSION=<新版本号> ./deploy/install.sh`（bundle 兼容范围见 `package.json` 的 `engines.dsh`）。安装根目录 / 服务名 / 端口可分别用 `DSH_LARK_ROOT` / `DSH_LARK_SERVICE` / `DSH_LARK_PORT` 覆盖。

| 路径 | 内容 |
|---|---|
| `~/dsh-lark/channel` | 本仓库（bundle 源码，更新用 `git pull` 后重跑 install.sh） |
| `~/dsh-lark/runtime` | dsh 本体（固定版本） |
| `~/dsh-lark/data/dsh` | `DSH_HOME`：profile、会话、凭据 |
| `~/dsh-lark/data/memory`、`data/history` | 长期记忆、本地聊天历史 |
| `~/dsh-lark/data/files` | 收到的附件归档（`LARK_ATTACHMENT_DIR`） |
| `~/dsh-lark/data/schedules.json` | 定时任务 |
| `~/dsh-lark/workspace` | agent 工作目录（`LARK_CWD`，放 `AGENTS.md` / `POWER.md`） |
| `~/dsh-lark/env` | 环境变量与密钥（chmod 600，勿提交） |

<details>
<summary>手动安装（install.sh 的等价步骤）</summary>

```sh
export DSH_HOME=~/dsh-lark/data/dsh

# 1. 建一个独立 profile（别用 desktop），模板取 web：带 session-controller / agent-loop / 持久化
dsh --profile lark --from-default-profile web --dump-config >/dev/null   # 只初始化，不启动

# 2. 把本仓库装成 bundle（同时写进 dsh.profile.bundles）
dsh plugin --profile lark add ~/dsh-lark/channel

# 3. link 安装不会代装依赖，在仓库目录补装（含内置 MCP 用的 tsx / MCP SDK / zod）
(cd ~/dsh-lark/channel && pnpm install --prod --lockfile=false --ignore-scripts)

# 4. 把两份守则放进工作目录（路径与 LARK_CWD 一致）
mkdir -p ~/dsh-lark/workspace
cp ~/dsh-lark/channel/AGENTS.md ~/dsh-lark/channel/POWER.md ~/dsh-lark/workspace/

# 5. 飞书 MCP 已随 bundle 内置（vendor/dsh-lark-mcp），无需单独部署；
#    路径由 patch 按 profile 目录自动解析
```

也可以直接让 dsh 会话里的 agent 用 `plugin_manager install_bundle` 装（它同时完成 pnpm 安装与 bundles 选择）。

</details>

## 配置

`cordis.patch.yml` 里的值来自环境变量（Loader 激活时求值，密钥不落盘）：

```yaml
appId: !!js process.env.LARK_APP_ID
appSecret: !!js process.env.LARK_APP_SECRET
cwd: !!js process.env.LARK_CWD
allowedChatIds: !!js (process.env.LARK_ALLOWED_CHAT_IDS || '').split(',')
allowedOpenIds: !!js (process.env.LARK_ALLOWED_OPEN_IDS || '').split(',')
```

| 变量 | 必须 | 说明 |
|---|---|---|
| `LARK_APP_ID` / `LARK_APP_SECRET` | 是 | 飞书自建应用凭据；需在开放平台开启「长连接」并订阅 `im.message.receive_v1`；要用撤回提醒还要额外订阅 `im.message.recalled_v1`（加事件后要发布应用版本才生效）。收事件要 `im:message.p2p_msg:readonly` + `im:message.group_at_msg:readonly`，下载附件与接收撤回事件要 `im:message:readonly`（或 `im:message`），上传附件要 `im:resource`，发消息要 `im:message:send_as_bot`；流式卡片还要 `cardkit:card:write`（加后同样要发布版本） |
| `LARK_CWD` | 否 | 每个 Session 的工作目录；`AGENTS.md` 就放在这里 |
| `LARK_ALLOWED_CHAT_IDS` | 是（否则不接收） | 允许的群聊 chat_id，英文逗号分隔 |
| `LARK_ALLOWED_OPEN_IDS` | 是（否则不接收） | 允许私聊的用户 open_id，英文逗号分隔 |
| `LARK_MEMORY_DIR` | 否 | 记忆目录，默认 `~/.dsh-lark-memory` |
| `LARK_OWNER_CHAT_ID` | 否 | 主人私聊的 chat_id；该 chat 使用 `lark-power` preset，并且只有它可以写全局记忆 |
| `DSH_PERMISSION_MODE` | 否 | `danger-full-access` 时 owner 会话等同本机 agent（无审批、可写任意目录）；默认 `workspace-write`，系统目录只读 |
| `LARK_CURATOR_TIME` | 否 | 每晚整理时间 `HH:MM`，默认 `03:17`（`Asia/Shanghai`） |
| `LARK_CARD_STREAMING` | 否 | 设为 `false` 关闭流式卡片，退回每步一条普通富文本消息；默认开启。面板可热改 |
| `LARK_SYNC_WEB` | 否 | 设为 `false` 关闭「网页→飞书镜像」；默认开启。只镜像主人私聊的每日飞书会话里由网页发起的回合。面板可热改 |
| `LARK_SCHEDULE_FILE` | 否 | 定时任务持久化文件，默认 `~/.dsh-lark-schedules.json` |
| `LARK_HISTORY_DIR` | 否 | 本地聊天历史目录，默认 `~/.dsh-lark-history` |
| `LARK_ATTACHMENT_DIR` | 否 | 附件归档目录（文件直接放这里），默认 `~/dsh-lark/data/files`（install.sh 会写成实际 `@ROOT@/data/files`） |
| `DEEPSEEK_API_KEY` | 是 | 模型凭据；`llm-deepseek` 行的 `apiKeyEnv` 默认就是它 |

**首次接入怎么拿 id**：两个白名单先留空启动，给机器人发一条消息（群里要 @ 它）。日志会出现一行：

```text
dsh-lark-channel: ignored message chat=oc_xxx chat_type=p2p sender=ou_xxx (not allowlisted)
```

只记录 id、不记录正文。把 `chat` 填进 `LARK_ALLOWED_CHAT_IDS`（群聊），把 `sender` 填进 `LARK_ALLOWED_OPEN_IDS`（私聊），重启即可。

## 权限模型（owner / 群聊）

一个进程里按 chat 路由到不同 preset，路由只看飞书事件里的 `chat_type` 和 `chat_id`，消息内容改不了它：

| 会话 | preset | 能力 |
|---|---|---|
| owner 私聊（`LARK_OWNER_CHAT_ID`） | `lark-power` | bash / 文件读写 / 文件搜索 / 联网 / 后台任务 / todo / skill / 子代理 / 发文件、主动发消息、定时任务 / 飞书 API 工具（MCP：文档、日历、任务、wiki、通讯录、消息读取） + 记忆 + 聊天历史 + 发送方式选择 + 压缩 |
| 群聊、其他私聊 | `lark` | 对话 + 记忆 + 聊天历史 + 发送方式选择，没有任何执行工具 |
| `lark-root`（记忆整理） | `lark-curator` | 只有记忆工具 |

- owner 侧配上 `DSH_PERMISSION_MODE=danger-full-access` 后，沙箱全关、审批永不打断，能力等同旧 CC bot；不设则默认 `workspace-write`，写系统目录会被沙箱拦住。
- **安全边界要认清**：owner 和群聊共用同一个 dsh 进程、同一个 `ubuntu` 账号。群聊之所以安全，是因为它的 preset 里根本没有工具，而不是沙箱挡住了什么。以后群聊机器人也要工具时，必须拆成独立实例 + 独立系统账号（`dsh-group`），不能只在一个 preset 里放开。
- owner 会话里模型理论上能读到自己进程的密钥（它要拿 app secret 连飞书），和旧 CC bot 相同；约束靠 `POWER.md` 的密钥规则和「只有 owner 私聊能触发这个 preset」。
- **preset 的生效时机**：会话 header 只固定 preset id（路由用），插件树是动态的——服务重启后，已有会话在下一条消息恢复时会按当前 preset 定义重新组装，所以新工具/新挂载在重启后的下一条消息生效。面板的「工具挂载」热重载则只影响之后新建或恢复的会话，进行中的会话沿用旧工具集直到结束。

## 使用说明

### 会话

- 一个 chat 一个 Session，按天轮换：session id = `lark-<chat_id>-<YYYYMMDD>`，默认按 `Asia/Shanghai` 切日；当天会话在**第一条消息到达时按需创建**（不预建空会话）。
- 白名单默认拒绝：私聊按发送者 open_id 判断，群聊按 chat_id 判断；不在名单里的消息只记一行日志。
- 群聊默认要 @ 机器人（`requireMentionInGroup`），并且只申请 `im:message.group_at_msg:readonly` 权限，非 @ 消息不会推过来。
- 去重：按 `message_id` 记最近 1000 条，WS 重连时飞书重投的旧事件不会重复触发。
- 运行中到达的消息是**追加消息**：并入当前轮（agent 下一个步骤就能看到），不会拆成两轮回答。
- 超时：一轮里既无新产出、也无新消息超过 `replyTimeoutMs`（普通 chat 默认 180s，owner 私聊默认 900s），或单轮总时长达 `maxTurnMs`（默认 1800s），就中止并回一句超时提示；没被模型领取的追加消息会放回队列、自动重开一轮。
- 撤回提醒：订阅 `im.message.recalled_v1`。消息被撤回后，机器人会收到一句系统提示，忽略该内容并纠正已给出的回答；无论消息在下载、排队还是已交给模型，都能正确处理，归档副本一并删除。

### 媒体消息

| 发什么 | 机器人怎么处理 |
|---|---|
| `text` | 原文，并还原 @ 占位符 |
| `post`（富文本） | 拼回纯文本；内嵌图片逐张下载后作为图片给模型看 |
| `image` | 下载后作为原生 image block 交给模型直接看图；同时归档 |
| `file` | owner 私聊给绝对路径，由模型按需用命令处理；群聊内联文本文件开头（≤64KB）或给文件名/大小说明 |
| `audio` / `media` | owner 私聊下载归档并给路径；群聊只生成一句说明 |
| 引用 / 合并转发 | 按 `message_id` 读回原文，卡片消息提取文字；合并转发最多 50 条、正文共 12000 字符；引用里的图片最多下载 4 张 |

- 所有附件归档在 `LARK_ATTACHMENT_DIR`（默认 `~/dsh-lark/data/files`；目录 0700、文件 0600，文件名 `消息id-序号-原名`）；**插件不自动清理**，磁盘由使用者负责（撤回时删除对应副本）。普通文件/语音/视频上限 50MB，图片 20MB，超限降级成文字说明。
- 群聊仍只接收 @ 消息；群里要带图，用「@ + 图片」的富文本，私聊直接发图片即可。
- 图片能看的前提是模型声明了 image 输入（默认的 `deepseek-flash` 支持）；纯文本模型会退化成占位提示。
- PDF/Office/压缩包/音视频能否解析取决于服务器装了哪些工具，模型会先检查再回答。

### 发送方式

- 默认**直接发新消息**（`im.message.create`），不引用任何消息。
- 需要指明「在回应哪一句」时，模型用 `lark_reply_mode` 选择引用本轮触发消息或本地历史里的某一条；引用目标被撤回/删除时自动改用直发，不会把回复吞掉。
- 本地历史：每 chat 一个 JSONL（`~/.dsh-lark-history/<chat_id>.jsonl`），每 chat 最多 400 条、注入最近 5 条；不调用飞书历史接口，无需额外权限。

### 主动发言与定时（owner 私聊）

- `lark_send_text`：立即发一条新的 Markdown 消息（不引用）；默认发回主人私聊，也可指向白名单群聊。
- `lark_schedule`：创建/查看/取消定时任务，`after_seconds` / `at` / `daily HH:MM` 三选一。
- 任务由 channel 自己调度（不用 dsh 自带 `dsh-schedule`，因为它绑定创建时的 session，与按天轮换冲突）：到点用目标 chat **当天**的会话注入触发提示，所以每日任务天然跟着按天轮换走。
- 每日任务触发后滚到下一次，错过的历史次数不补；一次性任务错过超过 24 小时作废，24 小时内会补发。
- 任务存 `~/.dsh-lark-schedules.json`，最多 50 个、正文最多 2000 字符；只需 `im:message:send_as_bot` 权限。白名单外的 chat 收不到主动消息。

### 发文件（owner 私聊）

- 机器人可以把服务器上的文件或图片发回当前私聊：图片（png/jpeg/webp/gif 等，≤10MB）以图片消息发出，其他文件（≤30MB）以文件消息发出。
- 文件消息没有附言，机器人这一轮的正文会单独发一条；群聊没有这个能力。

### 长期记忆

- 用户说「记住…」时，模型调用 `lark_memory` 立即写入；另有每晚自动整理（去重、合并、删除过时条目）。
- 全局记忆（Persona / 用户画像 / 跨群事实）所有会话可见；每 chat 的事实只有该 chat 可见，私聊事实不会被群聊看到。
- 普通会话只能读写自己的 chat 记忆；全局记忆仅 owner 私聊（`LARK_OWNER_CHAT_ID`）和整理会话 `lark-root` 可写。
- 记忆是普通 Markdown 文件（`~/.dsh-lark-memory/`），重启、轮换会话后仍在；注入有字符上限，超长时丢最旧条目。整理会话只挂记忆相关工具，没有 shell/文件工具，也不向飞书发消息。

### 飞书 API 工具（MCP，仅 owner 私聊）

- 工具名统一是 `mcp__lark__<原工具名>`，共 49 个：auth、通讯录搜索、日历、任务、文档（读写/创建/搜索/导入导出/素材）、wiki、云文档评论、消息读取。
- **不包含**收消息、发消息、定时、卡片回调类工具——那些仍由 channel 自己负责。
- 源码内置在 bundle 的 `vendor/dsh-lark-mcp/`，随 owner preset 拉起，无需单独部署。第一次使用需要 OAuth：调用 `lark_auth_init` 给 owner 发授权卡片，走设备码流程；token 存 `~/.config/dsh-lark-mcp/`（与 CC 版隔离）并自动刷新，日志同名目录下 `dsh-lark-mcp.log`。
- 权限身份：日历/任务/文档/wiki/消息搜索/通讯录走用户身份（OAuth scope）；读消息/取资源/patch 卡片、评论、wiki 租户工具走应用身份。完整 scope 清单与批量导入 JSON 见 `vendor/dsh-lark-mcp/README.md`。
- 群聊 preset 没有这个 MCP；wiki 的租户工具要求应用已是该知识空间成员，评论工具在文档未授权给应用时会 `permission denied`。

### 控制面板

- 入口：dsh web 面板**左侧栏的「飞书」图标**，整页六个标签——概览、会话、定时任务、记忆、工具挂载、设置。
- 概览可看进程/WS/白名单/整理器状态，并可「立即整理」「向 owner 私聊发测试消息」「立即备份」（把数据目录打包到安装根目录的 `backups/*.tar.gz`，不含 env 密钥）。
- 设置里可热改：`agentPreset`、`ownerPreset`、各类超时、`cardStreaming`、`syncWebToLark`、`requireMentionInGroup`、两个白名单；密钥与结构性字段只能改配置文件后重启。
- 工具挂载：按 preset 树形列出插件行，逐行启停，写入后热重载 preset；进行中的会话沿用旧工具集，新建/恢复的会话用新挂载。
- 顶栏红色「重启」按钮：两步确认，服务退出后由 systemd 拉起（约 5 秒）；重启会中断进行中的回合，但今天的已有会话恢复后按当前工具挂载重新组装。
- 两个窗口同时改参数时，后提交者会得到 409「配置已被其他窗口修改」，刷新后重试即可。
- 面板数据只对本机登录用户可见：未登录 401，Host/Origin 非法 403。

### 本地接入（SSH 隧道 + web 面板）

dsh 的 web 面板只监听服务器的 `127.0.0.1:3080`，本地通过 SSH 端口转发访问，相当于把本地浏览器接到同一个 dsh 进程、同一批会话上。

```sh
# 本地开一条隧道，保持窗口不关
ssh -N -L 3080:127.0.0.1:3080 ubuntu@<服务器>

# 取当前进程的登录地址（dsh 每次重启会换一个 token）
ssh ubuntu@<服务器> "journalctl -u dsh-lark --no-pager | grep 'dsh web:' | tail -1"
```

把第二条输出的 `http://127.0.0.1:3080/?token=...` 在本地浏览器打开：token 会换成一个有效期 30 天的签名 cookie（签名密钥持久化在服务器上，重启 dsh 不失效），之后直接访问 `http://127.0.0.1:3080/` 即可。token 本身就是登录凭证，不要发到飞书或提交进仓库。

打开后：

- 左侧「未分组」里是各 chat 的飞书会话（标题由话题自动生成），点开可看完整历史：用户消息、回复、工具调用、用量。
- 频道会话按「chat + 日期」建（`lark-<chat_id>-YYYYMMDD`），当天第一条消息到达时才创建；本地要续当天对话，打开当天那条。
- 在 web 里发消息会用该会话原有的 preset（owner 私聊即全权限）。**主人私聊的每日飞书会话（含往日）**里的网页回合会镜像到飞书（先发 `[user asked from web] 问题`，再转发助手文本；`LARK_SYNC_WEB=false` 可关）；其他会话的网页回合只留在网页。反过来，飞书消息触发的轮次会实时出现在网页中。
- 两边同时对同一会话输入时，后到的消息会作为追加消息并入当前回合；回复的去向取决于谁在驱动这一轮：飞书驱动 → 发到飞书（包括对网页追加内容的回答），网页驱动 → 主人私聊的每日飞书会话镜像到飞书、其他会话只留在网页。所以不要在网页往这些会话里发不想出现在飞书上的内容。
- web 的「新会话」建的是普通会话，不会生成 `lark-<chat>` 会话，也不会被镜像；要接着聊飞书对话，请打开对应的 lark 会话。

## 常驻运行（systemd）

`deploy/install.sh` 用 `deploy/dsh-lark.service.in` 模板生成 `/etc/systemd/system/dsh-lark.service`（替换 `@USER@` / `@ROOT@` / `@PORT@`），`EnvironmentFile` 指向 `~/dsh-lark/env`，密钥不落进 `/etc/systemd/system`。服务只监听 `127.0.0.1`，公网访问走 SSH 隧道。

```sh
sudo systemctl status dsh-lark
sudo systemctl restart dsh-lark     # 改完 env / 更新代码后
sudo journalctl -u dsh-lark -f
```

`~/dsh-lark/env` 里再加一行 `DSH_PERMISSION_MODE=danger-full-access`（owner 侧全权限）；不设时默认 `workspace-write`，owner 也只能写工作目录，装包、改 `/etc` 会被沙箱拦住。

进程级 supervisor 用 systemd；连接级的重连由 `WSClient` 自己负责，dsh 不管。

## 排障

- 日志统一看 `journalctl -u dsh-lark -f`。关注三类前缀：`dsh-lark-channel:`（通道）、`[dsh-lark-mcp]`（内置 MCP）、`lark-memory-curator:`（每晚整理）。
- 机器人不回消息：先确认白名单（首次接入的 id 获取方法见「配置」）；群聊记得 @。
- 新改的工具挂载/记忆没有出现在今天的会话里：preset 树在会话恢复时按注册表重新组装——在面板点「重启」或重启服务后下一条消息生效；热重载只影响之后新建/恢复的会话。
- 面板打不开或 401：web 面板只监听 `127.0.0.1:3080`，需要 SSH 隧道；登录 token 每次重启会换，见「本地接入」。
- MCP 工具报授权错误：调用 `lark_auth_init` 重新走设备码授权；MCP 日志在 `~/.config/dsh-lark-mcp/dsh-lark-mcp.log`。
- 首次接入后机器人「没反应」且日志无 `ignored message`：确认飞书开放平台已开启长连接、事件订阅与权限，并且发布了应用版本。
