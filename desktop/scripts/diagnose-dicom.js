const fs = require('fs')
const path = require('path')
const Module = require('module')

const originalLoad = Module._load
const handlers = new Map()
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: {
        isPackaged: false,
        getPath: () => path.join(process.env.APPDATA || '', 'hhoyu-desktop'),
      },
      ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
      BrowserWindow: { fromWebContents: () => null },
    }
  }
  return originalLoad.call(this, request, parent, isMain)
}

const { parseDicomHeader } = require('../dist/ipc/imaging.js')
const { registerFsHandlers } = require('../dist/ipc/fs.js')
const { registerImagingHandlers } = require('../dist/ipc/imaging.js')
const root = process.argv[2]

if (!root) throw new Error('Pass a DICOM folder path')

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) return walk(fullPath)
    return entry.isFile() && ['.dcm', '.ima', ''].includes(path.extname(entry.name).toLowerCase())
      ? [fullPath]
      : []
  })
}

function getTag(tags, group, element) {
  return tags.find(tag => tag.group === group && tag.element === element)?.value || ''
}

const files = walk(root)
const series = new Map()
const errors = []

for (const file of files) {
  const result = parseDicomHeader(file)
  const uid = getTag(result.tags, 0x0020, 0x000e)
  if (result.error || !uid) {
    errors.push({ file, error: result.error || 'no SeriesInstanceUID', tagCount: result.tags.length })
    continue
  }
  series.set(uid, (series.get(uid) || 0) + 1)
}

const diagnostics = {
  root,
  fileCount: files.length,
  parsedCount: files.length - errors.length,
  series: [...series].map(([seriesInstanceUid, sliceCount]) => ({ seriesInstanceUid, sliceCount })),
  errorCount: errors.length,
  firstErrors: errors.slice(0, 5),
}

async function run() {
  registerFsHandlers()
  registerImagingHandlers()
  const scan = await handlers.get('imaging:scan-folder')({}, root)
  const primary = scan.series.find(item => item.sliceCount > 1)
  const firstPath = primary?.slices?.[0]?.path
  const buffer = firstPath ? await handlers.get('fs:read-buffer')({}, firstPath) : null
  console.log(JSON.stringify({
    ...diagnostics,
    ipc: {
      totalFiles: scan.totalFiles,
      errorCount: scan.errors?.length || 0,
      series: scan.series.map(item => ({
        seriesInstanceUid: item.seriesInstanceUid,
        sliceCount: item.sliceCount,
        filePathCount: item.filePaths?.length || 0,
        slicePathCount: item.slices?.length || 0,
      })),
      firstSliceReadBytes: buffer?.byteLength || 0,
    },
  }, null, 2))
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
