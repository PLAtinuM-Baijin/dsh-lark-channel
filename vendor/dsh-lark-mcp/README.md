# dsh-lark-mcp

本MCP继承自**https://github.com/a4001234567/yet-another-lark-mcpdsh** ，经过针对 PLAtinuM 系的 dsh-lark 桥接的适配，剩余 49 个工具。

## 修改细节

- **移除**：WS 长连接、watch 轮询、定时任务、卡片回调；
- **修改**：feishu_im_send / send_confirm / send_form / send_progress 替换为 feishu_send_text / feishu_reply_mode / feishu_send_file；
- **保留**：auth（status/init/whoami）、people_search、calendar、task、docs、wiki、评论，以及消息读取类 feishu_im_read / get_message / fetch_resource / search / patch。token 文件与日志： `~/.config/dsh-lark-mcp/tokens.json`， `~/.config/dsh-lark-mcp/dsh-lark-mcp.log`。

## 运行

```sh
LARK_APP_ID=cli_xxx LARK_APP_SECRET=xxx LARK_OWNER_OPEN_ID=ou_xxx \
  node node_modules/tsx/dist/cli.mjs src/index.ts
```

`feishu_auth_init` 会推授权卡片给 owner，轮询到 token 后落盘，之后可以自动续杯。第一次发授权卡片和 API 调用都需要先在飞书开发者后台为应用开通对应 scope，详见下节。

## 权限

工具层的鉴权方式决定 scope 开在哪个身份下：

| 模块 | 身份 | 调用方式 |
|---|---|---|
| 日历、任务、文档读写 / 创建 / 搜索 / 导入导出、wiki 用户版、消息搜索、通讯录搜索 | 用户 | `asUser()`（user_access_token） |
| 读消息 / 取资源 / patch 卡片 | 应用 | `im:message:readonly`（patch 沿用机器人已有的发送权限） |
| 云文档评论 | 应用 | 代码显式用 tenant_access_token |
| wiki 节点的增删改查，以及移动、复制 | 应用 | tenant_access_token，且需应用已加入知识空间 |

需要在开发者后台开通相关权限，你可以直接copy以下JSON来批量导入。

```json
{
  "scopes": {
    "tenant": [
      "im:message:readonly",
      "docs:document.comment:read",
      "docs:document.comment:create",
      "docs:document.comment:write_only",
      "wiki:wiki"
    ],
    "user": [
      "calendar:calendar:read",
      "calendar:calendar.event:create",
      "calendar:calendar.event:delete",
      "calendar:calendar.event:read",
      "calendar:calendar.event:reply",
      "calendar:calendar.event:update",
      "calendar:calendar.free_busy:read",
      "task:task:read",
      "task:task:write",
      "task:task:writeonly",
      "task:tasklist:read",
      "task:tasklist:write",
      "docx:document:readonly",
      "docx:document:create",
      "docx:document:write_only",
      "search:docs:read",
      "space:document:delete",
      "space:document:move",
      "space:document:retrieve",
      "drive:drive.metadata:readonly",
      "drive:file:download",
      "drive:file:upload",
      "docs:document:export",
      "docs:document.media:download",
      "docs:document.media:upload",
      "docs:document:copy",
      "wiki:member:create",
      "wiki:node:copy",
      "wiki:node:create",
      "wiki:node:move",
      "wiki:node:read",
      "wiki:node:retrieve",
      "wiki:space:read",
      "wiki:space:retrieve",
      "wiki:space:write_only",
      "wiki:wiki",
      "search:message",
      "contact:user:search",
      "offline_access"
    ]
  }
}
```

## 接入 dsh

本仓库的 MCP 是适配 PLAtinuM 系的版本，如要使用，需要在 dsh 的 preset 里把它挂成一个 MCP server，Agent才能使用。如果你已经部署了 dsh-lark-channel，它的 bundle 下已经写好了下面这段，将把三处 /path/to/dsh-lark-mcp 换成实际路径即可。

```yaml
  id: mcp-client-feishu
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    transport: stdio
    serverName: feishu
    command: node
    args:
      - /path/to/dsh-lark-mcp/node_modules/tsx/dist/cli.mjs
      - /path/to/dsh-lark-mcp/src/index.ts
    env:
      LARK_APP_ID: !!js process.env.FEISHU_APP_ID
      LARK_APP_SECRET: !!js process.env.FEISHU_APP_SECRET
      LARK_TIMEZONE: Asia/Shanghai
      LARK_OWNER_OPEN_ID: !!js (process.env.FEISHU_ALLOWED_OPEN_IDS || '').split(',')[0]
    cwd: /path/to/dsh-lark-mcp
    toolCallTimeoutMs: 660000
```
其中 **serverName: feishu** 是 MCP server 的名称，工具将在 Agent 侧显示为 mcp__feishu__\<tool\>。
