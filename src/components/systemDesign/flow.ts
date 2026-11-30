/**
 * The "whole flow at a glance" diagram of an article, written as a ```flow block:
 *
 *   lanes: User | Screen | App logic | Server     (optional, renames the four columns)
 *   == Send a message                             (starts a part of the flow)
 *   user | Presses Send                           (lane | what happens)
 *   app | Saves it | Kept in an outbox | ! Offline: sent later
 *
 * The third field explains the step. A field starting with "!" says what happens when it goes wrong.
 */
export const flowLanes = ['user', 'screen', 'app', 'server'] as const

export type FlowLane = (typeof flowLanes)[number]

export interface FlowStep {
  number: number
  lane: FlowLane
  title: string
  detail?: string
  problem?: string
}

export interface Flow {
  lanes: Record<FlowLane, string>
  parts: { title: string; steps: FlowStep[] }[]
}

const isLane = (value: string): value is FlowLane => (flowLanes as readonly string[]).includes(value)

export function parseFlow(source: string): Flow {
  const flow: Flow = { lanes: { user: 'User', screen: 'Screen', app: 'App logic', server: 'Server' }, parts: [] }
  let number = 0
  for (const line of source.split('\n').map((text) => text.trim()).filter(Boolean)) {
    if (line.startsWith('lanes:')) {
      const names = line.slice('lanes:'.length).split('|').map((name) => name.trim())
      if (names.length !== flowLanes.length || names.some((name) => !name)) throw new Error(`A flow needs four lane names: ${line}`)
      flowLanes.forEach((lane, index) => (flow.lanes[lane] = names[index]))
    } else if (line.startsWith('==')) {
      flow.parts.push({ title: line.slice(2).trim(), steps: [] })
    } else {
      const [lane, title, ...rest] = line.split('|').map((field) => field.trim())
      const part = flow.parts.at(-1)
      if (!part || !isLane(lane) || !title) throw new Error(`Not a flow step: ${line}`)
      const problem = rest.find((field) => field.startsWith('!'))?.slice(1).trim()
      const detail = rest.find((field) => field && !field.startsWith('!'))
      part.steps.push({ number: (number += 1), lane, title, detail, problem })
    }
  }
  return flow
}
