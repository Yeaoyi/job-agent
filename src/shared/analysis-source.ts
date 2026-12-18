import type { Job, ResumeData } from './data'

export function analysisSourceKey(job: Job, resume: ResumeData): string {
  const value = JSON.stringify({
    job: { title: job.title, type: job.type, jd: job.jd },
    resume: {
      targetRole: resume.targetRole,
      city: resume.city,
      summary: resume.summary,
      education: resume.education,
      experience: resume.experience,
      skills: resume.skills
    }
  })
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return `v1-${(hash >>> 0).toString(16).padStart(8, '0')}`
}
