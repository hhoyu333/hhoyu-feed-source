import { useState } from 'react'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useAuth } from '../context/AuthContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { recruitSchema, DEFAULT_RECRUIT } from '../lib/formSchemas.js'
import RegionSelector from '../lib/RegionSelector.jsx'

export default function RecruitModal({ onClose, onSaved }) {
  const { apiCall } = useAuth()
  const { toast } = useToast()
  const [saving, setSaving] = useState(false)

  const { register, control, handleSubmit, watch, setValue, formState: { errors } } = useForm({
    resolver: zodResolver(recruitSchema),
    defaultValues: DEFAULT_RECRUIT,
  })

  const images = watch('images')
  const visible = watch('visible')

  const handleImages = (e) => {
    const files = Array.from(e.target.files || []).slice(0, 4)
    Promise.all(files.map(f => new Promise(r => { const reader = new FileReader(); reader.onload = () => r(reader.result); reader.readAsDataURL(f) })))
      .then(newImgs => setValue('images', [...images, ...newImgs].slice(0, 4), { shouldValidate: true }))
  }

  const removeImage = (i) => {
    setValue('images', images.filter((_, j) => j !== i), { shouldValidate: true })
  }

  const onSubmit = async (data) => {
    setSaving(true)
    try {
      await apiCall('/api/profile/recruit', { method: 'PUT', body: JSON.stringify(data) })
      onSaved()
      onClose()
    } catch (e) { toast(e.message) }
    finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[3vh]" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" />
      <form onSubmit={handleSubmit(onSubmit)} className="relative bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto animate-fadeIn">
        <button type="button" onClick={onClose} className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400">✕</button>
        <h2 className="text-xl font-bold dark:text-white mb-4">发布招聘</h2>

        <div className="space-y-3">
          <div>
            <input {...register('title')} placeholder="职位名称 *" className={`w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500 ${errors.title ? 'border-red-400' : ''}`} />
            {errors.title && <p className="text-red-500 text-xs mt-0.5">{errors.title.message}</p>}
          </div>

          <div>
            <input {...register('company')} placeholder="机构名称 *" className={`w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500 ${errors.company ? 'border-red-400' : ''}`} />
            {errors.company && <p className="text-red-500 text-xs mt-0.5">{errors.company.message}</p>}
          </div>

          <div className="flex gap-2">
            <input {...register('location')} placeholder="工作地点" className="flex-1 px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
            <input {...register('salary')} placeholder="薪资范围" className="flex-1 px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />
          </div>

          <select {...register('type')} className="w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none">
            <option value="全职">全职</option><option value="兼职">兼职</option><option value="实习">实习</option><option value="远程">远程</option>
          </select>

          <textarea {...register('description')} placeholder={`职位描述\n例如：负责公司核心产品的前端开发，使用 React + TypeScript 技术栈...`}
            rows={5} className="w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500 resize-y" />

          <textarea {...register('requirements')} placeholder={`任职要求\n例如：\n1. 3年以上前端开发经验\n2. 精通 React、TypeScript\n3. 熟悉前端工程化`}
            rows={5} className="w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500 resize-y" />

          <input {...register('contact')} placeholder="联系方式" className="w-full px-3 py-2.5 border border-gray-200 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg text-sm outline-none focus:ring-1 focus:ring-blue-500" />

          {/* Images */}
          <div>
            <label className="text-xs text-gray-500 dark:text-gray-400 font-medium">机构图片（最多4张）</label>
            <div className="flex gap-2 mt-1 flex-wrap">
              {images.map((img, i) => (
                <div key={i} className="relative w-20 h-20 rounded-lg overflow-hidden border border-gray-200 dark:border-gray-600">
                  <img src={img} alt="" className="w-full h-full object-cover" />
                  <button type="button" onClick={() => removeImage(i)} className="absolute top-0.5 right-0.5 w-5 h-5 bg-black/60 text-white rounded-full text-xs">✕</button>
                </div>
              ))}
              {images.length < 4 && (
                <button type="button" onClick={() => document.getElementById('recruit-img-input-2')?.click()} className="w-20 h-20 border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg flex items-center justify-center text-gray-400 dark:text-gray-500 hover:border-blue-400">
                  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" /></svg>
                </button>
              )}
            </div>
            <input id="recruit-img-input-2" type="file" accept="image/*" multiple className="hidden" onChange={handleImages} />
          </div>

          {/* Visibility */}
          <Controller
            name="visible"
            control={control}
            render={({ field }) => (
              <div className="flex items-center justify-between py-1">
                <span className="text-sm dark:text-gray-300">对外可见</span>
                <button type="button" onClick={() => field.onChange(!field.value)}
                  className={`relative w-11 h-6 rounded-full transition-colors ${field.value ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'}`}>
                  <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${field.value ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
                </button>
              </div>
            )}
          />

          {/* Regions */}
          <div>
            <label className="text-xs text-gray-500 dark:text-gray-400 font-medium">可见地区（默认全国，可展开省份选城市）</label>
            <Controller
              name="regions"
              control={control}
              render={({ field }) => <RegionSelector selected={field.value} onChange={field.onChange} />}
            />
          </div>

          <button type="submit" disabled={saving}
            className="w-full py-3 bg-green-500 hover:bg-green-600 disabled:opacity-50 text-white font-bold rounded-full transition-colors">
            {saving ? '发布中...' : '发布招聘'}
          </button>
        </div>
      </form>
    </div>
  )
}
