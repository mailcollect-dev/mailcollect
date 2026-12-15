// Shared read of the live transport mode owned by useLiveUpdates (same useState key).
export function useLiveMode() {
  return useState<'off' | 'ws' | 'polling'>('live-mode', () => 'off')
}
