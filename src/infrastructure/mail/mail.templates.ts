import { type MailMessage } from './mail.service';

/**
 * Escapes values interpolated into HTML email.
 *
 * A display name comes from user input and lands in markup here; without escaping,
 * a name containing markup would be rendered by the recipient's mail client.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function layout(heading: string, body: string, action?: { url: string; label: string }): string {
  const button = action
    ? `<p style="margin:32px 0;">
         <a href="${escapeHtml(action.url)}"
            style="background:#111827;color:#ffffff;padding:12px 24px;border-radius:6px;
                   text-decoration:none;display:inline-block;font-weight:600;">
           ${escapeHtml(action.label)}
         </a>
       </p>
       <p style="color:#6b7280;font-size:13px;">
         If the button does not work, copy this link into your browser:<br>
         <span style="word-break:break-all;">${escapeHtml(action.url)}</span>
       </p>`
    : '';

  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f9fafb;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;padding:32px;">
      <h1 style="margin:0 0 16px;font-size:20px;color:#111827;">${escapeHtml(heading)}</h1>
      <div style="color:#374151;font-size:15px;line-height:1.6;">${body}</div>
      ${button}
      <hr style="border:none;border-top:1px solid #e5e7eb;margin:32px 0 16px;">
      <p style="color:#9ca3af;font-size:12px;margin:0;">
        If you were not expecting this email, you can safely ignore it.
      </p>
    </div>
  </body>
</html>`;
}

export function verificationEmail(params: {
  to: string;
  name: string;
  url: string;
  expiresInMinutes: number;
}): MailMessage {
  const intro = `Hello ${escapeHtml(params.name)}, please confirm your email address to finish setting up your account.`;

  return {
    to: params.to,
    subject: 'Confirm your email address',
    html: layout(
      'Confirm your email',
      `<p>${intro}</p><p>This link expires in ${params.expiresInMinutes} minutes.</p>`,
      {
        url: params.url,
        label: 'Confirm email',
      },
    ),
    text: `Hello ${params.name},\n\nConfirm your email address:\n${params.url}\n\nThis link expires in ${params.expiresInMinutes} minutes.`,
  };
}

export function passwordResetEmail(params: {
  to: string;
  name: string;
  url: string;
  expiresInMinutes: number;
}): MailMessage {
  const intro = `Hello ${escapeHtml(params.name)}, we received a request to reset your password.`;

  return {
    to: params.to,
    subject: 'Reset your password',
    html: layout(
      'Reset your password',
      `<p>${intro}</p><p>This link expires in ${params.expiresInMinutes} minutes and can be used once.</p>`,
      { url: params.url, label: 'Reset password' },
    ),
    text: `Hello ${params.name},\n\nReset your password:\n${params.url}\n\nThis link expires in ${params.expiresInMinutes} minutes and can be used once.\n\nIf you did not request this, ignore this email — your password has not changed.`,
  };
}

export function passwordChangedEmail(params: { to: string; name: string }): MailMessage {
  const intro = `Hello ${escapeHtml(params.name)}, your password was just changed.`;

  return {
    to: params.to,
    subject: 'Your password was changed',
    html: layout(
      'Password changed',
      `<p>${intro}</p><p>All other sessions have been signed out. If this was not you, reset your password immediately.</p>`,
    ),
    // Sent on every change, including a successful reset: it is the only signal a user
    // gets that their account was taken over by someone who controlled the reset link.
    text: `Hello ${params.name},\n\nYour password was just changed and all other sessions were signed out.\n\nIf this was not you, reset your password immediately.`,
  };
}
