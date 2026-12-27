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

/**
 * The proven minimum. `bytes[i]` must cross the line and cannot be asked for
 * before `i + 1` round trips, so each entry is a bound of its own and the
 * largest holds. They are not added up: the browser asks for a script as soon
 * as it has read its name, while the rest of the HTML is still coming.
 * Connection set-up is left out, as the emulation leaves it out.
 */
export const minimumMs = (profile: ProfileName, bytes: number[]): number =>
  Math.max(
    0,
    ...bytes.map((size, i) =>
      size > 0
        ? (i + 1) * PROFILES[profile].rttMs +
          (size / bytesPerSecond(profile)) * 1000
        : 0,
    ),
  );
