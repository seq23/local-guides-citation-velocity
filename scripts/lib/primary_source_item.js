'use strict';
/**
 * A page's "Primary sources" list. The note after a link says what the source covers,
 * or who publishes it, only when that adds something: a title that is the publisher's
 * own name is not printed twice. Links with the same name and no note are named by
 * their address instead, so a reader can tell them apart.
 */
const addressOf = (url) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

const addressItem = (href) => `<li><a href="${href}" style="overflow-wrap:anywhere">${addressOf(href)}</a></li>`;

function primarySourceItems(sources, escape) {
  const titleOf = (src) => src.title || src.publisher;
  const seen = new Map();
  for (const src of sources) seen.set(titleOf(src), (seen.get(titleOf(src)) || 0) + 1);
  return sources.map((src) => {
    const title = titleOf(src);
    const note = src.authority_scope || src.publisher;
    if (note && note !== title) return `<li><a href="${escape(src.url)}">${escape(title)}</a> <span class="muted">— ${escape(note)}</span></li>`;
    if (seen.get(title) > 1) return addressItem(escape(src.url));
    return `<li><a href="${escape(src.url)}">${escape(title)}</a></li>`;
  }).join('');
}

module.exports = { primarySourceItems, addressItem };
