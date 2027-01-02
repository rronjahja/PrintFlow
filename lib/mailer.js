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
        : undefined,
      // fail fast: the visitor is waiting for the answer
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000
    }));
  }
  return transporterPromise;
}

async function sendMail({ to, subject, html, text }) {
  if (!smtpConfigured()) {
    console.log(`[printflow] SMTP not configured: email to ${to} ("${subject}") NOT sent.`);
    return { delivered: false, reason: 'SMTP_NOT_CONFIGURED' };
  }
  const transporter = await getTransporter();
  const info = await transporter.sendMail({
    from: process.env.SMTP_FROM || 'PrintFlow <no-reply@printflow.local>',
    to, subject, html, text
  });
  return { delivered: true, messageId: info.messageId };
}

/** Escapes text for HTML. Names come from a public form and end up in mail sent from your domain. */
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const KEY_MAIL = {
  en: {
    subject: 'Your PrintFlow key', hello: (n) => `Hello ${n},`, intro: 'your workspace is ready. This link opens it:', button: 'Open PrintFlow',
    included: (g, t) => `Included: ${g} PDFs and ${t} templates of your own. The examples do not count.`, key: 'This is your key, in case you are asked for it:',
    api: 'Your own systems send the same key in the header x-demo-key. The tab "API" in the designer shows a complete request.', keep: 'The link and the key open your workspace without a password. Please do not pass them on.', product: 'PrintFlow is a product of'
  },
  de: {
    subject: 'Ihr Schlüssel für PrintFlow', hello: (n) => `Hallo ${n},`, intro: 'Ihr Arbeitsbereich ist bereit. Dieser Link öffnet ihn:', button: 'PrintFlow öffnen',
    included: (g, t) => `Enthalten: ${g} PDFs und ${t} eigene Vorlagen. Die Beispiele zählen nicht mit.`, key: 'Das ist Ihr Schlüssel, falls Sie danach gefragt werden:',
    api: 'Ihre Systeme senden denselben Schlüssel im Header x-demo-key. Eine vollständige Anfrage zeigt der Reiter "API" im Designer.', keep: 'Link und Schlüssel öffnen Ihren Arbeitsbereich ohne Passwort. Bitte geben Sie beides nicht weiter.', product: 'PrintFlow ist ein Produkt von'
  }
};

/** The mail with the key. The link carries the key behind "#": that part never reaches a server log. */
function demoKeyEmail({ firstName, apiKey, maxGenerations, maxTemplates, appUrl, lang }) {
  const t = KEY_MAIL[lang] || KEY_MAIL.en;
  const base = appUrl || process.env.APP_URL || (process.env.PUBLIC_URL ? `${process.env.PUBLIC_URL.replace(/\/+$/, '')}/designer/` : 'http://localhost:4004/designer/');
  const url = `${base.split('#')[0]}#key=${encodeURIComponent(apiKey)}`;
  const text = `${t.hello(firstName)}

${t.intro}
${url}

${t.included(maxGenerations, maxTemplates)}

${t.key}
${apiKey}

${t.api}

${t.keep}

${t.product} Invasoft, https://invasoft.io`;

  const p = (body, style = '') => `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;${style}">${body}</p>`;
  const html = `<!doctype html>
<html lang="${t === KEY_MAIL.de ? 'de' : 'en'}"><body style="margin:0;padding:0;background:#f5f6f8;font-family:'IBM Plex Sans','Segoe UI',Arial,sans-serif;color:#23262b;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px;"><tr><td align="center">
    <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #dfe2e7;border-radius:10px;">
      <tr><td style="padding:30px 34px 8px;">
        <div style="font-size:18px;font-weight:600;margin:0 0 22px;"><span style="display:inline-block;width:11px;height:11px;border-radius:2px;background:#daa33c;margin-right:9px;"></span>PrintFlow</div>
        ${p(esc(t.hello(firstName)))}
        ${p(esc(t.intro))}
        <p style="margin:0 0 22px;"><a href="${esc(url)}" style="display:inline-block;background:#2456c4;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 24px;border-radius:6px;">${esc(t.button)}</a></p>
        ${p(esc(t.included(maxGenerations, maxTemplates)))}
        ${p(esc(t.key), 'margin-bottom:6px;')}
        <div style="margin:0 0 18px;padding:12px 14px;border-radius:6px;background:#f5f6f8;font-family:'IBM Plex Mono',Consolas,monospace;font-size:14px;word-break:break-all;">${esc(apiKey)}</div>
        ${p(esc(t.api), 'font-size:13.5px;color:#474d58;')}
        ${p(esc(t.keep), 'font-size:13.5px;color:#474d58;')}
      </td></tr>
      <tr><td style="padding:14px 34px 22px;border-top:1px solid #dfe2e7;font-size:12.5px;color:#666d7a;">${esc(t.product)} <a href="https://invasoft.io" style="color:#2456c4;">Invasoft</a></td></tr>
    </table>
  </td></tr></table>
</body></html>`;

  return { subject: t.subject, html, text };
}

