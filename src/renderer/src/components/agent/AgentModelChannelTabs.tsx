import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { ALL_MODEL_CHANNELS } from './agent-model-channels'
import type { AgentSessionModelChannel } from '../../../../shared/agent-session/options/model-catalog/agent-session-model-option'

/** The channel row under a model picker's search: one segment per provider channel. */
export function AgentModelChannelTabs({
  channels,
  value,
  onValueChange,
  className
}: {
  channels: readonly AgentSessionModelChannel[]
  /** Undefined is the all-channels tab. */
  value: string | undefined
  onValueChange: (channelId: string | undefined) => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (channels.length < 2) {
    return null
  }
  return (
    <Tabs
      value={value ?? ALL_MODEL_CHANNELS}
      onValueChange={(next) => onValueChange(next === ALL_MODEL_CHANNELS ? undefined : next)}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <TabsList
        size="segmented"
        className={cn(
          'mx-2 mb-1 w-auto max-w-[calc(100%-1rem)] justify-start overflow-x-auto',
          className
        )}
      >
        <TabsTrigger value={ALL_MODEL_CHANNELS}>
          {t('components.agent.modelChannels.all', 'All channels')}
        </TabsTrigger>
        {channels.map((channel) => (
          <TabsTrigger key={channel.id} value={channel.id}>
            {channel.label ?? channel.id}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}
