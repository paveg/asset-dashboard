import { CircleAlert, RotateCw } from "lucide-react";
import { Component, type ReactNode } from "react";
import { Notice } from "./ui.tsx";

type State = { failed: boolean };

// Whatever a screen throws while rendering lands here instead of blanking
// the page. Reloading starts the app over.
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-10 md:px-6"
      >
        <Notice icon={CircleAlert}>この画面を表示できませんでした</Notice>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[13px] text-accent hover:bg-surface"
        >
          <RotateCw size={14} strokeWidth={1.75} aria-hidden />
          再読み込み
        </button>
      </div>
    );
  }
}
