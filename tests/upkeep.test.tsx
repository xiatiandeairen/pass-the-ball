// 事项表的维护：写了内容才算事项、才有编号；编号和空行由文档主人的插件整理；约定对不上时当场看得到
import { expect, test, type Engine } from 'claude-code/testing'

import { comment, doc, edit, type FakeDoc, type FakePact, type FakeRow, lines, START, world } from './fake'

const call = async ($: Engine, name: string, input: Record<string, unknown> = {}) => JSON.parse(((await $.tool.call({ tool: `mcp__pass-the-ball__${name}`, ...input } as never)) as unknown as { result: string }).result) as Record<string, unknown>
const row = (no: string, more: Partial<FakeRow> = {}): FakeRow => ({ no, topic: `事项${no}`, by: '@小李', who: '@老陈', state: '在办', reply: '', ...more })
const spare = (no = '', more: Partial<FakeRow> = {}): FakeRow => ({ no, topic: '', by: '', who: '', state: '', time: ' ', ...more })
const BYLINE = "<mention id='.18' user='我' name='我' self='true'/>"
const mine = (...rows: FakeRow[]): FakeDoc => ({ ...doc('协作', true, rows), byline: BYLINE })
const theirs = (...rows: FakeRow[]): FakeDoc => doc('协作', false, rows)
const table = (d: FakeDoc) => d.rows.map(r => `${r.no}|${r.topic}`)
const open = async ($: Engine, clock: { advance: (ms: number) => Promise<unknown> }) => { await $.session.start(START); await clock.advance(16_000) }

// U1 派第一件事是 T1；空行不占编号。同事派的只加这一件，多余的空行等文档主人的插件来收
for (const [name, rows, want] of [
  ['blank_with_number', [spare('T1')], ['T1|新的', 'T1|']],
  ['blank_without_number', [spare()], ['T1|新的', '|']],
  ['blank_with_only_a_state', [spare('T1', { state: '未送达' })], ['T1|新的', 'T1|']],
  ['several_blanks', [spare('T1'), spare('T2')], ['T1|新的', 'T1|', 'T2|']],
  ['blank_after_finished', [row('T1', { state: '已完成' }), spare('T2')], ['T2|新的', 'T1|事项T1', 'T2|']],
  ['blank_before_others', [spare('T1'), row('T2')], ['T1|', 'T2|事项T2', 'T3|新的']],
  ['someone_started_filling', [spare('T1', { by: '@小李' })], ['T1|', 'T2|新的']],
  ['a_reply_only', [spare('T1', { reply: '先占个位' })], ['T1|', 'T2|新的']],
  ['numbers_typed_by_hand', [row('1'), row('2')], ['1|事项1', '2|事项2', 'T3|新的']],
  ['no_blank_at_all', [row('T4'), row('T2', { state: '已完成' })], ['T4|事项T4', 'T5|新的', 'T2|事项T2']],
] as const) test(`av_number_new_task_${name}`, async ($, on) => {
  const d = theirs(...rows.map(r => ({ ...r })))
  const { clock } = world(on, [d])
  await open($, clock)
  expect((await call($, 'add_task', { doc: '协作', topic: '新的' })).done).toContain('加上了')
  expect(table(d)).toEqual([...want])
})
// U1.3 文档主人自己派：顺手把空行收成表尾一行
test('av_number_owner_adding_a_task_tidies_blanks', async ($, on) => {
  const d = mine(row('T1'), spare('T2'), spare('T3'))
  const { clock } = world(on, [d])
  await open($, clock)
  expect((await call($, 'add_task', { doc: '协作', topic: '新的', who: '小李', missing: [] })).done).toContain('小李')
  expect(table(d)).toEqual(['T1|事项T1', 'T2|新的', '|'])
})
// U1.1 空行上有人评论过：行和评论都留着
test('av_number_commented_blank_is_kept', async ($, on) => {
  const d = theirs(spare('T1'))
  comment(d, 'T1', '小李', '这行给我留着')
  const { clock } = world(on, [d])
  await open($, clock)
  await call($, 'add_task', { doc: '协作', topic: '新的' })
  expect(table(d)).toEqual(['T1|', 'T2|新的'])
})
// U1.2 只在自己加的列里写了字，或空行上有人评论过：也算有内容，文档主人的插件不删它
test('av_tidy_keeps_row_with_words_in_an_extra_column', async ($, on) => {
  const d = { ...mine(row('T1'), spare('T2', { extra: '等排期' }), spare('T3'), spare()), extraHead: '备注' }
  comment(d, 'T3', '小李', '这行给我留着')
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(3 * 60_000)
  expect([d.rows.map(r => `${r.no}|${r.extra ?? ''}`), log.tries]).toEqual([['T1|', 'T2|等排期', 'T3|', '|'], 0])
})
// U4 最大号的行被删了：号不再用
test('av_number_of_a_deleted_row_is_not_used_again', async ($, on) => {
  const d = theirs(row('T1'), row('T2'))
  const { clock } = world(on, [d])
  await open($, clock)
  d.rows.pop()
  d.rev += 1
  await clock.advance(3 * 60_000)
  await call($, 'add_task', { doc: '协作', topic: '新的' })
  expect(table(d)).toEqual(['T1|事项T1', 'T3|新的'])
})

