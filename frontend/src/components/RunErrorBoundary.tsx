import { Component, type ErrorInfo, type ReactNode } from "react";

interface RunErrorBoundaryProps {
  children: ReactNode;
}

interface RunErrorBoundaryState {
  error: Error | null;
}

export default class RunErrorBoundary extends Component<
  RunErrorBoundaryProps,
  RunErrorBoundaryState
> {
  state: RunErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): RunErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("运行页面渲染异常", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="run-map-empty live" role="alert">
          <span>运行页面暂时无法显示，请刷新后重试。</span>
          <button
            type="button"
            className="secondary-button"
            onClick={() => window.location.reload()}
          >
            刷新页面
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
