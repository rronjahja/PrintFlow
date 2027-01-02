import { useEffect, useRef, useState } from 'react';
import * as api from '../core/api';
import { useLang, type Lang } from '../core/i18n';
import { useKit } from '../core/kit';
import type { AboutSection } from '../core/route';
import { Thumb } from './Thumb';

/** What PrintFlow is and how it works. The texts are written in both languages here, not word by word. */

interface Part { title: string; lead: string; facts?: [string, string][]; more?: string[]; calls?: [string, string][]; steps?: string[]; checker?: [string, string]; designs?: string[] }
const TEXTS: Record<Lang, { back: string; parts: Record<AboutSection, Part> }> = {
  en: {
    back: 'Templates',
    parts: {
      overview: {
        title: 'What PrintFlow does', designs: ['invoice-modern', 'shipping-label', 'certificate', 'delivery-note'],
        lead: 'PrintFlow separates how a document looks from the system that needs it. You draw the page in the designer. Your system sends its data and receives the finished PDF.',
        more: ['Without it the layout usually sits in the code of the ERP system: a new footer becomes a ticket for a developer, and every customer who wants something different becomes another copy of a program.'],
        facts: [['Designer', 'Drag texts, tables, pictures, codes and fields of your data onto the page. What you see is what is printed.'], ['API', 'One request for each document. Templates have versions, so a change never surprises a running system.'], ['E-invoices', 'ZUGFeRD and XRechnung from the same template, checked against EN 16931 before they leave the API.'], ['Your own server', 'Node.js and MySQL are enough: on shared hosting, in a container or in your own network.']]
      },
      designer: {
        title: 'Designing', lead: 'No template language and no programming. Somebody who can use a presentation program can also change an invoice.',
        facts: [['Beginning', 'Ready designs for invoices, quotations, delivery notes, letters, labels and certificates, in German and English. Or an empty page, or a PDF you already use.'], ['Tables and lists', 'Tables continue on the next page and repeat their header. A list can also be printed as cards, with one free design for each entry.'], ['Data', 'Load an example from a file, a web address or an SAP OData service. Its fields are then dragged onto the page.'], ['Conditions', 'Show something only when it applies, color overdue amounts red, use another logo for another company.'], ['Colors and fonts', 'Change a color in one place and the whole document follows. Twelve fonts are included, and you can add your own.'], ['Versions', 'You work on a draft while the published version stays in use. Earlier versions can be opened and compared.']]
      },
      einvoice: {
        title: 'E-invoices', lead: 'One template, one file: the PDF looks the way you designed it, and contains the same invoice as data that accounting software reads by itself.',
        more: ['Since 1 January 2027 companies in Germany with a turnover of more than 800,000 euros in the previous year have to issue invoices to other companies in Germany as e-invoices. From 1 January 2028 this applies to all companies. Exceptions include small businesses (section 19 UStG), invoices of up to 250 euros and travel tickets. Receiving e-invoices must have been possible for every company since 2025.'],
        facts: [['Formats', 'ZUGFeRD 2.3, which is the same as Factur-X 1.0.7, and XRechnung 3.0. As PDF/A-3b with the XML inside, or the XML alone.'], ['Checked', 'The output is checked with veraPDF, the KoSIT validator and Mustang. Before every invoice PrintFlow applies the rules of EN 16931 itself: incorrect data produces a list of errors, not an invoice.'], ['Covered', 'Credit notes and corrections, reverse charge, deliveries within the EU, exports, exemptions, discounts, surcharges, payments in advance and rounding.'], ['Receiving', 'The API also reads incoming invoices. It turns a PDF or XML into structured data and reports what is wrong with it.']],
        steps: ['Open a template and choose the tab "E-invoice" on the right.', 'Switch it on and choose which fields of your data belong to the invoice. The check runs by itself.', 'Publish. From then on the API returns the PDF with the XML inside.'], checker: ['Check an invoice you have received, without a login. Nothing is stored.', 'Check an e-invoice']
      },
      api: {
        title: 'API', lead: 'JSON over HTTPS. SAP, .NET, a shop or a script all use it the same way. The tab "API" in the designer shows the complete request for Postman, ABAP, JavaScript and PowerShell.',
        calls: [['/api/v1/templates/{name}/generate', 'Creates a document. The PDF comes back as Base64; with an e-invoice also the XML and the result of the check.'], ['/api/v1/templates/{name}/einvoice.xml', 'Only the XML of the e-invoice, without the PDF.'], ['/api/v1/templates/{name}/validate', 'Checks whether the data has everything the template needs, without creating a document.'], ['/api/v1/einvoice/parse', 'Reads an incoming e-invoice (PDF or XML) and checks it.'], ['/api/v1/einvoice/check', 'Checks data against EN 16931 before an invoice is created.']]
      },
      architecture: {
        title: 'Operation and security', lead: 'PrintFlow is a Node.js program with a MySQL database. It can be operated by you or by us.',
        facts: [['Nothing is kept', 'Documents are returned in the answer and not stored. The database holds templates with their sample data, pictures, and a log of the calls without the contents of the documents.'], ['Separate workspaces', 'Every key has its own templates, files, rules and logs.'], ['No browser on the server', 'The PDFs are drawn directly. There is no Chromium that has to be installed and kept up to date.'], ['Protected access', 'Addresses data is loaded from are checked, so that internal networks cannot be reached. Uploads are limited in size, public functions in number.'], ['Backup', 'Everything permanent is in the database. Whoever backs it up has backed up everything.']]
      }
    }
  },
  de: {
    back: 'Vorlagen',
    parts: {
      overview: {
        title: 'Was PrintFlow macht', designs: ['invoice-modern', 'shipping-label', 'certificate', 'delivery-note'],
        lead: 'PrintFlow trennt das Aussehen eines Dokuments von dem System, das es braucht. Sie zeichnen die Seite im Designer. Ihr System sendet seine Daten und erhält die fertige PDF.',
        more: ['Ohne PrintFlow steckt das Layout meist im Code des ERP-Systems: Eine neue Fußzeile wird zum Ticket für die Entwicklung, und jeder Kunde mit einem Sonderwunsch zu einer weiteren Kopie eines Programms.'],
        facts: [['Designer', 'Texte, Tabellen, Bilder, Codes und Felder Ihrer Daten auf die Seite ziehen. Gedruckt wird, was Sie sehen.'], ['API', 'Eine Anfrage je Dokument. Vorlagen haben Versionen, eine Änderung überrascht also nie ein laufendes System.'], ['E-Rechnungen', 'ZUGFeRD und XRechnung aus derselben Vorlage, geprüft nach EN 16931, bevor sie die API verlassen.'], ['Ihr eigener Server', 'Node.js und MySQL genügen: auf einem Webhosting, in einem Container oder im eigenen Netz.']]
      },
      designer: {
        title: 'Gestalten', lead: 'Keine Vorlagensprache, kein Programmieren. Wer ein Präsentationsprogramm bedienen kann, kann auch eine Rechnung ändern.',
        facts: [['Der Anfang', 'Fertige Entwürfe für Rechnungen, Angebote, Lieferscheine, Briefe, Etiketten und Urkunden, auf Deutsch und Englisch. Oder eine leere Seite, oder eine PDF, die Sie schon verwenden.'], ['Tabellen und Listen', 'Tabellen laufen auf der nächsten Seite weiter und wiederholen ihre Kopfzeile. Eine Liste kann auch in Form von Karten gedruckt werden, mit einem freien Entwurf je Eintrag.'], ['Daten', 'Ein Beispiel aus einer Datei, von einer Webadresse oder aus einem SAP-OData-Dienst laden. Die Felder werden dann auf die Seite gezogen.'], ['Bedingungen', 'Etwas nur zeigen, wenn es zutrifft, überfällige Beträge rot färben, für eine andere Firma ein anderes Logo verwenden.'], ['Farben und Schriften', 'Eine Farbe an einer Stelle ändern, und das ganze Dokument folgt. Zwölf Schriften sind dabei, eigene lassen sich ergänzen.'], ['Versionen', 'Sie arbeiten an einem Entwurf, während die veröffentlichte Version in Gebrauch bleibt. Frühere Versionen lassen sich öffnen und vergleichen.']]
      },
      einvoice: {
        title: 'E-Rechnungen', lead: 'Eine Vorlage, eine Datei: Die PDF sieht aus, wie Sie sie gestaltet haben, und enthält dieselbe Rechnung als Daten, die eine Buchhaltungssoftware selbst einliest.',
        more: ['Seit dem 1. Januar 2027 müssen Unternehmen in Deutschland, deren Umsatz im Vorjahr über 800.000 Euro lag, Rechnungen an andere inländische Unternehmen als E-Rechnung ausstellen. Ab dem 1. Januar 2028 gilt das für alle Unternehmen. Ausgenommen sind unter anderem Kleinunternehmer (§ 19 UStG), Rechnungen bis 250 Euro und Fahrausweise. E-Rechnungen empfangen können muss jedes Unternehmen schon seit 2025.'],
        facts: [['Formate', 'ZUGFeRD 2.3, identisch mit Factur-X 1.0.7, und XRechnung 3.0. Als PDF/A-3b mit dem XML darin oder nur das XML.'], ['Geprüft', 'Die Ausgabe wird mit veraPDF, dem KoSIT-Validator und Mustang geprüft. Vor jeder Rechnung wendet PrintFlow selbst die Regeln der EN 16931 an: Fehlerhafte Daten ergeben eine Liste der Fehler, keine Rechnung.'], ['Abgedeckt', 'Gutschriften und Korrekturen, Reverse Charge, innergemeinschaftliche Lieferungen, Ausfuhren, Steuerbefreiungen, Rabatte, Zuschläge, Anzahlungen und Rundungen.'], ['Empfangen', 'Die API liest auch eingehende Rechnungen. Aus einer PDF oder einem XML macht sie strukturierte Daten und meldet, was daran nicht stimmt.']],
        steps: ['Eine Vorlage öffnen und rechts den Reiter "E-Rechnung" wählen.', 'Einschalten und festlegen, welche Felder Ihrer Daten zur Rechnung gehören. Geprüft wird von selbst.', 'Veröffentlichen. Von da an liefert die API die PDF mit dem XML darin.'], checker: ['Prüfen Sie eine Rechnung, die Sie erhalten haben, ohne Anmeldung. Nichts wird gespeichert.', 'E-Rechnung prüfen']
      },
      api: {
        title: 'API', lead: 'JSON über HTTPS. SAP, .NET, ein Shop oder ein Skript verwenden sie auf dieselbe Weise. Der Reiter "API" im Designer zeigt die vollständige Anfrage für Postman, ABAP, JavaScript und PowerShell.',
        calls: [['/api/v1/templates/{name}/generate', 'Erstellt ein Dokument. Die PDF kommt Base64-codiert zurück, bei einer E-Rechnung auch das XML und das Ergebnis der Prüfung.'], ['/api/v1/templates/{name}/einvoice.xml', 'Nur das XML der E-Rechnung, ohne PDF.'], ['/api/v1/templates/{name}/validate', 'Prüft, ob die Daten alles enthalten, was die Vorlage braucht, ohne ein Dokument zu erstellen.'], ['/api/v1/einvoice/parse', 'Liest eine eingehende E-Rechnung (PDF oder XML) und prüft sie.'], ['/api/v1/einvoice/check', 'Prüft Daten nach EN 16931, bevor eine Rechnung erstellt wird.']]
      },
      architecture: {
        title: 'Betrieb und Sicherheit', lead: 'PrintFlow ist ein Node.js-Programm mit einer MySQL-Datenbank. Betreiben können Sie es selbst oder wir.',
        facts: [['Nichts bleibt liegen', 'Dokumente werden in der Antwort zurückgegeben und nicht gespeichert. Die Datenbank enthält Vorlagen mit ihren Beispieldaten, Bilder und ein Protokoll der Aufrufe ohne den Inhalt der Dokumente.'], ['Getrennte Arbeitsbereiche', 'Jeder Schlüssel hat eigene Vorlagen, Dateien, Regeln und Protokolle.'], ['Kein Browser auf dem Server', 'Die PDFs werden direkt gezeichnet. Es gibt kein Chromium, das installiert und aktuell gehalten werden muss.'], ['Geschützter Zugriff', 'Adressen, von denen Daten geladen werden, werden geprüft, damit interne Netze nicht erreichbar sind. Uploads sind in der Größe begrenzt, öffentliche Funktionen in der Zahl der Aufrufe.'], ['Sicherung', 'Alles Dauerhafte liegt in der Datenbank. Wer sie sichert, hat alles gesichert.']]
      }
    }
  }
};
export const ABOUT_ORDER: AboutSection[] = ['overview', 'designer', 'einvoice', 'api', 'architecture'];
export const aboutTitle = (lang: Lang, s: AboutSection): string => TEXTS[lang].parts[s].title;

