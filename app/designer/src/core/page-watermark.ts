import type { Layout } from './types';

export interface PageWatermark {
    text: string;
    repeat?: boolean;
    opacity?: number;
    angle?: number;
    fontSize?: number;
    color?: string;
    spacingX?: number;
    spacingY?: number;
}

export type PageWithWatermark = Layout['page'] & {
    watermark?: PageWatermark;
};

export const DEFAULT_PAGE_WATERMARK: PageWatermark = {
    text: 'DRAFT',
    repeat: true,
    opacity: 0.14,
    angle: -30,
    fontSize: 34,
    color: '#64748b',
    spacingX: 210,
    spacingY: 150
};

export function pageWatermark(
    page: Layout['page']
): PageWatermark | undefined {
    return (page as PageWithWatermark).watermark;
}

export function withPageWatermark(
    page: Layout['page'],
    watermark: PageWatermark | undefined
): Layout['page'] {
    const next = {
        ...page,
        watermark
    } as PageWithWatermark;

    if (!watermark) {
        delete next.watermark;
    }

    return next as Layout['page'];
}

export function normalizedWatermark(
    value: Partial<PageWatermark> | undefined
): PageWatermark | undefined {
    if (!value) return undefined;

    return {
        ...DEFAULT_PAGE_WATERMARK,
        ...value,
        text: String(
            value.text || DEFAULT_PAGE_WATERMARK.text
        ).slice(0, 80),
        opacity: Math.max(
            0.03,
            Math.min(
                0.5,
                Number(
                    value.opacity ??
                    DEFAULT_PAGE_WATERMARK.opacity
                )
            )
        ),
        angle: Math.max(
            -75,
            Math.min(
                75,
                Number(
                    value.angle ??
                    DEFAULT_PAGE_WATERMARK.angle
                )
            )
        ),
        fontSize: Math.max(
            12,
            Math.min(
                120,
                Number(
                    value.fontSize ??
                    DEFAULT_PAGE_WATERMARK.fontSize
                )
            )
        ),
        spacingX: Math.max(
            100,
            Math.min(
                500,
                Number(
                    value.spacingX ??
                    DEFAULT_PAGE_WATERMARK.spacingX
                )
            )
        ),
        spacingY: Math.max(
            80,
            Math.min(
                400,
                Number(
                    value.spacingY ??
                    DEFAULT_PAGE_WATERMARK.spacingY
                )
            )
        )
    };
}