// The popup and public guide use the same viewBox and strokes.
export const signals = {
  'In sync': ['green', 'M5 12l4.5 4.5L19 7'],
  Connecting: ['yellow', 'M4 9Q12 1.5 20 9M7.5 12.5Q12 8 16.5 12.5M12 17h.01'],
  Loading: [
    'yellow',
    'M12 3v4m0 10v4M3 12h4m10 0h4M5.6 5.6l2.9 2.9m7 7 2.9 2.9M5.6 18.4l2.9-2.9m7-7 2.9-2.9',
  ],
  'Click to join playback': ['yellow', 'M6 4l13 8-6 1.5L10 19Z M13 13.5l4 6'],
  Away: ['yellow', 'M10 4a8.5 8.5 0 1 0 10 10A9 9 0 0 1 10 4Z'],
  Buffering: ['yellow', 'M6 5h12M6 19h12M7 5v3l10 8v3M17 5v3L7 16v3'],
  'Falling behind': ['yellow', 'M12 5v7l5.5 3.5'],
  'In an ad': ['yellow', 'M9 6v12M15 6v12'],
  'Different video': ['yellow', 'M7.5 5.5l11 6.5-11 6.5Z'],
  Disconnected: ['red', 'M6.5 6.5l11 11M6.5 17.5l11-11'],
  'Video unavailable': ['red', 'M12 5.5V13m0 5h.01'],
  'No video found': ['red', 'M5.5 12h13'],
} as const
export type Signal = keyof typeof signals
export function signal(status: string) {
  return Object.hasOwn(signals, status) ? signals[status as Signal] : signals.Connecting
}