export function About({ section, onChecker }: { section: AboutSection; onChecker: () => void }) {
  const lang = useLang(), { parts } = TEXTS[lang], kit = useKit(), refs = useRef<Partial<Record<AboutSection, HTMLElement | null>>>({}), [active, setActive] = useState(section), box = useRef<HTMLElement | null>(null), chosen = useRef({ k: section, until: 0 });
  const jump = (k: AboutSection, smooth = true) => { chosen.current = { k, until: Date.now() + 1000 }; setActive(k); refs.current[k]?.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' }); };
  /** The part that is being read. The last one never reaches the top, and a part that was clicked stays marked. */
  const follow = () => {
    const b = box.current, atEnd = b && b.scrollTop + b.clientHeight > b.scrollHeight - 4;
    setActive(Date.now() < chosen.current.until ? chosen.current.k : atEnd ? ABOUT_ORDER[ABOUT_ORDER.length - 1] : ABOUT_ORDER.filter((k) => (refs.current[k]?.getBoundingClientRect().top ?? 0) < 160).pop() ?? 'overview');
  };
  useEffect(() => { jump(section, false); let here = true; void document.fonts.ready.then(() => { if (here) jump(section, false); }); document.title = `${TEXTS[lang].parts.overview.title} · PrintFlow`; return () => { here = false; }; }, [section, lang]);
  return (
    <main className="about" ref={box} onScroll={follow}>
      <nav>{ABOUT_ORDER.map((k) => <button key={k} type="button" className={active === k ? 'on' : ''} onClick={() => jump(k)}>{parts[k].title}</button>)}</nav>
      <div>
        {ABOUT_ORDER.map((k) => { const p = parts[k]; return (
          <section key={k} ref={(n) => { refs.current[k] = n; }}>
            <h2>{p.title}</h2><p className="lead">{p.lead}</p>{p.more?.map((x) => <p key={x}>{x}</p>)}
            {p.designs && kit.starters.length > 0 && <div className="about-designs" aria-hidden="true">{p.designs.map((d) => <Thumb key={d} id={`${d}:${lang}`} load={() => api.starterThumbnail(d, lang)} />)}</div>}
            {p.facts && <dl>{p.facts.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>}
            {p.calls && <dl className="calls">{p.calls.map(([a, b]) => <div key={a}><dt className="mono">POST {a}</dt><dd>{b}</dd></div>)}</dl>}
            {p.steps && <ol>{p.steps.map((x) => <li key={x}>{x}</li>)}</ol>}
            {p.checker && <div className="about-checker"><p>{p.checker[0]}</p><button type="button" className="btn primary" onClick={onChecker}><span>{p.checker[1]}</span></button></div>}
          </section>
        ); })}
      </div>
    </main>
  );
}
