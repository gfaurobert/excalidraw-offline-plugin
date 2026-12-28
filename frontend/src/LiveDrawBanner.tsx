import type { PlaybackProgress } from "./lib/stroke-player";

export interface LiveDrawBannerProps {
  progress: PlaybackProgress;
  onStop: () => void;
}

export function LiveDrawBanner({ progress, onStop }: LiveDrawBannerProps) {
  if (!progress.active) return null;
  const shownStroke = Math.min(progress.completedStrokes + 1, progress.totalStrokes);
  return (
    <div className="exoff-live-draw-pill" role="status" aria-live="polite">
      <span className="exoff-live-draw-dot" aria-hidden="true" />
      <span className="exoff-live-draw-label">
        Drawing stroke {shownStroke} / {progress.totalStrokes}
      </span>
      <button
        type="button"
        className="exoff-live-draw-stop"
        onClick={onStop}
        title="Stop live drawing (Esc)"
      >
        Stop <kbd className="exoff-kbd">Esc</kbd>
      </button>
    </div>
  );
}
