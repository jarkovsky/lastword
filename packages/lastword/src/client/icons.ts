/** The editor's icons, drawn in a line on 16 by 16. */
const paths: Record<string, string> = {
  pointer: '<path d="M3.6 2.9l9.2 3.9-3.9 1.5-1.5 3.9z"/>',
  type: '<path d="M3.6 4.6V3.2h8.8v1.4M8 3.2v9.6M6.2 12.8h3.6"/>',
  pencil: '<path d="M11.2 2.6l2.2 2.2L6 12.2l-2.8.6.6-2.8z"/>',
  layers: '<path d="M8 2.6l5.4 2.7L8 8 2.6 5.3zM2.6 8L8 10.7 13.4 8M2.6 10.7L8 13.4l5.4-2.7"/>',
  note: '<path d="M8 2.9c3 0 5.3 1.9 5.3 4.4S11 11.7 8 11.7c-.5 0-1-.05-1.5-.16L3.4 13l.75-2.5C3.2 9.7 2.7 8.6 2.7 7.3 2.7 4.8 5 2.9 8 2.9z"/>',
  check: '<path d="M3.4 8.6l3 3 6.2-6.8"/>',
  send: '<path d="M13.4 2.6L2.6 6.6l4.4 2 2 4.4z"/>',
  lock: '<path d="M5.2 7.4V5.6a2.8 2.8 0 015.6 0v1.8M4 7.4h8v5.4H4z"/>',
  undo: '<path d="M5.4 3.6L2.6 6.4l2.8 2.8M3 6.4h6.2a3.4 3.4 0 010 6.8H7"/>',
  alert: '<path d="M8 4.4v4.4M8 11.4v.2"/>',
  down: '<path d="M4 6l4 4 4-4"/>',
  code: '<path d="M5.6 4.8L2.6 8l3 3.2M10.4 4.8l3 3.2-3 3.2"/>',
  stop: '<path d="M4.6 4.6h6.8v6.8H4.6z"/>',
  play: '<path d="M5.4 3.6l6.4 4.4-6.4 4.4z"/>',
  file: '<path d="M4.2 2.6h5l2.6 2.6v8.2H4.2zM9 2.8v2.6h2.6"/>',
  search: '<path d="M7.2 11.4a4.2 4.2 0 100-8.4 4.2 4.2 0 000 8.4zM10.4 10.4l3 3"/>',
  hide: '<path d="M2.2 8s2.1-3.8 5.8-3.8S13.8 8 13.8 8s-2.1 3.8-5.8 3.8S2.2 8 2.2 8z"/><path d="M3.2 12.8l9.6-9.6"/>',
  eye: '<path d="M2.2 8s2.1-3.8 5.8-3.8S13.8 8 13.8 8s-2.1 3.8-5.8 3.8S2.2 8 2.2 8z"/><circle cx="8" cy="8" r="1.8"/>',
  record: '<circle cx="8" cy="8" r="5"/><circle cx="8" cy="8" r="1.6"/>',
};

export function icon(name: string): string {
  return `<svg viewBox="0 0 16 16" aria-hidden="true">${paths[name] ?? ''}</svg>`;
}
