import type { SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import { searchKeywords } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'

export const ACCOUNTS_MCODE_CHANNELS_SECTION_ID = 'accounts-mcode-channels'

export const getAccountsMcodeChannelsSearchEntries = createLocalizedCatalog(
  (): SettingsSearchEntry[] => [
    {
      targetSectionId: ACCOUNTS_MCODE_CHANNELS_SECTION_ID,
      title: translate('accounts.mcodeChannels.search.title', 'MiniMax Code channels'),
      description: translate(
        'accounts.mcodeChannels.search.description',
        'Add custom providers and models for MiniMax Code.'
      ),
      keywords: searchKeywords([
        ['accounts.mcodeChannels.search.kw.minimax', 'minimax'],
        ['accounts.mcodeChannels.search.kw.mcode', 'mcode'],
        ['accounts.mcodeChannels.search.kw.channel', 'channel'],
        ['accounts.mcodeChannels.search.kw.provider', 'provider'],
        ['accounts.mcodeChannels.search.kw.baseUrl', 'base url'],
        ['accounts.mcodeChannels.search.kw.apiKey', 'api key'],
        ['accounts.mcodeChannels.search.kw.model', 'model']
      ])
    }
  ]
)
