import { useState } from 'react';
import { Backdrop } from './Backdrop';

/** Lightweight overlay dialogs: keyboard shortcuts and an API usage snippet. */
export function Modals({
  modal,
  onClose,
  templateName,
  sampleData
}: {
  modal: null | 'shortcuts' | 'api';
  onClose: () => void;
  templateName: string;
  sampleData: string;
}) {
  if (!modal) return null;

  const url = `${window.location.origin}/api/v1/templates/${encodeURIComponent(templateName)}/generate`;
  let body = '{\n  "version": "latest",\n  "returnMode": "base64",\n  "data": { }\n}';
  try {
    body = JSON.stringify({ version: 'latest', returnMode: 'base64', data: JSON.parse(sampleData) }, null, 2);
  } catch {
    /* sample data is not valid JSON right now: show the empty frame */
  }

  return (
    <Backdrop onClose={onClose}>
      <div className="dialog">
        {modal === 'shortcuts' ? (
          <>
            <h3>Keyboard shortcuts</h3>
            <table className="shortcuts">
              <tbody>
                <tr><td><kbd>Ctrl</kbd>+<kbd>S</kbd></td><td>Save draft</td></tr>
                <tr><td><kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd></td><td>Undo / redo (layout and data together)</td></tr>
                <tr><td><kbd>Ctrl</kbd>+<kbd>C</kbd> / <kbd>Ctrl</kbd>+<kbd>X</kbd> / <kbd>Ctrl</kbd>+<kbd>V</kbd></td><td>Copy / cut / paste, also into another section</td></tr>
                <tr><td><kbd>Ctrl</kbd>+<kbd>D</kbd></td><td>Duplicate</td></tr>
                <tr><td><kbd>Del</kbd></td><td>Delete</td></tr>
                <tr><td><kbd>Ctrl</kbd>+<kbd>A</kbd></td><td>Select everything in the section or on the page</td></tr>
                <tr><td><kbd>Ctrl</kbd> + click</td><td>Add to or remove from the selection</td></tr>
                <tr><td><kbd>Shift</kbd> + drag</td><td>Draw a selection frame inside a section</td></tr>
                <tr><td><kbd>Alt</kbd> + click</td><td>Select what lies underneath</td></tr>
                <tr><td><kbd>Ctrl</kbd>+<kbd>↑</kbd> / <kbd>Ctrl</kbd>+<kbd>↓</kbd></td><td>Bring forward / send backward</td></tr>
                <tr><td><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>↑</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>↓</kbd></td><td>Bring to front / send to back</td></tr>
                <tr><td>Arrow keys</td><td>Move by 1 pt (<kbd>Shift</kbd> = 10 pt)</td></tr>
                <tr><td><kbd>Alt</kbd> + arrow keys</td><td>Change the size</td></tr>
                <tr><td><kbd>Ctrl</kbd>+<kbd>G</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd></td><td>Group / ungroup</td></tr>
                <tr><td><kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>C</kbd> / <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>V</kbd></td><td>Copy / paste the style only</td></tr>
                <tr><td>Double-click or <kbd>Enter</kbd></td><td>Type text directly on the sheet</td></tr>
                <tr><td><kbd>Esc</kbd></td><td>From the element to its section, then deselect</td></tr>
                <tr><td><kbd>Ctrl</kbd> + scroll</td><td>Zoom at the mouse position</td></tr>
              </tbody>
            </table>
          </>
        ) : (
          <>
            <h3>Generate PDFs via the API</h3>
            <p>
              Once a version is <strong>published</strong>, any system can create this document. In Postman:
              method POST, body type raw / JSON.
            </p>
            <CopyBlock title="Address (POST)" text={url} />
            <CopyBlock title="Headers" text={'Content-Type: application/json\nx-api-key: YOUR_API_KEY'} />
            <CopyBlock title="Body, with your sample data" text={body} />
            <p className="muted">
              The PDF comes back as Base64 in <span className="mono">contentBase64</span>. Use{' '}
              <span className="mono">"version": 2</span> to stay on a fixed version.
            </p>
          </>
        )}
        <button className="dialog-close" onClick={onClose}>Close</button>
      </div>
    </Backdrop>
  );
}

function CopyBlock({ title, text }: { title: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-block">
      <div>
        <strong>{title}</strong>
        <button
          className="linkish"
          onClick={() => void navigator.clipboard?.writeText(text).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })}
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="mono">{text}</pre>
    </div>
  );
}
