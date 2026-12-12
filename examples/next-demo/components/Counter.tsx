'use client';

import { useState } from 'react';

export function InviteForm({ seats }: { seats: number }) {
  const [sent, setSent] = useState(0);
  const left = seats - sent;

  return (
    <div className="invite">
      <h3>Invite your teammates</h3>
      <p className="muted">{`${left} of ${seats} seats are still available`}</p>
      <button className="button" onClick={() => setSent(sent + 1)} disabled={left === 0}>
        Send an invite
      </button>
      {sent > 0 && <p className="fine">Your invitation has been successfully sent.</p>}
    </div>
  );
}
