/** Small inline SVG icons (stroke = currentColor) for the app shell.
 *  Kept as components so buttons stay crisp at any DPI — no emoji, no glyph fonts. */

const base = {
    width: 16,
    height: 16,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const
};

export const IconUpload = () => (
    <svg {...base}><path d="M8 10V2.5M5 5l3-2.8L11 5M2.5 10.5v2A1.5 1.5 0 0 0 4 14h8a1.5 1.5 0 0 0 1.5-1.5v-2" /></svg>
);

/** A proper cog (toothed gear), not a sun. */
export const IconGear = () => (
    <svg {...base}>
        <path d="M6.7 1.7h2.6l.33 1.62c.43.16.84.38 1.2.66l1.57-.56 1.3 2.26-1.24 1.06a4.9 4.9 0 0 1 0 1.42l1.24 1.06-1.3 2.26-1.57-.56c-.36.28-.77.5-1.2.66l-.33 1.62H6.7l-.33-1.62a4.9 4.9 0 0 1-1.2-.66l-1.57.56-1.3-2.26 1.24-1.06a4.9 4.9 0 0 1 0-1.42L2.3 5.68l1.3-2.26 1.57.56c.36-.28.77-.5 1.2-.66z" />
        <circle cx="8" cy="8" r="2.1" />
    </svg>
);

export const IconSun = () => (
    <svg {...base}>
        <circle cx="8" cy="8" r="2.4" />
        <path d="M8 1.6v1.8M8 12.6v1.8M1.6 8h1.8M12.6 8h1.8M3.5 3.5l1.3 1.3M11.2 11.2l1.3 1.3M12.5 3.5l-1.3 1.3M4.8 11.2l-1.3 1.3" />
    </svg>
);

export const IconMoon = () => (
    <svg {...base}><path d="M13.4 9.7A5.7 5.7 0 1 1 6.3 2.6a4.5 4.5 0 0 0 7.1 7.1z" /></svg>
);

export const IconCheck = () => (
    <svg {...base}><path d="M3 8.6l3.1 3.1 6.9-7.4" /></svg>
);

/** Sliders / preferences — used for the app menu so it's distinct from the template cog. */
export const IconSliders = () => (
    <svg {...base}>
        <path d="M2.5 4.5h7M12 4.5h1.5M2.5 11.5h1.5M6.5 11.5h7" />
        <circle cx="10.5" cy="4.5" r="1.6" />
        <circle cx="5" cy="11.5" r="1.6" />
    </svg>
);

export const IconUndo = () => (
    <svg {...base}><path d="M6 4.5L2.8 7.6 6 10.7M2.9 7.6h6.6a3.5 3.5 0 0 1 0 7H6.5" /></svg>
);

export const IconRedo = () => (
    <svg {...base}><path d="M10 4.5l3.2 3.1L10 10.7M13.1 7.6H6.5a3.5 3.5 0 0 0 0 7h3" /></svg>
);

export const IconPaint = () => (
    <svg {...base}><path d="M13.3 2.7L7 9l-1.4-1.4L11.9 1.3zM5.6 7.6l-.9.9a2 2 0 0 0-.5.9l-.5 2 2-.5a2 2 0 0 0 .9-.5l.9-.9zM4 12.5c-.6.6-1.5.6-2 .3.4.4 1.1 1 2.2.9" /></svg>
);

/* Align an element within its window (edge/center snapping) */
export const IconAlignLeft = () => (
    <svg {...base}><path d="M2.5 2v12" /><rect x="4.5" y="4" width="7" height="3" rx="0.6" /><rect x="4.5" y="9" width="4.5" height="3" rx="0.6" /></svg>
);
export const IconAlignCenterH = () => (
    <svg {...base}><path d="M8 2v12" /><rect x="3.5" y="4" width="9" height="3" rx="0.6" /><rect x="5.25" y="9" width="5.5" height="3" rx="0.6" /></svg>
);
export const IconAlignRight = () => (
    <svg {...base}><path d="M13.5 2v12" /><rect x="4.5" y="4" width="7" height="3" rx="0.6" /><rect x="7" y="9" width="4.5" height="3" rx="0.6" /></svg>
);
export const IconAlignTop = () => (
    <svg {...base}><path d="M2 2.5h12" /><rect x="4" y="4.5" width="3" height="7" rx="0.6" /><rect x="9" y="4.5" width="3" height="4.5" rx="0.6" /></svg>
);
export const IconAlignMiddleV = () => (
    <svg {...base}><path d="M2 8h12" /><rect x="4" y="3.5" width="3" height="9" rx="0.6" /><rect x="9" y="5.25" width="3" height="5.5" rx="0.6" /></svg>
);
export const IconAlignBottom = () => (
    <svg {...base}><path d="M2 13.5h12" /><rect x="4" y="4.5" width="3" height="7" rx="0.6" /><rect x="9" y="7" width="3" height="4.5" rx="0.6" /></svg>
);

/* Z-order / arrange */
export const IconToFront = () => (
    <svg {...base}><rect x="2.5" y="2.5" width="7" height="7" rx="1" /><rect x="6.5" y="6.5" width="7" height="7" rx="1" fill="currentColor" fillOpacity="0.16" /></svg>
);
export const IconToBack = () => (
    <svg {...base}><rect x="6.5" y="6.5" width="7" height="7" rx="1" /><rect x="2.5" y="2.5" width="7" height="7" rx="1" fill="currentColor" fillOpacity="0.16" /></svg>
);
export const IconForward = () => (
    <svg {...base}><path d="M8 13V4M4.5 7.5L8 4l3.5 3.5" /></svg>
);
export const IconBackward = () => (
    <svg {...base}><path d="M8 3v9M4.5 8.5L8 12l3.5-3.5" /></svg>
);

