import type { Hobby } from "../schema";

export const hobbies: Hobby[] = [
  {
    id: "piano",
    name: "Piano",
    period: { start: "2014", end: "present" },
    bullets: [
      "Helped develop dedication, patience, and time-management skills",
      "Participated in piano recital performances developing confidence",
    ],
    icon: "/icons/entries/piano.svg",
  },
  {
    id: "swimming",
    name: "Swimming",
    period: { start: "2012", end: "present" },
    bullets: [
      "Completed Lifesaving Society Swimmer 1-6, Bronze Star, Bronze Medallion, and Bronze Cross",
      "Understand basic first aid and lifeguarding techniques with Emergency First Aid with CPR-B certification",
    ],
    icon: "/icons/entries/swimming.svg",
  },
  {
    id: "bouldering",
    name: "Bouldering",
    period: { start: "2026-08", end: "present" },
    bullets: [
      "Started in August 2026 and climb at Basecamp Climbing Queen West",
      "Currently climbing green and blue tag problems",
    ],
    icon: "/icons/entries/bouldering.svg",
  },
  {
    // Adds no new claim: the name and period are those of the entry with the
    // same id, and every name and number in these bullets appears in that
    // entry's summary or bullets (content.test.ts).
    id: "competitive-programming",
    name: "Competitive Programming",
    period: { start: "2021", end: "present" },
    bullets: [
      "Competed in the CCC Senior Division in 2023 and 2024, earning distinction both years, and in the ICPC North American Qualifier.",
      "Active on DMOJ, Codeforces and AtCoder, with 300+ problems solved.",
    ],
    icon: "/icons/entries/competitive-programming.svg",
  },
];
