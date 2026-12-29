import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type ReactNode
} from 'react'
import { handleShimmerAnimationStart } from '@/components/ui/shared-animation-clock'
import { useTranslate } from '@/i18n/use-translate'
import { observeOffscreenAnimation } from '@/lib/window-activity/offscreen-animation-pause'
import type { NativeChatToolCallBlock } from '#shared/native-chat/native-chat-types'
import { formatNativeChatDuration } from '#shared/native-chat/transcript/turns/native-chat-duration'
import { useNativeChatElapsedSeconds } from './use-native-chat-elapsed-seconds'

/** A bright copy of a live label's words, seen only in a band sweeping over the muted ones. The label
 *  is its `relative` box, whose wrapping and cut it shares. */
export function NativeChatLiveSweep({ words }: { words: string }): React.JSX.Element {
  return (
    <span
      aria-hidden
      data-native-chat-find-skip
      ref={observeOffscreenAnimation}
      onAnimationStart={handleShimmerAnimationStart}
      className="pointer-events-none absolute inset-0 select-none overflow-hidden text-ellipsis text-transparent shimmer shimmer-color-foreground [--shimmer-fade-fill:var(--shimmer-color)] shimmer-angle-0 shimmer-spread-9 shimmer-duration-2200 shimmer-steps-30 motion-reduce:hidden forced-colors:hidden"
    >
      {words}
    </span>
  )
}

/** The step each thought was newest under, by thought: equal starts are one pause the live line
 *  counted without starting over. Written as the clock moves and read once the pause is over, so it
 *  redraws nothing. */
export type NativeChatShownPauses = Map<string, { startedAt: number | null }>

/** Whether the live line counted both without starting over: a retry or a limit between them does. */
export function nativeChatSharesPause(
  shown: NativeChatShownPauses,
  above: string,
  below: string
): boolean {
  const pause = shown.get(above)
  return pause !== undefined && pause.startedAt === shown.get(below)?.startedAt
}

/** The live turn's newest step: the call running now, or none while it is quiet. */
export type NativeChatLiveStep = {
  call: NativeChatToolCallBlock | undefined
  /** This client's time for the step's start. */
  startedAt: number | null
  shownPauses: NativeChatShownPauses
  /** The chat is shown and caught up. */
  inView?: boolean
}

export const NativeChatLiveStepContext = createContext<NativeChatLiveStep>({
  call: undefined,
  startedAt: null,
  shownPauses: new Map()
})

export const NativeChatShownPausesContext = createContext<NativeChatShownPauses>(new Map())

export const NativeChatTextsAppearingContext = createContext(0)
const CountTextContext = createContext<React.Dispatch<React.SetStateAction<number>> | null>(null)

/** Holds the live line back while a text of the transcript is still appearing on screen. */
export function useNativeChatTextAppearing(appearing: boolean): void {
  const count = useContext(CountTextContext)
  useLayoutEffect(() => {
    if (!appearing) {
      return
    }
    count?.((texts) => texts + 1)
    return () => count?.((texts) => texts - 1)
  }, [appearing, count])
}

export function NativeChatLiveStepScope(props: { step: NativeChatLiveStep; children: ReactNode }) {
  const [textsAppearing, setTextsAppearing] = useState(0)
  return (
    <NativeChatLiveStepContext value={props.step}>
      <CountTextContext value={setTextsAppearing}>
        <NativeChatTextsAppearingContext value={textsAppearing}>
          <NativeChatShownPausesContext value={props.step.shownPauses}>
            {props.children}
          </NativeChatShownPausesContext>
        </NativeChatTextsAppearingContext>
      </CountTextContext>
    </NativeChatLiveStepContext>
  )
}

function StepSeconds({ seconds }: { seconds: number }): React.JSX.Element {
  const t = useTranslate()
  return (
    <span aria-hidden className="-ms-0.5 shrink-0 text-sm tabular-nums text-chat-foreground-faint">
      {formatNativeChatDuration(seconds, t)}
    </span>
  )
}

/** How long the running call has run. */
export function NativeChatLiveClock(): React.JSX.Element {
  const { startedAt } = useContext(NativeChatLiveStepContext)
  return <StepSeconds seconds={useNativeChatElapsedSeconds(startedAt, true)} />
}

/** Keeps the step each thought was counted from for pause grouping; the line no longer shows the count. */
export function NativeChatThinkingRecorder({
  startedAt,
  endedAt,
  thoughtId
}: {
  startedAt: number | null
  endedAt?: number
  thoughtId?: string
}): null {
  const counted = useNativeChatElapsedSeconds(startedAt, endedAt === undefined)
  const { shownPauses } = useContext(NativeChatLiveStepContext)
  useEffect(() => {
    if (thoughtId === undefined) {
      return
    }
    const before = shownPauses.get(thoughtId)
    // A clock that started over counts for a thought only once it is seen to go on: it may just be ending.
    if (!before || before.startedAt === startedAt || counted > 0) {
      shownPauses.set(thoughtId, { ...before, startedAt })
    }
  }, [thoughtId, counted, shownPauses, startedAt])
  return null
}
