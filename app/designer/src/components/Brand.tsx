/** Shared branding: the theme-aware Invasoft logo and the product footer.
 *  Used on the start page and inside the designer so branding stays consistent. */

import { useEffect, useState } from 'react';

export const PRODUCT_NAME = 'PrintFlow';
export const PRODUCT_TAGLINE = 'Design layouts, connect data, generate PDFs.';
export const PRODUCT_DESCRIPTION =
    'A drag-and-drop form designer and PDF generation API for SAP BTP and business documents.';

/** Tracks <html data-theme> so the logo can swap without prop-drilling. */
function useThemeAttr(): string {
    const read = () =>
        (typeof document !== 'undefined' &&
            document.documentElement.getAttribute('data-theme')) || 'light';
    const [theme, setTheme] = useState<string>(read);
    useEffect(() => {
        const el = document.documentElement;
        const obs = new MutationObserver(() => setTheme(read()));
        obs.observe(el, { attributes: true, attributeFilter: ['data-theme'] });
        setTheme(read());
        return () => obs.disconnect();
    }, []);
    return theme;
}

export function BrandLogo({ showName = true }: { showName?: boolean }) {
    const theme = useThemeAttr();
    const file = theme === 'dark' ? 'logo_light.svg' : 'logo.svg';
    return (
        <span className="brand">
            <img
                key={file}
                className="brand-logo"
                src={`${import.meta.env.BASE_URL}${file}`}
                alt="Invasoft"
                onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
            />
            {showName && <span className="brand-name">{PRODUCT_NAME}</span>}
        </span>
    );
}

export function AppFooter() {
    return (
        <footer className="app-footer">
            <span>{PRODUCT_NAME} · a product of <strong><a href="https://invasoft.io" target="_blank" rel="noreferrer">Invasoft</a></strong></span>
        </footer>
    );
}