// U4.1 手写也一样：删掉的号写到新的一件上，慢慢写完也算新的，换成没用过的
for (const [name, state] of [['open', '在办'], ['finished', '已完成']] as const) test(`av_tidy_number_of_a_deleted_${name}_item_typed_again`, async ($, on) => {
  const d = mine(row('T1'), row('T2', { state }), row('T3'))
  const { clock } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  d.rows.splice(1, 1)
  d.rev += 1
  await clock.advance(3 * 60_000)
  d.rows.push(row('T2', { topic: '别的' }))
  d.rev += 1
  await clock.advance(20_000)
  d.rows[2]!.topic = '别的事'
  d.rev += 1
  await clock.advance(80_000)
  expect(table(d)).toEqual(['T1|事项T1', 'T3|事项T3', 'T4|别的事'])
})
// U4.2 还是原来那件：改标题、换人、剪切到别处再改标题、删了又恢复，编号都不变
for (const [name, change] of [
  ['renamed', (d: FakeDoc) => { d.rows[1]!.topic = '改了标题' }],
  ['given_to_someone_else', (d: FakeDoc) => { d.rows[1]!.who = '@小王' }],
  ['moved_and_renamed', (d: FakeDoc) => { d.rows.splice(1, 1); d.rows.push(row('T2', { topic: '改了标题' })) }],
] as const) test(`av_tidy_keeps_number_when_${name}`, async ($, on) => {
  const d = mine(row('T1'), row('T2'), row('T3'))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  change(d)
  d.rev += 1
  await clock.advance(3 * 60_000)
  expect([d.rows.map(r => r.no).sort(), log.tries]).toEqual([['T1', 'T2', 'T3'], 0])
})
// U4.3 分几步改，最后还是原来那件：编号不变
for (const [name, steps] of [
  ['swapped_by_hand', [(d: FakeDoc) => { d.rows[1]!.no = 'T3'; d.rows[2]!.no = 'T2' }]],
  ['renamed_while_the_header_was_broken', [(d: FakeDoc) => { d.heads = ['号', '事项', '谁办', '状态', '回复', '最近更新'] }, (d: FakeDoc) => { d.rows[1]!.topic = '改了标题' }, (d: FakeDoc) => { delete d.heads }]],
  ['cleared_renamed_and_filled_back', [(d: FakeDoc) => { d.rows[1]!.no = '' }, (d: FakeDoc) => { d.rows[1]!.topic = '改了标题' }, (d: FakeDoc) => { d.rows[1]!.no = 'T2' }]],
] as const) test(`av_tidy_keeps_number_when_${name}`, async ($, on) => {
  const d = mine(row('T1'), row('T2'), row('T3'))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  for (const step of steps) {
    step(d)
    d.rev += 1
    await clock.advance(16_000)
  }
  await clock.advance(3 * 60_000)
  expect([d.rows.map(r => r.no).sort(), log.tries]).toEqual([['T1', 'T2', 'T3'], 0])
})
// U4.4 原来那件被改成别的号，两件新的同时写上空出来的号：分不清给谁，告诉文档主人
test('av_tidy_freed_number_taken_by_two_is_told', async ($, on) => {
  const d = mine(row('T1'), row('T2'))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  d.rows[1]!.no = 'T5'
  d.rows.push(row('T2', { topic: '甲' }), row('T2', { topic: '乙', by: '@小王' }))
  d.rev += 1
  await clock.advance(3 * 60_000)
  expect([table(d), log.tries]).toEqual([['T1|事项T1', 'T5|事项T2', 'T2|甲', 'T2|乙'], 0])
  expect((await lines($)).filter(l => l.startsWith('出错') && l.includes('T2')).length).toBe(1)
})
test('av_tidy_keeps_number_when_restored', async ($, on) => {
  const d = mine(row('T1'), row('T2'))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  const [gone] = d.rows.splice(1, 1)
  d.rev += 1
  await clock.advance(3 * 60_000)
  d.rows.push({ ...gone! })
  d.rev += 1
  await clock.advance(3 * 60_000)
  expect([table(d), log.tries]).toEqual([['T1|事项T1', 'T2|事项T2'], 0])
})
// U2 手改过的表：停下约 30 秒，文档主人的插件整理好
for (const [name, rows, want] of [
  ['blank_loses_its_number', [spare('T1')], ['|']],
  ['only_one_blank_is_left', [spare('T1'), row('T2'), spare(), spare('T3')], ['T2|事项T2', '|']],
  ['filled_without_number', [row('T3'), row('', { topic: '手填的' })], ['T3|事项T3', 'T4|手填的', '|']],
  ['plain_digits', [row('1'), row('2')], ['T1|事项1', 'T2|事项2']],
  ['digits_already_taken', [row('T1'), row('1', { topic: '另一件' })], ['T1|事项T1', 'T2|另一件']],
  ['odd_number', [row('T1'), row('T3a')], ['T1|事项T1', 'T2|事项T3a']],
] as const) test(`av_tidy_${name}`, async ($, on) => {
  const d = mine(...rows.map(r => ({ ...r })))
  const { clock, log } = world(on, [d])
  await open($, clock)
  expect(log.writes).toBe(0)
  await clock.advance(40_000)
  expect(table(d)).toEqual([...want])
  const { writes } = log
  await clock.advance(5 * 60_000)
  expect([log.writes, log.dialogs]).toEqual([writes, []])
})
// U2.1 不该动的一格都不动
for (const [name, rows] of [
  ['half_filled', [row('', { who: '' }), row('', { topic: '' })]],
  ['one_blank_at_the_end', [row('T1'), spare()]],
  ['blank_being_filled', [row('T1'), spare('', { state: '未送达' })]],
  ['finished_ones', [row('', { topic: '早办完的', state: '已完成' }), row('7', { state: '已撤回' })]],
  ['copied_as_a_template', [row('T1'), row('T1')]],
  ['title_row_between_groups', [row('T1'), spare('二期（1 月做）'), spare()]],
  ['ticket_numbers', [row('BUG-5021'), row('50213')]],
] as const) test(`av_tidy_leaves_alone_${name}`, async ($, on) => {
  const d = mine(...rows.map(r => ({ ...r })))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(3 * 60_000)
  expect([table(d), log.tries]).toEqual([rows.map(r => `${r.no}|${r.topic}`), 0])
})
// U3 编号撞了：后加的换新号，先有的不动；换完两件都照常提醒
test('av_tidy_same_number_later_one_moves', async ($, on) => {
  const d = mine(row('T1'), row('T2'))
  const { clock } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  d.rows.unshift(row('T2', { topic: '后来的', who: '@我', state: '待处理' }))
  d.rev += 1
  // 过一会儿自己会换好，不先报错。
  await clock.advance(16_000)
  expect((await lines($)).filter(l => l.startsWith('出错'))).toEqual([])
  await clock.advance(64_000)
  expect(table(d)).toEqual(['T3|后来的', 'T1|事项T1', 'T2|事项T2'])
  expect((await lines($)).join()).toContain('T3')
})
// U3.1 分不清先后，或后加的那行有评论：不动，告诉文档主人；别人那里不说
for (const [name, isMine] of [['tells_doc_owner', true], ['is_quiet_for_others', false]] as const) test(`av_tidy_same_number_unclear_${name}`, async ($, on) => {
  const d = (isMine ? mine : theirs)(row('T1'), row('T1', { topic: '另一件', by: '@小王' }))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(3 * 60_000)
  expect([table(d), log.tries]).toEqual([['T1|事项T1', 'T1|另一件'], 0])
  expect((await lines($)).filter(l => l.includes('编号')).length).toBe(isMine ? 1 : 0)
})
test('av_tidy_same_number_with_comment_is_told', async ($, on) => {
  const d = mine(row('T1'))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  d.rows.push(row('T1', { topic: '后来的', by: '@小王' }))
  comment(d, 'T1', '小李', '看一下')
  d.rev += 1
  await clock.advance(3 * 60_000)
  expect([table(d), log.writes]).toEqual([['T1|事项T1', 'T1|后来的'], 0])
  expect((await lines($)).filter(l => l.includes('编号')).length).toBe(1)
})
// U3.2 编号写错的那行挂着评论：改了评论就没地方挂，不动，告诉文档主人
for (const [name, at] of [['number', '7'], ['topic', '7/事项']] as const) test(`av_tidy_leaves_alone_commented_${name}`, async ($, on) => {
  const d = mine(row('7'))
  comment(d, at, '小李', '看一下')
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(3 * 60_000)
  expect([table(d), log.tries]).toEqual([['7|事项7'], 0])
  expect((await lines($)).filter(l => l.startsWith('出错') && l.includes('评论')).length).toBe(1)
})
// U3.3 后来复制了一行当模板、还没改：不给它编号；改成别的事了才换
test('av_tidy_template_gets_a_number_once_changed', async ($, on) => {
  const d = mine(row('T1'))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  d.rows.push(row('T1'))
  d.rev += 1
  await clock.advance(2 * 60_000)
  expect([table(d), log.tries]).toEqual([['T1|事项T1', 'T1|事项T1'], 0])
  d.rows[1]!.topic = '另一件'
  d.rev += 1
  await clock.advance(80_000)
  expect(table(d)).toEqual(['T1|事项T1', 'T2|另一件'])
})
// U3.4 没编号的也一样：同一件事、同一个人的两行，多半有一行是模板，都不编号，告诉文档主人；派给两个人的是两件
for (const [name, rows, want, told] of [
  ['same_person', [row('', { topic: '同一件' }), row('', { topic: '同一件' })], ['|同一件', '|同一件'], 1],
  ['same_as_a_numbered_one', [row('T1', { topic: '同一件' }), row('', { topic: '同一件' })], ['T1|同一件', '|同一件'], 1],
  ['two_people', [row('', { topic: '同一件' }), row('', { topic: '同一件', who: '@小王' })], ['T1|同一件', 'T2|同一件'], 0],
] as const) test(`av_tidy_template_without_number_${name}`, async ($, on) => {
  const d = mine(...rows.map(r => ({ ...r })))
  const { clock } = world(on, [d])
  await open($, clock)
  await clock.advance(3 * 60_000)
  expect(table(d).slice(0, 2)).toEqual([...want])
  expect((await lines($)).filter(l => l.startsWith('出错')).length).toBe(told)
})
// U3.5 复制一行，再把原来那行改成新事：编号和提醒都跟着原来那件走，副本贴在上面还是下面都一样
for (const where of ['below', 'above'] as const) test(`av_tidy_number_stays_with_the_item_copied_${where}`, async ($, on) => {
  const d = mine(row('T2', { topic: '修白屏', who: '@我', state: '待处理' }))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  const { length } = log.notices
  const [was] = d.rows
  d.rows[where === 'below' ? 'push' : 'unshift'](row('T2', { topic: '修白屏', who: '@我', state: '待处理' }))
  d.rev += 1
  await clock.advance(12_000)
  was!.topic = '新的事'
  d.rev += 1
  // 新的那件当场就提醒，不等换编号。
  await clock.advance(16_000)
  expect(log.notices.length - length).toBe(1)
  await clock.advance(64_000)
  expect(table(d).sort()).toEqual(['T2|修白屏', 'T3|新的事'])
  // 换完编号不再弹；两件各记各的。
  expect(log.notices.length - length).toBe(1)
  const { items } = (await call($, 'list')) as unknown as { items: { key: string; text: string }[] }
  const uidOf = (key: string) => key.split('/')[1]
  const [white, fresh] = ['修白屏', '新的事'].map(x => items.filter(i => i.text.includes(x)))
  expect([white!.length, fresh!.length, uidOf(white![0]!.key) === uidOf(fresh![0]!.key)]).toEqual([1, 1, false])
})
// U3.7 复制一行，再把原来那行改派给别人：我手上那件没变，什么都不用说
test('av_tidy_copy_then_reassign_is_quiet_for_me', async ($, on) => {
  const d = mine(row('T1', { who: '@我', state: '待处理' }))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  const { length } = log.notices
  d.rows.push(row('T1', { who: '@我', state: '待处理' }))
  d.rev += 1
  await clock.advance(12_000)
  d.rows[0]!.who = '@小王'
  d.rev += 1
  await clock.advance(80_000)
  expect(d.rows.map(r => `${r.no}|${r.who}`)).toEqual(['T2|@小王', 'T1|@我'])
  expect([log.notices.length - length, (await lines($)).filter(l => l.startsWith('撤回')), (await lines($)).filter(l => l.startsWith('要办')).length]).toEqual([0, [], 1])
})
// U3.6 两张各编各的老表：不算撞号，不报错也不改
test('av_tidy_two_tables_with_their_own_numbers', async ($, on) => {
  const d = { ...mine(row('T1')), second: [row('T1', { topic: '另一张表的' })] }
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(3 * 60_000)
  expect([(await lines($)).filter(l => l.startsWith('出错')), log.tries]).toEqual([[], 0])
})
// U5 有人正在改、不是文档主人、表读不全、我说过不看：不整理
test('av_tidy_waits_until_typing_stops', async ($, on) => {
  const d = mine(row('T1'), row('', { topic: '写' }))
  const { clock, log } = world(on, [d])
  await open($, clock)
  for (const topic of ['写到', '写到一', '写到一半']) {
    d.rows[1]!.topic = topic
    d.rev += 1
    await clock.advance(20_000)
    expect(log.tries).toBe(0)
  }
  await clock.advance(45_000)
  expect(table(d)).toEqual(['T1|事项T1', 'T2|写到一半', '|'])
})
for (const [name, d] of [
  ['not_the_owner', () => theirs(spare('T1'), row('1'))],
  ['partly_read', () => ({ ...mine(spare('T1'), row('1'), row('2')), isLong: true, cap: 2 })],
] as const) test(`av_tidy_not_when_${name}`, async ($, on) => {
  const one = d() as FakeDoc
  const { clock, log } = world(on, [one])
  await open($, clock)
  await clock.advance(3 * 60_000)
  expect(log.tries).toBe(0)
})
// U5.1 写的那一刻别人刚改过：这次不写，等停下来再整理
test('av_tidy_gives_way_to_a_fresh_edit', async ($, on) => {
  const d = mine(row('1'))
  const { clock, log, net } = world(on, [d])
  await open($, clock)
  let isFirst = true
  net.beforeWrite = () => { if (isFirst) { isFirst = false; edit(d, '1', { topic: '改了' }) } }
  await clock.advance(25_000)
  expect([table(d), log.writes]).toEqual([['1|改了'], 0])
  await clock.advance(60_000)
  expect(table(d)).toEqual(['T1|改了'])
})
// U5.2 没有权限改：不一直试，也不拿它打扰人
test('av_tidy_refused_is_not_retried_forever', async ($, on) => {
  const d = { ...mine(row('1', { who: '@小王' })), isLocked: true }
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(20 * 60_000)
  expect(log.tries).toBeLessThan(5)
  expect(await lines($)).toEqual([])
})
// U5.3 撞了号又改不进去：告诉文档主人，不能悄悄漏掉一件
test('av_tidy_refused_same_digits_are_told', async ($, on) => {
  const d = { ...mine(row('2', { topic: '一件' }), row('2', { topic: '另一件' })), isLocked: true }
  const { clock } = world(on, [d])
  await open($, clock)
  await clock.advance(3 * 60_000)
  expect((await lines($)).filter(l => l.startsWith('出错') && l.includes('编号 2')).length).toBe(1)
})
test('av_tidy_refused_same_number_is_told', async ($, on) => {
  const d = mine(row('T1'))
  const { clock } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  d.isLocked = true
  d.rows.push(row('T1', { topic: '后来的', who: '@我', state: '待处理' }))
  d.rev += 1
  await clock.advance(3 * 60_000)
  expect((await lines($)).filter(l => l.startsWith('出错') && l.includes('T1')).length).toBe(1)
})
// U5.4 说了不看的文档不去整理，刚改完、还没来得及整理的也不
test('av_tidy_not_in_an_ignored_doc', async ($, on) => {
  const d = mine(row('T1'))
  const { clock, log } = world(on, [d])
  await open($, clock)
  await clock.advance(40_000)
  d.rows.push(row('7'))
  d.rev += 1
  await clock.advance(12_000)
  await call($, 'ignore', { doc: '协作' })
  await clock.advance(3 * 60_000)
  expect(log.tries).toBe(0)
})
// 空行不是写错的事项：不提醒
test('av_blank_row_is_not_reported', async ($, on) => {
  const { clock, log } = world(on, [mine(row('T1', { who: '@小王' }), spare('T2', { state: '未送达' }))])
  await $.session.start(START)
  await clock.advance(6_000)
  expect([await lines($), log.notices]).toEqual([[], []])
})

