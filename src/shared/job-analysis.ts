import type { Job, ResumeData } from './data'

export type MatchEvidence = {
  term: string
  matched: boolean
  evidence: string
}

export type JobMatchAnalysis = {
  status: 'ready' | 'no-jd' | 'no-resume'
  matched: MatchEvidence[]
  missing: MatchEvidence[]
  suggestions: string[]
  summary: string
}

const aliases: Record<string, string[]> = {
  react: ['react', 'react.js', 'reactjs'],
  typescript: ['typescript', 'ts'],
  javascript: ['javascript', 'js'],
  vue: ['vue', 'vue.js', 'vuejs'],
  node: ['node', 'node.js', 'nodejs'],
  python: ['python'],
  java: ['java'],
  go: ['golang'],
  sql: ['sql'],
  git: ['git'],
  electron: ['electron'],
  api: ['api', '接口'],
  frontend: ['前端', 'frontend', 'web 前端'],
  backend: ['后端', 'backend', '服务端'],
  testing: ['测试', 'test', '质量保障'],
  communication: ['沟通', '协作', '表达', 'communication']
}

const displayNames: Record<string, string> = {
  react: 'React',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  vue: 'Vue',
  node: 'Node.js',
  python: 'Python',
  java: 'Java',
  go: 'Go',
  sql: 'SQL',
  git: 'Git',
  electron: 'Electron',
  api: 'API / 接口',
  frontend: '前端开发',
  backend: '后端开发',
  testing: '测试与质量保障',
  communication: '沟通协作'
}

const normalize = (value: string): string =>
  value.toLocaleLowerCase().replace(/[\s·、，,；;。/]+/g, ' ')

function evidenceFor(term: string, resume: ResumeData): string {
  const source = [resume.skills, resume.experience, resume.summary, resume.education]
    .filter(Boolean)
    .join('\n')
  const line = source
    .split('\n')
    .find((item) => aliases[term].some((alias) => normalize(item).includes(normalize(alias))))
  return line?.trim() || '简历中未找到对应文字依据'
}

export function analyzeJobMatch(job: Job, resume: ResumeData): JobMatchAnalysis {
  if (!job.jd.trim())
    return {
      status: 'no-jd',
      matched: [],
      missing: [],
      suggestions: ['先补充岗位 JD，再进行匹配分析。'],
      summary: '当前岗位没有可分析的 JD。'
    }
  const resumeText = [
    resume.targetRole,
    resume.summary,
    resume.education,
    resume.experience,
    resume.skills
  ]
    .filter(Boolean)
    .join('\n')
  if (!resumeText.trim())
    return {
      status: 'no-resume',
      matched: [],
      missing: [],
      suggestions: ['先在“简历修改”或“简历上传”中补充并保存简历资料。'],
      summary: '当前没有可用于匹配的简历资料。'
    }
  const normalizedJd = normalize(job.jd)
  const terms = Object.keys(aliases).filter((term) =>
    aliases[term].some((alias) => normalizedJd.includes(normalize(alias)))
  )
  const normalizedResume = normalize(resumeText)
  const evidence = terms.map((term) => ({
    term: displayNames[term],
    matched: aliases[term].some((alias) => normalizedResume.includes(normalize(alias))),
    evidence: evidenceFor(term, resume)
  }))
  const matched = evidence.filter((item) => item.matched)
  const missing = evidence.filter((item) => !item.matched)
  const suggestions = missing.map(
    (item) => `核对是否具备“${item.term}”；如果有真实经历，可在技能或项目经历中补充可验证的事实。`
  )
  if (!resume.targetRole.trim()) suggestions.push('补充意向岗位，便于判断岗位方向是否一致。')
  if (!resume.experience.trim())
    suggestions.push('补充项目、实习或工作经历，当前无法从经历中提供岗位匹配依据。')
  if (!terms.length)
    suggestions.push('JD 中暂未识别出常见技能关键词，建议人工阅读岗位职责和任职要求。')
  return {
    status: 'ready',
    matched,
    missing,
    suggestions,
    summary: terms.length
      ? `识别到 ${terms.length} 项常见要求，其中 ${matched.length} 项在当前简历中找到文字依据。`
      : '未识别出常见技能关键词，暂不生成匹配结论。'
  }
}
