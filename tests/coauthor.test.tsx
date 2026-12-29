// 正文只由文档主人改：别人的建议和评论都找他
import { expect, test, type Engine } from 'claude-code/testing'

import { plainText } from '../hooks/table'
import { band, comment, doc, edit, type FakeDoc, lines, START, world, xmlOf } from './fake'

const row = (no: string, who: string, state: string) => ({ no, topic: `事项${no}`, who, state })
const MIN = 60_000

let n = 500
const p = (inner: string, attrs = '') => `<paragraph id='.${n++}' h='x'${attrs}>${inner}</paragraph>`
const t = (s: string) => `<text id='.${n++}'>${s}</text>`
/** 一节：标题和正文。标题的 id 不随正文改动变，和真文档一样。 */
const section = (title: string, ...body: string[]) => `<paragraph id='h.${[...title].reduce((sum, c) => sum * 7 + c.charCodeAt(0), 0) % 99991}' h='x' heading='2'>${t(title)}</paragraph>${body.join('')}`
const swap = (s: number, from: string, to: string) => p(`${t('超时')}<text id='.${n++}'><ins s='${s}'>${to}</ins></text><text id='.${n++}'><del s='${s}'>${from}</del></text>${t('秒')}`)
/** 文档末尾的建议清单：[序号, 谁提的, 第几分钟提的]。 */
const pending = (...all: [number, string, number?][]) => `<suggestions>${all.map(([i, by, at = 0]) => `<s n='${i}' id='sg_${i}' ops='del ins' by='${by === '我' ? 'me' : `u-${by}`}' via='mcp'${by === '我' ? " mine='1'" : ''} at='2026-12-23T09:${String(at).padStart(2, '0')}:00.000Z'/>`).join('')}</suggestions>`
const NOTE = '<pending-suggestions>This doc holds suggestions that nobody has accepted yet.</pending-suggestions>'
const people = p(`<mention id='.${n++}' user='u-小王' name='小王'/><mention id='.${n++}' user='u-小李' name='小李'/>`)
const written = (isMine: boolean, xml: string, rows: ReturnType<typeof row>[] = [row('T1', '@小王', '已完成')]): FakeDoc => ({ ...doc('登录改版', isMine, rows), xml: people + xml })
const change = (d: FakeDoc, xml: string) => { d.xml = people + xml; d.rev += 1 }

// U6 别人对正文提建议：只提醒文档主人，处理完就消失
test('av_suggest_goes_to_doc_owner', async ($, on) => {
  const mine = written(true, section('iOS 方案', swap(1, '10', '5')) + pending([1, '小王']))
  const { clock, log } = world(on, [mine])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['要确认 · 小王 · 登录改版 iOS 方案：建议改：“10”→“5”'])
  expect(log.notices).toEqual(['要确认 · 小王 · 登录改版 iOS 方案'])
  const ui = await band($)
  expect(((await ui.findAll({ type: 'Link' }))[0]!.props as { href: string }).href).toBe('https://x/登录改版')
  await ui.unmount()
  change(mine, section('iOS 方案', p(t('超时5秒'))))
  await clock.advance(16_000)
  expect(await lines($)).toEqual([])
})
// U6.1 不是文档主人的不提醒；自己提的也不提醒自己
for (const [name, isMine, by] of [['other_people', false, '小王'], ['the_one_who_suggested', true, '我']] as const) test(`av_suggest_is_quiet_for_${name}`, async ($, on) => {
  const { clock, log } = world(on, [written(isMine, section('iOS 方案', swap(1, '10', '5')) + pending([1, by]), [row('T1', '@我', '在办')])])
  await $.session.start(START)
  await clock.advance(16_000)
  expect([(await lines($)).filter(l => l.includes('建议')), log.notices]).toEqual([[], []])
})
// U6.2 以前写着“负责人：@某人”的节：那行只当普通正文，照样找文档主人
for (const isMine of [true, false]) test(`av_suggest_ignores_the_old_owner_line_${isMine ? 'doc_owner' : 'section_owner'}`, async ($, on) => {
  const line = p(`${t('负责人：')}<mention id='.${n++}' user='${isMine ? 'u-小李' : 'me'}' name='${isMine ? '小李' : '我'}'${isMine ? '' : " self='true'"}/>${t(' · 在写')}`)
  const { clock } = world(on, [written(isMine, section('iOS 方案', line, swap(1, '10', '5')) + pending([1, '小王']), [row('T1', '@我', '在办')])])
  await $.session.start(START)
  await clock.advance(16_000)
  expect((await lines($)).filter(l => l.includes('建议')).length).toBe(isMine ? 1 : 0)
})
// U6.3 同一个人在一个标题下提好几条，合成一件；接受掉一条不再弹，又提新的才再弹
test('av_suggest_same_person_is_one_reminder', async ($, on) => {
  const [a, b, c] = [swap(1, '10', '5'), swap(2, '3', '4'), swap(3, '7', '8')]
  const d = written(true, section('iOS 方案', a, b) + pending([1, '小王', 1], [2, '小王', 2]))
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect(await lines($)).toEqual(['要确认 · 小王 · 登录改版 iOS 方案：建议改：“10”→“5”；“3”→“4”'])
  change(d, section('iOS 方案', a) + pending([1, '小王', 1]))
  await clock.advance(16_000)
  expect([await lines($), log.notices.length]).toEqual([['要确认 · 小王 · 登录改版 iOS 方案：建议改：“10”→“5”'], 1])
  change(d, section('iOS 方案', a, c) + pending([1, '小王', 1], [3, '小王', 9]))
  await clock.advance(16_000)
  expect(log.notices.length).toBe(2)
})
// U6.4 正文上的疑问只找文档主人；第一次看就有的旧疑问不翻旧账
test('av_body_question_goes_to_doc_owner', async ($, on) => {
  const mark = (id: string) => p(`<comment id='${id}'/>${t('超时10秒')}`)
  const shared = { ...written(false, section('iOS 方案', mark('c1')), [row('T1', '@我', '在办')]), slug: 'b', title: '别人的' }
  const owned = { ...written(true, section('iOS 方案', mark('c1')), [row('T1', '@小王', '在办')]), slug: 'a' }
  comment(owned, '', '小王', '早就问过的')
  const { clock } = world(on, [owned, shared])
  await $.session.start(START)
  await clock.advance(16_000)
  for (const d of [owned, shared]) comment(d, '', '小王', '为什么是10秒')
  await clock.advance(16_000)
  expect((await lines($)).filter(l => l.startsWith('评论'))).toEqual(['评论 · 小王 · 登录改版：为什么是10秒'])
})
// U6.5 事项都办完了，有人提建议：照样提醒，处理完就安静
test('av_suggest_after_everything_is_done', async ($, on) => {
  const d = written(true, section('发布'), [row('T1', '@小王', '已完成')])
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(5 * MIN)
  change(d, section('发布', swap(1, '10', '5')) + pending([1, '小王']))
  await clock.advance(2 * MIN)
  expect(await lines($)).toEqual(['要确认 · 小王 · 登录改版 发布：建议改：“10”→“5”'])
  change(d, section('发布'))
  await clock.advance(16_000)
  const before = log.calls.filter(c => c.startsWith('query')).length
  await clock.advance(2 * MIN)
  expect([await lines($), log.calls.filter(c => c.startsWith('query')).length]).toEqual([[], before])
})
// 升级前存下的缓存里没有建议：文档没变也要重读一遍，不然一直不提醒
test('av_suggest_found_after_upgrade', async ($, on) => {
  const d = written(true, section('iOS 方案', swap(1, '10', '5')) + pending([1, '小王']))
  const old = { slug: '登录改版', title: '登录改版', url: 'https://x/登录改版', isOwner: true, node: 'n-登录改版', uuid: 'uuid-登录改版', rev: d.rev, rows: [], pacts: [], seen: {}, gone: [], threads: [], seq: 0, scannedAt: 0 }
  const { clock } = world(on, [d], { 'box:guest': { at: 0, busyUntil: 0, fails: 0, notified: [], docs: { 登录改版: old } } })
  await $.session.start(START)
  await clock.advance(16_000)
  expect(await lines($)).toEqual(['要确认 · 小王 · 登录改版 iOS 方案：建议改：“10”→“5”'])
})

