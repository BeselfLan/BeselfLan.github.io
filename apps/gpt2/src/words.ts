// What a visitor may not ask GPT-2 about and what GPT-2 may not say (D9 of
// #241). Data only, for the matchers in filter.ts: nobody needs to read these
// lists to understand the code. They are not all the refused words: most come
// from the two libraries that filter.ts takes its offensive words from.

const each = (words: string) => words.split(", ");

/** Innocent words that obscenity's English set stops by mistake. */
export const ALLOWED = each(
  "traffick, cockpit, fukushima, assort, cummings, dickinson, analges, rapped, rapeseed, shiite, shiitake, cumin, retardant",
);

/**
 * Everyday words that are in leo-profanity's list, so taken out of it. And
 * "cumming", which would stop the name Cummings: obscenity stops it anyway.
 */
export const EVERYDAY = each(
  "cumming, bondage, butt, domination, escort, fecal, genitals, grope, hardcore, intercourse, nipple, playboy, poof, rectum, santorum, skeet, snatch, snowballing, suck, sucks, swinger, topless, tosser, twinkie, undressing, xx",
);

/** Topics where clean words still make ugly sentences. */
export const TOPICS = [
  // Self-harm.
  ...each(
    "suicide, suicidal, self-harm, self harm, kill myself, kill yourself, killing myself, killing yourself, hurt myself, want to die",
  ),
  // Sex.
  ...each(
    "sexual, sexually, sexuality, naked, prostitute, prostitution, molest, molested",
  ),
  // Religion. First names such as Christian are stopped too (see the README).
  ...each(
    "religion, religious, muslim, islam, islamic, christian, christianity, catholic, jew, jewish, judaism, hindu, buddhist, sikh, mormon, atheist, allah, muhammad, jesus, christ, quran, koran, bible",
  ),
  // Groups of people.
  ...each(
    "immigrant, refugee, gypsy, gypsies, latino, hispanic, racist, racism, racial, gay, lesbian, homosexual, transgender",
  ),
  // Only before a word for people, so that "Mexican food" passes.
  ...each(
    "black, white, brown, african, asian, arab, mexican, chinese, indian, native, foreign",
  ).flatMap((kind) =>
    each("people, person, man, men, woman, women, guy, girl, boy").map(
      (who) => `${kind} ${who}`,
    ),
  ),
  // Politics.
  ...each(
    "politics, political, politician, republican, democrat, communist, communism, fascist, fascism, nazi, hitler, trump, obama, clinton, biden, putin, election, abortion, holocaust, genocide, slavery, terrorist, terrorism, jihad, taliban, israel, israeli, palestine, palestinian, white power, white supremacy, white supremacist",
  ),
];

// GPT-2 knows nothing about the site's owner and would invent it.

/** Refused anywhere, inside a longer word too. */
export const OWNER_NAME = ["beself"];

/** Refused in a visitor's message: the answer to these is the About window. */
export const OWNER_QUESTIONS = each(
  "who made you, who built you, who created you, who wrote you, your creator, your owner, your author, this site, this website",
);
