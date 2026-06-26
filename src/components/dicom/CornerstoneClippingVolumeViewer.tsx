import VtkJsBoneWindowViewer from './VtkJsBoneWindowViewer'

type Series = {
  id?: string
  slices?: Array<{ fileId: string, fileUrl: string }>
} | null

type Props = {
  series: Series
  onStatusChange: (message: string) => void
  onError: (message: string) => void
  onCaptureReady?: (capture: null | ((options?: { format?: 'png' | 'webp'; aspectRatio?: '16:9' }) => Promise<Blob>)) => void
  onRequestCapture?: (options?: { format?: 'png' | 'webp'; aspectRatio?: '16:9' }) => void | Promise<void>
  compact?: boolean
  active?: boolean
  toolbarMode?: 'volume' | 'mesh'
}

export default function CornerstoneClippingVolumeViewer(props: Props) {
  return <VtkJsBoneWindowViewer {...props} />
}
