import { useEffect, useRef, useState } from 'react';

/** "About the product" dropdown in the home toolbar. Each item opens the About
 *  page at the matching section; the last item links to the public checker. */

export type AboutSection = 'overview' | 'designer' | 'einvoice' | 'api' | 'architecture';

const ic = {
    width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.4,
    strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const
};
const IconInfo = () => (<svg {...ic}><circle cx="8" cy="8" r="6.4" /><path d="M8 7.2v4M8 4.9v.1" /></svg>);
const IconChevron = ({ open }: { open: boolean }) => (
    <svg {...ic} width={12} height={12} style={{ transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .15s' }}>
        <path d="M3.5 6l4.5 4.5L12.5 6" />
    </svg>
);
const IconSpark = () => (<svg {...ic}><path d="M8 2l1.5 3.9L13.5 7.4 9.5 8.9 8 12.8 6.5 8.9 2.5 7.4 6.5 5.9z" /></svg>);
const IconPen = () => (<svg {...ic}><path d="M11.2 2.6l2.2 2.2-8 8-3 .8.8-3z" /><path d="M10 3.8l2.2 2.2" /></svg>);
const IconShield = () => (<svg {...ic}><path d="M8 1.8l4.8 1.7v3.4c0 2.9-2 5-4.8 5.9-2.8-.9-4.8-3-4.8-5.9V3.5z" /><path d="M6 7.6l1.5 1.5 2.7-3" /></svg>);
const IconPlug = () => (<svg {...ic}><path d="M6 2v3.2M10 2v3.2M4.4 5.4h7.2v2.2a3.6 3.6 0 01-3.6 3.6 3.6 3.6 0 01-3.6-3.6z" /><path d="M8 11.4V14" /></svg>);
const IconLayers = () => (<svg {...ic}><path d="M8 2.2l5.6 2.9L8 8 2.4 5.1z" /><path d="M2.4 8.4L8 11.3l5.6-2.9M2.4 11.4L8 14.3l5.6-2.9" /></svg>);
const IconExternal = () => (<svg {...ic}><path d="M9 3h4v4M13 3L7.5 8.5M11.5 9.5V13H3V4.5h3.5" /></svg>);

const ITEMS: { key: AboutSection; label: string; desc: string; icon: () => JSX.Element }[] = [
    { key: 'overview', label: 'What is PrintFlow', desc: 'The product in one page', icon: IconSpark },
    { key: 'designer', label: 'Designer and templates', desc: 'Build documents visually', icon: IconPen },
    { key: 'einvoice', label: 'E-Invoicing', desc: 'ZUGFeRD, XRechnung, EN 16931', icon: IconShield },
    { key: 'api', label: 'API and integration', desc: 'Generate from your systems', icon: IconPlug },
    { key: 'architecture', label: 'Architecture and security', desc: 'Stateless, self-hostable', icon: IconLayers }
];

export function AboutMenu({ onOpen, onOpenChecker }: { onOpen: (section: AboutSection) => void; onOpenChecker: () => void }) {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!open) return;
        const close = (e: PointerEvent) => {
            if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('pointerdown', close);
        return () => document.removeEventListener('pointerdown', close);
    }, [open]);

    return (
        <div className="aboutmenu" ref={ref}>
            <button
                className={`about-btn${open ? ' open' : ''}`}
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen((o) => !o)}
            >
                <IconInfo />
                <span>About the product</span>
                <IconChevron open={open} />
            </button>

            {open && (
                <div className="about-pop" role="menu">
                    <div className="menu-sec">Learn about PrintFlow</div>
                    {ITEMS.map((it) => {
                        const Icon = it.icon;
                        return (
                            <button
                                key={it.key}
                                className="about-item"
                                role="menuitem"
                                onClick={() => { setOpen(false); onOpen(it.key); }}
                            >
                                <span className="about-item-icon"><Icon /></span>
                                <span className="about-item-text">
                                    <b>{it.label}</b>
                                    <small>{it.desc}</small>
                                </span>
                            </button>
                        );
                    })}
                    <div className="menu-div" />
                    <button
                        className="about-item"
                        role="menuitem"
                        onClick={() => { setOpen(false); onOpenChecker(); }}
                    >
                        <span className="about-item-icon"><IconExternal /></span>
                        <span className="about-item-text">
                            <b>Free e-invoice checker</b>
                            <small>Validate any invoice, no login</small>
                        </span>
                    </button>
                </div>
            )}
        </div>
    );
}
