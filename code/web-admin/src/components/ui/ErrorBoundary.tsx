import { Component, type ComponentType, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  componentName: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Fault-isolation boundary for EIMPS Web Admin UI components (AGENTS.md §2.7).
 * Prevents a single panel/widget failure from crashing the entire Merchant dashboard.
 */
export class ComponentErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Unexpected render error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[EIMPS ErrorBoundary] ${this.props.componentName}:`, error.message, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <article className="card card-warm" role="alert" aria-live="assertive">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <div>
              <span className="badge badge-coral">✖ Component Fault Isolated</span>
              <h3 style={{ marginBlock: '0.4rem 0.2rem', fontSize: '0.95rem' }}>{this.props.componentName}</h3>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                {this.state.message}
              </p>
            </div>
            <button type="button" className="btn btn-sky" onClick={this.handleReset}>
              Retry Render
            </button>
          </div>
        </article>
      );
    }
    return this.props.children;
  }
}

/**
 * Higher-order wrapper ensuring every exported or consumed component runs inside ComponentErrorBoundary.
 */
export function withErrorBoundary<P extends object>(
  Wrapped: ComponentType<P>,
  componentName: string
): ComponentType<P> {
  function BoundedComponent(props: P) {
    return (
      <ComponentErrorBoundary componentName={componentName}>
        <Wrapped {...props} />
      </ComponentErrorBoundary>
    );
  }
  BoundedComponent.displayName = `WithErrorBoundary(${componentName})`;
  return BoundedComponent;
}
