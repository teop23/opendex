/* Stand-in for workers-og in node: its yoga .wasm import only loads inside workerd. Keeps the markup as the body
   and the renderer's own year-long immutable cache header, so tests can see the route replace it. */
export class ImageResponse extends Response {
  constructor(markup, opts = {}) {
    super(markup, { status: 200, headers: { 'content-type': 'image/png', 'cache-control': 'public, immutable, no-transform, max-age=31536000' } });
    this.opts = opts;
  }
}
export async function loadGoogleFont() {
  return new ArrayBuffer(8);
}
