import type { Entry } from "../schema";

/** Kinds: experience, volunteer. */
export const experiences: Entry[] = [
  {
    id: "thornhill-cs-club",
    kind: "experience",
    title: "Computer Programming Club Executive",
    org: "Thornhill Secondary School",
    role: "Executive",
    period: { start: "2021", end: "2024" },
    tech: [],
    summary:
      "An executive of Thornhill Secondary School's programming club. With the other executives, I taught algorithms and data structures after school, wrote contest problems and hosted monthly programming contests.",
    bullets: [],
    links: {},
    icon: "/icons/entries/thornhill-cs-club.svg",
    featured: true,
    order: 130,
    bootLabel: "Thornhill Secondary",
  },
  {
    id: "kortright-volunteer",
    kind: "volunteer",
    title: "Kortright Centre for Conservation",
    role: "Volunteer",
    period: { start: "2022", end: "2023" },
    tech: [],
    summary:
      "A volunteer at the Kortright Centre for Conservation, where I explained events to visitors, helped staff run activities, and looked after the campfires, hot chocolate and maple syrup.",
    bullets: [],
    links: {},
    icon: "/icons/entries/kortright-volunteer.svg",
    featured: false,
    order: 140,
    bootLabel: "Kortright Centre",
  },
  {
    id: "thornhill-concerts",
    kind: "volunteer",
    title: "Thornhill Secondary School Concerts",
    role: "Volunteer",
    period: { start: "2022", end: "2024" },
    tech: [],
    summary:
      "A volunteer at Thornhill Secondary School's concerts, where I set up the stage between performances, split the equipment moves with the other volunteers, and kept supervisors updated on changes to performance times.",
    bullets: [],
    links: {},
    icon: "/icons/entries/thornhill-concerts.svg",
    featured: false,
    order: 150,
    bootLabel: "TSS Concerts",
  },
  {
    id: "music-council",
    kind: "volunteer",
    title: "Thornhill Secondary Music Council Member",
    period: { start: "2022", end: "2024" },
    tech: [],
    summary:
      "A member of Thornhill Secondary School's music council, where I helped plan and run music events such as concerts, from brainstorming event names and parties to setting up and taking down decorations.",
    bullets: [],
    links: {},
    icon: "/icons/entries/music-council.svg",
    featured: false,
    order: 160,
    bootLabel: "Music Council",
  },
];
