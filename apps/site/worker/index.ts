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

    return applyHeaders(assetResponse, url.pathname);
  },
};

function applyHeaders(response: Response, pathname: string): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (pathname === '/sw.js') {
    headers.set('Cache-Control', 'no-cache');
    headers.set('Service-Worker-Allowed', '/');
  } else if (pathname.startsWith('/app/assets/') || pathname.endsWith('.spack') || pathname.endsWith('.wasm')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (pathname.startsWith('/packs/') && pathname.endsWith('.json')) {
    headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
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