/** Sent to ADMIN_EMAIL the moment somebody asks for a demo key. */
function adminRequestEmail({ firstName, lastName, email, company, requestIp, requestedAt, approveUrl, rejectUrl, dashboardUrl, pending }) {
  const who = `${firstName} ${lastName}`;
  const subject = `PrintFlow demo request: ${who}${company ? ' (' + company + ')' : ''}`;

  const text =
    `New PrintFlow demo key request.

Name:      ${who}
Email:     ${email}
Company:   ${company || '-'}
IP:        ${requestIp || '-'}
Requested: ${requestedAt || '-'}

${pending ? `No key has been sent yet. Approve to email it:
${approveUrl}

Decline (no email is sent to them):
${rejectUrl}` : 'The key has already been emailed to them.'}
${dashboardUrl ? '\nAll demo keys: ' + dashboardUrl : ''}`;

  const row = (k, v) =>
    `<tr><td style="padding:7px 0;color:#8a8a8a;font-size:13px;width:96px">${k}</td>
         <td style="padding:7px 0;color:#2A2927;font-size:14px;font-weight:600">${v}</td></tr>`;

  const html =
    `<div style="margin:0;padding:28px 16px;background:#f5f6f8;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 10px 34px rgba(0,0,0,.08)">
    <div style="background:#2A2927;padding:22px 30px">
      <div style="color:#ffffff;font-size:17px;font-weight:700;letter-spacing:.3px">PrintFlow</div>
      <div style="color:#DAA33C;font-size:12.5px;margin-top:2px">New demo key request</div>
    </div>
    <div style="padding:28px 30px">
      <table style="width:100%;border-collapse:collapse">
        ${row('Name', esc(who))}
        ${row('Email', `<a href="mailto:${esc(email)}" style="color:#C68B22;text-decoration:none">${esc(email)}</a>`)}
        ${row('Company', esc(company) || '-')}
        ${row('IP', esc(requestIp) || '-')}
        ${row('Requested', (requestedAt || '').toString().replace('T', ' ').slice(0, 16) || '-')}
      </table>

      ${pending ? `
      <p style="margin:22px 0 18px;color:#5a5a5a;font-size:13.5px;line-height:1.6">
        No key has been sent yet. Approving emails the API key from this address.
      </p>
      <a href="${approveUrl}"
         style="display:inline-block;padding:13px 30px;border-radius:50px;background:#2e9e57;color:#ffffff;
                text-decoration:none;font-weight:700;font-size:15px">Allow access</a>
      <a href="${rejectUrl}"
         style="display:inline-block;margin-left:8px;padding:13px 22px;border-radius:50px;background:#f1f1f1;
                color:#a5271c;text-decoration:none;font-weight:600;font-size:14px">Decline</a>` : `
      <p style="margin:22px 0 18px;color:#5a5a5a;font-size:13.5px;line-height:1.6">
        The key has already been emailed to them. Revoke it, top it up or block the address from the console.
      </p>`}

      ${dashboardUrl ? `<p style="margin:22px 0 0;font-size:12.5px">
        <a href="${dashboardUrl}" style="color:#8a8a8a">Open the demo key console</a></p>` : ''}
    </div>
  </div>
</div>`;

  return { subject, text, html };
}

module.exports = { sendMail, smtpConfigured, demoKeyEmail, adminRequestEmail, esc };