import { translate } from '@/i18n/i18n'
import { searchKeywords } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import type { SettingsSearchEntry } from '../search/settings-search'

export const AGENT_GLOBAL_INSTRUCTIONS_SECTION_ID = 'chat-global-instructions'

export const getChatGlobalInstructionsSearchEntry = createLocalizedCatalog(
  (): SettingsSearchEntry => ({
    targetSectionId: AGENT_GLOBAL_INSTRUCTIONS_SECTION_ID,
    title: translate(
      'components.settings.nativeChat.globalInstructionsTitle',
      'Global instructions for agents'
    ),
    description: translate(
      'components.settings.nativeChat.globalInstructionsCopy',
      'Added after each agent’s own instructions in new chats. Project files are untouched.'
    ),
    keywords: searchKeywords([
      ['components.settings.nativeChat.globalInstructionsSearchPrompt', 'prompt'],
      ['components.settings.nativeChat.globalInstructionsSearchRules', 'rules'],
      ['components.settings.nativeChat.globalInstructionsSearchAgentsMd', 'AGENTS.md']
    ])
  })
)
