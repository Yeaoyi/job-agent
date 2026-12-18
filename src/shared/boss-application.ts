import type { Company, Job, ResumeData } from './data'

export type BossApplicationPreparation = {
  isBossUrl: boolean
  platformLabel: string
  missingFields: string[]
  fields: { label: string; value: string; sensitive?: boolean }[]
  greeting: string
}

export function isBossUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    const hostname = url.hostname.toLocaleLowerCase()
    return (
      url.protocol === 'https:' &&
      (hostname === 'zhipin.com' ||
        hostname.endsWith('.zhipin.com') ||
        hostname === 'bosszhipin.com' ||
        hostname.endsWith('.bosszhipin.com'))
    )
  } catch {
    return false
  }
}

export function isBossJobUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return isBossUrl(value) && url.pathname.includes('/job_detail/')
  } catch {
    return false
  }
}

function compact(value: string, max = 80): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, max)
}

export function prepareBossApplication(
  company: Company,
  job: Job,
  resume: ResumeData
): BossApplicationPreparation {
  const missingFields = [
    ['姓名', resume.name],
    ['联系电话', resume.phone],
    ['联系邮箱', resume.email],
    ['意向岗位', resume.targetRole],
    ['教育经历', resume.education],
    ['项目 / 实习 / 工作经历', resume.experience],
    ['技能与工具', resume.skills]
  ]
    .filter(([, value]) => !value.trim())
    .map(([label]) => label)
  const strength = compact(resume.skills || resume.experience || resume.summary, 90)
  const greeting = [
    `您好，我正在关注${company.name}的「${job.title}」岗位。`,
    strength ? `我的相关经历/技能包括：${strength}。` : '',
    '希望进一步了解岗位要求和招聘流程，谢谢。'
  ]
    .filter(Boolean)
    .join('')
  return {
    isBossUrl: isBossJobUrl(job.applyUrl),
    platformLabel: 'BOSS 直聘',
    missingFields,
    fields: [
      { label: '姓名', value: resume.name || '未填写', sensitive: true },
      { label: '联系电话', value: resume.phone || '未填写', sensitive: true },
      { label: '联系邮箱', value: resume.email || '未填写', sensitive: true },
      { label: '意向岗位', value: resume.targetRole || '未填写' },
      { label: '意向城市', value: resume.city || '未填写' },
      { label: '目标企业', value: company.name },
      { label: '目标岗位', value: job.title }
    ],
    greeting
  }
}