const CARD = { said: '做设计', duty: '出稿、设计走查', not: '切图（找老陈）', kinds: [{ name: '出新稿', bring: '页面' }] }
const pact = (who: string, duty: string, not: string): FakePact => ({ who, duty, not, confirm: '已确认', kinds: [{ name: '修 bug', bring: '版本' }] })
const shared = (): FakeDoc => ({ ...theirs(row('T1')), pacts: [pact('@老陈', 'iOS 开发、设计走查', '切图（找设计）')] })
const OVERLAP = { who: '老陈', type: 'overlap', what: '设计走查', split: '走查归设计，老陈只改代码', about: 'duty', to: 'iOS 开发' }
const GAP = { who: '老陈', type: 'gap', what: '切图', split: '切图归老陈' }

// U9 还没和别人的约定对照：不弹框，把别人的约定交给 Claude 去对照
test('av_clash_must_be_compared_first', async ($, on) => {
  const d = shared()
  const { clock, log } = world(on, [d])
  await open($, clock)
  const { error } = await call($, 'write_pact', { doc: '协作', ...CARD })
  for (const said of ['clashes', '老陈', 'iOS 开发、设计走查', '切图（找设计）']) expect(error).toContain(said)
  expect([log.dialogs, log.writes]).toEqual([[], 0])
})
// U9.1 没有别人的约定：不用对照
test('av_clash_nothing_to_compare', async ($, on) => {
  const { clock } = world(on, [{ ...mine(row('T1')), pacts: [pact('@我', 'iOS', '设计（找设计）')] }])
  await open($, clock)
  expect((await call($, 'write_pact', { doc: '协作', duty: 'iOS 开发' })).done).toBeTruthy()
})
// U8 对不上的几样写在确认框里；点了才写自己的，要对方改的写成评论
test('av_clash_is_shown_and_sent_after_i_press', async ($, on) => {
  const d = shared()
  const { clock, log, net } = world(on, [d])
  await open($, clock)
  net.onDialog = () => { expect([log.writes, d.comments.length]).toEqual([0, 0]) }
  const { done } = await call($, 'write_pact', { doc: '协作', ...CARD, clashes: [OVERLAP, GAP] })
  expect(done).toContain('老陈')
  const { text } = log.dialogs[0]!
  for (const said of ['重叠', '设计走查', '走查归设计，老陈只改代码', '没人管', '切图归老陈', '改成：iOS 开发', '出稿、设计走查']) expect(text).toContain(said)
  expect(d.pacts!.find(p => p.who === '@我')).toMatchObject({ duty: '出稿、设计走查', confirm: '已确认' })
  expect(d.pacts![0]!.duty).toBe('iOS 开发、设计走查')
  expect(d.comments.map(c => c.body)).toEqual([expect.stringContaining('想商量：“负责”从“iOS 开发、设计走查”改成“iOS 开发”。原因：')])
})
// U8.4 自己的写上了、评论没发出去：原样再交一次就补发，不会写重
test('av_clash_comment_is_sent_on_second_try', async ($, on) => {
  const d = shared()
  const { clock, log } = world(on, [d])
  await open($, clock)
  d.isMuted = true
  expect((await call($, 'write_pact', { doc: '协作', ...CARD, clashes: [OVERLAP] })).error).toContain('再交一次')
  d.isMuted = false
  const { writes } = log
  for (const _ of [1, 2]) await call($, 'write_pact', { doc: '协作', ...CARD, clashes: [OVERLAP] })
  expect([d.comments.length, log.writes]).toEqual([1, writes])
})
// U8.1 没点头：自己的没写，评论也没发
test('av_clash_declined_writes_nothing', async ($, on) => {
  const d = shared()
  const { clock, log, net } = world(on, [d])
  await open($, clock)
  net.answer = null
  await call($, 'write_pact', { doc: '协作', ...CARD, clashes: [OVERLAP] })
  expect([log.writes, d.comments]).toEqual([0, []])
})
// U8.2 看不懂的不弹框
for (const [name, clashes] of [
  ['unknown_person', [{ ...OVERLAP, who: '没这人' }]],
  ['unknown_type', [{ ...OVERLAP, type: 'other' }]],
  ['no_split', [{ ...OVERLAP, split: '' }]],
  ['same_cell_twice', [OVERLAP, { ...OVERLAP, what: '别的', to: '开发' }]],
  ['not_a_list', '没有'],
] as const) test(`av_clash_refused_${name}`, async ($, on) => {
  const { clock, log } = world(on, [shared()])
  await open($, clock)
  expect((await call($, 'write_pact', { doc: '协作', ...CARD, clashes })).error).toBeTruthy()
  expect([log.dialogs, log.writes]).toEqual([[], 0])
})
// U8.3 对方点“可以”就改好：用的是和“商量一条”同一种评论
test('av_clash_other_side_can_say_yes', async ($, on) => {
  const d = { ...mine(row('T1')), pacts: [pact('@我', 'iOS 开发、设计走查', '切图（找设计）'), pact('@小李', '出稿、设计走查', '切图（找我）')] }
  const { clock } = world(on, [d])
  await open($, clock)
  comment(d, '@我', '小李', '想商量：“负责”从“iOS 开发、设计走查”改成“iOS 开发”。原因：和小李重叠：设计走查。建议：走查归小李')
  await clock.advance(120_000)
  expect((await lines($)).join()).toContain('想改“负责”')
})

