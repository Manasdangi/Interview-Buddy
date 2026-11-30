import type { CSSProperties } from 'react'
import { AlertTriangle } from 'lucide-react'
import { flowLanes, parseFlow, type FlowLane } from './flow'

const column = (lane: FlowLane) => flowLanes.indexOf(lane)

/** The line from one step down to the next, bending towards the next step's column. */
function Connector({ from, to }: { from: FlowLane; to: FlowLane }) {
  const a = column(from)
  const b = column(to)
  const style = { '--from': a, '--to': b, '--left': Math.min(a, b), '--span': Math.abs(a - b) } as CSSProperties
  return (
    <span className="sd-flow-link" style={style} aria-hidden="true">
      <i className="sd-flow-down" />
      <i className="sd-flow-across" />
      <i className="sd-flow-into" />
    </span>
  )
}

/** A swimlane picture of a whole journey: who acts, in what order, and where it can go wrong. */
export function FlowDiagram({ source }: { source: string }) {
  const flow = parseFlow(source)
  return (
    <figure className="sd-flow">
      <figcaption>
        Read from top to bottom and follow the numbers. The column and colour show who does each step.
      </figcaption>
      <div className="sd-flow-lanes" aria-hidden="true">
        {flowLanes.map((lane) => (
          <span key={lane} data-lane={lane}>
            {flow.lanes[lane]}
          </span>
        ))}
      </div>
      {flow.parts.map((part, index) => (
        <section key={part.title} aria-label={part.title}>
          <p className="sd-flow-part">
            <b>Part {index + 1}</b> {part.title}
          </p>
          <ol>
            {part.steps.map((step, position) => (
              <li key={step.number} className="sd-flow-step" data-lane={step.lane} style={{ '--col': column(step.lane) + 1 } as CSSProperties}>
                <div className="sd-flow-card">
                  <span className="sd-flow-number">{step.number}</span>
                  <span className="sd-flow-who">{flow.lanes[step.lane]}</span>
                  <strong>{step.title}</strong>
                  {step.detail ? <span className="sd-flow-detail">{step.detail}</span> : null}
                  {step.problem ? (
                    <span className="sd-flow-problem">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{step.problem}</span>
                    </span>
                  ) : null}
                </div>
                {position < part.steps.length - 1 ? <Connector from={step.lane} to={part.steps[position + 1].lane} /> : null}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </figure>
  )
}
