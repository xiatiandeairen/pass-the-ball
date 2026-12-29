// 替用户建一份自己的协作文档：任务、约定，和大家怎么一起维护它。

import type { EngineInterface } from 'claude-code'

import { cardIn, cardText, type Draft } from './card'
import { callDocs, inDoc, openDoc, text, type Op } from './docs'
import { BY_HEADER, CONFIRMED, KIND_HEADERS, PACT_HEADERS, STATES } from './table'
import type { Doc } from './turn'
import { faultIn, lineOf } from './words'

/** 放什么：给用户看的话，和写进文档的规矩。 */
export const HOLDS: Record<string, { label: string; rule: string }> = {
  tasks: { label: '只放任务和约定', rule: '这里只放任务和约定，方案和结论写在别的文档里' },
  content: { label: '还一起写方案、结论', rule: '方案和结论也写在这里：正文只写结论，讨论留在评论里' },
}
/** 别人想改正文怎么办。 */
export const EDITS: Record<string, { label: string; rule: string }> = {
  suggest: { label: '只能提建议，由文档主人定', rule: '想改正文，提建议，由文档主人定' },
  sections: { label: '分节负责：自己那节直接改，别人的节提建议', rule: '正文每一节写明负责人：自己那节直接改，别人的节提建议，由那一节的负责人定' },
  anyone: { label: '谁都能直接改，改了写一句改了什么、为什么', rule: '正文谁都能直接改；改了结论，写一句改了什么、为什么' },
}
// 不问用户、每份都一样的。
const ALWAYS = ['约定里每人只改自己的几行；对别人的有意见，写成那几行上的评论', '事项的一行只由派的人和办的人改']
const LAST = ['已定稿的内容一律提建议，不直接改', '这几条只有文档主人能改。它们靠各人的 Claude 遵守，不是文档权限，在网页上直接改是拦不住的']

export type Spec = { title: string; said: string; card: Draft; holds: string; edits: string; remind: string }

