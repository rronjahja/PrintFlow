import type { Dispatch } from 'react';
import type { EditorAction } from '../core/state';
import type { Layout } from '../core/types';
import {
    DEFAULT_PAGE_WATERMARK,
    pageWatermark,
    withPageWatermark
} from '../core/page-watermark';
import { ColorPicker } from './ColorPicker';
import {
    Num,
    Row,
    Txt
} from './PanelPrimitives';

export function PageWatermarkProperties({
    layout,
    readOnly,
    dispatch
}: {
    layout: Layout;
    readOnly: boolean;
    dispatch: Dispatch<EditorAction>;
}) {
    const watermark = pageWatermark(layout.page);

    if (!watermark) return null;

    const patch = (
        values: Partial<typeof watermark>
    ) => {
        dispatch({
            type: 'set-page',
            page: withPageWatermark(layout.page, {
                ...watermark,
                ...values
            })
        });
    };

    return (
        <section className="page-watermark-properties">
            <div className="cols-head">
                <span>Document watermark</span>
                <span className="watermark-status">
                    All pages
                </span>
            </div>

            <Row label="Text">
                <Txt
                    value={watermark.text}
                    disabled={readOnly}
                    placeholder="DRAFT"
                    onChange={(text) =>
                        patch({
                            text: text || 'DRAFT'
                        })
                    }
                />
            </Row>

            <div className="prow2">
                <Row label="Repeat">
                    <input
                        type="checkbox"
                        checked={watermark.repeat !== false}
                        disabled={readOnly}
                        title="Tile the watermark across every page"
                        onChange={(event) =>
                            patch({
                                repeat: event.target.checked
                            })
                        }
                    />
                </Row>

                <Row label="Angle°">
                    <Num
                        value={
                            watermark.angle ??
                            DEFAULT_PAGE_WATERMARK.angle
                        }
                        disabled={readOnly}
                        min={-75}
                        max={75}
                        step={1}
                        onChange={(angle) =>
                            patch({
                                angle: angle ?? -30
                            })
                        }
                    />
                </Row>
            </div>

            <Row label="Opacity">
                <input
                    type="range"
                    min={0.03}
                    max={0.5}
                    step={0.01}
                    value={
                        watermark.opacity ??
                        DEFAULT_PAGE_WATERMARK.opacity
                    }
                    disabled={readOnly}
                    onChange={(event) =>
                        patch({
                            opacity: Number(
                                event.target.value
                            )
                        })
                    }
                />

                <span className="watermark-percent">
                    {Math.round(
                        (watermark.opacity ?? 0.14) *
                        100
                    )}
                    %
                </span>
            </Row>

            <div className="prow2">
                <Row label="Font pt">
                    <Num
                        value={
                            watermark.fontSize ??
                            DEFAULT_PAGE_WATERMARK.fontSize
                        }
                        disabled={readOnly}
                        min={12}
                        max={120}
                        step={1}
                        onChange={(fontSize) =>
                            patch({
                                fontSize: fontSize ?? 34
                            })
                        }
                    />
                </Row>

                <Row label="Color">
                    <ColorPicker
                        value={watermark.color}
                        theme={layout.theme}
                        disabled={readOnly}
                        clearLabel="gray"
                        onChange={(color) =>
                            patch({
                                color:
                                    color || '#64748b'
                            })
                        }
                    />
                </Row>
            </div>

            {watermark.repeat !== false && (
                <div className="prow2 watermark-spacing">
                    <Row label="X gap">
                        <Num
                            value={
                                watermark.spacingX ??
                                DEFAULT_PAGE_WATERMARK.spacingX
                            }
                            disabled={readOnly}
                            min={100}
                            max={500}
                            step={5}
                            onChange={(spacingX) =>
                                patch({
                                    spacingX:
                                        spacingX ?? 210
                                })
                            }
                        />
                    </Row>

                    <Row label="Y gap">
                        <Num
                            value={
                                watermark.spacingY ??
                                DEFAULT_PAGE_WATERMARK.spacingY
                            }
                            disabled={readOnly}
                            min={80}
                            max={400}
                            step={5}
                            onChange={(spacingY) =>
                                patch({
                                    spacingY:
                                        spacingY ?? 150
                                })
                            }
                        />
                    </Row>
                </div>
            )}

            <button
                type="button"
                className="danger watermark-remove"
                disabled={readOnly}
                onClick={() =>
                    dispatch({
                        type: 'set-page',
                        page: withPageWatermark(
                            layout.page,
                            undefined
                        )
                    })
                }
            >
                Remove watermark
            </button>
        </section>
    );
}