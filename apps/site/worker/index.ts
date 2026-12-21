import { loadInstallers } from '../src/installers.mjs';

interface Env {
  ASSETS: Fetcher;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Canonical apex domain redirect: www.scriptureworks.app -> scriptureworks.app
    if (url.hostname === 'www.scriptureworks.app') {
      url.hostname = 'scriptureworks.app';
      return Response.redirect(url.toString(), 301);
    }

    // Canonical redirect: /app -> /app/
    if (url.pathname === '/app') {
      url.pathname = '/app/';
      return Response.redirect(url.toString(), 308);
    }

    // Refresh links after release jobs finish, independently of the site deploy.
    if (url.pathname === '/api/installers') {
      const key = new Request(new URL('/api/installers', url.origin));
      const cached = await caches.default.match(key);
      if (cached) return cached;
      try {
        const response = Response.json(await loadInstallers(), {
          headers: { 'Cache-Control': 'public, max-age=600' },
        });
        await caches.default.put(key, response.clone());
        return response;
      } catch {
        return new Response('Release lookup unavailable', { status: 503 });
      }
    }

    // Edge-cached proxy for Free Use Bible API (https://bible.helloao.org/api/*)
    if (url.pathname.startsWith('/api/freebible/')) {
      return handleFreeBibleProxy(request, url);
    }

    const assetResponse = await env.ASSETS.fetch(request);
    if (assetResponse.status === 404) {
      // SPA fallback for /app/* routes only
      if (url.pathname.startsWith('/app/')) {
        const appIndexUrl = new URL('/app/index.html', url.origin);
        const fallback = await env.ASSETS.fetch(new Request(appIndexUrl, request));
        return applyHeaders(fallback, '/app/index.html');
      }
      // Custom 404 page
      const notFoundUrl = new URL('/404.html', url.origin);
      const nf = await env.ASSETS.fetch(new Request(notFoundUrl, request));
      if (nf.ok) {
        return new Response(nf.body, {
          status: 404,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
      return assetResponse;
    }

    // Safari and iOS only play <video> from servers that answer byte-range requests with 206.
    if (url.pathname.startsWith('/media/') && assetResponse.status === 200) {
      return applyHeaders(await withByteRange(request, assetResponse), url.pathname);
    }

    return applyHeaders(assetResponse, url.pathname);
  },
};

async function withByteRange(request: Request, response: Response): Promise<Response> {
  const headers = new Headers(response.headers);
  headers.set('Accept-Ranges', 'bytes');
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') ?? '');
  if (!match || (match[1] === '' && match[2] === '')) {
    return new Response(response.body, { status: 200, headers });
  }
  const body = await response.arrayBuffer();
  const size = body.byteLength;
  // "bytes=-N" means the last N bytes; otherwise start-end with an open end allowed.
  const start = match[1] === '' ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = match[1] === '' || match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (start > end || start >= size) {
    headers.set('Content-Range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(body.slice(start, end + 1), { status: 206, headers });
}

function applyHeaders(response: Response, pathname: string): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (pathname === '/sw.js') {
    headers.set('Cache-Control', 'no-cache');
    headers.set('Service-Worker-Allowed', '/');
  } else if (
    pathname === '/updates/manifest.json' ||
    pathname === '/updates/manifest.json.sig' ||
    pathname === '/updates/native/latest.json'
  ) {
    headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    headers.set('Access-Control-Allow-Origin', '*');
  } else if (pathname.startsWith('/updates/ui/') || pathname.startsWith('/updates/native/')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    headers.set('Access-Control-Allow-Origin', '*');
  } else if (pathname.startsWith('/media/') || pathname.startsWith('/app/assets/') || pathname.endsWith('.spack') || pathname.endsWith('.wasm')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (pathname.startsWith('/packs/') && pathname.endsWith('.json')) {
    headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
    if (pathname === '/packs/history-globe-articles.json') {
      headers.set('tdm-reservation', '1');
    }
  }

  if (pathname.startsWith('/app/')) {
    headers.set('Cross-Origin-Opener-Policy', 'same-origin');
    headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handleFreeBibleProxy(request: Request, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405 });
  }
  const subpath = url.pathname.slice('/api/freebible'.length);
  if (!/^\/[A-Za-z0-9_/-]+\.json$/.test(subpath) || subpath.includes('..')) {
    return new Response('Invalid Free Use Bible API path', { status: 400 });
  }

  const cache = caches.default;
  const cacheKey = new Request(`https://scriptureworks.app/api/freebible${subpath}`, {
    method: 'GET',
  });
  const cached = await cache.match(cacheKey);
  if (cached) {
    const hitHeaders = new Headers(cached.headers);
    hitHeaders.set('X-SW-Cache', 'EDGE-HIT');
    return new Response(cached.body, { status: cached.status, headers: hitHeaders });
  }

  const upstreamUrl = `https://bible.helloao.org/api${subpath}`;
  const upstream = await fetch(upstreamUrl, {
    headers: { Accept: 'application/json', 'User-Agent': 'ScriptureWorks/0.1 (https://scriptureworks.app)' },
    cf: { cacheEverything: true, cacheTtl: 86400 },
  } as RequestInit);

  const isCatalog = subpath === '/available_translations.json' || subpath === '/available_commentaries.json';
  const cacheControl = isCatalog
    ? 'public, max-age=21600, stale-while-revalidate=86400'
    : 'public, max-age=604800, stale-while-revalidate=2592000';

  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': upstream.ok ? cacheControl : 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'X-SW-Cache': 'EDGE-MISS',
  });

  const body = await upstream.arrayBuffer();
  const out = new Response(body, { status: upstream.status, headers });
  if (upstream.ok) {
    await cache.put(cacheKey, out.clone());
  }
  return out;
}
