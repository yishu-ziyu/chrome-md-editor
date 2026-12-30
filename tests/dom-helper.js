import { JSDOM } from 'jsdom';

// Keep the existing document-based fixtures, without running embedded scripts or loading remote assets.
export function parseHTML(html) {
  return new JSDOM(html).window;
}
