// 第二版第 3 步：一起写正文时，建议和评论只找该处理的人
import { expect, test, type Engine } from 'claude-code/testing'

import { plainText } from '../hooks/table'
import { band, comment, doc, edit, START, world, xmlOf, type FakeDoc, TAG } from './fake'

const lines = async ($: Engine) => {
  const ui = await band($)
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(t => t !== TAG && t !== '打开文档')
  await ui.unmount()
  return all
}
const row = (no: string, who: string, state: string) => ({ no, topic: `事项${no}`, who, state })
const MIN = 60_000

let n = 500
const p = (inner: string, attrs = '') => `<paragraph id='.${n++}' h='x'${attrs}>${inner}</paragraph>`
const t = (s: string) => `<text id='.${n++}'>${s}</text>`
/** 一节：标题、负责人那行（有的话）、正文。 */
const section = (title: string, owner: string, status: string, ...body: string[]) => {
  const at = owner && `<mention id='.${n++}' user='${owner === '我' ? 'me' : `u-${owner}`}' name='${owner}'${owner === '我' ? " self='true'" : ''}/>`
  // 标题的 id 不随正文改动变，和真文档一样。
  return `<paragraph id='h.${[...title].reduce((sum, c) => sum * 7 + c.charCodeAt(0), 0) % 99991}' h='x' heading='2'>${t(title)}</paragraph>` + (owner ? p(`${t('负责人：')}${at}${t(` · ${status}`)}`) : '') + body.join('')
}
const swap = (s: number, from: string, to: string) => p(`${t('超时')}<text id='.${n++}'><ins s='${s}'>${to}</ins></text><text id='.${n++}'><del s='${s}'>${from}</del></text>${t('秒')}`)
/** 文档末尾的建议清单：[序号, 谁提的, 第几分钟提的]。 */
const pending = (...all: [number, string, number?][]) => `<suggestions>${all.map(([i, by, at = 0]) => `<s n='${i}' id='sg_${i}' ops='del ins' by='${by === '我' ? 'me' : `u-${by}`}' via='mcp'${by === '我' ? " mine='1'" : ''} at='2026-12-23T09:${String(at).padStart(2, '0')}:00.000Z'/>`).join('')}</suggestions>`
const NOTE = '<pending-suggestions>This doc holds suggestions that nobody has accepted yet.</pending-suggestions>'
const people = p(`<mention id='.${n++}' user='u-小王' name='小王'/><mention id='.${n++}' user='u-小李' name='小李'/>`)
const written = (isMine: boolean, xml: string, rows: ReturnType<typeof row>[] = [row('T1', '@小王', '已完成')]): FakeDoc => ({ ...doc('登录改版', isMine, rows), xml: people + xml })
const change = (d: FakeDoc, xml: string) => { d.xml = people + xml; d.rev += 1 }

// U28 改别人在写的节：只提醒这一节的负责人，处理完就消失
test('av_suggest_goes_to_the_section_owner', async ($, on) => {
  const mine = written(false, section('iOS 方案', '我', '在写', swap(1, '10', '5')) + pending([1, '小王']))
  const { clock, log } = world(on, [mine])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['● 小王建议改  《登录改版》iOS 方案：“10”→“5”'])
  expect(log.notices).toEqual(['小王建议改  《登录改版》iOS 方案：“10”→“5”'])
  const ui = await band($)
  expect(((await ui.findAll({ type: 'Link' }))[0]!.props as { href: string }).href).toBe('https://x/登录改版')
  await ui.unmount()
  change(mine, section('iOS 方案', '我', '在写', p(t('超时5秒'))))
  await clock.advance(16_000)
  expect(await lines($)).toEqual([])
})

// U28.1 文档主人和不相干的人不被提醒；自己提的也不提醒自己
for (const [name, isMine, owner, by] of [['doc_owner', true, '小李', '小王'], ['other_people', false, '小李', '小王'], ['the_one_who_suggested', false, '我', '我']] as const) test(`av_suggest_in_progress_is_quiet_for_${name}`, async ($, on) => {
  const { clock, log } = world(on, [written(isMine, section('iOS 方案', owner, '在写', swap(1, '10', '5')) + pending([1, by]))])
  await $.session.start(START)
  await clock.advance(16_000)
  expect([await lines($), log.notices]).toEqual([[], []])
})

