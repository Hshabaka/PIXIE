// PIXIE app/frame-guard: refuse framed initialization.
// Meta CSP cannot set frame-ancestors on this host; clicks in a
// frame could be overlaid, so the app never starts framed.
export const FRAME_REFUSAL = 'PIXIE cannot run inside a frame. Open it directly.';
export function assertNotFramed() {
  if (window.top !== window.self) {
    document.body.textContent = FRAME_REFUSAL;
    throw new Error('framed');
  }
}
