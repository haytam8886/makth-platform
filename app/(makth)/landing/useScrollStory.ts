"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

type StoryStage = 0 | 1 | 2 | 3;

function readingLine(viewport: number, visualHeight: number, mobile: boolean) {
  if (!mobile) return viewport * 0.5;
  // Leave the explanation in the reading area below the pinned scene.
  return Math.min(
    viewport - 64,
    visualHeight + Math.max(48, (viewport - visualHeight) * 0.42),
  );
}

export function useScrollStory(
  setStage: Dispatch<SetStateAction<StoryStage>>,
  reducedMotion: boolean,
) {
  const storyRef = useRef<HTMLDivElement>(null);
  const visualRef = useRef<HTMLDivElement>(null);
  const [enhanced, setEnhanced] = useState(false);

  useEffect(() => {
    const story = storyRef.current;
    const visual = visualRef.current;
    if (!story || !visual) return;
    setEnhanced(true);
    let frame = 0;
    let alive = true;

    const measure = () => {
      frame = 0;
      if (!alive) return;
      const mobile =
        window.matchMedia("(max-width: 700px)").matches &&
        getComputedStyle(visual).position === "sticky";
      const line = readingLine(
        window.innerHeight,
        visual.getBoundingClientRect().height,
        mobile,
      );
      const bounds = story.getBoundingClientRect();
      // The manual experience further down the page keeps control outside this story.
      if (bounds.top > line || bounds.bottom < line) return;
      const copies = story.querySelectorAll<HTMLElement>(".mkl-scroll-copy");
      let active: StoryStage = 0;
      copies.forEach((copy, index) => {
        if (copy.getBoundingClientRect().top <= line && index < 4)
          active = index as StoryStage;
      });
      setStage((previous) => (previous === active ? previous : active));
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
  }, [setStage]);

  const jumpToStage = useCallback(
    (stage: StoryStage) => {
      const copy = storyRef.current?.querySelector<HTMLElement>(
        `#mkl-story-step-${stage} .mkl-scroll-copy`,
      );
      const visual = visualRef.current;
      if (!copy || !visual) {
        setStage(stage);
        return;
      }
      const mobile =
        window.matchMedia("(max-width: 700px)").matches &&
        getComputedStyle(visual).position === "sticky";
      const line = readingLine(
        window.innerHeight,
        visual.getBoundingClientRect().height,
        mobile,
      );
      window.scrollTo({
        top: Math.max(
          0,
          window.scrollY + copy.getBoundingClientRect().top - line + 12,
        ),
        behavior: reducedMotion ? "auto" : "smooth",
      });
    },
    [reducedMotion, setStage],
  );

  return { storyRef, visualRef, jumpToStage, enhanced };
}
