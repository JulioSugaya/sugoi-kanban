/** Full-page navigation (OAuth consent leaves the SPA). Isolated so tests can replace it. */
export function redirect(url: string): void {
  window.location.href = url
}
