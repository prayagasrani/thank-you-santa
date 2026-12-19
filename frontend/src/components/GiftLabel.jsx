import { useState } from 'react';

export default function GiftLabel({ code }) {
  const [feedback, setFeedback] = useState('');

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setFeedback('Gift code copied.');
    } catch {
      setFeedback('Couldn’t copy automatically. Select the code above to copy it manually.');
    }
  }

  return (
    <div className="gift-label">
      <div className="label-code">{code}</div>
      <button type="button" className="button button-small" onClick={copyCode}>
        Copy gift code
      </button>
      <p className="muted copy-feedback" role="status">{feedback}</p>
    </div>
  );
}
