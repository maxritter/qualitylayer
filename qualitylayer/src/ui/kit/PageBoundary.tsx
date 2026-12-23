// One page that cannot be drawn never takes the App with it: the page says so and offers a retry,
// and the sidebar, the other tasks and the agent's conversation stay.

import { Component, type ReactNode } from "react"
import { LoadingState, type LoadingStateProps } from "./LoadingState.tsx"

type Props = {
  kind: LoadingStateProps["kind"]
  title: string
  /** What the page shows: another page starts clean. */
  page: string
  children: ReactNode
}
type State = { error: Error | null; page: string }

export class PageBoundary extends Component<Props, State> {
  override state: State = { error: null, page: this.props.page }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.page === state.page ? null : { error: null, page: props.page }
  }

  override render() {
    const { error } = this.state
    if (error === null) return this.props.children
    return (
      <LoadingState
        kind={this.props.kind}
        what="Opening the page"
        error={error}
        failedTitle={this.props.title}
        onRetry={() => this.setState({ error: null })}
      />
    )
  }
}
