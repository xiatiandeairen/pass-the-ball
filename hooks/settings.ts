// 每个人自己的设置：什么时候叫我、哪类问题能代答。只存在本机，别人看不到。

/** 马上、忙完再说、攒到每天的这几个时间（HH:MM）。 */
export type When = 'now' | 'idle' | string[]
/** 直接答、先给我过目、找我本人。 */
export type Handling = 'auto' | 'draft' | 'me'
export type Setting = {
  when: When
  /** 问进度、问资料。 */
  fact: Handling
  /** 问方案。 */
  plan: Handling
  /** 什么情况不管时机马上叫我，用户的原话。 */
  urgent?: string
}
export type Settings = {
  docs: Record<string, Setting>
  /** 在这之前别打扰，对所有文档生效。 */
  quietUntil?: number
  /** 我说过不用看的文档：不读、不提醒、不替我收下。 */
  ignored?: string[]
  /** 点过“现在看”的时间：在这之前攒下的都放出来。 */
  peekedAt?: number
}

export const PRESETS: Record<string, Setting> = {
  盯紧: { when: 'now', fact: 'draft', plan: 'me' },
  平常: { when: 'idle', fact: 'draft', plan: 'draft' },
  少打扰: { when: ['11:00', '17:00'], fact: 'auto', plan: 'draft' },
}
export const NO_SETTINGS: Settings = { docs: {} }
// 忙完再说最多等这么久。假设值，试用后再调。
const IDLE_MS = 10 * 60_000
const DAY_MS = 24 * 60 * 60_000

export const isIgnored = (s: Settings, slug: string) => s.ignored?.includes(slug) === true
export const ignoreDoc = (s: Settings, slug: string, isOn: boolean): Settings => ({ ...s, ignored: [...(s.ignored ?? []).filter(x => x !== slug), ...(isOn ? [slug] : [])] })

export const settingOf = (s: Settings, slug: string): Setting => s.docs[slug] ?? PRESETS['平常']!

/** 这一刻起，下一次到 HH:MM 是什么时候。 */
export const nextAt = (clock: string, from: number): number | undefined => {
  const [, h, m] = /^(\d{1,2})[:：](\d{2})$/.exec(clock.trim()) ?? []
  if (h === undefined || Number(h) > 23 || Number(m) > 59) return undefined
  const t = new Date(from)
  t.setHours(Number(h), Number(m), 0, 0)
  if (t.getTime() <= from) t.setDate(t.getDate() + 1)
  return t.getTime()
}

/** 还要等到什么时候才叫我；不用等就返回空。底线和例外由调用的地方先判断好。 */
export const waitOf = (s: Settings, slug: string, at: number, isUrgent: boolean, isBusy: boolean, now: number): { until: number; isIdle: boolean } | undefined => {
  if (isUrgent || (s.peekedAt !== undefined && at <= s.peekedAt)) return undefined
  const { when } = settingOf(s, slug)
  const slots = Array.isArray(when) ? when.flatMap(c => nextAt(c, at) ?? []) : []
  const base = when === 'idle' ? (isBusy ? at + IDLE_MS : 0) : slots.length > 0 ? Math.min(...slots) : 0
  const until = Math.max(base, s.quietUntil ?? 0)
  return until <= now ? undefined : { until, isIdle: when === 'idle' && until === base }
}

const HANDLING: Record<Handling, string> = { auto: '直接答', draft: '先过目', me: '找本人' }
export const settingText = (s: Setting) =>
  `提醒：${s.when === 'now' ? '马上' : s.when === 'idle' ? '忙完再说' : `攒到 ${s.when.join('、')}`}；问进度和资料：${HANDLING[s.fact]}；问方案：${HANDLING[s.plan]}${s.urgent ? `；马上叫我：${s.urgent}` : ''}`

const isHandling = (v: unknown): v is Handling => v === 'auto' || v === 'draft' || v === 'me'

/** Claude 按用户说的话来改设置。看不懂的值不猜，返回哪里不对。 */
export const changeSettings = (old: Settings, input: Record<string, unknown>, now: number): Settings | string => {
  const next: Settings = { ...old, docs: { ...old.docs } }
  const { doc, preset, when, fact, plan, urgent, quietUntil } = input
  if (quietUntil !== undefined) {
    const [, month, day, clock] = /^(?:(\d{1,2})-(\d{1,2})\s+)?(\d{1,2}[:：]\d{2})$/.exec(String(quietUntil).trim()) ?? []
    // 只写了月日：今年的已经过了，就是明年的（年底设到一月初）。
    const inYear = (n: number) => nextAt(clock ?? '', new Date(new Date(now).getFullYear() + n, Number(month) - 1, Number(day)).getTime() - 1)
    const thisYear = month ? inYear(0) : undefined
    const until = quietUntil === '' ? 0 : !clock ? undefined : !month ? nextAt(clock, now) : thisYear !== undefined && thisYear <= now ? inYear(1) : thisYear
    if (until === undefined) return 'quietUntil 要写成 HH:MM 或 MM-DD HH:MM，取消就给空字符串'
    if (until !== 0 && (until <= now || until > now + 30 * DAY_MS)) return 'quietUntil 要在现在之后、30 天以内'
    next.quietUntil = until || undefined
  }
  const change = { preset, when, fact, plan, urgent }
  if (Object.values(change).every(v => v === undefined)) return quietUntil === undefined ? '没有要改的' : next
  if (typeof doc !== 'string' || !doc) return '要写明改哪份文档：doc 用 my_turn 返回的 doc'
  if (preset !== undefined && !PRESETS[String(preset)]) return `preset 只有 ${Object.keys(PRESETS).join('、')}`
  if ((fact !== undefined && !isHandling(fact)) || (plan !== undefined && !isHandling(plan))) return 'fact、plan 只能是 auto、draft、me'
  const isWhen = when === undefined || when === 'now' || when === 'idle' || (Array.isArray(when) && when.length > 0 && when.every(c => nextAt(String(c), now) !== undefined))
  if (!isWhen) return 'when 只能是 now、idle，或 HH:MM 的列表'
  const base = settingOf(old, doc)
  next.docs[doc] = {
    ...base,
    ...(preset === undefined ? {} : PRESETS[String(preset)]),
    ...(when === undefined ? {} : { when: Array.isArray(when) ? when.map(c => String(c).trim().replace('：', ':')).sort() : (when as When) }),
    ...(fact === undefined ? {} : { fact: fact as Handling }),
    ...(plan === undefined ? {} : { plan: plan as Handling }),
    ...(urgent === undefined ? {} : { urgent: String(urgent).trim() || undefined }),
  }
  // 说了这份怎么提醒，就是要看它。
  return isIgnored(next, doc) ? ignoreDoc(next, doc, false) : next
}
