// Cloudflare Worker for raemond.com/reader/*
//
// Shared article links are https://raemond.com/reader/<site>/<path>: the original page's
// https address without "https://". The page shown for them (reader/index.html) is a card
// with the article's title, photo and summary, a button on to the original, and (on iPhones)
// a banner for LedeLine's App Clip. iPhones with LedeLine open the link in the app and never
// get here.
//
// The title, photo and summary are read from the original page's <head> (its Open Graph and
// <title> tags, the same ones link previews use) and put into the card and into its own
// preview tags, so links in Messages, Slack and the like show them too. Nothing else of the
// article is kept or shown. If the page can't be read, the card shows the site and address,
// and link-preview bots are sent on to the original page for its own preview.

const TEMPLATE = 'https://raemond.com/reader/index.html';
const BOTS = /bot|crawler|spider|facebookexternalhit|Facebot|Slack|WhatsApp|TelegramBot|Discord|Embedly|SkypeUriPreview|iMessageLinkPreview|LinkedInBot|Twitterbot|Mastodon/i;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/reader/')) {
      return fetch(request);
    }

    const page = originalPage(url);
    const isBot = BOTS.test(request.headers.get('User-Agent') || '');
    const [template, article] = await Promise.all([
      fetch(TEMPLATE, { cf: { cacheTtl: 300, cacheEverything: true } }),
      page ? articleInfo(page, ctx) : null,
    ]);

    if (page && isBot && !article) {
      return Response.redirect(page.href, 302);
    }
    if (!template.ok) {
      return page ? Response.redirect(page.href, 302) : template;
    }
    return fillIn(template, page, article);
  },
};

// /reader/<site>/<path>?<query> → https://<site>/<path>?<query>
function originalPage(url) {
  const rest = url.pathname.replace(/^\/reader\/?/, '');
  const site = rest.split('/')[0].toLowerCase();
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(site) || site.endsWith('.html') || site === 'raemond.com' || site === 'www.raemond.com') return null;
  try {
    return new URL('https://' + rest + url.search);
  } catch (e) {
    return null;
  }
}

// MARK: - Reading the article's title, photo and summary

// { title, image, description, site } from the page's head, or null. Kept a day per address.
async function articleInfo(page, ctx) {
  const cache = caches.default;
  const key = new Request('https://raemond.com/reader-info/' + encodeURIComponent(page.href));
  const cached = await cache.match(key);
  if (cached) {
    const info = await cached.json();
    return info.title ? info : null;
  }

  let info = {};
  try {
    const response = await fetch(page.href, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'en',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
      cf: { cacheTtl: 3600 },
    });
    if (response.ok && (response.headers.get('Content-Type') || '').includes('html')) {
      info = await readHead(response, new URL(response.url || page.href));
    }
  } catch (e) {
    info = {};
  }

  // Remembered either way, so a page that can't be read isn't asked again for every visit
  const stored = new Response(JSON.stringify(info), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${info.title ? 86400 : 3600}` },
  });
  ctx.waitUntil(cache.put(key, stored));
  return info.title ? info : null;
}

async function readHead(response, base) {
  const found = {};
  let titleText = '';
  const meta = (name) => ({
    element(element) {
      const content = (element.getAttribute('content') || '').trim();
      if (content && !found[name]) found[name] = content;
    },
  });
  const rewriter = new HTMLRewriter()
    .on('meta[property="og:title"]', meta('ogTitle'))
    .on('meta[name="twitter:title"]', meta('twitterTitle'))
    .on('meta[property="og:image"]', meta('ogImage'))
    .on('meta[property="og:image:secure_url"]', meta('ogImage'))
    .on('meta[name="twitter:image"]', meta('twitterImage'))
    .on('meta[name="twitter:image:src"]', meta('twitterImage'))
    .on('meta[property="og:description"]', meta('ogDescription'))
    .on('meta[name="description"]', meta('description'))
    .on('meta[property="og:site_name"]', meta('siteName'))
    .on('title', {
      text(chunk) {
        if (titleText.length < 400) titleText += chunk.text;
      },
    });
  // Only the head is needed: stop reading at the body (or after half a megabyte)
  const reader = rewriter.transform(response).body.getReader();
  let read = 0;
  let inBody = false;
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    read += value.length;
    if (!inBody && /<body[\s>]/i.test(decoder.decode(value, { stream: true }))) inBody = true;
    if (inBody || read > 512 * 1024) {
      reader.cancel();
      break;
    }
  }

  const clean = (text, limit) => {
    if (!text) return '';
    const plain = decodeEntities(text).replace(/\s+/g, ' ').trim();
    return plain.length > limit ? plain.slice(0, limit - 1).trimEnd() + '…' : plain;
  };
  const image = absoluteHttps(found.ogImage || found.twitterImage, base);
  return {
    title: clean(found.ogTitle || found.twitterTitle || titleText, 200),
    image,
    description: clean(found.ogDescription || found.description, 300),
    site: clean(found.siteName, 60),
  };
}

function absoluteHttps(address, base) {
  if (!address) return '';
  try {
    const url = new URL(decodeEntities(address.trim()), base);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' ? url.href : '';
  } catch (e) {
    return '';
  }
}

function decodeEntities(text) {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&rsquo;/g, '’').replace(/&lsquo;/g, '‘').replace(/&rdquo;/g, '”').replace(/&ldquo;/g, '“')
    .replace(/&mdash;/g, '—').replace(/&ndash;/g, '–').replace(/&hellip;/g, '…')
    .replace(/&amp;/g, '&');
}

// MARK: - The card

// The template with the article put in: its preview tags, its title, and the data the page draws from
function fillIn(template, page, article) {
  const site = page ? page.hostname.replace(/^www\./, '') : '';
  const title = article ? article.title : site ? `An article from ${site}` : 'LedeLine';
  const description = article && article.description ? article.description : 'Shared from LedeLine';
  const set = (value) => ({ element(element) { element.setAttribute('content', value); } });
  let rewriter = new HTMLRewriter()
    .on('title', { element(element) { element.setInnerContent(article ? `${title} · ${site}` : title); } })
    .on('meta[property="og:title"]', set(title))
    .on('meta[name="twitter:title"]', set(title))
    .on('meta[property="og:description"]', set(description))
    .on('meta[name="twitter:description"]', set(description))
    .on('meta[property="og:url"]', set(page ? page.href : 'https://raemond.com/reader/'))
    .on('script#article', {
      element(element) {
        // As JSON, with "<" escaped so nothing in it can close the script
        const data = JSON.stringify(page ? { ...(article || {}), url: page.href } : null).replace(/</g, '\\u003c');
        element.setInnerContent(data, { html: true });
      },
    });
  if (article && article.image) {
    rewriter = rewriter
      .on('meta[property="og:image"]', set(article.image))
      .on('meta[name="twitter:image"]', set(article.image));
  } else {
    rewriter = rewriter
      .on('meta[property="og:image"]', { element(element) { element.remove(); } })
      .on('meta[name="twitter:image"]', { element(element) { element.remove(); } })
      .on('meta[name="twitter:card"]', set('summary'));
  }
  const response = rewriter.transform(template);
  const headers = new Headers(response.headers);
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'public, max-age=300');
  return new Response(response.body, { status: 200, headers });
}
