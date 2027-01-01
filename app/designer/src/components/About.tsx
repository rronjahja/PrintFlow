import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AboutSection } from './AboutMenu';

/** The product explained: overview, designer, e-invoicing, API, architecture.
 *  Opened from the "About the product" dropdown on the home screen. */

const ic = {
    width: 20, height: 20, viewBox: '0 0 20 20', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.5,
    strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const
};
const IShield = () => (<svg {...ic}><path d="M10 2l7 2.5v5c0 4.2-2.9 7.3-7 8.5-4.1-1.2-7-4.3-7-8.5v-5z" /><path d="M7 10l2.2 2.2L13.4 8" /></svg>);
const IDoc = () => (<svg {...ic}><path d="M5 2.5h7l3.5 3.5V17.5H5z" /><path d="M12 2.5V6h3.5M7.5 10h5M7.5 13h5" /></svg>);
const IArrows = () => (<svg {...ic}><path d="M4 7h10l-2.5-2.5M16 13H6l2.5 2.5" /></svg>);
const IPercent = () => (<svg {...ic}><path d="M5 15L15 5" /><circle cx="6.5" cy="6.5" r="2" /><circle cx="13.5" cy="13.5" r="2" /></svg>);
const ITag = () => (<svg {...ic}><path d="M3 3h6.5L17 10.5 10.5 17 3 9.5z" /><circle cx="7" cy="7" r="1.3" /></svg>);
const ICoins = () => (<svg {...ic}><ellipse cx="10" cy="5.5" rx="6" ry="2.5" /><path d="M4 5.5v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-4M4 9.5v4C4 14.9 6.7 16 10 16s6-1.1 6-2.5v-4" /></svg>);
const IInbox = () => (<svg {...ic}><path d="M3 11l2.5-6.5h9L17 11v5H3z" /><path d="M3 11h4.5l1 2h3l1-2H17" /></svg>);
const ICheck = () => (<svg {...ic}><circle cx="10" cy="10" r="8" /><path d="M6.5 10.4l2.4 2.4L14 7.6" /></svg>);
const IGlobe = () => (<svg {...ic}><circle cx="10" cy="10" r="8" /><path d="M2 10h16M10 2c2.5 2.4 3.6 5 3.6 8S12.5 15.6 10 18c-2.5-2.4-3.6-5-3.6-8S7.5 4.4 10 2z" /></svg>);
const IGrid = () => (<svg {...ic}><rect x="2.8" y="2.8" width="6" height="6" rx="1.2" /><rect x="11.2" y="2.8" width="6" height="6" rx="1.2" /><rect x="2.8" y="11.2" width="6" height="6" rx="1.2" /><rect x="11.2" y="11.2" width="6" height="6" rx="1.2" /></svg>);
const ILink = () => (<svg {...ic}><path d="M8.4 11.6a3 3 0 004.3 0l2.4-2.4a3 3 0 10-4.3-4.3l-1 1" /><path d="M11.6 8.4a3 3 0 00-4.3 0l-2.4 2.4a3 3 0 104.3 4.3l1-1" /></svg>);
const IBranch = () => (<svg {...ic}><circle cx="5.5" cy="4.5" r="2" /><circle cx="5.5" cy="15.5" r="2" /><circle cx="14.5" cy="10" r="2" /><path d="M5.5 6.5v7M5.5 10h7" /></svg>);
const IImport = () => (<svg {...ic}><path d="M10 3v8M6.5 7.5L10 11l3.5-3.5M3.5 15.5h13" /></svg>);
const IPalette = () => (<svg {...ic}><path d="M10 2.5a7.5 7.5 0 000 15c1 0 1.6-.8 1.4-1.7-.2-.9.4-1.8 1.4-1.8h1.3A3.4 3.4 0 0017.5 10 7.6 7.6 0 0010 2.5z" /><circle cx="6.6" cy="8.2" r="1" /><circle cx="10" cy="6.2" r="1" /><circle cx="13.2" cy="8.2" r="1" /></svg>);
const ILock = () => (<svg {...ic}><rect x="4" y="8.5" width="12" height="8" rx="2" /><path d="M6.8 8.5V6.4a3.2 3.2 0 016.4 0v2.1" /></svg>);
const IServer = () => (<svg {...ic}><rect x="3" y="3.5" width="14" height="5" rx="1.5" /><rect x="3" y="11.5" width="14" height="5" rx="1.5" /><path d="M6.2 6h.1M6.2 14h.1" /></svg>);