// U28.2 已定稿的节、没写负责人的节：找文档主人，不找负责人
for (const [name, body] of [['final', section('iOS 方案', '我', '已定稿', swap(1, '10', '5'))], ['unowned', section('iOS 方案', '', '', swap(1, '10', '5'))]] as const) test(`av_suggest_on_${name}_section_goes_to_doc_owner`, async ($, on) => {
  const rest = section('背景', '小李', '在写') + pending([1, '小王'])
  const [owned, shared] = [{ ...written(true, body + rest), slug: 'a' }, { ...written(false, body + rest, [row('T1', '@我', '在办')]), slug: 'b', title: '别人的' }]
  const { clock } = world(on, [owned, shared])
  await $.session.start(START)
  await clock.advance(16_000)
  expect((await lines($)).filter(l => l.includes('建议'))).toEqual(['● 小王建议改  《登录改版》iOS 方案：“10”→“5”'])
})

// U28.3 小标题下面没另写负责人的，归上面那一节；下一个同级标题开始就不归了
test('av_suggest_under_a_subheading_belongs_to_the_section', async ($, on) => {
  const { clock } = world(on, [written(false, section('iOS 方案', '我', '在写') + p(t('细节'), " heading='3'") + swap(1, '10', '5') + section('发布', '', '', swap(2, '1', '2')) + pending([1, '小王'], [2, '小王']))])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['● 小王建议改  《登录改版》iOS 方案：“10”→“5”'])
})

// U28.4 同一个人在一节里提好几条，合成一件；接受掉一条不再弹，又提新的才再弹
test('av_suggest_same_person_is_one_reminder', async ($, on) => {
  const [a, b, c] = [swap(1, '10', '5'), swap(2, '3', '4'), swap(3, '7', '8')]
  const d = written(false, section('iOS 方案', '我', '在写', a, b) + pending([1, '小王', 1], [2, '小王', 2]))
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['● 小王建议改  《登录改版》iOS 方案：“10”→“5” 等 2 处'])
  change(d, section('iOS 方案', '我', '在写', a) + pending([1, '小王', 1]))
  await clock.advance(16_000)
  expect([await lines($), log.notices.length]).toEqual([['● 小王建议改  《登录改版》iOS 方案：“10”→“5”'], 1])
  change(d, section('iOS 方案', '我', '在写', a, c) + pending([1, '小王', 1], [3, '小王', 9]))
  await clock.advance(16_000)
  expect(log.notices.length).toBe(2)
})

// U28.5 正文上的疑问只找这一节的负责人；没写负责人的找文档主人
test('av_body_question_goes_to_the_section_owner', async ($, on) => {
  const mark = (id: string) => p(`<comment id='${id}'/>${t('超时10秒')}`)
  const shared = { ...written(false, section('iOS 方案', '我', '在写', mark('c1')) + section('背景', '小李', '在写', mark('c2')) + section('发布', '', '', mark('c3'))), slug: 'b', title: '别人的' }
  const owned = { ...written(true, section('iOS 方案', '小李', '在写', mark('c1')) + section('发布', '', '', mark('c2'))), slug: 'a' }
  for (const text of ['为什么是10秒', '背景对吗', '哪天发']) comment(shared, '', '小王', text)
  for (const text of ['为什么是10秒', '哪天发']) comment(owned, '', '小王', text)
  const { clock } = world(on, [owned, shared])
  await $.session.start(START)
  // 第一次看就有的旧疑问：写了负责人的节算没回，没写的不翻旧账。
  await clock.advance(16_000)
  expect(await lines($)).toEqual(['● 小王评论  《别人的》iOS 方案：为什么是10秒'])
  comment(owned, '', '小王', '改到哪天')
  owned.xml += section('排期', '', '', mark('c3'))
  await clock.advance(16_000)
  expect((await lines($)).sort()).toEqual(['● 小王评论  《别人的》iOS 方案：为什么是10秒', '● 小王评论  《登录改版》：改到哪天'].sort())
})

