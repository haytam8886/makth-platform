"use client";

import { useEffect, useRef, useState } from "react";
import { storyProgressAt } from "./story-motion";

export type StoryStage = 0 | 1 | 2 | 3;

/** Native scrolling remains in control; a short settling motion removes wheel judder. */
export function useScrollStory(reducedMotion = false) {
  const storyRef = useRef<HTMLDivElement>(null);
  const visualRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef(0);
  const [progress, setProgress] = useState(0);
  const stage = Math.round(progress) as StoryStage;

  useEffect(() => {
    const story = storyRef.current,
      visual = visualRef.current;
    if (!story || !visual) return;
    let frame = 0,
      previousTime = 0,
      target = currentRef.current,
      alive = true;
    const tick = (time: number) => {
      if (!alive) return;
      const dt = previousTime
        ? Math.min(0.05, (time - previousTime) / 1000)
        : 1 / 60;
      previousTime = time;
      let next = reducedMotion
        ? target
        : currentRef.current +
          (target - currentRef.current) * (1 - Math.exp(-18 * dt));
      if (Math.abs(target - next) < 0.0002) next = target;
      currentRef.current = next;
      setProgress(next);
      if (next !== target) frame = requestAnimationFrame(tick);
      else {
        frame = 0;
        previousTime = 0;
      }
    };
    const measure = () => {
      if (!alive) return;
      const bounds = story.getBoundingClientRect();
      const distance = Math.max(
        1,
        bounds.height - visual.getBoundingClientRect().height,
      );
      target = storyProgressAt((-bounds.top / distance) * 3);
      if (!frame) frame = requestAnimationFrame(tick);
    };
    const resize = new ResizeObserver(measure);
    resize.observe(story);
    resize.observe(visual);
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    window.addEventListener("pageshow", measure);
    void document.fonts.ready.then(measure);
    measure();
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      resize.disconnect();
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      window.removeEventListener("pageshow", measure);
    };
  }, [reducedMotion]);

  return { storyRef, visualRef, progress, stage };
}
