import { createHash } from 'node:crypto'
import type { OnlineJobSearchResponse, OnlineJobSearchResult } from '../shared/data'

const maxResponseBytes = 2_000_000
const searchTimeoutMs = 12_000
const cityCodes: Record<string, string> = {
  北京: '530',
  上海: '538',
  广州: '763',
  深圳: '765',
  杭州: '653',
  南京: '635',
  苏州: '639',
  武汉: '736',
  成都: '801',
  西安: '854',
  重庆: '551',
  天津: '531'
}

function cleanText(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_match, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16))
    )
    .replace(/\s+/g, ' ')
    .trim()
}

function attribute(value: string, name: string): string {
  const match = value.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'))
  return match ? cleanText(match[1]) : ''
}

function isZhaopinUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      (url.hostname === 'zhaopin.com' || url.hostname.endsWith('.zhaopin.com'))
    )
  } catch {
    return false
  }
}

async function fetchZhaopinPage(url: URL, signal: AbortSignal): Promise<Response> {
  let target = url
  for (let redirects = 0; redirects < 4; redirects += 1) {
    const response = await fetch(target, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': 'QiuzhaoDeliveryAssistant/0.1'
      },
      redirect: 'manual',
      signal
    })
    if (![301, 302, 303, 307, 308].includes(response.status)) return response
    const location = response.headers.get('location')
    if (!location) throw new Error('岗位搜索服务返回了无效跳转。')
    const next = new URL(location, target)
    if (!isZhaopinUrl(next.href)) throw new Error('岗位搜索服务跳转到了不受支持的地址。')
    target = next
  }
  throw new Error('岗位搜索服务跳转次数过多。')
}

function selectByClass(block: string, className: string): string {
  const match = block.match(
    new RegExp(`<[^>]+class="[^"]*${className}[^"]*"[^>]*>([\\s\\S]*?)</[^>]+>`, 'i')
  )
  return match ? cleanText(match[1]) : ''
}

function parseZhaopinJobs(html: string): OnlineJobSearchResult[] {
  const starts = [...html.matchAll(/<div class="job-card(?:\s[^"]*)?"[^>]*>/gi)]
  const seen = new Set<string>()
  const results: OnlineJobSearchResult[] = []
  for (let index = 0; index < starts.length; index += 1) {
    const start = starts[index].index ?? 0
    const end = starts[index + 1]?.index ?? Math.min(html.length, start + 14_000)
    const block = html.slice(start, end)
    const titleLink = block.match(/<a\b[^>]*class="[^"]*job-card__name[^"]*"[^>]*>/i)
    if (!titleLink) continue
    const url = attribute(titleLink[0], 'href')
    const title = attribute(titleLink[0], 'title') || cleanText(titleLink[0])
    if (!title || !isZhaopinUrl(url) || seen.has(url)) continue
    seen.add(url)
    const companyLink = block.match(/<a\b[^>]*class="[^"]*job-card__company-name[^"]*"[^>]*>/i)
    const company = companyLink ? attribute(companyLink[0], 'title') : ''
    const locationBlock = block.match(/<div class="job-card__location"[\s\S]*?<\/div>/i)?.[0] ?? ''
    const location = locationBlock.match(/<span\s+title="([^"]+)"/i)?.[1] ?? ''
    const salary = selectByClass(block, 'job-card__salary')
    const description = selectByClass(block, 'job-card__seo-description')
    const tags = [...block.matchAll(/class="job-card__skill-tag"[^>]*>([\s\S]*?)<\/span>/gi)]
      .map((match) => cleanText(match[1]))
      .filter(Boolean)
      .slice(0, 6)
    const context = [company, cleanText(location), salary, tags.join(' · ')]
      .filter(Boolean)
      .join(' · ')
    results.push({
      id: createHash('sha256').update(url).digest('hex').slice(0, 20),
      title,
      summary: [context, description].filter(Boolean).join('。').slice(0, 600),
      url,
      source: '智联招聘'
    })
    if (results.length === 12) break
  }
  return results
}

export async function searchJobsOnline(
  keywordValue: string,
  cityValue: string
): Promise<OnlineJobSearchResponse> {
  const keyword = keywordValue.trim().replace(/\s+/g, ' ').slice(0, 80)
  const city = cityValue.trim().replace(/\s+/g, ' ').slice(0, 40)
  if (!keyword) throw new Error('请输入要搜索的岗位或关键词。')

  const url = new URL('https://sou.zhaopin.com/')
  url.searchParams.set('kw', keyword)
  if (cityCodes[city]) url.searchParams.set('jl', cityCodes[city])
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), searchTimeoutMs)
  try {
    const response = await fetchZhaopinPage(url, controller.signal)
    if (!response.ok) throw new Error(`岗位搜索服务暂不可用（HTTP ${response.status}）。`)
    const contentLength = Number(response.headers.get('content-length') ?? 0)
    if (contentLength > maxResponseBytes)
      throw new Error('岗位搜索结果体积异常，请缩短关键词后重试。')
    const html = await response.text()
    if (Buffer.byteLength(html, 'utf8') > maxResponseBytes)
      throw new Error('岗位搜索结果体积异常，请缩短关键词后重试。')
    return {
      query: [keyword, city].filter(Boolean).join(' · '),
      searchedAt: new Date().toISOString(),
      results: parseZhaopinJobs(html)
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError')
      throw new Error('在线岗位搜索超时，请检查网络后重试。')
    throw error
  } finally {
    clearTimeout(timer)
  }
}
