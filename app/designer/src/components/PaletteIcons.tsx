/** Crisp inline-SVG icons for the palette. All use currentColor so they inherit
 *  the palette icon color and adapt to light/dark. 16×16 viewBox, drawn to sit
 *  centered inside the icon chip (no baseline/descender clipping). */
import type { JSX } from 'react';

const S = (children: JSX.Element) => (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
        {children}
    </svg>
);

/* ── Window icons ─────────────────────────────────────────────────────── */
const header = S(<><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><rect x="1.5" y="2.5" width="13" height="4" rx="1.5" fill="currentColor" stroke="none" /></>);
const footer = S(<><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><rect x="1.5" y="9.5" width="13" height="4" rx="1.5" fill="currentColor" stroke="none" /></>);
const table = S(<><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><path d="M1.5 6.5h13M6 6.5v7M10.5 6.5v7" /></>);
const totals = S(<><rect x="1.5" y="2" width="13" height="12" rx="1.5" /><path d="M5 5h6L7.5 8 11 11H5" /></>);
const subform = S(<><rect x="3.5" y="1.5" width="11" height="11" rx="1.5" /><rect x="1.5" y="3.5" width="11" height="11" rx="1.5" fill="var(--panel,#fff)" /></>);
const freeSection = S(<rect x="1.5" y="2.5" width="13" height="11" rx="1.5" strokeDasharray="2.6 2" />);

/* ── Content icons ────────────────────────────────────────────────────── */
const text = S(<><path d="M3 4h10M8 4v9M6 13h4" /></>);
const value = S(<><path d="M2.5 8h11" /><path d="M4 5l-1 6M12 5l-1 6" /><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" opacity="0.35" /></>);
const image = S(<><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><circle cx="5.5" cy="6" r="1.2" /><path d="M2.5 12l3.5-3.5 3 2.5 2.5-2 3 3" /></>);
const currentDate = S(<><rect x="1.5" y="3" width="13" height="11" rx="1.5" /><path d="M1.5 6.5h13M5 1.5v3M11 1.5v3" /></>);
const pageNumber = S(<><rect x="1.5" y="1.5" width="13" height="13" rx="1.5" /><path d="M7 5v6M6 5h1M6 11h2" /></>);

/* ── Shape icons ──────────────────────────────────────────────────────── */
const rectangle = S(<rect x="1.5" y="3.5" width="13" height="9" rx="1" />);
const ellipse = S(<ellipse cx="8" cy="8" rx="6.5" ry="4.5" />);
const triangle = S(<path d="M8 2.5L14 13H2z" />);
const polygon = S(<path d="M8 1.8l5.4 3.1v6.2L8 14.2 2.6 11.1V4.9z" />);
const arrow = S(<><path d="M2 8h11" /><path d="M9.5 4.5L13 8l-3.5 3.5" /></>);
const line = S(<path d="M2 12L14 4" />);
const divider = S(<><path d="M2 8h12" /><circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none" /></>);
const callout = S(<><rect x="1.5" y="2.5" width="13" height="8" rx="1.5" /><path d="M5 10.5L4 13.5 7.5 10.5" /></>);

/* ── Code icons ───────────────────────────────────────────────────────── */
const qr = S(<><rect x="1.5" y="1.5" width="5" height="5" rx="0.5" /><rect x="9.5" y="1.5" width="5" height="5" rx="0.5" /><rect x="1.5" y="9.5" width="5" height="5" rx="0.5" /><path d="M9.5 9.5h2v2M14 9.5v5M11.5 14h-2" /></>);
const barcode = S(<path d="M2 3.5v9M4.5 3.5v9M6 3.5v9M8.5 3.5v9M10 3.5v9M12 3.5v9M14 3.5v9" />);

/* ── Page décor icons ─────────────────────────────────────────────────── */
const watermark = S(<><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" opacity="0.4" /><path d="M4.5 11L11.5 5" opacity="0.7" /></>);
const signature = S(<><path d="M2 11c2 0 2.5-5 4-5s1 4 2.5 4 2-3 3.5-3" /><path d="M2.5 13.5h11" /></>);
const background = S(<><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><path d="M1.5 2.5l13 11M8 2.5l6.5 5.5M1.5 8l6.5 5.5" opacity="0.4" /></>);
const pageBorder = S(<><rect x="1.5" y="1.5" width="13" height="13" rx="1" /><rect x="4" y="4" width="8" height="8" rx="0.5" strokeDasharray="1.8 1.6" /></>);

export const WINDOW_ICON_SVGS: Record<string, JSX.Element> = {
    HEADER: header, FOOTER: footer, TABLE: table, TOTALS: totals, SUBFORM: subform, FREE_SECTION: freeSection
};

export const ELEMENT_ICON_SVGS: Record<string, JSX.Element> = {
    TEXT: text, VALUE: value, IMAGE: image, CURRENT_DATE: currentDate, PAGE_NUMBER: pageNumber,
    RECTANGLE: rectangle, ELLIPSE: ellipse, TRIANGLE: triangle, POLYGON: polygon, ARROW: arrow, LINE: line, DIVIDER: divider, CALLOUT: callout,
    QR_CODE: qr, BARCODE: barcode,
    WATERMARK: watermark, SIGNATURE: signature, BACKGROUND: background, PAGE_BORDER: pageBorder
};