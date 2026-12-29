// 每个人自己的设置：每类事怎么处理、什么时候叫我。只存在本机，别人看不到。

/** 马上、忙完再说、攒到每天的这几个时间（HH:MM）。 */
export type When = 'now' | 'idle' | string[]
/** 直接答、先给我过目、找我本人。 */
export type Handling = 'auto' | 'draft' | 'me'
export type KindSetting = { how?: Handling; when?: When }
export type Setting = {
  when: When
  /** 约定里的每类事单独设的，按类名存。没设的先拟好，时间跟着整份文档。 */
  kinds?: Record<string, KindSetting>
  /** 上次对的时候，每一行叫什么类。和设置存在一起：改名只搬一次，没存成的下一轮重来。 */
  rows?: Record<string, string>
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
  盯紧: { when: 'now' },
  平常: { when: 'idle' },
  少打扰: { when: ['11:00', '17:00'] },
}
export const NO_SETTINGS: Settings = { docs: {} }
// 忙完再说最多等这么久。假设值，试用后再调。
const IDLE_MS = 10 * 60_000
const DAY_MS = 24 * 60 * 60_000

export const isIgnored = (s: Settings, slug: string) => s.ignored?.includes(slug) === true
export const ignoreDoc = (s: Settings, slug: string, isOn: boolean): Settings => ({ ...s, ignored: [...(s.ignored ?? []).filter(x => x !== slug), ...(isOn ? [slug] : [])] })

export const settingOf = (s: Settings, slug: string): Setting => s.docs[slug] ?? PRESETS['平常']!

const kindOf = (s: Setting, kind?: string): KindSetting => (kind !== undefined && s.kinds && Object.hasOwn(s.kinds, kind) ? s.kinds[kind]! : {})
/** 这类事怎么处理。归不进类的叫本人；没设过的先拟好。 */
export const howOf = (s: Settings, slug: string, kind?: string): Handling => (kind ? (kindOf(settingOf(s, slug), kind).how ?? 'draft') : 'me')
/** 要先认出是哪类事，才知道怎么处理、什么时候叫：不是一律叫本人，或单独设了时间。 */
export const needsKind = (s: Settings, slug: string, kind: string) => howOf(s, slug, kind) !== 'me' || kindOf(settingOf(s, slug), kind).when !== undefined
const setKind = (s: Settings, slug: string, kind: string, change: KindSetting): Settings => {
  const old = settingOf(s, slug)
  return { ...s, docs: { ...s.docs, [slug]: { ...old, kinds: { ...old.kinds, [kind]: { ...kindOf(old, kind), ...change } } } } }
}
/** 直接答错了：这类退回先拟好。本来就不是直接答的，不用改。 */
export const distrust = (s: Settings, slug: string, kind: string): Settings | undefined => (howOf(s, slug, kind) === 'auto' ? setKind(s, slug, kind, { how: 'draft' }) : undefined)
export type KindRow = { id: string; name: string }
// 边打字边存，可能正好停在另一类的名字上：等名字不重了再算。
const settled = (kinds: KindRow[]) => kinds.filter(k => !kinds.some(x => x.id !== k.id && x.name === k.name))
/** 哪几类改了名：还是那一行，名字和上次对的时候不一样。 */
export const renamedIn = (s: Settings, slug: string, kinds: KindRow[]): [string, string][] =>
  settled(kinds).flatMap((k): [string, string][] => {
    const was = s.docs[slug]?.rows?.[k.id]
    return was !== undefined && was !== k.name ? [[was, k.name]] : []
  })
/** 还没记过名字的行，按 before 记上。 */
export const noteRows = (s: Settings, slug: string, before: KindRow[]): Settings => {
  const doc = s.docs[slug]
  return doc && before.length > 0 ? { ...s, docs: { ...s.docs, [slug]: { ...doc, rows: { ...Object.fromEntries(before.map(k => [k.id, k.name])), ...doc.rows } } } } : s
}
/**
 * 照文档里现在的几类事对一遍，改了名的设置跟着走，几类一起改也各跟各的。没有要改的就返回空。
 * 只认“哪一行、上次叫什么”，所以对几遍结果都一样。新名字以前留下的设置不算数；
 * 那个名字原来的行还空着的，也不再认它，免得它回头拿走别人的设置。
 */
