"use client";

import { useSound } from "@/lib/sound";

/** Mute button with a volume slider beside it. Both persist (lib/sound.tsx). */
export function SoundToggle() {
  const s = useSound();
  const off = s.muted || s.volume === 0;
  return (
    <div className="group flex items-center gap-2">
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={s.volume}
        onChange={(e) => {
          s.setVolume(Number(e.target.value));
          if (s.muted) s.setMuted(false);
        }}
        aria-label="Volume"
        className="h-1 w-0 cursor-pointer accent-blood opacity-0 transition-all duration-200 group-focus-within:w-20 group-focus-within:opacity-100 group-hover:w-20 group-hover:opacity-100"
      />
      <button
        data-silent
        onClick={() => {
          s.unlock();
          s.setMuted(!off ? true : false);
          if (off && s.volume === 0) s.setVolume(0.5);
        }}
        aria-pressed={off}
        aria-label={off ? "Turn sound on" : "Mute sound"}
        title={off ? "Sound off" : "Sound on"}
        className="flex h-9 w-9 items-center justify-center rounded-md text-fog transition-colors hover:bg-ash hover:text-bone"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M11 5 6 9H2v6h4l5 4V5z" />
          {off ? (
            <path d="m23 9-6 6M17 9l6 6" />
          ) : (
            <>
              <path d="M15.5 8.5a5 5 0 0 1 0 7" />
              <path d="M19 5a10 10 0 0 1 0 14" />
            </>
          )}
        </svg>
      </button>
    </div>
  );
}
