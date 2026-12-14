// Renders a beat/dek's markdown string to HTML at build time. Content is
// authored by Sebastian or through the CMS, never by a site visitor, so
// this is not an XSS surface — same trust boundary as the rest of the
// content collections.
import { marked } from 'marked';

marked.setOptions({ gfm: true, breaks: false });

export function renderMarkdown(source: string): string {
  return marked.parse(source, { async: false }) as string;
}
