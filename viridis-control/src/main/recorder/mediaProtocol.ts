/** Registrace protokolu `viridis-media://` v Electronu (logika je v `media.ts`). */
import { protocol } from 'electron';
import { MEDIA_SCHEME, mediaPathFromUrl, serveMediaFile } from './media';

/** Musí se zavolat před `app.whenReady()`. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { stream: true, supportFetchAPI: true, standard: true, secure: true } },
  ]);
}

/** Po `app.whenReady()`: videa jen ze složky misí a jen soubory `video-N.webm` platné mise. */
export function registerMediaProtocol(root: string): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const file = mediaPathFromUrl(request.url, root);
    if (!file) return new Response(null, { status: 404 });
    return serveMediaFile(file, request.headers.get('range'), request.method);
  });
}
