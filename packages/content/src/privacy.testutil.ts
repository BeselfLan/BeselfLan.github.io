// The shapes of a phone number and of a street address, for the tests that
// keep both out of the content, the screen and the built site. Test code only.
// The tests of the patterns themselves are in content.test.ts.

export const PHONE = /(?:\+?\d[\s().-]*){10,}|(?:\d[^A-Za-z0-9]{0,3}){9,}\d/;

export const phoneShaped = (s: string): boolean => PHONE.test(s);

export const streetShaped = (s: string): boolean =>
  /\b\d{1,5}\s+(?:[A-Z][a-z]+\s+){1,3}(?:Dr|Drive|Ave|Avenue|St|Street|Rd|Road|Blvd|Boulevard|Cres|Crescent|Ct|Court|Way|Lane|Ln)\b/.test(
    s,
  );
