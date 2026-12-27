// The visitors a measurement imitates. A new one is one row here.

export const PROFILES = {
  desktop: {
    viewport: { width: 1440, height: 900 },
    mobile: false,
    cpuSlowdown: 1,
    rttMs: 40,
    kbps: 10240,
  },
  phone: {
    viewport: { width: 390, height: 844 },
    mobile: true,
    cpuSlowdown: 4,
    rttMs: 150,
    kbps: 1638,
  },
};

export type ProfileName = keyof typeof PROFILES;

/** Download speed; a kbit is 1024 bits. */
export const bytesPerSecond = (profile: ProfileName): number =>
  PROFILES[profile].kbps * 128;

/** A file that crossed the line, in the visit's time. */
export interface Crossing {
  askedMs: number;
  arrivedMs: number;
  bytes: number;
}

/**
 * The soonest these requests, made in this order, could have reached `endMs`
 * if only the line took time. Every file asked for at `s` or later that has
 * arrived by `t` crossed the line after `s` and one round trip, so `t` is no
 * sooner than `soonest(s)`, a round trip and their bytes. Connection set-up is
 * left out, as the emulation leaves it out.
 */
export function minimumMs(
  profile: ProfileName,
  files: Crossing[],
  endMs: number,
): number {
  const { rttMs } = PROFILES[profile];
  // Nothing happens in the page before the HTML starts to arrive.
  const known = new Map([[0, 0]]);
  const soonest = (moment: number): number => {
    let ms = known.get(moment);
    if (ms !== undefined) return ms;
    const there = files.filter(
      (f) => f.arrivedMs <= moment && f.askedMs < moment,
    );
    ms = Math.max(
      rttMs,
      ...there.map(({ askedMs }) => {
        const bytes = there.reduce(
          (sum, f) => (f.askedMs >= askedMs ? sum + f.bytes : sum),
          0,
        );
        const line = (bytes / bytesPerSecond(profile)) * 1000;
        return soonest(askedMs) + rttMs + line;
      }),
    );
    known.set(moment, ms);
    return ms;
  };
  return soonest(endMs);
}
