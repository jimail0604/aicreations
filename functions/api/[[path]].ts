/**
 * Cloudflare Pages Function — same-origin proxy for /api/*
 *
 * Forwards every request to the Supabase Edge Function named `api`, so the
 * browser only talks to the Pages domain. Session cookies stay first-party and
 * work without CORS or third-party-cookie exceptions.
 *
 * Required Pages environment variable:
 *   SUPABASE_FUNCTION_URL = https://<project-ref>.supabase.co/functions/v1/api
 */

interface PagesContext {
  request: Request;
  env: Record<string, string | undefined>;
}

function errorResponse(message: string, status: number): Response {
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const configuredBase = (env.SUPABASE_FUNCTION_URL || '').trim().replace(/\/+$/, '');
  if (!configuredBase) {
    console.error('SUPABASE_FUNCTION_URL is not configured in Pages environment variables.');
    return errorResponse('Ο διακομιστής API δεν έχει ρυθμιστεί. Ελέγξτε τις ρυθμίσεις του Cloudflare Pages.', 500);
  }

  let baseUrl: URL;
  try {
    baseUrl = new URL(configuredBase);
  } catch (_error) {
    console.error('SUPABASE_FUNCTION_URL is not a valid URL:', configuredBase);
    return errorResponse('Μη έγκυρη ρύθμιση διακομιστή API.', 500);
  }

  const incomingUrl = new URL(request.url);
  if (incomingUrl.pathname !== '/api' && !incomingUrl.pathname.startsWith('/api/')) {
    return errorResponse('Η διαδρομή δεν βρέθηκε.', 404);
  }
  const suffix = incomingUrl.pathname.slice(4);
  let targetUrl: URL;
  try {
    targetUrl = new URL(`${configuredBase}${suffix}${incomingUrl.search}`);
  } catch (_error) {
    return errorResponse('Μη έγκυρο αίτημα API.', 400);
  }
  const basePath = baseUrl.pathname.replace(/\/+$/, '');
  if (
    targetUrl.origin !== baseUrl.origin ||
    !(targetUrl.pathname === basePath || targetUrl.pathname.startsWith(`${basePath}/`))
  ) {
    return errorResponse('Μη έγκυρο αίτημα API.', 400);
  }

  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('content-length');
  headers.delete('accept-encoding');

  const method = request.method.toUpperCase();
  const init: RequestInit = {
    method,
    headers,
    redirect: 'manual',
  };
  if (method !== 'GET' && method !== 'HEAD' && request.body) {
    init.body = request.body;
  }

  try {
    return await fetch(targetUrl.toString(), init);
  } catch (error) {
    console.error('API proxy error:', error);
    return errorResponse('Δεν είναι δυνατή η σύνδεση με τον διακομιστή API. Δοκιμάστε ξανά.', 502);
  }
}
