import { useEffect, useState } from 'react';

/** The name of the product and the logo, which changes with the theme. */

export const PRODUCT_NAME = 'PrintFlow';

/** Follows <html data-theme>. */
function useThemeAttr(): string {
  const read = () => document.documentElement.getAttribute('data-theme') || 'light';
  const [theme, setTheme] = useState(read);
  useEffect(() => {
    const seen = new MutationObserver(() => setTheme(read()));
    seen.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => seen.disconnect();
  }, []);
  return theme;
}

export function BrandLogo() {
  const file = useThemeAttr() === 'dark' ? 'logo_light.svg' : 'logo.svg';
  return <span className="brand"><img key={file} src={`${import.meta.env.BASE_URL}${file}`} alt="Invasoft" onError={(e) => { e.currentTarget.style.display = 'none'; }} /><b>{PRODUCT_NAME}</b></span>;
}

/** The four squares of the Invasoft logo. */
export const LogoMark = () => (
  <svg className="logo-mark" width="20" height="20" viewBox="0 0 18 18" aria-hidden="true">
    <rect width="8" height="8" rx="1.2" /><rect x="10" width="8" height="8" rx="1.2" className="gold" /><rect y="10" width="8" height="8" rx="1.2" /><rect x="10" y="10" width="8" height="8" rx="1.2" />
  </svg>
);
