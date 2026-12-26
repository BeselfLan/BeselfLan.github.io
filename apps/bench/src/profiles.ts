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
 * The proven minimum: round trips that cannot overlap, plus bytes that must
 * cross the line. Connection set-up is left out, as the emulation leaves it out.
 */
export const minimumMs = (
  profile: ProfileName,
  roundTrips: number,
  bytes: number,
): number =>
  roundTrips * PROFILES[profile].rttMs +
  (bytes / bytesPerSecond(profile)) * 1000;
