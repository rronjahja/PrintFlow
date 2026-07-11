import { useEffect, useState } from 'react';
import { DemoUsage, getDemoKey, getDemoUsage } from '../core/api';
import { IconCheck, IconCopy } from './AppIcons';

/** "Try in Postman" — a copy-paste-ready request for this template's generate
 *  endpoint: URL, headers (incl. the visitor's own demo key) and the current
 *  sample data as the payload. One click copies an import-ready cURL command
 *  (Postman: Import → Raw text). */

/* Small local icons, same stroke style as AppIcons. */
const ib = {
    width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4,
    strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const
};
const IconSend = () => (
    <svg {...ib}><path d="M14 2L7.3 8.7M14 2L9.6 14l-2.3-5.3L2 6.4z" /></svg>
);
const IconEye = ({ off }: { off?: boolean }) => (
    <svg {...ib}>
        <path d="M1.8 8s2.2-4 6.2-4 6.2 4 6.2 4-2.2 4-6.2 4S1.8 8 1.8 8z" />
        <circle cx="8" cy="8" r="1.8" />
        {off && <path d="M2.5 13.5l11-11" />}
    </svg>
);
const IconKeySm = () => (
    <svg {...ib}><circle cx="5.4" cy="10.6" r="3" /><path d="M7.6 8.4L13.6 2.4M11 5l2 2M9 7l1.6 1.6" /></svg>
);

/** Copy button with a transient "copied" state. */
function CopyBtn({ text, label, primary }: { text: string; label?: string; primary?: boolean }) {
    const [done, setDone] = useState(false);
    return (
        <button
            className={`pm-copy${primary ? ' primary' : ''}${done ? ' done' : ''}`}
            title="Copy to clipboard"
            onClick={() => {
                navigator.clipboard?.writeText(text);
                setDone(true);
                window.setTimeout(() => setDone(false), 1400);
            }}
        >
            {done ? <IconCheck /> : <IconCopy />}
            {label && <span>{done ? 'Copied' : label}</span>}
        </button>
    );
}

function maskKey(k: string) {
    if (k.length <= 16) return k;
    return `${k.slice(0, 12)}${'•'.repeat(8)}${k.slice(-4)}`;
}

export function PostmanPane({
    templateName,
    sampleData,
    hasPublished
}: {
    templateName: string;
    sampleData: string;
    hasPublished: boolean;
}) {
    const demoKey = getDemoKey();
    const [showKey, setShowKey] = useState(false);
    const [usage, setUsage] = useState<DemoUsage | null>(null);

    useEffect(() => {
        if (!demoKey) return;
        getDemoUsage().then(setUsage).catch(() => setUsage(null));
    }, [demoKey]);

    /* No key in this browser (edge case — the tab is normally hidden). */
    if (!demoKey) {
        return (
            <div className="postman-pane">
                <div className="pm-empty">
                    <div className="pm-empty-badge"><IconKeySm /></div>
                    <h4>API key required</h4>
                    <p>Activate your demo key via <em>Request Demo → Insert API Key</em> to get a ready-made Postman request for this template.</p>
                </div>
            </div>
        );
    }

    const url = `${window.location.origin}/api/v1/templates/${encodeURIComponent(templateName)}/generate`;

    let dataObj: unknown = {};
    try { dataObj = JSON.parse(sampleData); } catch { /* keep {} */ }
    const body = JSON.stringify({ version: 'latest', returnMode: 'base64', data: dataObj }, null, 2);

    const curl = [
        `curl -X POST "${url}"`,
        `  -H "Content-Type: application/json"`,
        `  -H "x-demo-key: ${demoKey}"`,
        `  -d '${JSON.stringify({ version: 'latest', returnMode: 'base64', data: dataObj })}'`
    ].join(' \\\n');

    const remaining = usage ? Math.max(0, usage.generations.max - usage.generations.used) : null;

    return (
        <div className="postman-pane">
            {/* hero */}
            <div className="pm-hero">
                <div className="pm-hero-badge"><IconSend /></div>
                <div>
                    <h4>Try it in Postman</h4>
                    <p>Call this template from your own systems — everything below is ready to copy.</p>
                </div>
            </div>

            {/* fastest path */}
            <div className="pm-quick">
                <div className="pm-quick-steps">
                    <span><b>1</b> Copy the request</span>
                    <span><b>2</b> Postman → <em>Import</em></span>
                    <span><b>3</b> Paste &amp; <em>Send</em></span>
                </div>
                <CopyBtn text={curl} label="Copy request as cURL" primary />
                <p className="pm-hint">Postman turns the pasted cURL into a full request — URL, headers and body included.</p>
            </div>

            {!hasPublished && (
                <div className="pm-warn">
                    This template has no <b>published</b> version yet — the API renders the latest published
                    version, so hit <b>Publish</b> first.
                </div>
            )}

            {/* the request, piece by piece */}
            <div className="pm-card">
                <div className="pm-card-title">Request</div>
                <div className="pm-urlbar">
                    <span className="pm-method">POST</span>
                    <span className="pm-url mono" title={url}>{url}</span>
                    <CopyBtn text={url} />
                </div>

                <div className="pm-sec">Headers</div>
                <div className="pm-headers">
                    <div className="pm-hrow">
                        <span className="pm-hkey mono">Content-Type</span>
                        <span className="pm-hval mono">application/json</span>
                        <CopyBtn text="application/json" />
                    </div>
                    <div className="pm-hrow">
                        <span className="pm-hkey mono">x-demo-key</span>
                        <span className="pm-hval mono" title={showKey ? demoKey : 'Click the eye to reveal'}>
                            {showKey ? demoKey : maskKey(demoKey)}
                        </span>
                        <button className="pm-copy" title={showKey ? 'Hide key' : 'Reveal key'} onClick={() => setShowKey((v) => !v)}>
                            <IconEye off={showKey} />
                        </button>
                        <CopyBtn text={demoKey} />
                    </div>
                </div>

                <div className="pm-sec pm-sec-body">
                    <span>Body <i className="mono">raw · JSON</i></span>
                    <CopyBtn text={body} />
                </div>
                <pre className="pm-code mono">{body}</pre>
                <p className="pm-hint">The <span className="mono">data</span> payload is this template's current sample data — edit it in the Data tab and it updates here.</p>
            </div>

            {/* what comes back */}
            <div className="pm-card">
                <div className="pm-card-title">Response</div>
                <p className="pm-resp">
                    A JSON body with the finished PDF in <span className="mono">contentBase64</span> —
                    decode it to get the PDF bytes. Pin an exact version with <span className="mono">"version": 2</span>.
                </p>
                {remaining !== null && usage && (
                    <div className="pm-quota">
                        <span>Each successful call uses one generation</span>
                        <b className="mono">{remaining}/{usage.generations.max} left</b>
                    </div>
                )}
            </div>
        </div>
    );
}