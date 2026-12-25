import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import type { AgentPickerModel } from '../../../../shared/agent-launch/picker/agent-launch-picker'

export function modelChannelView(
  models: readonly AgentPickerModel[],
  currentModel: string | undefined,
  pickedChannelId: string | undefined
): {
  channels: { id: string; label: string }[]
  activeChannelId: string | undefined
  visibleModels: readonly AgentPickerModel[]
  rowCurrentModel: string | undefined
} {
  const labels = new Map<string, string>()
  for (const model of models) {
    if (model.channelId && !labels.has(model.channelId)) {
      labels.set(model.channelId, model.channelLabel || model.channelId)
    }
  }
  const channels = [...labels].map(([id, label]) => ({ id, label }))
  const activeChannelId =
    channels.length > 1
      ? pickedChannelId && labels.has(pickedChannelId)
        ? pickedChannelId
        : (models.find((model) => model.id === currentModel && model.channelId)?.channelId ??
          models.find((model) => model.isDefault && model.channelId)?.channelId ??
          channels[0]!.id)
      : undefined
  if (!activeChannelId) {
    return { channels, activeChannelId, visibleModels: models, rowCurrentModel: currentModel }
  }
  const visibleModels = models.filter(
    (model) => !model.channelId || model.channelId === activeChannelId
  )
  const currentOutsideChannel =
    currentModel !== undefined &&
    models.some((model) => model.id === currentModel) &&
    !visibleModels.some((model) => model.id === currentModel)
  return {
    channels,
    activeChannelId,
    visibleModels,
    rowCurrentModel: currentOutsideChannel ? undefined : currentModel
  }
}

export function AgentPickerModelChannelTabs({
  channels,
  value,
  onChange
}: {
  channels: readonly { id: string; label: string }[]
  value: string
  onChange: (channelId: string) => void
}) {
  const t = useTranslate()
  return (
    <div
      className="shrink-0 border-b border-border px-2.5 py-1"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') {
          event.stopPropagation()
        }
      }}
    >
      <Tabs value={value} onValueChange={onChange}>
        <TabsList
          size="sm"
          aria-label={t('agentPicker.modelChannels', 'Model channels')}
          className="max-w-full justify-start overflow-x-auto scrollbar-none"
        >
          {channels.map((channel) => (
            <TabsTrigger
              key={channel.id}
              value={channel.id}
              onMouseDown={(event) => {
                event.preventDefault()
                onChange(channel.id)
              }}
            >
              {channel.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  )
}
