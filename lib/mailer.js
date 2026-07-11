'use strict';

/**
 * mailer.js — outbound email. SMTP settings come from .env:
 *   SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, SMTP_FROM
 * If SMTP_HOST is not configured, sendMail() reports { delivered: false } so
 * callers can decide what to do (the demo-key endpoint uses
 * DEMO_KEY_DEV_RETURN=true to hand the key back in the API response instead —
 * for local development only).
 */

function smtpConfigured() {
  return !!process.env.SMTP_HOST;
}

let transporterPromise = null;
function getTransporter() {
  if (!transporterPromise) {
    const nodemailer = require('nodemailer');
    transporterPromise = Promise.resolve(nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || 'false') === 'true',
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined
    }));
  }
  return transporterPromise;
}

async function sendMail({ to, subject, html, text }) {
  if (!smtpConfigured()) {
    console.log(`[printflow] SMTP not configured — email to ${to} ("${subject}") NOT sent.`);
    return { delivered: false, reason: 'SMTP_NOT_CONFIGURED' };
  }
  const transporter = await getTransporter();
  const info = await transporter.sendMail({
    from: process.env.SMTP_FROM || 'PrintFlow <no-reply@printflow.local>',
    to, subject, html, text
  });
  return { delivered: true, messageId: info.messageId };
}

/** Branded HTML email carrying the demo API key. */
function demoKeyEmail({ firstName, apiKey, maxGenerations, maxTemplates, appUrl }) {
  const url = appUrl || process.env.APP_URL || 'http://localhost:4004/designer/';
  const subject = 'Your PrintFlow demo API key';
  const text =
`Hi ${firstName},

Welcome to PrintFlow! Here is your demo API key:

    ${apiKey}

Your demo includes:
  - ${maxGenerations} PDF generations
  - up to ${maxTemplates} templates

Get started:
  1. Open ${url}
  2. Open the "Pricing" menu and choose "Insert API Key"
  3. Paste your key — your usage meter appears in the toolbar

You can also call the API directly:
  POST /api/v1/templates/<template>/generate
  Header: x-demo-key: ${apiKey}

Happy designing!
PrintFlow by Invasoft — invasoft.io`;

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f4f5f7;font-family:'IBM Plex Sans',system-ui,-apple-system,'Segoe UI',sans-serif;color:#181a1e;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px;"><tr><td align="center">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #d8dbe1;border-radius:14px;overflow:hidden;">
      <tr><td style="background:linear-gradient(135deg,#2456c4,#1d49a8);padding:26px 32px;">
        <div style="color:#ffffff;font-size:20px;font-weight:600;letter-spacing:-0.01em;">PrintFlow</div>
        <div style="color:#c9d8f5;font-size:12px;margin-top:2px;">Design layouts, connect data, generate PDFs.</div>
      </td></tr>
      <tr><td style="padding:30px 32px 8px;">
        <div style="font-size:16px;font-weight:600;">Hi ${firstName}, welcome aboard! 🎉</div>
        <p style="font-size:13px;line-height:1.6;color:#495260;margin:12px 0 18px;">
          Here is your personal <strong>demo API key</strong>. Keep it safe — it identifies your workspace.
        </p>
        <div style="background:#f1f5fd;border:1px solid #c9d8f5;border-radius:10px;padding:16px 18px;text-align:center;">
          <div style="font-family:'IBM Plex Mono',Menlo,monospace;font-size:15px;font-weight:600;color:#1d49a8;letter-spacing:0.02em;word-break:break-all;">${apiKey}</div>
        </div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:20px 0 4px;"><tr>
          <td width="50%" style="padding:12px;border:1px solid #e2e8f0;border-radius:10px 0 0 10px;text-align:center;background:#fbfcfe;">
            <div style="font-size:20px;font-weight:600;color:#2456c4;">${maxGenerations}</div>
            <div style="font-size:11px;color:#69707c;">PDF generations</div>
          </td>
          <td width="50%" style="padding:12px;border:1px solid #e2e8f0;border-left:0;border-radius:0 10px 10px 0;text-align:center;background:#fbfcfe;">
            <div style="font-size:20px;font-weight:600;color:#2456c4;">${maxTemplates}</div>
            <div style="font-size:11px;color:#69707c;">templates</div>
          </td>
        </tr></table>
        <p style="font-size:13px;line-height:1.7;color:#495260;margin:18px 0 6px;">
          <strong>Get started in the designer:</strong><br/>
          1&nbsp;·&nbsp;Open PrintFlow &nbsp; 2&nbsp;·&nbsp;<em>Pricing → Insert API Key</em> &nbsp; 3&nbsp;·&nbsp;Paste your key
        </p>
        <div style="text-align:center;margin:22px 0 6px;">
          <a href="${url}" style="display:inline-block;background:#2456c4;color:#ffffff;text-decoration:none;font-size:13px;font-weight:600;padding:11px 26px;border-radius:8px;">Open PrintFlow</a>
        </div>
        <p style="font-size:12px;line-height:1.6;color:#69707c;margin:18px 0 0;">
          Using the API directly? Send the header <code style="font-family:'IBM Plex Mono',monospace;background:#f1f5f9;padding:1px 5px;border-radius:4px;">x-demo-key</code> with your requests.
        </p>
      </td></tr>
      <tr><td style="padding:18px 32px 24px;">
        <hr style="border:none;border-top:1px solid #e2e8f0;margin:0 0 14px;"/>
        <div style="font-size:11px;color:#8a93a3;">PrintFlow · a product of <a href="https://invasoft.io" style="color:#2456c4;text-decoration:none;">Invasoft</a></div>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  return { subject, html, text };
}

module.exports = { sendMail, smtpConfigured, demoKeyEmail };
