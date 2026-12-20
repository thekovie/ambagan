/**
 * Meta's link-preview crawlers (Messenger, Facebook, Instagram, WhatsApp cards). Meta reads a noindex signal as a
 * robots block and shows no card, so these crawlers get private links without one. Search engines still get noindex.
 */
export const META_CRAWLER_PATTERN = "facebookexternalhit|Facebot|meta-externalagent";
const META_CRAWLER = new RegExp(META_CRAWLER_PATTERN, "i");

export function isMetaCrawler(userAgent: string | null | undefined): boolean {
  return Boolean(userAgent && META_CRAWLER.test(userAgent));
}
