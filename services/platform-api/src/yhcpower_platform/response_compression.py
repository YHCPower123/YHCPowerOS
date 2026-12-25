"""Compress the large JSON reads of the admin catalog pages.

Only the listed JSON endpoints are covered. Signed packages, annual weather files and
login or account responses are never touched, and clients that do not send
Accept-Encoding: gzip keep receiving the same bytes as before.
"""
import hashlib

from starlette.middleware.gzip import GZipMiddleware

COMPRESSED_PATHS = (
    '/api/v2/knowledge/snapshot', '/api/v2/knowledge/public-snapshot', '/api/v2/knowledge/home',
    '/api/v2/catalog/geo-grid/options', '/api/v2/catalog/geo-grid/resolve',
    '/api/v2/catalog/tou-plans/effective-year', '/api/v2/catalog/proxy-tariffs/current',
    '/api/v2/catalog/weather-resources/options', '/api/v2/catalog/weather-resources/navigation',
    '/api/v2/catalog/weather-resources/series', '/api/v2/catalog/weather-resources/distribution',
    '/api/v2/catalog/products', '/api/v2/catalog/product-scenes',
    '/api/v2/admin/weather-reference-hours',
    '/api/v2/admin/catalog/proxy-tariffs/published-year',
    '/api/v1/admin/catalog/geo-grid', '/api/v1/admin/catalog/tou-plans',
    '/api/v1/admin/catalog/proxy-tariffs', '/api/v1/admin/catalog/retail-tou-tariffs',
)


# Large catalog reads that a browser may keep and only ask "has this changed?" about.
REVALIDATED_PATHS = tuple(path for path in COMPRESSED_PATHS if path.startswith('/api/v2/catalog/'))


class Unchanged:
    """Answers 304 with no content when the caller already holds exactly this answer.

    The answer is still worked out and the caller is still checked on every request; only the transfer is saved,
    which is what a narrow line runs out of first. Answers that already say how they may be kept are left alone.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope['method'] != 'GET' or scope['path'] not in REVALIDATED_PATHS:
            return await self.app(scope, receive, send)
        held = dict(scope['headers']).get(b'if-none-match', b'')
        start, chunks = None, []

        async def collect(message):
            nonlocal start
            if message['type'] == 'http.response.start':
                start = message
                names = {name.lower() for name, _ in message.get('headers', ())}
                if message['status'] != 200 or names & {b'etag', b'cache-control', b'content-encoding'}:
                    start = None
                    await send(message)
            elif start is None:
                await send(message)
            else:
                chunks.append(message.get('body', b''))
                if not message.get('more_body'):
                    body = b''.join(chunks)
                    tag = b'"' + hashlib.sha256(body).hexdigest()[:32].encode() + b'"'
                    kept = [(b'etag', tag), (b'cache-control', b'private, no-cache')]
                    if tag in [value.strip() for value in held.split(b',')]:
                        await send({'type': 'http.response.start', 'status': 304, 'headers': kept})
                        await send({'type': 'http.response.body', 'body': b''})
                    else:
                        await send({**start, 'headers': [*start.get('headers', ()), *kept]})
                        await send({'type': 'http.response.body', 'body': body})

        await self.app(scope, receive, collect)


class CatalogCompression:
    def __init__(self, app):
        self.app = app
        self.compressed = GZipMiddleware(Unchanged(app), minimum_size=2048, compresslevel=5)

    async def __call__(self, scope, receive, send):
        target = self.compressed if scope['type'] == 'http' and scope['path'] in COMPRESSED_PATHS else self.app
        await target(scope, receive, send)
