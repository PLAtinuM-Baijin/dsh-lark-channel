/**
 * Lark MCP Server — dsh 精简版
 *
 * 与 CC 版的区别：不做 WS 收消息、watch 轮询、定时任务、交互卡片回调和主动
 * 发消息 —— 收消息和回复由 dsh 的 dsh-lark-channel 负责。这里只提供文档、日历、
 * 任务、wiki、通讯录和消息读取类工具，挂给 owner 私聊会话使用。
 *
 * Usage:
 *   LARK_APP_ID=cli_xxx LARK_APP_SECRET=xxx node node_modules/tsx/dist/cli.mjs src/index.ts
 *
 * Token 持久化在 ~/.config/dsh-lark-mcp/tokens.json 并自动刷新。
 *
 * Environment variables:
 *   LARK_APP_ID        (required) Lark app ID
 *   LARK_APP_SECRET    (required) Lark app secret
 *   LARK_TIMEZONE      (optional) Timezone for calendar/task times, default Asia/Shanghai
 *   LARK_OWNER_OPEN_ID (optional) Owner open_id used to deliver the OAuth card
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { initAuth, fetchOwnerOpenIdFromApp, getOwnerOpenId } from './auth.js';
import { logToolCall } from './logger.js';
import { registerAuthTools } from './tools/auth.js';
import { registerPeopleTools } from './tools/people.js';
import { registerCalendarTools } from './tools/calendar.js';
import { registerTaskTools } from './tools/task.js';
import { registerImTools } from './tools/im.js';
import { registerDocTools, registerCommentTools } from './tools/docs.js';

// ---------------------------------------------------------------------------
// Global error safety — prevent unhandled rejections from crashing the process
// ---------------------------------------------------------------------------

process.on('unhandledRejection', (reason) => {
  process.stderr.write(`[dsh-lark-mcp] Unhandled rejection (kept alive): ${reason}\n`);
});

process.on('uncaughtException', (err) => {
  process.stderr.write(`[dsh-lark-mcp] Uncaught exception (kept alive): ${err?.message ?? err}\n`);
});

// ---------------------------------------------------------------------------
// Server setup
// ---------------------------------------------------------------------------

const server = new McpServer({
  name: 'dsh-lark-mcp',
  version: '0.1.0',
});

// Load persisted token and schedule auto-refresh
initAuth();

const appId = process.env.LARK_APP_ID;
const appSecret = process.env.LARK_APP_SECRET;
if (appId && appSecret && getOwnerOpenId() === null) {
  fetchOwnerOpenIdFromApp(appId, appSecret).catch(() => { /* error logged inside */ });
}

// Wrap server.tool to log every tool call before registering tools
const _origTool = server.tool.bind(server);
(server as any).tool = function (name: string, ...rest: any[]) {
  const handler = rest[rest.length - 1];
  if (typeof handler === 'function') {
    rest[rest.length - 1] = async (params: any, extra: any) => {
      const t0 = Date.now();
      try {
        const result = await handler(params, extra);
        logToolCall(name, params ?? {}, true, Date.now() - t0);
        return result;
      } catch (err) {
        logToolCall(name, params ?? {}, false, Date.now() - t0);
        throw err;
      }
    };
  }
  return (_origTool as any)(name, ...rest);
};

// Tools
registerAuthTools(server);
registerPeopleTools(server);
registerCalendarTools(server);
registerTaskTools(server);
registerImTools(server);
registerDocTools(server);
registerCommentTools(server);

// ---------------------------------------------------------------------------
// Connect via stdio
// ---------------------------------------------------------------------------

const transport = new StdioServerTransport();
await server.connect(transport);
process.stderr.write('[dsh-lark-mcp] Server ready\n');

// Exit when the MCP client disconnects (stdin closes).
process.stdin.on('end', () => {
  process.stderr.write('[dsh-lark-mcp] stdin closed — exiting\n');
  process.exit(0);
});
