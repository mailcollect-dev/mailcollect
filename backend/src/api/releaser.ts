// Message release seam (PROJECT_NOTES: Mailpit Parity -> Forward + Replay).
// The release *routes* are api-owned and live here; the *delivery* belongs to
// the smtp/relay wave (shared outbound relay config, recipient allowlist).
// Until that wave lands, the default Releaser answers 503 UPSTREAM_UNAVAILABLE
// — the route contract, validation and audit logging are real from day one.
import type { StoredMessageMeta } from '../contracts.js'
import { ApiError } from './errors.js'

export interface Releaser {
  /** Forward: new envelope from the instance sender to `to`. */
  forward(meta: StoredMessageMeta, to: string[]): Promise<void>
  /** Replay: re-inject the original raw message unchanged. */
  replay(meta: StoredMessageMeta): Promise<void>
}

/** Default until the relay wave provides a real implementation. */
export class UnavailableReleaser implements Releaser {
  async forward(): Promise<void> {
    throw new ApiError(
      503,
      'UPSTREAM_UNAVAILABLE',
      'message release is not configured: the outbound SMTP relay lands with the smtp/relay wave',
    )
  }

  async replay(): Promise<void> {
    throw new ApiError(
      503,
      'UPSTREAM_UNAVAILABLE',
      'message release is not configured: the outbound SMTP relay lands with the smtp/relay wave',
    )
  }
}
