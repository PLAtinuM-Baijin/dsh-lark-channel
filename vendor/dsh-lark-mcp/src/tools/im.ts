/**
 * feishu_im_* MCP tools — read, search, fetch resources, patch cards.
 *
 * 发送消息不在这里：dsh 的 dsh-lark-channel 负责回复（feishu_send_text /
 * feishu_reply_mode / feishu_send_file），避免两套发送语义并存。
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { mkdir, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join, extname } from 'path';
import { getLarkClient, asUser, withAuth } from '../client.js';
import { withModuleAuth } from '../auth-guard.js';

// MIME type → extension map for downloaded resources
const MIME_TO_EXT: Record<string, string> = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif',
  'image/webp': '.webp', 'video/mp4': '.mp4', 'video/quicktime': '.mov',
  'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/ogg': '.ogg',
  'application/pdf': '.pdf', 'text/plain': '.txt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/zip': '.zip',
};

async function streamToBuffer(stream: any): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export function registerImTools(server: McpServer) {
  // ── read ───────────────────────────────────────────────────────────────────
  server.tool(
    'feishu_im_read',
    'Read messages from a chat or message thread.',
    {
      container_id:      z.string().describe('chat_id or message_id (for thread)'),
      container_id_type: z.enum(['chat', 'thread']).default('chat'),
      page_size:         z.number().int().default(20).optional(),
    },
    async ({ container_id, container_id_type, page_size }) => withAuth(async () => {
      const client = getLarkClient();
      const res = await client.im.message.list({
        params: { container_id_type, container_id, page_size: page_size ?? 20, sort_type: 'ByCreateTimeDesc' },
      });
      if ((res as any).code !== 0) throw new Error(`Lark API ${(res as any).code}: ${(res as any).msg}`);
      const items = ((res as any).data?.items ?? []).map((m: any) => {
        let body = m.body?.content;
        try { body = JSON.parse(body); } catch {}
        return {
          message_id: m.message_id,
          sender_id:  m.sender?.id,
          sender_type: m.sender?.sender_type,
          create_time: m.create_time,
          msg_type:   m.msg_type,
          content:    body,
        };
      });
      return { messages: items, count: items.length };
    }),
  );

  // ── get single message ─────────────────────────────────────────────────────
  server.tool(
    'feishu_im_get_message',
    [
      'Get one message by its message_id (om_xxx) — e.g. read a quoted/replied-to message',
      'referenced by parent_message_id in feishu_im_watch output.',
      '',
      'For msg_type=file the content holds file_key/file_name — pass them to feishu_im_fetch_resource',
      'to download it. For msg_type=image the content holds image_key.',
    ].join('\n'),
    {
      message_id: z.string().describe('Message ID (om_xxx)'),
    },
    async ({ message_id }) => withAuth(async () => {
      const client = getLarkClient();
      const res = await (client as any).im.message.get({ path: { message_id } });
      if (res.code !== 0) throw new Error(`Lark API ${res.code}: ${res.msg}`);
      const m = res.data?.items?.[0];
      if (!m) return { found: false, message_id };
      let content = m.body?.content ?? null;
      try { content = JSON.parse(content); } catch { /* keep raw string */ }
      return {
        found: true,
        message_id: m.message_id,
        chat_id: m.chat_id,
        sender_id: m.sender?.id,
        msg_type: m.msg_type,
        create_time: m.create_time,
        parent_message_id: m.parent_id || undefined,
        content,
      };
    }),
  );

  // ── fetch_resource ─────────────────────────────────────────────────────────
  server.tool(
    'feishu_im_fetch_resource',
    'Download a file or image from a Lark message to a local temp file. Use the file_key or image_key from message content.',
    {
      message_id: z.string().describe('Message ID (om_xxx)'),
      file_key:   z.string().describe('file_key (file_xxx) or image_key (img_xxx) from the message content'),
      type:       z.enum(['image', 'file']).describe('"image" for images, "file" for files/audio/video'),
    },
    async ({ message_id, file_key, type }) => withAuth(async () => {
      const client = getLarkClient();
      const res = await (client.im.messageResource as any).get({
        path: { message_id, file_key },
        params: { type },
      });
      if (res.code !== undefined && res.code !== 0) throw new Error(`Lark API ${res.code}: ${res.msg}`);

      // Response is a binary stream
      const stream = typeof res.getReadableStream === 'function' ? res.getReadableStream() : res;
      const buffer = await streamToBuffer(stream);

      // Prefer the original filename's extension — Feishu reports generic content-types
      // (e.g. application/msword for .docx), which would otherwise save as .bin.
      let nameExt = '';
      if (type === 'file') {
        try {
          const mRes = await (client as any).im.message.get({ path: { message_id } });
          const m = mRes?.data?.items?.[0];
          if (m?.message_id === message_id && m?.msg_type === 'file') {
            let mc: any = m.body?.content ?? '';
            try { mc = JSON.parse(mc); } catch { /* keep string */ }
            if (mc?.file_name) nameExt = extname(String(mc.file_name)).toLowerCase();
          }
        } catch { /* best-effort — fall back to MIME map */ }
      }

      // Infer extension from Content-Type header
      const contentType: string = res.headers?.['content-type'] ?? '';
      const mimeType = contentType.split(';')[0].trim();
      const ext = nameExt || MIME_TO_EXT[mimeType] || '.bin';

      const dir = join(tmpdir(), 'dsh-lark-mcp');
      await mkdir(dir, { recursive: true });
      const saved_path = join(dir, `${file_key}${ext}`);
      await writeFile(saved_path, buffer);

      return { saved_path, size_bytes: buffer.length, content_type: contentType, file_key };
    }),
  );

  // ── search ─────────────────────────────────────────────────────────────────
  server.tool(
    'feishu_im_search',
    'Search messages by keyword. Returns matching message IDs.',
    {
      query:     z.string().describe('Search keyword'),
      page_size: z.number().int().default(20).optional(),
    },
    async ({ query, page_size }) => withModuleAuth('im', async () => {
      const client = getLarkClient();
      // Use the search/v2 message search endpoint
      const res = await (client as any).search.v2.message.create({
        params: { page_size: page_size ?? 20 },
        data: { query },
      }, asUser());
      if (res.code !== 0) throw new Error(`Lark API ${res.code}: ${res.msg}`);
      // search/v2/message returns an array of message ID strings, not full message objects
      const messageIds: string[] = res.data?.items ?? [];
      return { message_ids: messageIds, count: messageIds.length };
    }),
  );

  // ── patch (update card content) ────────────────────────────────────────────
  server.tool(
    'feishu_im_patch',
    [
      'Update the content of an existing interactive card message in-place.',
      'Use this to transition a card from one state to another (e.g. blue auth button → green success).',
      '',
      'message_id — the om_xxx ID returned when the card was originally sent.',
      'card       — the new card JSON (same format as feishu_im_send card param).',
    ].join('\n'),
    {
      message_id: z.string().describe('Message ID to update (om_xxx)'),
      card:       z.string().describe('New card JSON string (schema 2.0)'),
    },
    async ({ message_id, card }) => withAuth(async () => {
      const client = getLarkClient();
      const res = await (client as any).im.message.patch({
        path: { message_id },
        data: { content: card },
      });
      if (res.code !== 0) throw new Error(`Lark API ${res.code}: ${res.msg}`);
      return { updated: true, message_id };
    }),
  );
}
