// ── useVoiceInput Hook ──
// Web Speech API 语音识别，移动端优先
// 浏览器兼容：Chrome 33+, Edge 79+, Safari 14.1+, Samsung Internet
// 注意：iOS Safari 16.4+ 支持，需用户触发

import { useState, useEffect, useRef, useCallback } from 'react'

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition

export default function useVoiceInput({ lang = 'zh-CN', continuous = false, interimResults = true } = {}) {
  const [transcript, setTranscript] = useState('')
  const [interim, setInterim] = useState('')
  const [listening, setListening] = useState(false)
  const [supported, setSupported] = useState(true)
  const recognitionRef = useRef(null)

  useEffect(() => {
    if (!SpeechRecognition) {
      setSupported(false)
      return
    }
    const recognition = new SpeechRecognition()
    recognition.lang = lang
    recognition.continuous = continuous
    recognition.interimResults = interimResults
    recognition.maxAlternatives = 1

    recognition.onresult = (event) => {
      let final = ''
      let interimText = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) {
          final += event.results[i][0].transcript
        } else {
          interimText += event.results[i][0].transcript
        }
      }
      if (final) setTranscript(prev => prev + final)
      setInterim(interimText)
    }

    recognition.onerror = (event) => {
      console.warn('[VoiceInput] Error:', event.error)
      if (event.error === 'not-allowed') setSupported(false)
      setListening(false)
    }

    recognition.onend = () => {
      setListening(false)
      setInterim('')
    }

    recognitionRef.current = recognition
    return () => {
      try { recognition.abort() } catch {}
    }
  }, [lang, continuous, interimResults])

  const start = useCallback(() => {
    if (!recognitionRef.current || listening) return
    try {
      recognitionRef.current.start()
      setListening(true)
    } catch (e) {
      console.warn('[VoiceInput] Start failed:', e)
    }
  }, [listening])

  const stop = useCallback(() => {
    if (!recognitionRef.current) return
    try {
      recognitionRef.current.stop()
    } catch {}
    setListening(false)
  }, [])

  const reset = useCallback(() => {
    setTranscript('')
    setInterim('')
  }, [])

  return { transcript, interim, listening, supported, start, stop, reset }
}