export const IconCopy = () => (
    <svg {...base}><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" /><path d="M10.5 5.5v-2A1.5 1.5 0 0 0 9 2H4a1.5 1.5 0 0 0-1.5 1.5v5A1.5 1.5 0 0 0 4 10h1.5" /></svg>
);

export const IconTrash = () => (
    <svg {...base}><path d="M2.5 4h11M6.5 4V2.8A.8.8 0 0 1 7.3 2h1.4a.8.8 0 0 1 .8.8V4M4 4l.7 9a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L12 4M6.6 7v4M9.4 7v4" /></svg>
);

export const IconPencil = () => (
    <svg {...base}><path d="M9.8 2.8l3.4 3.4L5.6 13.8l-3.8.4.4-3.8zM8.6 4l3.4 3.4" /></svg>
);

export const IconRename = () => (
    <svg {...base}><path d="M6 2.5h4M8 2.5v11M6 13.5h4M2 5.5h2.5M2 10.5h2.5M11.5 5.5H14M11.5 10.5H14" /></svg>
);

export const IconChart = () => (
    <svg {...base}><path d="M2.5 13.5h11M4.5 13V9M8 13V5M11.5 13V7" /></svg>
);

export const IconSearch = () => (
    <svg {...base}><circle cx="7" cy="7" r="4.4" /><path d="M13.6 13.6l-3.3-3.3" /></svg>
);

export const IconPlus = () => (
    <svg {...base}><path d="M8 3v10M3 8h10" /></svg>
);

export const IconDoc = () => (
    <svg {...base}><path d="M4 1.8h5.2L12.5 5v9.2a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1z" /><path d="M9 1.8V5h3.3M6 8h4M6 10.5h4" /></svg>
);
/* ── Document-type thumbnails ──────────────────────────────────────────
 *  Larger 26px glyphs for the template-list cards. Colour comes from the
 *  wrapping element's `color` (currentColor), set per type in App.tsx, so
 *  each document type catches the eye. Shape = a document silhouette plus
 *  a motif that reads at a glance. */

const docBase = {
    width: 26,
    height: 26,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const
};

/** INVOICE — a bill with a currency mark. */
export const IconTypeInvoice = () => (
    <svg {...docBase}>
        <path d="M6 2.5h8.5L18 6v13.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z" />
        <path d="M14 2.5V6h3.6" />
        <path d="M12 9.2v6.6M10.2 10.3h2.6a1.2 1.2 0 0 1 0 2.4h-1.6a1.2 1.2 0 0 0 0 2.4h2.6" />
    </svg>
);

/** PURCHASE_ORDER — a document with a checklist. */
export const IconTypePurchaseOrder = () => (
    <svg {...docBase}>
        <path d="M6 2.5h8.5L18 6v13.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z" />
        <path d="M14 2.5V6h3.6" />
        <path d="M8 10.5l1.3 1.3 2.2-2.4M8 15.2l1.3 1.3 2.2-2.4M13.4 10.4h2.2M13.4 15.1h2.2" />
    </svg>
);

/** DELIVERY_NOTE — a shipping package. */
export const IconTypeDeliveryNote = () => (
    <svg {...docBase}>
        <path d="M12 3.2l7 3.8v7.8l-7 3.8-7-3.8V7z" />
        <path d="M5 7l7 3.8L19 7M12 10.8V18.6" />
        <path d="M8.5 5.1l7 3.8" />
    </svg>
);

/** QUOTATION — a document with a price tag. */
export const IconTypeQuotation = () => (
    <svg {...docBase}>
        <path d="M6 2.5h8.5L18 6v13.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z" />
        <path d="M14 2.5V6h3.6" />
        <path d="M14.6 10.4l-4.2 4.2a1.2 1.2 0 0 1-1.7 0l-1.5-1.5a1.2 1.2 0 0 1 0-1.7l4.2-4.2h3.2z" />
        <circle cx="12.4" cy="9.6" r="0.7" fill="currentColor" stroke="none" />
    </svg>
);

/** REPORT — a document with a bar chart. */
export const IconTypeReport = () => (
    <svg {...docBase}>
        <path d="M6 2.5h8.5L18 6v13.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z" />
        <path d="M14 2.5V6h3.6" />
        <path d="M8 16.5V13M11.5 16.5V10M15 16.5v-2.2" />
    </svg>
);

/** CERTIFICATE — an award seal with a ribbon. */
export const IconTypeCertificate = () => (
    <svg {...docBase}>
        <circle cx="12" cy="9.2" r="5.2" />
        <path d="M12 6.4l.9 1.8 2 .3-1.45 1.4.34 2-1.79-.94-1.79.94.34-2L9.1 8.5l2-.3z" />
        <path d="M9.3 13.8L7.6 21l4.4-2.3L16.4 21l-1.7-7.2" />
    </svg>
);

/** Generic fallback — a plain document (unknown/empty type). */
export const IconTypeGeneric = () => (
    <svg {...docBase}>
        <path d="M6 2.5h8.5L18 6v13.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z" />
        <path d="M14 2.5V6h3.6M8 10h8M8 13h8M8 16h5" />
    </svg>
);
