import type { HandGesture } from '../input/skillGesture';
export interface GestureAudit {
  stage: 'requested' | 'queued' | 'accepted' | 'rejected' | 'cancelled';
  gesture: HandGesture;
  action?: string;
  reason?: string;
  /** The stick was already held; this is a change of action, not another flick. */
  held?: boolean;
}
export type GestureObserver = (event: GestureAudit) => void;
