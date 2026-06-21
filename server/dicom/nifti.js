const fs = require('fs')
const path = require('path')
const zlib = require('zlib')
const { once } = require('events')
const dicomParser = require('dicom-parser')

const SUPPORTED_TRANSFER_SYNTAXES = new Set([
  '1.2.840.10008.1.2',
  '1.2.840.10008.1.2.1',
])

function parseNumberList(value) {
  return String(value || '').split('\\').map(Number).filter(Number.isFinite)
}

function vectorLength(vector) {
  return Math.hypot(...vector)
}

function normalize(vector, fallback) {
  const length = vectorLength(vector)
  return length ? vector.map(value => value / length) : fallback
}

function subtract(left, right) {
  return left.map((value, index) => value - right[index])
}

function scale(vector, factor) {
  return vector.map(value => value * factor)
}

function cross(left, right) {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ]
}

function toRas(vector) {
  return [-vector[0], -vector[1], vector[2]]
}

function boundedInt(value, minimum, maximum) {
  const numeric = Number(value)
  return Number.isInteger(numeric) && numeric >= minimum && numeric <= maximum ? numeric : null
}

function readDicomSlice(filePath) {
  const bytes = fs.readFileSync(filePath)
  const dataset = dicomParser.parseDicom(bytes)
  const pixelElement = dataset.elements.x7fe00010
  const transferSyntax = String(dataset.string('x00020010') || '').trim()
  if (!pixelElement || pixelElement.encapsulatedPixelData || !SUPPORTED_TRANSFER_SYNTAXES.has(transferSyntax)) {
    throw new Error('NIfTI 导出当前仅支持未压缩 Little Endian DICOM 序列')
  }
  return { bytes, dataset, pixelElement }
}

function readSourceMetadata(session, series) {
  const sourceFiles = series.slices.map(slice => {
    const stored = session.files.find(file => file.id === slice.fileId)
    if (!stored) throw new Error('原始切片文件不存在')
    return path.join(session.dir, stored.diskName)
  })
  const first = readDicomSlice(sourceFiles[0])
  const dataset = first.dataset
  const rows = dataset.uint16('x00280010')
  const columns = dataset.uint16('x00280011')
  const bitsAllocated = dataset.uint16('x00280100')
  const pixelRepresentation = dataset.uint16('x00280103') || 0
  if (!rows || !columns || ![8, 16].includes(bitsAllocated)) {
    throw new Error('NIfTI 导出仅支持 8 或 16 位二维切片序列')
  }
  const pixelSpacing = parseNumberList(dataset.string('x00280030'))
  const rowSpacing = pixelSpacing[0] || 1
  const columnSpacing = pixelSpacing[1] || rowSpacing
  const orientation = parseNumberList(dataset.string('x00200037'))
  const rowDirection = normalize(orientation.slice(0, 3), [1, 0, 0])
  const columnDirection = normalize(orientation.slice(3, 6), [0, 1, 0])
  const firstPosition = parseNumberList(dataset.string('x00200032'))
  const lastDataset = sourceFiles.length > 1 ? readDicomSlice(sourceFiles[sourceFiles.length - 1]).dataset : dataset
  const lastPosition = parseNumberList(lastDataset.string('x00200032'))
  const fallbackDepth = Number(dataset.string('x00180050')) || 1
  const measuredStep = firstPosition.length === 3 && lastPosition.length === 3 && sourceFiles.length > 1
    ? scale(subtract(lastPosition, firstPosition), 1 / (sourceFiles.length - 1))
    : scale(normalize(cross(rowDirection, columnDirection), [0, 0, 1]), fallbackDepth)
  const sliceSpacing = vectorLength(measuredStep) || fallbackDepth
  const sliceDirection = normalize(measuredStep, normalize(cross(rowDirection, columnDirection), [0, 0, 1]))

  return {
    sourceFiles,
    rows,
    columns,
    bitsAllocated,
    pixelRepresentation,
    slope: Number(dataset.string('x00281053')) || 1,
    intercept: Number(dataset.string('x00281052')) || 0,
    spacing: [columnSpacing, rowSpacing, sliceSpacing],
    origin: firstPosition.length === 3 ? firstPosition : [0, 0, 0],
    directions: [rowDirection, columnDirection, sliceDirection],
  }
}

function cropRequest(value, dimensions) {
  const requested = value || {}
  const start = {
    x: boundedInt(requested.x, 0, dimensions[0] - 1) ?? 0,
    y: boundedInt(requested.y, 0, dimensions[1] - 1) ?? 0,
    z: boundedInt(requested.z, 0, dimensions[2] - 1) ?? 0,
  }
  const size = {
    x: boundedInt(requested.width, 1, dimensions[0] - start.x) ?? dimensions[0] - start.x,
    y: boundedInt(requested.height, 1, dimensions[1] - start.y) ?? dimensions[1] - start.y,
    z: boundedInt(requested.depth, 1, dimensions[2] - start.z) ?? dimensions[2] - start.z,
  }
  return { start, size }
}

