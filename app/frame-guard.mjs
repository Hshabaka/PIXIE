// PIXIE app/frame-guard: refuse framed initialization.
// Meta CSP cannot set frame-ancestors on this host; clicks in a
// frame could be overlaid, so the app never starts framed.
export function assertNotFramed() {
  if (window.top !== window.self) {
    document.body.textContent = 'PIXIE cannot run inside a frame. Open it directly.';
    throw new Error('framed');
  }
}
