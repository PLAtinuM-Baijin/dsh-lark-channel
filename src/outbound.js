/**
 * 出站：引用回复、主动消息与失败兜底。
 * 默认直发（im.message.create）；模型显式选择引用时才用 reply，
 * 引用目标被撤回/删除导致 reply 失败时，自动改发一条不引用的新消息。
 */
import { REPLY_CHUNK } from './constants.js'
import { recordMessage } from './history-store.js'
import { checkLark } from './lark-utils.js'
import { split } from './text-utils.js'

/**
 * 这一轮当前的发送目标：
 *   { replyTo } —— 引用回复某条消息；replyTo 为空表示直接发新消息；
 *   undefined   —— 没有可发送的东西（非主动轮且没有触发消息）。
 * 默认直发，只有模型显式选择 reply 才引用。
 */
export function outboundTarget(state) {
  if (state.delivery?.mode === 'direct') return { replyTo: undefined }
  if (state.delivery?.mode === 'reply') {
    const replyTo = state.delivery.replyTo ?? state.replyTo
    return replyTo === undefined ? { replyTo: undefined } : { replyTo }
  }
  if (state.proactive) return { replyTo: undefined }
  return state.replyTo === undefined ? undefined : { replyTo: undefined }
}

/**
 * 飞书 post（富文本）消息的 content 字段：正文是 CommonMark+GFM 的 md 节点；
 * 需要 @ 其他机器人时（mention = { openId }），在正文前加一段真正的 at 元素，
 * 对方才收得到这条消息（机器人只接收 @ 它的群消息）。
 */
export function buildPostContent(chunk, mention) {
  const rows = []
  if (typeof mention?.openId === 'string' && mention.openId !== '') {
    rows.push([{ tag: 'at', user_id: mention.openId }])
  }
  rows.push([{ tag: 'md', text: chunk }])
  return JSON.stringify({ zh_cn: { content: rows } })
}

export function createOutbound({ client, log }) {
  /**
   * 引用回复。chatId 用于兜底：引用目标被撤回/删除时，reply 会失败，
   * 这时改发一条不引用的新消息，而不是把整条回复吞掉。
   */
  async function sendText(messageId, text, chatId, mention = undefined) {
    const messageIds = []
    for (const chunk of split(text, REPLY_CHUNK)) {
      const content = buildPostContent(chunk, mention)
      let res
      try {
        res = checkLark(await client.im.message.reply({
          path: { message_id: messageId },
          data: { msg_type: 'post', content },
        }))
      } catch (error) {
        if (chatId === undefined) throw error
        const line = `dsh-lark-channel: reply to ${messageId} failed; sending directly: ${String(error)}`
        log.warn(line)
        console.warn(line)
        res = checkLark(await client.im.message.create({
          params: { receive_id_type: 'chat_id' },
          data: { receive_id: chatId, msg_type: 'post', content },
        }))
      }
      const sentId = res?.data?.message_id
      if (typeof sentId === 'string' && sentId !== '') {
        messageIds.push(sentId)
        recordMessage(chatId, { id: sentId, at: Date.now(), from: 'bot', text: chunk })
      }
    }
    return messageIds
  }

  /** 主动消息：不引用任何消息，直接发到 chat_id。 */
  async function sendChatText(chatId, text, mention = undefined) {
    const messageIds = []
    for (const chunk of split(text, REPLY_CHUNK)) {
      const res = checkLark(await client.im.message.create({
        params: { receive_id_type: 'chat_id' },
        data: { receive_id: chatId, msg_type: 'post', content: buildPostContent(chunk, mention) },
      }))
      const messageId = res?.data?.message_id
      if (typeof messageId === 'string' && messageId !== '') {
        messageIds.push(messageId)
        recordMessage(chatId, { id: messageId, at: Date.now(), from: 'bot', text: chunk })
      }
    }
    return messageIds
  }

  async function sendTextSafe(messageId, text, chatId, mention = undefined) {
    try {
      await sendText(messageId, text, chatId, mention)
    } catch (error) {
      log.warn(`dsh-lark-channel: failed to send fallback text for ${messageId}: ${String(error)}`)
      console.warn(`dsh-lark-channel: failed to send fallback text for ${messageId}: ${String(error)}`)
    }
  }

  async function sendChatTextSafe(chatId, text, mention = undefined) {
    try {
      await sendChatText(chatId, text, mention)
    } catch (error) {
      log.warn(`dsh-lark-channel: failed to send proactive text to ${chatId}: ${String(error)}`)
      console.warn(`dsh-lark-channel: failed to send proactive text to ${chatId}: ${String(error)}`)
    }
  }

  /** 超时/出错提示：按这一轮当前选定的发送方式发。 */
  function sendTurnNotice(state, text) {
    const target = outboundTarget(state)
    if (target === undefined) return Promise.resolve()
    return target.replyTo !== undefined ? sendText(target.replyTo, text, state.chatId) : sendChatText(state.chatId, text)
  }

  return { sendText, sendChatText, sendTextSafe, sendChatTextSafe, sendTurnNotice }
}
