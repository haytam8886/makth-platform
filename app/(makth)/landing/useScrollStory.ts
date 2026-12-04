"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type StoryStage = 0 | 1 | 2 | 3;

/** A native scroll position is the playhead. No timer or wheel interception. */
export function useScrollStory(reducedMotion: boolean) {
  const storyRef = useRef<HTMLDivElement>(null);
  const visualRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0);
  const stage = Math.round(progress) as StoryStage;

  useEffect(() => {
    const story = storyRef.current;
    const visual = visualRef.current;
    if (!story || !visual) return;
    let frame = 0;
    let alive = true;

    const measure = () => {
      frame = 0;
      if (!alive) return;
      const bounds = story.getBoundingClientRect();
      const distance = Math.max(
        1,
        bounds.height - visual.getBoundingClientRect().height,
      );
      const next = Math.min(3, Math.max(0, (-bounds.top / distance) * 3));
      setProgress((previous) => (previous === next ? previous : next));
    };
    const schedule = () => {
      if (alive && !frame) frame = window.requestAnimationFrame(measure);
    };

    const resize = new ResizeObserver(schedule);
    resize.observe(story);
    resize.observe(visual);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("pageshow", schedule);
    void document.fonts.ready.then(schedule);
    schedule();
    return () => {
      alive = false;
      window.cancelAnimationFrame(frame);
      resize.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("pageshow", schedule);
    };
  }, []);

  const jumpToStage = useCallback(
    (target: StoryStage) => {
      const story = storyRef.current;
      const visual = visualRef.current;
      if (!story || !visual) return;
      const bounds = story.getBoundingClientRect();
      const distance = Math.max(
        1,
        bounds.height - visual.getBoundingClientRect().height,
      );
      window.scrollTo({
        top: scrollY + bounds.top + (distance * target) / 3,
        behavior: reducedMotion ? "auto" : "smooth",
      });
    },
    [reducedMotion],
  );

  return { storyRef, visualRef, progress, stage, jumpToStage };
}
