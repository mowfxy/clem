import { Component, type ErrorInfo, type ReactNode } from "react";

// A page that throws while drawing (a reply from the VPS worker mid-update, a row in an older shape) costs that page
// only: the sidebar, the chats and everything else stay, and the person can try it again or go elsewhere. Without
// this, React unmounts the whole window and Clem shows nothing at all.
type Props = { children: ReactNode; /** Changing it (another page) clears the error. */ resetKey?: string; /** Where to go instead. */ onLeave?: () => void };
type State = { error: Error | null; key?: string };

export class PageBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };
  static getDerivedStateFromError(error: unknown): Partial<State> { return { error: error instanceof Error ? error : Error(String(error)) }; }
  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }
  componentDidCatch(error: unknown, info: ErrorInfo) { console.error("[page] crashed:", error, info.componentStack); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty-state" role="alert">
        <h2>This page couldn’t be shown.</h2>
        <p>Something in it didn’t load right. Your chats and files are fine.</p>
        <div className="modal-actions" style={{ justifyContent: "center" }}>
          <button className="primary" onClick={() => this.setState({ error: null })}>Try again</button>
          {this.props.onLeave && <button className="secondary" onClick={this.props.onLeave}>Back to your workspace</button>}
        </div>
      </div>
    );
  }
}