export const syncKinds = (s: Settings, slug: string, kinds: KindRow[]): Settings | undefined => {
  const doc = s.docs[slug]
  const fresh = settled(kinds).filter(k => doc?.rows?.[k.id] !== k.name)
  // 设置清空了，行名也照样跟着记：不然以后给新名字设的，会被当成改名前留下的。
  if (!doc || (Object.keys(doc.kinds ?? {}).length === 0 && !doc.rows) || fresh.length === 0) return undefined
  const old = doc.kinds ?? {}
  const renamed = renamedIn(s, slug, kinds)
  const rest = Object.entries(old).filter(([k]) => !renamed.flat().includes(k))
  const moved = renamed.flatMap(([from, to]) => (Object.hasOwn(old, from) ? [[to, old[from]!] as const] : []))
  const others = Object.entries(doc.rows ?? {}).filter(([, name]) => !renamed.some(([, to]) => to === name))
  return { ...s, docs: { ...s.docs, [slug]: { ...doc, kinds: Object.fromEntries([...rest, ...moved]), rows: Object.fromEntries([...others, ...fresh.map(k => [k.id, k.name] as const)]) } } }
}
/** 刚在一份新文档里定了约定：同名的类，照我在别的文档里设过的来。已经设过的不动；没有可沿用的返回空。 */
export const inheritKinds = (s: Settings, slug: string, names: string[]): Settings | undefined => {
  const found = names.flatMap(name => {
    if (Object.hasOwn(s.docs[slug]?.kinds ?? {}, name)) return []
    const other = Object.entries(s.docs).filter(([x, d]) => x !== slug && Object.hasOwn(d.kinds ?? {}, name)).at(-1)?.[1]
    return other ? [[name, kindOf(other, name)] as const] : []
  })
  return found.length === 0 ? undefined : found.reduce((all, [name, one]) => setKind(all, slug, name, one), s)
}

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
export const waitOf = (s: Settings, slug: string, kind: string | undefined, at: number, isUrgent: boolean, isBusy: boolean, now: number): { until: number; isIdle: boolean } | undefined => {
  if (isUrgent || (s.peekedAt !== undefined && at <= s.peekedAt)) return undefined
  const setting = settingOf(s, slug)
  const when = kindOf(setting, kind).when ?? setting.when
  const slots = Array.isArray(when) ? when.flatMap(c => nextAt(c, at) ?? []) : []
  const base = when === 'idle' ? (isBusy ? at + IDLE_MS : 0) : slots.length > 0 ? Math.min(...slots) : 0
  const until = Math.max(base, s.quietUntil ?? 0)
  return until <= now ? undefined : { until, isIdle: when === 'idle' && until === base }
}

const HANDLING: Record<Handling, string> = { auto: '直接答', draft: '先拟好', me: '叫本人' }
const whenText = (when: When) => (when === 'now' ? '马上' : when === 'idle' ? '忙完再说' : `攒到 ${when.join('、')}`)
/** 一份文档现在怎么配的：整份的提醒时间，和约定里每类事各怎么处理。 */
export const settingText = (s: Setting, names: string[] = []) => ({
  when: whenText(s.when),
  urgent: s.urgent,
  kinds: names.map(kind => ({ kind, how: HANDLING[kindOf(s, kind).how ?? 'draft'], when: whenText(kindOf(s, kind).when ?? s.when) })),
})

const isHandling = (v: unknown): v is Handling => typeof v === 'string' && Object.hasOwn(HANDLING, v)

/** Claude 按用户说的话来改设置。names 是这份文档里约定的几类事。看不懂的值不猜，返回哪里不对。 */
export const changeSettings = (old: Settings, input: Record<string, unknown>, now: number, names: string[] = []): Settings | string => {
  const next: Settings = { ...old, docs: { ...old.docs } }
  const { doc, preset, when, kind, how, urgent, quietUntil } = input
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
  const change = { preset, when, kind, how, urgent }
  if (Object.values(change).every(v => v === undefined)) return quietUntil === undefined ? '没有要改的' : next
  if (typeof doc !== 'string' || !doc) return '要写明改哪份文档：doc 用 list 返回的 doc'
  if (preset !== undefined && !Object.hasOwn(PRESETS, String(preset))) return `preset 只有 ${Object.keys(PRESETS).join('、')}`
  if (how !== undefined && !isHandling(how)) return 'how 只能是 auto、draft、me'
  if (how !== undefined && kind === undefined) return 'how 是按哪类事设的，要写 kind'
  if (kind !== undefined && !names.includes(String(kind))) return names.length > 0 ? `kind 只有 ${names.join('、')}` : '用户在这份文档里还没有确认过的约定，没有类可以设'
  if (kind !== undefined && how === undefined && when === undefined) return '这类事要改什么：how 怎么处理，when 什么时候提醒'
  const isWhen = when === undefined || when === 'now' || when === 'idle' || (Array.isArray(when) && when.length > 0 && when.every(c => nextAt(String(c), now) !== undefined))
  if (!isWhen) return 'when 只能是 now、idle，或 HH:MM 的列表'
  const times = when === undefined ? {} : { when: Array.isArray(when) ? when.map(c => String(c).trim().replace('：', ':')).sort() : (when as When) }
  const base = settingOf(old, doc)
  next.docs[doc] = {
    ...base,
    ...(preset === undefined ? {} : PRESETS[String(preset)]),
    ...(kind === undefined ? times : {}),
    ...(urgent === undefined ? {} : { urgent: String(urgent).trim() || undefined }),
  }
  const done = kind === undefined ? next : setKind(next, doc, String(kind), { ...times, ...(isHandling(how) ? { how } : {}) })
  // 说了这份怎么提醒，就是要看它。
  return isIgnored(done, doc) ? ignoreDoc(done, doc, false) : done
}
