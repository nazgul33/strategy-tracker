import { useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { MaskRectDto } from '../api.types';
import { rectFrom, toImagePixels } from '../visionsample';

type Point = [number, number];

// The screenshot with an overlay to drag black boxes on. Pointer events cover the mouse, a finger and a pen alike; while drawing, the
// overlay takes the touch (`touch-action: none`) so the page does not scroll under the finger, and when it is off the picture scrolls and
// zooms as usual. A box is kept in image pixels (the position on the display scaled by natural size over shown size), so it does not
// depend on how wide the popup is, and is drawn back as a percentage of the image.
export function MaskDrawer({
  src,
  alt,
  drawing,
  rects,
  onRects,
}: {
  src: string;
  alt: string;
  drawing: boolean;
  rects: MaskRectDto[];
  onRects: (rects: MaskRectDto[]) => void;
}) {
  const img = useRef<HTMLImageElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [drag, setDrag] = useState<{ from: Point; to: Point } | null>(null);

  const readNatural = () => {
    const size = { width: img.current?.naturalWidth ?? 0, height: img.current?.naturalHeight ?? 0 };
    if (size.width !== natural.width || size.height !== natural.height) setNatural(size);
    return size;
  };
  const pointAt = (e: PointerEvent): Point | null => {
    const el = overlay.current;
    return el ? toImagePixels(e, el.getBoundingClientRect(), readNatural()) : null;
  };

  const down = (e: PointerEvent) => {
    if (!drawing || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const p = pointAt(e);
    if (!p) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // a pointer that is already gone: the drag still ends on the pointerup of the overlay
    }
    setDrag({ from: p, to: p });
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const p = pointAt(e);
    if (p) setDrag({ from: drag.from, to: p });
  };
  const up = (e: PointerEvent) => {
    if (!drag) return;
    const to = pointAt(e) ?? drag.to;
    const rect = rectFrom(drag.from, to);
    setDrag(null);
    if (rect) onRects([...rects, rect]);
  };

  const show = (key: string | number, [x, y, w, h]: MaskRectDto, dashed: boolean, testid?: string) => (
    <div
      key={key}
      data-testid={testid}
      className={`absolute bg-black ${dashed ? 'opacity-60 outline outline-2 outline-dashed outline-destructive' : 'outline outline-1 outline-destructive'}`}
      style={{
        left: `${(x / natural.width) * 100}%`,
        top: `${(y / natural.height) * 100}%`,
        width: `${(w / natural.width) * 100}%`,
        height: `${(h / natural.height) * 100}%`,
      }}
    />
  );

  return (
    <div className="relative select-none">
      <img ref={img} src={src} alt={alt} draggable={false} onLoad={readNatural} className="block w-full" />
      <div
        ref={overlay}
        data-testid="mask-overlay"
        className="absolute inset-0"
        style={{ touchAction: drawing ? 'none' : 'auto', cursor: drawing ? 'crosshair' : 'default', pointerEvents: drawing ? 'auto' : 'none' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => setDrag(null)}
      >
        {natural.width > 0 && natural.height > 0 && (
          <>
            {rects.map((r, i) => show(i, r, false, 'mask-rect'))}
            {drag && (rectFrom(drag.from, drag.to) ?? null) && show('draft', rectFrom(drag.from, drag.to)!, true)}
          </>
        )}
      </div>
    </div>
  );
}
