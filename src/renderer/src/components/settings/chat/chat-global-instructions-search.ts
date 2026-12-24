import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'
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
    keywords: [
      ...translateSearchKeyword(
        'components.settings.nativeChat.globalInstructionsSearchPrompt',
        'prompt'
      ),
      ...translateSearchKeyword(
        'components.settings.nativeChat.globalInstructionsSearchRules',
        'rules'
      ),
      ...translateSearchKeyword(
        'components.settings.nativeChat.globalInstructionsSearchAgentsMd',
        'AGENTS.md'
      )
    ]
  })
)
