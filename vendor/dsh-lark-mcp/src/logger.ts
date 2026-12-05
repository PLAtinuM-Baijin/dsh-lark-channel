/**
 * Simple append-only NDJSON logger for dsh-lark-mcp.
 * Writes to ~/.config/dsh-lark-mcp/dsh-lark-mcp.log
 *
 * Three event types:
 *   {"ts":"...","event":"message","from":"ou_xxx","chat_id":"oc_xxx","text":"..."}
 *   {"ts":"...","event":"raw_message","message_id":"om_xxx","sender_id":"ou_xxx",...}
 *   {"ts":"...","event":"tool_call","tool":"feishu_im_send","params":{...},"ok":true,"ms":142}
 *
 * Rotation: when dsh-lark-mcp.log exceeds MAX_LOG_BYTES (5 MB), it is renamed to
 * dsh-lark-mcp.log.old (overwriting any previous .old file) and a fresh log is started.
 * At most ~10 MB of disk space is used at any time.
 */

import { appendFileSync, mkdirSync, renameSync, statSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

// ── Stderr-only SDK logger ───────────────────────────────────────────────────
// The Lark SDK's defaultLogger writes to stdout (console.info/log), which
// corrupts the MCP stdio transport. Pass this to any lark.Client, WSClient,
// or EventDispatcher constructor to redirect all SDK output to stderr.

export const stderrLogger = {
  error: (...msg: any[]) => process.stderr.write(`[lark-sdk] error: ${msg.join(' ')}\n`),
  warn:  (...msg: any[]) => process.stderr.write(`[lark-sdk] warn:  ${msg.join(' ')}\n`),
  info:  (...msg: any[]) => process.stderr.write(`[lark-sdk] info:  ${msg.join(' ')}\n`),
  debug: (...msg: any[]) => process.stderr.write(`[lark-sdk] debug: ${msg.join(' ')}\n`),
  trace: (...msg: any[]) => process.stderr.write(`[lark-sdk] trace: ${msg.join(' ')}\n`),
};

const LOG_DIR  = join(homedir(), '.config', 'dsh-lark-mcp');
const LOG_FILE = join(LOG_DIR, 'dsh-lark-mcp.log');
const LOG_OLD  = join(LOG_DIR, 'dsh-lark-mcp.log.old');

const MAX_LOG_BYTES = 5 * 1024 * 1024; // 5 MB

try { mkdirSync(LOG_DIR, { recursive: true }); } catch { /* already exists */ }

// ── Internal write ──────────────────────────────────────────────────────────

function rotateIfNeeded(): void {
  try {
    const size = statSync(LOG_FILE).size;
    if (size >= MAX_LOG_BYTES) renameSync(LOG_FILE, LOG_OLD);
  } catch { /* file doesn't exist yet — fine */ }
}

function write(entry: object): void {
  try {
    rotateIfNeeded();
    appendFileSync(LOG_FILE, JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n');
  } catch { /* never throw from logger */ }
}

// ── Public API ──────────────────────────────────────────────────────────────

/** Log an incoming Feishu message (called from ws.ts). */
export function logMessage(opts: {
  from:     string;
  chat_id:  string;
  msg_type: string;
  content:  any;
}): void {
  const text = opts.msg_type === 'text'
    ? String(opts.content?.text ?? '').slice(0, 300)
    : `[${opts.msg_type}]`;
  write({ event: 'message', from: opts.from, chat_id: opts.chat_id, text });
}

/** Log the full raw queued message (untruncated) — for debugging WS delivery. */
export function logRawMessage(msg: {
  message_id: string;
  sender_id:  string;
  chat_id:    string;
  msg_type:   string;
  content:    any;
  parent_id?: string;
}): void {
  write({ event: 'raw_message', ...msg });
}

/** Log a tool call (called via the server.tool wrapper in index.ts). */
export function logToolCall(tool: string, params: Record<string, unknown>, ok: boolean, ms: number): void {
  write({ event: 'tool_call', tool, params: sanitize(params), ok, ms });
}

// ── Helpers ──────────────────────────────────────────────────────────────────

// Params that are large or not useful to log
const OMIT = new Set(['card', 'post_rows', 'image_path', 'file_path', 'file_name']);

function sanitize(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    if (OMIT.has(k)) { out[k] = '[omitted]'; continue; }
    if (typeof v === 'string' && v.length > 200) { out[k] = v.slice(0, 200) + '…'; continue; }
    out[k] = v;
  }
  return out;
}
