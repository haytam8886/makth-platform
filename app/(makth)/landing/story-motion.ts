export function smooth(from: number, to: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/** Hold each completed step briefly so its full explanation can be read. */
export function storyProgressAt(position: number) {
  const bounded = Math.min(3, Math.max(0, position));
  const station = Math.min(2, Math.floor(bounded));
  const phase = bounded - station;
  return station + Math.min(1, Math.max(0, (phase - 0.14) / 0.72));
}

/** The outgoing solid becomes a point cloud before the incoming solid appears. */
export function transitionAt(progress: number) {
  const from = Math.min(2, Math.floor(progress));
  const phase = Math.min(1, Math.max(0, progress - from));
  return {
    from,
    to: from + 1,
    phase,
    morph: smooth(0.16, 0.84, phase),
    outgoing: 1 - smooth(0.12, 0.34, phase),
    incoming: smooth(0.68, 0.92, phase),
    particles: smooth(0.1, 0.3, phase) * (1 - smooth(0.72, 0.94, phase)),
  };
}

export function wordAt(
  progress: number,
  station: number,
  index: number,
  count: number,
  body: boolean,
) {
  const delay = (index / Math.max(1, count - 1)) * (body ? 0.11 : 0.07);
  const entered = smooth(
    station - 0.52 + delay,
    station - 0.2 + delay,
    progress,
  );
  const exited = smooth(
    station + 0.26 + delay,
    station + 0.5 + delay,
    progress,
  );
  const opacity = entered * (1 - exited);
  return {
    opacity,
    y: (1 - entered) * 18 - exited * 18,
    blur: (1 - opacity) * 3,
  };
}
