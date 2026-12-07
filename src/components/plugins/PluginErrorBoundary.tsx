import { AlertTriangle, RefreshCw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { setPluginError } from "@/lib/plugins/host";

interface Props {
  pluginId: string;
  pluginName: string;
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string | null;
}

export class PluginErrorBoundary extends Component<Props, State> {
  override state: State = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: unknown): State {
    const message =
      error instanceof Error && error.message
        ? error.message
        : "حدث خطأ غير متوقع داخل الإضافة الخارجية.";
    return { hasError: true, errorMessage: message };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    const msg =
      error instanceof Error && error.message
        ? `${error.message} (${info.componentStack?.trim().split("\n")[0] ?? ""})`
        : "خطأ أثناء تشغيل الإضافة.";
    setPluginError(this.props.pluginId, msg);
  }

  private handleRetry = () => {
    setPluginError(this.props.pluginId, null);
    this.setState({ hasError: false, errorMessage: null });
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="my-2 flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger/40 bg-danger-soft/20 px-3 py-2 text-xs text-danger"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle aria-hidden className="size-4 shrink-0" />
            <div>
              <span className="font-bold">إضافة «{this.props.pluginName}» متوقفة بأمان: </span>
              <span>{this.state.errorMessage}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={this.handleRetry}
            className="inline-flex items-center gap-1 rounded border border-danger/40 bg-surface px-2 py-1 font-bold text-ink hover:bg-surface-2"
          >
            <RefreshCw aria-hidden className="size-3.5" />
            <span>إعادة محاولة الإضافة</span>
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
