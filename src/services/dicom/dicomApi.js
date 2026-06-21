export async function uploadDicomFiles(apiCall, files) {
  const body = new FormData()
  Array.from(files).forEach(file => body.append('files', file, file.name))
  return apiCall('/api/dicom/upload', { method: 'POST', body })
}

export function parseDicomMetadata(apiCall, sessionId) {
  return apiCall('/api/dicom/parse', {
    method: 'POST',
    body: JSON.stringify({ sessionId }),
  })
}

export function fetchDicomMetadata(apiCall, sessionId) {
  return apiCall(`/api/dicom/session/${sessionId}/metadata`)
}

export function fetchDicomAnnotations(apiCall, sessionId) {
  return apiCall(`/api/dicom/session/${sessionId}/annotations`)
}

export function saveDicomAnnotations(apiCall, sessionId, annotations) {
  return apiCall(`/api/dicom/session/${sessionId}/annotations`, {
    method: 'PUT',
    body: JSON.stringify({ annotations }),
  })
}

export function clearDicomSession(apiCall, sessionId) {
  return apiCall(`/api/dicom/session/${sessionId}`, { method: 'DELETE' })
}