function createHeader(metadata, crop) {
  const header = Buffer.alloc(352)
  const dimensions = [crop.size.x, crop.size.y, crop.size.z]
  const [columnVector, rowVector, sliceVector] = metadata.directions
  const shiftedOrigin = metadata.origin.map((value, axis) => (
    value +
    columnVector[axis] * metadata.spacing[0] * crop.start.x +
    rowVector[axis] * metadata.spacing[1] * crop.start.y +
    sliceVector[axis] * metadata.spacing[2] * crop.start.z
  ))
  const rasColumn = toRas(scale(columnVector, metadata.spacing[0]))
  const rasRow = toRas(scale(rowVector, metadata.spacing[1]))
  const rasSlice = toRas(scale(sliceVector, metadata.spacing[2]))
  const rasOrigin = toRas(shiftedOrigin)

  header.writeInt32LE(348, 0)
  header.writeInt16LE(3, 40)
  dimensions.forEach((value, index) => header.writeInt16LE(value, 42 + index * 2))
  header.writeInt16LE(1, 48)
  header.writeInt16LE(4, 70)
  header.writeInt16LE(16, 72)
  header.writeFloatLE(1, 76)
  metadata.spacing.forEach((value, index) => header.writeFloatLE(value, 80 + index * 4))
  header.writeFloatLE(352, 108)
  header.writeFloatLE(1, 112)
  header.writeFloatLE(0, 116)
  header.writeUInt8(2, 123)
  header.writeInt16LE(0, 252)
  header.writeInt16LE(1, 254)
  ;[rasColumn, rasRow, rasSlice].forEach((vector, column) => {
    vector.forEach((value, row) => header.writeFloatLE(value, 280 + row * 16 + column * 4))
  })
  rasOrigin.forEach((value, row) => header.writeFloatLE(value, 292 + row * 16))
  header.write('CBCT derived volume', 148, 'ascii')
  header.write('n+1\0', 344, 'ascii')

  return { header, rasOrigin, dimensions }
}

function sliceVoxelBuffer(sliceData, metadata, crop) {
  const output = Buffer.allocUnsafe(crop.size.x * crop.size.y * 2)
  const bytesPerVoxel = metadata.bitsAllocated / 8
  for (let y = 0; y < crop.size.y; y += 1) {
    const sourceRow = crop.start.y + y
    for (let x = 0; x < crop.size.x; x += 1) {
      const sourceColumn = crop.start.x + x
      const pixelIndex = sourceRow * metadata.columns + sourceColumn
      const offset = sliceData.pixelElement.dataOffset + pixelIndex * bytesPerVoxel
      let raw
      if (metadata.bitsAllocated === 8) {
        raw = metadata.pixelRepresentation ? sliceData.bytes.readInt8(offset) : sliceData.bytes[offset]
      } else {
        raw = metadata.pixelRepresentation
          ? sliceData.dataset.byteArrayParser.readInt16(sliceData.bytes, offset)
          : sliceData.dataset.byteArrayParser.readUint16(sliceData.bytes, offset)
      }
      const hu = Math.max(-32768, Math.min(32767, Math.round(raw * metadata.slope + metadata.intercept)))
      output.writeInt16LE(hu, (y * crop.size.x + x) * 2)
    }
  }
  return output
}

async function writeGzipChunk(stream, chunk) {
  if (!stream.write(chunk)) await once(stream, 'drain')
}

async function writeNifti(session, series, outputName, requestedCrop) {
  const metadata = readSourceMetadata(session, series)
  const fullDimensions = [metadata.columns, metadata.rows, metadata.sourceFiles.length]
  const crop = cropRequest(requestedCrop, fullDimensions)
  const outputPath = path.join(session.dir, outputName)
  const temporaryPath = outputPath + '.tmp'
  const gzip = zlib.createGzip({ level: zlib.constants.Z_BEST_SPEED })
  const output = fs.createWriteStream(temporaryPath)
  gzip.pipe(output)
  const completed = once(output, 'close')
  const { header, rasOrigin, dimensions } = createHeader(metadata, crop)

  try {
    await writeGzipChunk(gzip, header)
    for (let index = crop.start.z; index < crop.start.z + crop.size.z; index += 1) {
      const sliceData = readDicomSlice(metadata.sourceFiles[index])
      await writeGzipChunk(gzip, sliceVoxelBuffer(sliceData, metadata, crop))
    }
    gzip.end()
    await completed
    fs.renameSync(temporaryPath, outputPath)
  } catch (error) {
    gzip.destroy()
    try { fs.unlinkSync(temporaryPath) } catch {}
    throw error
  }

  return {
    fileName: outputName,
    dimensions,
    spacing: metadata.spacing,
    orientation: {
      coordinateSystem: 'RAS',
      sourceCoordinateSystem: 'DICOM LPS',
      directions: metadata.directions.map(toRas),
      origin: rasOrigin,
    },
    roi: {
      x: crop.start.x,
      y: crop.start.y,
      z: crop.start.z,
      width: crop.size.x,
      height: crop.size.y,
      depth: crop.size.z,
    },
    generatedAt: Date.now(),
  }
}

async function ensurePreviewNifti(session) {
  const series = session.parsed?.series?.find(item => item.sliceCount > 1)
  if (!series) throw new Error('没有可生成 NIfTI 的体数据序列')
  const fileName = 'preview.nii.gz'
  const outputPath = path.join(session.dir, fileName)
  if (session.nifti?.preview && fs.existsSync(outputPath)) return session.nifti.preview
  return writeNifti(session, series, fileName)
}

async function createRoiNifti(session, request) {
  const series = session.parsed?.series?.find(item => item.sliceCount > 1)
  if (!series) throw new Error('没有可裁剪的体数据序列')
  return writeNifti(session, series, 'roi-preview.nii.gz', request)
}

module.exports = { ensurePreviewNifti, createRoiNifti }
