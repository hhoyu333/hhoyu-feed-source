const ITEMS = [
  ['患者姓名', 'patientName'],
  ['患者编号', 'patientId'],
  ['检查日期', 'studyDate'],
  ['模态', 'modality'],
  ['序列描述', 'seriesDescription'],
  ['层厚', 'sliceThickness'],
  ['像素间距', 'pixelSpacing'],
  ['原生 3D 等体素', 'isotropicSpacing'],
]

export default function DicomMetadataPanel({ metadata, fileCount, nifti, niftiError }) {
  return (
    <section className="border-b border-gray-200 dark:border-gray-800 p-4">
      <h2 className="text-sm font-bold text-gray-900 dark:text-gray-100 mb-3">影像信息</h2>
      <dl className="space-y-2 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-gray-500">文件数量</dt>
          <dd className="font-medium text-gray-800 dark:text-gray-200">{fileCount || 0}</dd>
        </div>
        {ITEMS.map(([label, key]) => (
          <div key={key} className="flex justify-between gap-3">
            <dt className="text-gray-500 shrink-0">{label}</dt>
            <dd className="font-medium text-gray-800 dark:text-gray-200 text-right break-all">{metadata?.[key] || '-'}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs dark:border-gray-800 dark:bg-gray-900">
        <p className="font-semibold text-gray-700 dark:text-gray-200">NIfTI 派生体数据</p>
        {nifti ? (
          <>
            <p className="mt-1 text-emerald-600 dark:text-emerald-300">preview.nii.gz 已生成</p>
            <p className="mt-1 text-gray-500 dark:text-gray-400">
              {nifti.dimensions?.join(' x ')} voxels · spacing {nifti.spacing?.map(value => Number(value).toFixed(3)).join(' / ')} mm
            </p>
            <p className="mt-1 text-gray-500 dark:text-gray-400">方向坐标：{nifti.orientation?.coordinateSystem || 'RAS'} · 支持 axial / coronal / sagittal 与 ROI crop</p>
          </>
        ) : (
          <p className="mt-1 text-gray-500 dark:text-gray-400">{niftiError || '解析体数据后自动生成 preview.nii.gz'}</p>
        )}
      </div>
      <p className="mt-3 text-xs text-gray-400">患者身份字段已默认脱敏展示</p>
    </section>
  )
}
