import type { CSSProperties } from 'react';
import type { PageWatermark } from '../core/page-watermark';

export function PageWatermarkOverlay({
    watermark,
    width,
    height,
    zoom
}: {
    watermark: PageWatermark;
    width: number;
    height: number;
    zoom: number;
}) {
    const fontSize = (watermark.fontSize ?? 34) * zoom;
    const spacingX = (watermark.spacingX ?? 210) * zoom;
    const spacingY = (watermark.spacingY ?? 150) * zoom;
    const repeat = watermark.repeat !== false;
    const items: JSX.Element[] = [];

    if (repeat) {
        const columns =
            Math.ceil((width * zoom) / spacingX) + 2;

        const rows =
            Math.ceil((height * zoom) / spacingY) + 2;

        for (let row = -1; row < rows; row += 1) {
            for (
                let column = -1;
                column < columns;
                column += 1
            ) {
                const offset =
                    row % 2 ? spacingX / 2 : 0;

                items.push(
                    <span
                        key={`${row}:${column}`}
                        style={{
                            left: column * spacingX + offset,
                            top: row * spacingY,
                            fontSize,
                            color:
                                watermark.color ?? '#64748b',
                            opacity:
                                watermark.opacity ?? 0.14,
                            transform: `translate(-50%, -50%) rotate(${watermark.angle ?? -30
                                }deg)`
                        }}
                    >
                        {watermark.text || 'DRAFT'}
                    </span>
                );
            }
        }
    } else {
        items.push(
            <span
                key="center"
                style={
                    {
                        left: '50%',
                        top: '50%',
                        fontSize: Math.max(
                            fontSize,
                            54 * zoom
                        ),
                        color:
                            watermark.color ?? '#64748b',
                        opacity:
                            watermark.opacity ?? 0.14,
                        transform: `translate(-50%, -50%) rotate(${watermark.angle ?? -30
                            }deg)`
                    } as CSSProperties
                }
            >
                {watermark.text || 'DRAFT'}
            </span>
        );
    }

    return (
        <div
            className="page-watermark-overlay"
            aria-hidden="true"
        >
            {items}
        </div>
    );
}