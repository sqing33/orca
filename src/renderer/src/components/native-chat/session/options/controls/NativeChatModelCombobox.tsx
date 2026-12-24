import { useMemo, useRef, useState } from 'react'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList
} from '@/components/ui/command'
import { useTranslate } from '@/i18n/use-translate'
import type {
  SessionOptionsCliUpdate,
  SessionOptionSelectChoice
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { nativeChatSessionChoiceLabel } from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { nativeChatModelDuplicateNameDetails } from '../../../../../../../shared/native-chat/input/session-options/native-chat-model-duplicate-names'
import {
  nativeChatModelSearchIndex,
  nativeChatModelSearchMatcher,
  nativeChatModelSearchText
} from '../../../../../../../shared/native-chat/input/session-options/native-chat-model-search'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'
import { NativeChatSessionOptionWriteGroup } from './NativeChatSessionOptionWriteGroup'
import { modelPickerSections } from '../../../../../../../shared/agent-session/options/model-catalog/legacy-agent-models'
import { AgentPickerModelRow } from '../../../../agent/AgentPickerModelRow'
import { AgentModelChannelTabs } from '../../../../agent/AgentModelChannelTabs'
import {
  agentModelChannels,
  filterModelChoicesByChannel
} from '../../../../agent/agent-model-channels'
import { useRememberedModelChannel } from '../../../../agent/agent-model-channel-store'
import { AgentPickerLegacyModelsToggle } from '../../../../agent/AgentPickerLegacyModelsToggle'
import { useLegacyModelsExpanded } from '../../../../agent/use-legacy-models-expanded'
import { useSetupModelHighlight } from '../../../../agent/use-setup-model-highlight'
import {
  NativeChatModelCliUpdatePrompt,
  resolveModelCliUpdatePrompt
} from './NativeChatModelCliUpdatePrompt'

type NativeChatModelComboboxProps = {
  choices: readonly SessionOptionSelectChoice[]
  currentValue: string | undefined
  /** Choices stay listed and searchable, but cannot be picked. */
  readOnly: boolean
  readOnlyReason: string | null
  /** A write is in flight; the rows take no pick until it settles, and the search stays usable. */
  busy: boolean
  /** Called for every pick, the current model too; the caller decides whether it writes. The list stays as it is. */
  onSelect: (value: string) => void
  /** The chat host's own CLI, too old for models on Orca's list. */
  cliUpdate?: SessionOptionsCliUpdate
  /** Override search placeholder, e.g. "Search Claude models…" inside the many-harness switcher. */
  placeholder?: string
  /** The model's agent, whose remembered model channel this picker resumes. */
  agent?: string
}

export function NativeChatModelCombobox({
  choices,
  currentValue,
  readOnly,
  readOnlyReason,
  busy,
  onSelect,
  cliUpdate,
  placeholder,
  agent
}: NativeChatModelComboboxProps): React.JSX.Element {
  const t = useTranslate()
  const searchLabel =
    placeholder ?? t('components.native-chat.composer.searchModels', 'Search models…')
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const channels = useMemo(() => agentModelChannels(choices), [choices])
  const { channel: rememberedChannel, remember: rememberChannel } = useRememberedModelChannel(agent)
  const activeChannel = channels.some((channel) => channel.id === rememberedChannel)
    ? rememberedChannel
    : undefined
  const visibleChoices = useMemo(
    () => filterModelChoicesByChannel(choices, activeChannel),
    [choices, activeChannel]
  )
  const [legacyExpanded, toggleLegacy] = useLegacyModelsExpanded(
    visibleChoices.some((choice) => choice.value === currentValue && choice.legacy)
  )
  const matcher = useMemo(() => nativeChatModelSearchMatcher(query), [query])
  // A query of only "/" or "-" filters nothing, so it browses rather than revealing search-only rows.
  const searching = matcher !== null
  // Built on a list's first search and reused after; cmdk asks for every row on every keystroke.
  const searchTexts = searching
    ? nativeChatModelSearchIndex(visibleChoices, (choice) =>
        nativeChatSessionChoiceLabel(choice, say)
      )
    : null
  // Why not cmdk's scorer: it matches scattered letters and reorders the host's list.
  const modelChoiceFilter = (value: string, search: string, keywords?: string[]): number => {
    const matches = search === query ? matcher : nativeChatModelSearchMatcher(search)
    if (!matches) {
      return 1
    }
    const text = searchTexts?.get(value) ?? nativeChatModelSearchText([value, ...(keywords ?? [])])
    return matches(text) ? 1 : 0
  }
  const sections = modelPickerSections({
    models: visibleChoices,
    current: currentValue,
    query: searching ? query : '',
    expanded: legacyExpanded
  })
  const listedModelIds = useMemo(() => new Set(choices.map((choice) => choice.value)), [choices])
  // A model the CLI already lists is pickable, whatever the list says it needs.
  const promptMatch = useMemo(
    () => resolveModelCliUpdatePrompt(cliUpdate, listedModelIds, query),
    [cliUpdate, listedModelIds, query]
  )
  // Channel tabs already tell same-named rows apart; the row's id would only repeat the channel.
  const duplicateDetails = visibleChoices.some((choice) => choice.channel)
    ? new Map<string, string>()
    : nativeChatModelDuplicateNameDetails(
        [...sections.rows, ...(sections.legacy?.rows ?? [])],
        (choice) => nativeChatSessionChoiceLabel(choice, say)
      )
  const renderChoice = (choice: SessionOptionSelectChoice) => {
    const label = nativeChatSessionChoiceLabel(choice, say)
    const current = choice.value === currentValue
    return (
      <AgentPickerModelRow
        key={choice.value}
        value={choice.value}
        label={label}
        detail={duplicateDetails.get(choice.value)}
        legacy={Boolean(searching && choice.legacy)}
        current={current}
        disabled={readOnly}
        onSelect={() => onSelect(choice.value)}
      />
    )
  }
  const start =
    currentValue !== undefined &&
    (sections.rows.some((choice) => choice.value === currentValue) ||
      sections.legacy?.rows.some((choice) => choice.value === currentValue))
      ? currentValue
      : undefined
  const highlight = useSetupModelHighlight(
    list,
    start,
    searching ? query : '',
    visibleChoices.length
  )
  return (
    <div className="contents" onKeyDown={highlight.endKey}>
      <Command
        ref={list}
        surface="inline"
        density="model"
        // The agent picker's flat surface, so this list matches every other agent's.
        data-agent-launch-setup=""
        label={searchLabel}
        filter={modelChoiceFilter}
        {...highlight.command}
        onKeyDown={highlight.onKeyDown}
      >
        <CommandInput
          ref={search}
          placeholder={searchLabel}
          value={query}
          onValueChange={setQuery}
        />
        <AgentModelChannelTabs
          channels={channels}
          value={activeChannel}
          onValueChange={rememberChannel}
        />
        {readOnly && readOnlyReason ? (
          <div className="px-3 py-1.5 text-xs text-muted-foreground">{readOnlyReason}</div>
        ) : null}
        <CommandList
          animateHeight
          className="max-h-[min(233px,60vh)] h-[min(var(--cmdk-list-height),233px,60vh)]"
          // cmdk rows override inherited aria-disabled, so announce pending writes on the list too.
          aria-busy={busy}
          // Keep focus in search; model changes can remove or disable the clicked option.
          onMouseDown={(event) => {
            event.preventDefault()
            search.current?.focus()
          }}
        >
          {!promptMatch ? (
            <CommandEmpty>
              {t('components.native-chat.composer.noModelsMatch', 'No models match your search.')}
            </CommandEmpty>
          ) : null}
          {cliUpdate && promptMatch ? (
            <NativeChatModelCliUpdatePrompt match={promptMatch} cliUpdate={cliUpdate} />
          ) : null}
          <NativeChatSessionOptionWriteGroup busy={busy}>
            <CommandGroup>
              {/* One keyed array, so a row moving between sections keeps its highlight. */}
              {[
                ...sections.rows.map(renderChoice),
                <AgentPickerLegacyModelsToggle
                  key="legacy-toggle"
                  total={sections.legacy?.count ?? 0}
                  expanded={legacyExpanded}
                  selection="palette"
                  onToggle={toggleLegacy}
                />,
                ...(sections.legacy?.rows ?? []).map(renderChoice)
              ]}
            </CommandGroup>
          </NativeChatSessionOptionWriteGroup>
        </CommandList>
      </Command>
    </div>
  )
}