const NAV: { key: AboutSection; label: string }[] = [
    { key: 'overview', label: 'What is PrintFlow' },
    { key: 'designer', label: 'Designer and templates' },
    { key: 'einvoice', label: 'E-Invoicing' },
    { key: 'api', label: 'API and integration' },
    { key: 'architecture', label: 'Architecture and security' }
];

function Card({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
    return (
        <div className="abt-card">
            <div className="abt-card-icon">{icon}</div>
            <h3>{title}</h3>
            <p>{children}</p>
        </div>
    );
}

export function About({ section, onBack, onOpenChecker }: { section: AboutSection; onBack: () => void; onOpenChecker: () => void }) {
    const [active, setActive] = useState<AboutSection>(section);
    const scroller = useRef<HTMLDivElement | null>(null);
    const refs = useRef<Record<string, HTMLElement | null>>({});

    // deep link from the dropdown: jump to the requested section
    useEffect(() => {
        setActive(section);
        const jump = () => {
            const el = refs.current[section];
            const box = scroller.current;
            if (el && box) box.scrollTo({ top: Math.max(0, el.offsetTop - 12), behavior: 'auto' });
        };
        jump();
        // the text gets taller once the web fonts are there, so the first jump can land too early
        let stay = true;
        void document.fonts?.ready.then(() => { if (stay) requestAnimationFrame(jump); });
        return () => { stay = false; };
    }, [section]);

    // highlight the section currently in view
    useEffect(() => {
        const box = scroller.current;
        if (!box) return;
        const onScroll = () => {
            let current: AboutSection = 'overview';
            for (const n of NAV) {
                const el = refs.current[n.key];
                if (el && el.offsetTop - 80 <= box.scrollTop) current = n.key;
            }
            setActive(current);
        };
        box.addEventListener('scroll', onScroll, { passive: true });
        return () => box.removeEventListener('scroll', onScroll);
    }, []);

    const go = (key: AboutSection) => {
        const el = refs.current[key];
        const box = scroller.current;
        if (el && box) box.scrollTo({ top: Math.max(0, el.offsetTop - 12), behavior: 'smooth' });
    };
    const bind = (key: AboutSection) => (el: HTMLElement | null) => { refs.current[key] = el; };

    return (
        <div className="abt">
            <div className="abt-bar">
                <button className="abt-back" onClick={onBack}>&larr; Back to templates</button>
                <span className="abt-bar-title">About PrintFlow</span>
            </div>

            <div className="abt-body">
                <nav className="abt-nav">
                    {NAV.map((n) => (
                        <button
                            key={n.key}
                            className={active === n.key ? 'active' : ''}
                            onClick={() => go(n.key)}
                        >
                            {n.label}
                        </button>
                    ))}
                    <button className="abt-nav-ext" onClick={onOpenChecker}>
                        Free e-invoice checker
                    </button>
                </nav>

                <div className="abt-scroll" ref={scroller}>

                    {/* ── 1. Overview ─────────────────────────────────── */}
                    <section ref={bind('overview')}>
                        <div className="abt-hero">
                            <div className="abt-hero-badge"><IDoc /></div>
                            <h1>Documents your systems can produce, and your customers can trust</h1>
                            <p>
                                PrintFlow is a visual document designer with a generation API behind it. You draw the
                                layout once, bind it to your data, and any system can turn a JSON payload into a finished
                                PDF. For invoices it goes further: the output is a legally compliant electronic invoice,
                                ready for the German B2B mandate.
                            </p>
                            <div className="abt-hero-chips">
                                <span>Visual designer</span>
                                <span>Generation API</span>
                                <span>ZUGFeRD and XRechnung</span>
                                <span>Self-hostable</span>
                            </div>
                        </div>

                        <h2 className="abt-h2">The problem it solves</h2>
                        <p className="abt-p">
                            Document output is the part of every business system that nobody wants to own. The layout
                            lives in code, so a comma in an address means a developer ticket. Every customer wants their
                            own variant. And since 2027, German companies with more than 800,000 euros in revenue may no
                            longer send each other a plain PDF as an invoice. From 2028 this applies to everybody.
                        </p>
                        <p className="abt-p">
                            PrintFlow separates the two concerns. The layout becomes data, editable by the people who
                            actually own the document. The generation becomes an API call your product makes. And the
                            compliance details, the ones that take months to get right, are already handled.
                        </p>

                        <h2 className="abt-h2">What you get</h2>
                        <div className="abt-grid">
                            <Card icon={<IPalette />} title="A designer, not a code editor">
                                Drag elements onto a page, bind them to your data paths, preview with real sample data.
                                No template language to learn, no redeploy to change a footer.
                            </Card>
                            <Card icon={<ILink />} title="One API call per document">
                                POST your data, get the PDF back as base64. Versioned templates, so you can publish a
                                change without touching the caller.
                            </Card>
                            <Card icon={<IShield />} title="Compliance that is verified">
                                E-invoices are checked against EN 16931 before they leave the API, and the output is
                                validated against veraPDF and the official KoSIT validator.
                            </Card>
                            <Card icon={<IServer />} title="Runs anywhere">
                                Node.js and MySQL. No Chromium required, no cloud lock-in. Run it on shared hosting or
                                inside your own network.
                            </Card>
                        </div>
                    </section>

                    {/* ── 2. Designer ─────────────────────────────────── */}
                    <section ref={bind('designer')}>
                        <h2 className="abt-h1">Designer and templates</h2>
                        <p className="abt-lead">
                            Everything about the document lives in the layout: geometry, styling, data bindings and
                            conditional behaviour. The designer is how you edit it, but the layout is plain JSON, so it
                            can also be versioned, diffed and generated by your own tooling.
                        </p>

                        <div className="abt-grid">
                            <Card icon={<IGrid />} title="Windows and elements">
                                Header, table, totals, footer, subform and free sections. Inside them: text, images,
                                shapes, dividers, watermarks, page borders, signatures, QR codes and barcodes.
                            </Card>
                            <Card icon={<IDoc />} title="Tables that grow">
                                Line-item tables paginate automatically, repeat their header, and support nested
                                sub-tables. Subforms stamp a block of elements once per array entry.
                            </Card>
                            <Card icon={<ILink />} title="Data binding">
                                Bind any element to a path in your payload. Multiple named sources are supported, so one
                                document can pull from an order and a customer record at the same time.
                            </Card>
                            <Card icon={<IBranch />} title="Rules and conditions">
                                Show or hide elements, restyle them, swap text, or route to a different template based on
                                the data. A paid invoice can print a green stamp; a credit note can change its title.
                            </Card>
                            <Card icon={<IPalette />} title="Themes, fonts, translations">
                                Brand colors as tokens you reference everywhere, custom fonts uploaded as assets, and
                                per-locale text so one template serves several languages.
                            </Card>
                            <Card icon={<IImport />} title="Import an existing PDF">
                                Upload a PDF you already send and PrintFlow reconstructs an editable template from it, so
                                you start from your current document rather than a blank page.
                            </Card>
                        </div>

                        <h2 className="abt-h2">Draft, publish, roll back</h2>
                        <p className="abt-p">
                            Templates are versioned. You edit a draft while the published version keeps serving the API,
                            compare versions side by side, and publish when it is right. The API renders the published
                            version by default, or an exact version number if you pin it.
                        </p>
                    </section>

                    {/* ── 3. E-Invoicing ──────────────────────────────── */}
                    <section ref={bind('einvoice')}>
                        <h2 className="abt-h1">E-Invoicing</h2>
                        <p className="abt-lead">
                            One PDF, two layers. Your designed invoice stays human readable, and a machine readable
                            EN 16931 invoice is embedded inside a PDF/A-3b file. That is what ZUGFeRD and Factur-X are,
                            and it is what the German B2B mandate expects.
                        </p>

                        <div className="abt-badges">
                            <span>ZUGFeRD 2.3 · Factur-X 1.0.7</span>
                            <span>XRechnung 3.0</span>
                            <span>EN 16931</span>
                            <span>PDF/A-3b</span>
                        </div>

                        <div className="abt-proof">
                            <div className="abt-proof-row"><ICheck /> <span><b>veraPDF</b> · PDF/A-3b conformance: 0 failures across the full assertion set</span></div>
                            <div className="abt-proof-row"><ICheck /> <span><b>KoSIT validator</b> · EN 16931 and XRechnung schematron: ACCEPTABLE</span></div>
                            <div className="abt-proof-row"><ICheck /> <span><b>Mustang</b> · ZUGFeRD structure, XMP and embedded XML: valid</span></div>
                            <p>
                                Verified with a fixture matrix of the cases that usually break: credit notes, reverse
                                charge, intra-community supplies, exports, exemptions, discounts, surcharges,
                                prepayments and rounding.
                            </p>
                        </div>

                        <h2 className="abt-h2">What it covers</h2>
                        <div className="abt-grid">
                            <Card icon={<IDoc />} title="Hybrid PDF or pure XML">
                                Generate the ZUGFeRD PDF with the XML inside, or request the bare factur-x.xml for
                                portal and Peppol pipelines. Profiles: EN 16931, XRechnung, Basic, Minimum.
                            </Card>
                            <Card icon={<IArrows />} title="Credit notes and corrections">
                                Type codes 380, 381 and 384. Send kind CREDIT and the XML becomes a credit note while
                                your template switches its own title.
                            </Card>
                            <Card icon={<IPercent />} title="Every relevant VAT category">
                                Standard and zero rate, exempt, reverse charge, intra-community supply and export, each
                                with the exemption reason the law requires. Cross-border invoices work.
                            </Card>
                            <Card icon={<ITag />} title="Discounts, surcharges, shipping">
                                Document level allowances and charges, folded into every per-rate VAT basis so the
                                totals always balance.
                            </Card>
                            <Card icon={<ICoins />} title="Prepayments and rounding">
                                Prepaid and rounding amounts flow into the amount due, checked by the same rules the
                                official validators apply.
                            </Card>
                            <Card icon={<IInbox />} title="Receiving, not just sending">
                                Receiving e-invoices has been mandatory since January 2025. Post an incoming PDF or XML
                                to the parse endpoint and get structured JSON back, plus an audit of what the sender
                                claimed.
                            </Card>
                        </div>

                        <div className="abt-guarantee">
                            <h3>The compliance guarantee</h3>
                            <p>
                                Totals and per-rate VAT amounts are computed from the line items, so the EN 16931
                                calculation rules hold by construction. Before any invoice leaves the API it runs through
                                a preflight, and if the data violates a rule the generation fails with the exact rule
                                list rather than emitting a broken invoice.
                            </p>
                        </div>

                        <div className="abt-checker">
                            <div className="abt-checker-icon"><IGlobe /></div>
                            <div>
                                <h3>Free tool: E-Rechnung pruefen</h3>
                                <p>Drop any invoice PDF or XML into the public checker and see instantly whether it is a valid e-invoice. No login, nothing is stored.</p>
                            </div>
                            <button className="abt-checker-btn" onClick={onOpenChecker}>Open the checker</button>
                        </div>

                        <h2 className="abt-h2">Get started in three steps</h2>
                        <ol className="abt-steps">
                            <li><b>Open a template</b> and switch to the E-Invoice tab in the right panel.</li>
                            <li><b>Enable e-invoice</b>, pick a profile, map your fields, and run the compliance check against your sample data.</li>
                            <li><b>Call the API</b> and receive the PDF/A-3b with the XML inside, or the raw XML.</li>
                        </ol>
                    </section>

                    {/* ── 4. API ──────────────────────────────────────── */}
                    <section ref={bind('api')}>
                        <h2 className="abt-h1">API and integration</h2>
                        <p className="abt-lead">
                            A small REST surface. Send data, get documents. The Try in Postman tab inside the designer
                            builds a ready to paste request for the template you are looking at, including your key.
                        </p>

                        <div className="abt-api">
                            <div className="abt-api-row">
                                <span className="abt-verb">POST</span>
                                <code>/api/v1/templates/{'{'}template{'}'}/generate</code>
                                <p>Render a document. Returns the PDF as base64, plus the e-invoice XML and preflight report when e-invoicing is on.</p>
                            </div>
                            <div className="abt-api-row">
                                <span className="abt-verb">POST</span>
                                <code>/api/v1/templates/{'{'}template{'}'}/einvoice.xml</code>
                                <p>The EN 16931 XML on its own, without the PDF wrapper. For portal and Peppol pipelines.</p>
                            </div>
                            <div className="abt-api-row">
                                <span className="abt-verb">POST</span>
                                <code>/api/v1/einvoice/parse</code>
                                <p>The receiving side. Send an incoming PDF or XML, get structured JSON and an EN 16931 audit.</p>
                            </div>
                            <div className="abt-api-row">
                                <span className="abt-verb">POST</span>
                                <code>/api/v1/templates/{'{'}template{'}'}/validate</code>
                                <p>Check a payload against a template's bindings before you generate anything.</p>
                            </div>
                            <div className="abt-api-row">
                                <span className="abt-verb">POST</span>
                                <code>/api/v1/einvoice/check</code>
                                <p>Stateless EN 16931 preflight for a mapping and a payload. Powers the designer's compliance check.</p>
                            </div>
                        </div>

                        <h2 className="abt-h2">Fits the systems you already run</h2>
                        <p className="abt-p">
                            The API is plain JSON over HTTP, so an SAP CPI iFlow, a .NET service or a cron job all talk
                            to it the same way. Documents are addressed by name, so your caller stays stable while the
                            template evolves. Data can arrive from several sources at once, which matters when the header
                            comes from one system and the line items from another.
                        </p>
                    </section>

                    {/* ── 5. Architecture ─────────────────────────────── */}
                    <section ref={bind('architecture')}>
                        <h2 className="abt-h1">Architecture and security</h2>

                        <div className="abt-grid">
                            <Card icon={<ILock />} title="Stateless by design">
                                Generated documents are returned in the response and never stored. There is no archive of
                                your customers' invoices sitting on our disk, which keeps the GDPR surface small and the
                                deployment simple.
                            </Card>
                            <Card icon={<IServer />} title="No Chromium needed">
                                The default engine draws PDFs directly, so there is no headless browser to install or
                                keep patched. It runs on shared hosting, in a container, or on a laptop.
                            </Card>
                            <Card icon={<IGrid />} title="Tenant isolation">
                                Templates, assets, rules and logs are scoped per tenant. API keys map to a tenant, so one
                                deployment can serve several customers or several teams.
                            </Card>
                            <Card icon={<IShield />} title="Hardened where it counts">
                                External data sources are fetched through a guard that blocks private network ranges.
                                Uploads are size limited. Public endpoints are rate limited and write nothing.
                            </Card>
                        </div>

                        <h2 className="abt-h2">Horizontal by default</h2>
                        <p className="abt-p">
                            Because generation holds no state, you scale it by adding processes. Everything durable lives
                            in MySQL: templates, versions, assets, rules and the generation log. Back that up and you
                            have backed up the system.
                        </p>

                        <div className="abt-end">
                            <button className="abt-back" onClick={onBack}>&larr; Back to templates</button>
                        </div>
                    </section>

                </div>
            </div>
        </div>
    );
}