// U29 事项都办完了，正文还有在写的节：建议和评论照样提醒
test('av_open_writing_keeps_the_doc_alive', async ($, on) => {
  const d = written(true, section('发布', '', '') + section('iOS 方案', '小李', '在写'), [row('T1', '@小王', '已完成')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(5 * MIN)
  expect(await lines($)).toEqual([])
  comment(d, '', '小王', '哪天发')
  await clock.advance(16_000)
  expect(await lines($)).toEqual(['● 小王评论  《登录改版》：哪天发'])
  // 都定稿了：不再提醒，也不再查评论。
  change(d, section('iOS 方案', '小李', '已定稿'))
  await clock.advance(16_000)
  const before = log.calls.filter(c => c.startsWith('query')).length
  await clock.advance(2 * MIN)
  expect([await lines($), log.calls.filter(c => c.startsWith('query')).length]).toEqual([[], before])
})

// 升级前存下的缓存里没有分节和建议：文档没变也要重读一遍，不然一直不提醒
test('av_suggest_found_after_upgrade', async ($, on) => {
  const d = written(false, section('iOS 方案', '我', '在写', swap(1, '10', '5')) + pending([1, '小王']))
  const old = { slug: '登录改版', title: '登录改版', url: 'https://x/登录改版', isOwner: false, node: 'n-登录改版', uuid: 'uuid-登录改版', rev: d.rev, rows: [], pacts: [], seen: {}, gone: [], threads: [], seq: 0, scannedAt: 0 }
  const { clock } = world(on, [d], { 'box:guest': { at: 0, busyUntil: 0, fails: 0, notified: [], docs: { 登录改版: old } } })
  await $.session.start(START)
  await clock.advance(16_000)
  expect(await lines($)).toEqual(['● 小王建议改  《登录改版》iOS 方案：“10”→“5”'])
})

// 同一套提醒时机：攒着的时候，建议也不弹
test('suggest_waits_like_everything_else', async ($, on) => {
  const { clock, log } = world(on, [written(false, section('iOS 方案', '我', '在写', swap(1, '10', '5')) + pending([1, '小王']))], { 'settings:guest': { docs: { 登录改版: { when: ['23:59'], fact: 'draft', plan: 'draft' } }, peekedAt: 0 }, 'box:guest': undefined })
  await $.session.start(START)
  await clock.advance(16_000)
  // 建议是一小时前提的，但那之后还没到过 23:59。
  expect([(await lines($))[0]!.startsWith('○ 攒着 1 件'), log.notices]).toEqual([true, []])
})

// 各种建议说得清改了什么；没被接受的不算正文，也不算事项
test('suggest_kinds_and_what_counts_as_text', async ($, on) => {
  const list = `<list id='.${n++}' h='x' s='3' suggest='ins' kind='bullet'><listItem id='.${n++}' h='x' s='3' suggest='ins'>${p(`<text id='.${n++}'><ins s='3'>先自己用一周</ins></text>`, " s='3' suggest='ins'")}</listItem></list>`
  const many = [
    section('一', '我', '在写', p(t('测试用'), " s='1' suggest='del'")),
    section('二', '我', '在写', p(t('小节'), " s='2' suggest='attr' proposed='{\"attrs\":{\"heading\":3}}' heading='3'")),
    section('三', '我', '在写', list),
  ].join('')
  const d = written(false, NOTE + many + pending([1, '小王'], [2, '小王'], [3, '小王']))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect((await lines($)).map(l => l.split('：')[1])).toEqual(['删掉“测试用”', '改“小节”的样式', '加上“先自己用一周”'])
  const text = plainText(xmlOf(d))
  expect([text.includes('先自己用一周'), text.includes('测试用'), text.includes('suggestions')]).toEqual([false, true, false])
})

// U29 已定稿的节有人提疑问：仍然找负责人，不找文档主人
for (const isMine of [false, true]) test(`av_comment_on_final_section_${isMine ? 'leaves_the_doc_owner_alone' : 'reaches_its_owner'}`, async ($, on) => {
  const d = written(isMine, section('iOS 方案', isMine ? '小李' : '我', '已定稿', p(`<comment id='c1'/>${t('超时10秒')}`)) + section('背景', '小王', '在写'), [row('T1', '@小王', '在办')])
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  comment(d, '', '小王', '为什么是10秒')
  await clock.advance(2 * MIN)
  expect((await lines($)).filter(l => l.includes('为什么是10秒')).length).toBe(isMine ? 0 : 1)
})
// 太长读不全的文档分不了节：建议也不能悄悄丢掉
for (const state of ['在办', '已完成']) test(`av_suggest_in_a_very_long_doc_is_told_${state === '在办' ? 'open' : 'items_done'}`, async ($, on) => {
  const d = written(true, section('iOS 方案', '小李', '在写', swap(1, '10', '5')) + pending([1, '小王']), [row('T1', '@小王', state)])
  d.isLong = true
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  expect(log.notices.length).toBe(1)
  expect((await lines($)).join()).toContain('文档太长，去文档里看改了什么')
})
