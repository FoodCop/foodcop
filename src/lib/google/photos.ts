/**
 * Old saved places hold direct Google photo links, each with the API key in it
 * and charged every time it's shown. They're treated as "no photo" (the
 * 20261104 migration also removes them from the database).
 */
export function withoutGoogleLink(url: unknown): string {
  if (typeof url !== 'string') return '';
  if (/^\/api\/places\/photo/i.test(url)) return '';
  return /^https:\/\/(maps|places)\.googleapis\.com\//i.test(url) ? '' : url;
}