/** 看懂要建什么，没说的几样用最常用的；不行就说哪里不对。 */
export const specOf = (input: Record<string, unknown>, presets: string[]): Spec | string => {
  const title = lineOf(input.title)
  const [holds, edits, remind] = [String(input.holds ?? 'tasks'), String(input.edits ?? 'suggest'), String(input.remind ?? '平常')]
  // 标题按 markdown 写进去，带这些字符会变样。
  if (!title || title.length > 60 || /[<>#*`[\]\\]/.test(title)) return '标题要写，60 字以内，不带 <>#*`[]\\ 这些符号'
  if (!Object.hasOwn(HOLDS, holds)) return `holds 只有 ${Object.keys(HOLDS).join('、')}`
  if (!Object.hasOwn(EDITS, edits)) return `edits 只有 ${Object.keys(EDITS).join('、')}`
  if (!presets.includes(remind)) return `remind 只有 ${presets.join('、')}`
  const said = lineOf(input.said)
  const card = cardIn(input)
  if (typeof card === 'string') return card
  const wrong = faultIn(title) ?? faultIn(said)
  return wrong ?? { title, said, card, holds, edits, remind }
}

/** 哪句是本人说的，哪些是照着拟的：点头之前要分得清。 */
export const sourceText = (said: string) => (said ? `原话：“${said}”。下面是照这句话拟的，不对就改。` : '下面是照以前确认过的约定拟的，不对就改。')

/** 确认框里的全文。 */
export const specText = ({ title, said, card, holds, edits, remind }: Spec) =>
  `创建《${title}》？\n\n${sourceText(said)}\n\n${cardText(card)}\n\n其余几样：\n放什么：${HOLDS[holds]?.label}\n别人想改正文：${EDITS[edits]?.label}\n怎么提醒：${remind}`

const md = (content: string): Op => ({ op: 'insert', target: { kind: 'root' }, side: 'end', source: { as: 'markdown', from: { kind: 'inline', content } } })
const table = (heads: readonly string[], rows: Record<string, Op>[]): Op => {
  const row = (isHeader: boolean, of: (h: string) => Op | undefined) => ({ type: 'row', content: heads.map(h => ({ type: 'cell', ...(isHeader ? { attrs: { header: true } } : {}), content: [{ type: 'paragraph', ...(of(h) ? { content: [of(h)] } : {}) }] })) })
  return { op: 'insert', target: { kind: 'root' }, side: 'end', source: { as: 'blocks', from: { kind: 'inline', content: [{ type: 'table', content: [row(true, text), ...rows.map(cells => row(false, h => cells[h]))] }] } } }
}
const list = (lines: string[]) => lines.map(x => `- ${x}`).join('\n')

const START = `## 怎么开始

1. 装 pass-the-ball 插件。
2. 把这份文档的链接发给自己的 Claude，说一句负责什么。它拟好约定，点一次就定下来。
3. 以后有事要文档主人办，直接告诉 Claude，它会加到下面的表里，文档主人就会收到。`
const NOTES = `## 说明

${list([
  '没装插件也能用：在事项表里手动加一行，谁派的 @ 自己，谁办 @ 文档主人，状态选“未送达”。这样收不到提醒，要自己回来看结果；变成“待补充”就是缺信息，补好后改回“未送达”',
  '能打开这份文档的人看得到全部任务，敏感的事别写在这里',
])}`
const CONTENT = `## 方案和结论

一件事写一节。`
const BY_SECTION = '标题的下一行写“负责人：@某人 · 在写”，写完改成“已定稿”。'

/** 建好并写完整页。页面建了、内容没写进去时，link 照样给，why 是原因。 */
export async function createDoc($: EngineInterface, spec: Spec, now: number): Promise<{ slug: string; link: string; doc?: Doc; why?: unknown }> {
  const options = (names: readonly string[]) => names.map(name => ({ name }))
  const { lids, frame } = await callDocs($, 'batch', {
    container: { kind: 'project', create: { name: spec.title, doc: {
      blocks: { asof: { type: 'date', value: new Date(now - new Date(now).getTimezoneOffset() * 60_000).toISOString().slice(0, 10) }, me: { type: 'mention', user: 'me' } },
      markdown: `# ${spec.title}\n\n<?claude block asof?> · <?claude block me?>\n\n交给文档主人的任务都加在这里，怎么协作也在这里谈。`,
    } } },
    batch: [
      { $lid: 's', verb: 'create', object: 'enum', payload: { value: { name: '状态', options: options(STATES) } } },
      { $lid: 'q', verb: 'create', object: 'enum', payload: { value: { name: '确认', options: options(['未确认', CONFIRMED]) } } },
    ],
  })
  const link = frame?.url ?? ''
  const slug = link.split('/').at(-1) ?? ''
  if (!slug) throw new Error('没拿到文档链接')
  const isContent = spec.holds === 'content'
  const rules = [...ALWAYS, HOLDS[spec.holds]!.rule, EDITS[spec.edits]!.rule, ...LAST]
  const me = { type: 'mention', user: 'me' }
  const ops = [
    md(`${START}\n\n## 事项`),
    table(['编号', '事项', BY_HEADER, '谁办', '状态', '回复', '最近更新'], [{ 编号: text('T1'), 状态: { type: 'dropdown', enum: lids?.s } }]),
    md(`${isContent ? `${CONTENT}${spec.edits === 'sections' ? BY_SECTION : ''}\n\n` : ''}## 协作约定`),
    table(PACT_HEADERS, [{ 谁: me, 负责: text(spec.card.duty), 不负责: text(spec.card.not), 确认: { type: 'dropdown', enum: lids?.q, index: 1 } }]),
    md('什么事来找、要带什么：'),
    table(KIND_HEADERS, spec.card.kinds.map(k => ({ 找谁: me, 哪类事: text(k.name), 要带什么: text(k.bring) }))),
    md(`${list(rules)}\n\n${NOTES}`),
  ]
  let why: unknown
  try {
    await callDocs($, 'update', { ref: { object: 'node', id: lids?.n ?? '' }, engine: 'prose', container: inDoc(slug), payload: { ops } })
  } catch (err) {
    why = err
  }
  // 没收到回音不等于没写成，以文档里实际有的为准。
  const opened = await openDoc($, slug, '', now).catch(() => undefined)
  const isWhole = opened && opened.page.hasTable && opened.page.pacts.some(p => p.kinds.length === spec.card.kinds.length)
  return { slug, link, doc: opened && { ...opened.doc, isOwner: true }, why: isWhole ? undefined : (why ?? (opened ? new Error('内容没写全') : undefined)) }
}

