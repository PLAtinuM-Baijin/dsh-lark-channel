import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPostContent, outboundTarget } from '../src/outbound.js'

test('outboundTarget：默认直发，只有显式 reply 才引用', () => {
  assert.equal(outboundTarget({ replyTo: undefined, proactive: false, delivery: undefined }), undefined)
  assert.deepEqual(outboundTarget({ replyTo: 'om_1', proactive: false, delivery: undefined }), { replyTo: undefined })
  assert.deepEqual(outboundTarget({ replyTo: 'om_1', proactive: true, delivery: undefined }), { replyTo: undefined })
})

test('buildPostContent：没有 mention 时只有 md 节点', () => {
  const content = JSON.parse(buildPostContent('你好', undefined))
  assert.deepEqual(content.zh_cn.content, [[{ tag: 'md', text: '你好' }]])
})

test('buildPostContent：有 mention 时正文前加 at 元素', () => {
  const content = JSON.parse(buildPostContent('你好', { openId: 'ou_abc' }))
  assert.deepEqual(content.zh_cn.content, [
    [{ tag: 'at', user_id: 'ou_abc' }],
    [{ tag: 'md', text: '你好' }],
  ])
})

test('buildPostContent：mention 缺 openId 时退回普通 md', () => {
  const content = JSON.parse(buildPostContent('hi', { appId: 'cli_x' }))
  assert.deepEqual(content.zh_cn.content, [[{ tag: 'md', text: 'hi' }]])
})

test('outboundTarget：delivery 覆盖当前轮', () => {
  assert.deepEqual(outboundTarget({ replyTo: 'om_1', proactive: false, delivery: { mode: 'direct' } }), {
    replyTo: undefined,
  })
  assert.deepEqual(outboundTarget({ replyTo: 'om_1', proactive: false, delivery: { mode: 'reply', replyTo: 'om_9' } }), {
    replyTo: 'om_9',
  })
  assert.deepEqual(outboundTarget({ replyTo: 'om_1', proactive: false, delivery: { mode: 'reply' } }), {
    replyTo: 'om_1',
  })
  assert.deepEqual(outboundTarget({ replyTo: undefined, proactive: false, delivery: { mode: 'reply' } }), {
    replyTo: undefined,
  })
})
