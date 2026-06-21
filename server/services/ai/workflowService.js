const { buildPrompt } = require('./promptBuilder')
const { invoke } = require('./providerFactory')

async function generateCaseExplanation(screenshot, input) {
  const built = buildPrompt({ ...input, operation: 'caseExplanation' })
  const output = await invoke('text', 'generateCaseExplanation', { screenshot, ...built })
  return { ...output, template: built.template }
}

async function generateSocialPost(screenshot, input) {
  const built = buildPrompt({ ...input, operation: 'socialPost' })
  const output = await invoke('text', 'generateSocialPost', { screenshot, ...built })
  return { ...output, template: built.template }
}

async function generateDentalEducationImage(screenshot, input) {
  const built = buildPrompt({ ...input, operation: 'dentalImage' })
  const output = await invoke('image', 'generateDentalEducationImage', { screenshot, ...built })
  return { ...output, template: built.template }
}

module.exports = { generateCaseExplanation, generateSocialPost, generateDentalEducationImage }
