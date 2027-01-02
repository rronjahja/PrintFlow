'use strict';

/**
 * safe-fetch.js: outbound HTTP for user-supplied URLs (data source wizard,
 * remote logos). Blocks requests into private networks (SSRF).
 *
 *  - the address is checked at connect time, so a DNS name that resolves to an
 *    internal address is refused too (no gap between check and use)
 *  - redirects are followed by hand and re-checked at every hop
 *  - response size and total time are capped
 *
 * Self-hosted installs that must reach an internal SAP system list the hosts in
 * ALLOW_PRIVATE_HOSTS (comma separated host names or IPs), or switch the check off
 * with DATASOURCE_ALLOW_PRIVATE=true. Never do that on a public server.
 */

const http = require('http');
const https = require('https');
const dns = require('dns');
const net = require('net');

const blocked = new net.BlockList();
for (const [addr, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
]) blocked.addSubnet(addr, bits, 'ipv4');
for (const [addr, bits] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]
]) blocked.addSubnet(addr, bits, 'ipv6');

function isPrivateAddress(ip) {
  const family = net.isIP(ip);
  if (!family) return true;
  if (family === 4) return blocked.check(ip, 'ipv4');
  // IPv4-mapped IPv6 (::ffff:a.b.c.d or ::ffff:hhhh:hhhh): judge the embedded address
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (dotted) return blocked.check(dotted[1], 'ipv4');
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (hex) {
    const n = (parseInt(hex[1], 16) * 65536) + parseInt(hex[2], 16);
    return blocked.check([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'), 'ipv4');
  }
  return blocked.check(ip, 'ipv6');
}

function allowedPrivateHosts() {
  return new Set(String(process.env.ALLOW_PRIVATE_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
}

const notAllowed = () => Object.assign(new Error('This address is in an internal network. PrintFlow only reads it when the operator of the server allows it (ALLOW_PRIVATE_HOSTS).'), { code: 'HOST_NOT_ALLOWED' });

/** What a network error means, in words for the person who typed the address. */
function explained(err, host) {
  const code = String(err.code || '');
  const text = /^(ENOTFOUND|EAI_AGAIN)$/.test(code) ? `The server "${host}" was not found. Please check the address.`
    : /^(ECONNREFUSED|ECONNRESET|EPIPE|EHOSTUNREACH|ENETUNREACH)$/.test(code) ? `The server "${host}" does not accept the connection.`
      : code === 'ETIMEDOUT' ? `The server "${host}" did not answer in time.`
        : /CERT|SELF_SIGNED|UNABLE_TO_|ALTNAME/.test(code) ? `The certificate of "${host}" is not valid (${code}).`
          : /^(EPROTO|ERR_SSL)/.test(code) ? `There is no secure connection to "${host}". Does the address begin with http instead of https?`
            : null;
  return text ? Object.assign(new Error(text), { code }) : err;
}

/** Parses and vets a URL. Throws for non-http(s) and for literal private addresses. */
function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { throw new Error('This is not a complete web address. It begins with https://'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('The address must begin with https:// or http://');
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (process.env.DATASOURCE_ALLOW_PRIVATE === 'true' || allowedPrivateHosts().has(host)) return { url: u, host, trusted: true };
  if (net.isIP(host) ? isPrivateAddress(host) : (host === 'localhost' || /\.(localhost|internal|local)$/.test(host))) throw notAllowed();
  return { url: u, host, trusted: false };
}

/** DNS lookup that refuses names resolving to private addresses. */
function guardedLookup(hostname, options, cb) {
  dns.lookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) return cb(notAllowed());
    if (options && options.all) return cb(null, list);
    return cb(null, list[0].address, list[0].family);
  });
}

/**
 * GET a user-supplied URL.
 * @returns {Promise<{status:number, headers:object, body:Buffer}>}
 */
async function safeGet(raw, { headers = {}, timeoutMs = 12000, maxBytes = 5 * 1024 * 1024, maxRedirects = 3 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const first = checkUrl(raw);
  let current = first;
  let sendHeaders = headers;
  for (let hop = 0; ; hop++) {
    const { url, trusted } = current;
    const res = await new Promise((resolve, reject) => {
      const lib = url.protocol === 'https:' ? https : http;
      const req = lib.request(url, { headers: sendHeaders, ...(trusted ? {} : { lookup: guardedLookup }) }, (r) => {
        const chunks = [];
        let size = 0;
        r.on('data', (c) => {
          size += c.length;
          if (size > maxBytes) { req.destroy(new Error(`The answer is larger than ${Math.round(maxBytes / 1048576)} MB.`)); return; }
          chunks.push(c);
        });
        r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
        r.on('error', reject);
      });
      const timer = setTimeout(() => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), Math.max(1, deadline - Date.now()));
      req.on('close', () => clearTimeout(timer));
      req.on('error', reject);
      req.end();
    }).catch((err) => { throw explained(err, url.hostname); });
    if (![301, 302, 303, 307, 308].includes(res.status) || !res.headers.location) return res;
    if (hop >= maxRedirects) throw new Error('The address forwards too many times.');
    const next = checkUrl(new URL(res.headers.location, url).href);
    // never forward credentials to a different origin
    if (next.url.origin !== url.origin) {
      sendHeaders = Object.fromEntries(Object.entries(sendHeaders).filter(([k]) => !/^(authorization|cookie)$/i.test(k)));
    }
    current = next;
  }
}

module.exports = { safeGet, checkUrl, isPrivateAddress };
