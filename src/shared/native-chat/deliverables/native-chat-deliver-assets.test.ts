import { describe, expect, it } from 'vitest'
import { parseNativeChatDeliverAssets } from './native-chat-deliver-assets'

describe('parseNativeChatDeliverAssets', () => {
  it('strips a trailing deliver-assets block into captioned file groups', () => {
    const text = [
      '已完成。**加粗**保持不变',
      '',
      '<deliver-assets>',
      '<media type="file" src="/tmp/agent.md" caption="B 组顾问子代理定义（只读）" />',
      '<media type="file" src="/tmp/common.md" caption="共用约束" />',
      '</deliver-assets>'
    ].join('\n')
    expect(parseNativeChatDeliverAssets(text)).toEqual({
      text: '已完成。**加粗**保持不变',
      groups: [
        [
          { path: '/tmp/agent.md', name: 'B 组顾问子代理定义（只读）', type: 'file' },
          { path: '/tmp/common.md', name: '共用约束', type: 'file' }
        ]
      ]
    })
  })

  it('ignores tags inside fenced code and inline code spans', () => {
    const block = '<deliver-assets><media src="/tmp/a.md" /></deliver-assets>'
    const text = `正文\n\n\`\`\`html\n${block}\n\`\`\`\n\n行内 \`${block}\` 示例\n\n${block}`
    const view = parseNativeChatDeliverAssets(text)
    expect(view.groups).toEqual([[{ path: '/tmp/a.md' }]])
    expect(view.text).toBe(`正文\n\n\`\`\`html\n${block}\n\`\`\`\n\n行内 \`${block}\` 示例`)
  })

  it('supports item syntax, entity decoding and deduplicates repeated paths', () => {
    const text = [
      '<deliver-assets><item><path>/tmp/a.md</path><name>A &amp; B</name><type>file</type></item></deliver-assets>',
      '<deliver-assets><media src="/tmp/a.md" caption="重复" /></deliver-assets>',
      '<media src="/tmp/b.png" type="image" role="evidence" />',
      '<media src="/tmp/c.png" type="image" />'
    ].join('\n')
    expect(parseNativeChatDeliverAssets(text)).toEqual({
      text: '',
      groups: [
        [{ path: '/tmp/a.md', name: 'A & B', type: 'file' }],
        [
          { path: '/tmp/b.png', type: 'image', role: 'evidence' },
          { path: '/tmp/c.png', type: 'image' }
        ]
      ]
    })
  })

  it('leaves blocks with no usable item and text without tags untouched', () => {
    const invalid = '前文\n<deliver-assets><media type="file" /></deliver-assets>\n后文'
    expect(parseNativeChatDeliverAssets(invalid)).toEqual({ text: invalid, groups: [] })
    const plain = '普通回复  保留换行\n\n`<media src="/tmp/x">`'
    expect(parseNativeChatDeliverAssets(plain)).toEqual({ text: plain, groups: [] })
  })

  it('hides only an unclosed trailing block while streaming', () => {
    const partial = '已完成，交付文件如下：\n\n<deliver-assets>\n<media type="file" src="/tmp/a.m'
    expect(parseNativeChatDeliverAssets(partial, { hideIncompleteTail: true })).toEqual({
      text: '已完成，交付文件如下：',
      groups: []
    })
    expect(parseNativeChatDeliverAssets(partial, { hideIncompleteTail: false }).text).toBe(partial)
  })
})
