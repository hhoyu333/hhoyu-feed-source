import { z } from 'zod'

export const jobSeekSchema = z.object({
  title: z.string().min(1, '请填写求职标题'),
  skills: z.string().optional().default(''),
  experience: z.string().optional().default(''),
  education: z.string().optional().default(''),
  salary: z.string().optional().default(''),
  type: z.enum(['全职', '兼职', '实习', '远程']).default('全职'),
  visible: z.boolean().default(true),
  regions: z.string().array().default(['全国']),
  images: z.string().array().max(4).default([]),
})

export const recruitSchema = z.object({
  title: z.string().min(1, '请填写职位名称'),
  company: z.string().min(1, '请填写机构名称'),
  location: z.string().optional().default(''),
  salary: z.string().optional().default(''),
  type: z.enum(['全职', '兼职', '实习', '远程']).default('全职'),
  description: z.string().optional().default(''),
  requirements: z.string().optional().default(''),
  contact: z.string().optional().default(''),
  visible: z.boolean().default(true),
  regions: z.string().array().default(['全国']),
  images: z.string().array().max(4).default([]),
})

export const DEFAULT_JOB_SEEK = {
  title: '', skills: '', experience: '', education: '', salary: '',
  type: '全职', visible: true, regions: ['全国'], images: [],
}

export const DEFAULT_RECRUIT = {
  title: '', company: '', location: '', salary: '', type: '全职',
  description: '', requirements: '', contact: '',
  visible: true, regions: ['全国'], images: [],
}
