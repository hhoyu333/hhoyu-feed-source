/**
 * Aho-Corasick 自动机敏感词匹配
 * O(n) 扫描，一次遍历匹配所有敏感词，不可通过空格/符号绕过
 */
const fs = require('fs')
const path = require('path')

// ── AC Automaton Implementation ──
class AhoCorasick {
  constructor(words) {
    this.root = { next: {}, fail: null, output: [] }
    this._buildTrie(words)
    this._buildFailLinks()
  }

  _buildTrie(words) {
    for (const word of words) {
      let node = this.root
      for (const ch of word) {
        if (!node.next[ch]) node.next[ch] = { next: {}, fail: null, output: [] }
        node = node.next[ch]
      }
      node.output.push(word)
    }
  }

  _buildFailLinks() {
    const queue = []
    // Initialize fail links for depth-1 nodes
    for (const [ch, child] of Object.entries(this.root.next)) {
      child.fail = this.root
      queue.push(child)
    }

    while (queue.length > 0) {
      const current = queue.shift()
      for (const [ch, child] of Object.entries(current.next)) {
        queue.push(child)
        let failNode = current.fail
        while (failNode && !failNode.next[ch]) {
          failNode = failNode.fail
        }
        child.fail = failNode ? (failNode.next[ch] || this.root) : this.root
        // Merge outputs from fail node
        child.output = [...child.output, ...(child.fail.output || [])]
      }
    }
  }

  /**
   * Search text for all matching patterns
   * @returns {string[]} array of matched words
   */
  search(text) {
    const matches = []
    let node = this.root
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      while (node && !node.next[ch]) {
        node = node.fail
      }
      if (!node) {
        node = this.root
        continue
      }
      node = node.next[ch]
      if (node.output.length > 0) {
        for (const word of node.output) {
          matches.push(word)
        }
      }
    }
    return matches
  }

  /** Check if any pattern exists in text */
  findFirst(text) {
    let node = this.root
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]
      while (node && !node.next[ch]) {
        node = node.fail
      }
      if (!node) {
        node = this.root
        continue
      }
      node = node.next[ch]
      if (node.output.length > 0) {
        return node.output[0]
      }
    }
    return null
  }
}

// ── Text Normalization (Anti-circumvention) ──

// Fullwidth to halfwidth mapping for common punctuation and letters
function fullwidthToHalfwidth(ch) {
  const code = ch.charCodeAt(0)
  if (code >= 0xFF01 && code <= 0xFF5E) {
    return String.fromCharCode(code - 0xFEE0)
  }
  if (code === 0x3000) return ' '  // fullwidth space
  return ch
}

// Characters to strip when normalizing (spaces, punctuation, invisible chars)
const STRIP_CHARS = new Set([
  ' ', '\t', '\n', '\r', '\u00A0', '\u3000',
  '.', ',', '。', '，', '、', '；', '：', '？', '！',
  '(', ')', '（', '）', '[', ']', '【', '】',
  '-', '—', '·', '•', '＊', '*', '_', '~', '～',
  '\u200B', '\u200C', '\u200D', '\uFEFF', // zero-width chars
  '\u201C', '\u201D', '\u2018', '\u2019', // smart quotes
  '「', '」', '『', '』',
  '/', '\\', '|', '｜',
  '+', '=', '@', '#', '$', '%', '^', '&',
])

function isStripChar(ch) {
  return STRIP_CHARS.has(ch)
}

/**
 * Normalize text for anti-circumvention matching:
 * 1. Fullwidth → halfwidth
 * 2. Strip spaces, punctuation, symbols
 * 3. Lowercase for English
 */
function normalizeText(text) {
  if (!text || typeof text !== 'string') return ''
  const result = []
  for (const ch of text) {
    const hw = fullwidthToHalfwidth(ch)
    if (!isStripChar(hw)) {
      result.push(hw.toLowerCase())
    }
  }
  return result.join('')
}

// ── Singleton AC Instance ──
let acInstance = null
let rawWords = []

function loadWords() {
  try {
    const wordsPath = path.join(__dirname, 'sensitive-words.json')
    rawWords = JSON.parse(fs.readFileSync(wordsPath, 'utf8'))
    acInstance = new AhoCorasick(rawWords)
    console.log(`[ACFilter] 已加载 ${rawWords.length} 个敏感词，AC 自动机就绪`)
  } catch (e) {
    console.warn('[ACFilter] 敏感词库加载失败:', e.message)
    rawWords = []
    acInstance = new AhoCorasick([])
  }
}

// Initial load
loadWords()

/**
 * Check if text contains any sensitive word (anti-circumvention)
 * @returns {string|null} matched word or null
 */
function matchSensitive(text) {
  if (!text || typeof text !== 'string') return null
  if (!acInstance) return null

  // Try normalized match first (strips spaces/punctuation)
  const normalized = normalizeText(text)
  if (normalized.length > 0) {
    const hit = acInstance.findFirst(normalized)
    if (hit) return hit
  }

  // Also try exact match as fallback (catches English words that would be lost in normalization)
  const exactHit = acInstance.findFirst(text.toLowerCase())
  return exactHit
}

/**
 * Reload words and rebuild AC automaton (for admin panel CRUD)
 */
function reloadWords() {
  loadWords()
}

function getWords() {
  return [...rawWords]
}

function addWord(word) {
  if (!word || rawWords.includes(word)) return false
  rawWords.push(word)
  const wordsPath = path.join(__dirname, 'sensitive-words.json')
  fs.writeFileSync(wordsPath, JSON.stringify(rawWords, null, 2), 'utf8')
  loadWords()
  return true
}

function removeWord(word) {
  const idx = rawWords.indexOf(word)
  if (idx === -1) return false
  rawWords.splice(idx, 1)
  const wordsPath = path.join(__dirname, 'sensitive-words.json')
  fs.writeFileSync(wordsPath, JSON.stringify(rawWords, null, 2), 'utf8')
  loadWords()
  return true
}

module.exports = {
  AhoCorasick,
  normalizeText,
  matchSensitive,
  reloadWords,
  getWords,
  addWord,
  removeWord,
}