// 同一套提醒时机：攒着的时候，建议也不弹
test('suggest_waits_like_everything_else', async ($, on) => {
  const { clock, log } = world(on, [written(true, section('iOS 方案', swap(1, '10', '5')) + pending([1, '小王']))], { 'settings:acc': { docs: { 登录改版: { when: ['23:59'] } }, peekedAt: 0 }, 'box:acc': undefined })
  await $.session.start(START)
  await clock.advance(16_000)
  // 建议是一小时前提的，但那之后还没到过 23:59。
  expect([(await lines($))[0]!.startsWith('攒着 1 件'), log.notices]).toEqual([true, []])
})

// 各种建议说得清改了什么；没被接受的不算正文，也不算事项
test('suggest_kinds_and_what_counts_as_text', async ($, on) => {
  const list = `<list id='.${n++}' h='x' s='3' suggest='ins' kind='bullet'><listItem id='.${n++}' h='x' s='3' suggest='ins'>${p(`<text id='.${n++}'><ins s='3'>先自己用一周</ins></text>`, " s='3' suggest='ins'")}</listItem></list>`
  const many = [
    section('一', p(t('测试用'), " s='1' suggest='del'")),
    section('二', p(t('小节'), " s='2' suggest='attr' proposed='{\"attrs\":{\"heading\":3}}' heading='3'")),
    section('三', list),
  ].join('')
  const d = written(true, NOTE + many + pending([1, '小王'], [2, '小王'], [3, '小王']))
  const { clock } = world(on, [d])
  await $.session.start(START)
  await clock.advance(6_000)
  expect((await lines($)).map(l => l.split('：')[2])).toEqual(['删掉“测试用”', '改“小节”的样式', '加上“先自己用一周”'])
  const text = plainText(xmlOf(d))
  expect([text.includes('先自己用一周'), text.includes('测试用'), text.includes('suggestions')]).toEqual([false, true, false])
})

// 太长读不全的文档看不出建议在哪：也不能悄悄丢掉
for (const state of ['在办', '已完成']) test(`av_suggest_in_a_very_long_doc_is_told_${state === '在办' ? 'open' : 'items_done'}`, async ($, on) => {
  const d = written(true, section('iOS 方案', swap(1, '10', '5')) + pending([1, '小王']), [row('T1', '@小王', state)])
  d.isLong = true
  const { clock, log } = world(on, [d])
  await $.session.start(START)
  await clock.advance(16_000)
  expect(log.notices.length).toBe(1)
  expect((await lines($)).join()).toContain('文档太长，去文档里看改了什么')
})
