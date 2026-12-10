"use client";

import { encodeCode39 } from "@/lib/barcode";

export function Code39Barcode({ value, label }: { value: string; label: string }) {
  const barcode = encodeCode39(value);
  if (!barcode.rects.length) return null;

  return (
    <div className="mt-6 flex flex-col items-center border-t border-ui-border pt-4">
      <svg
        role="img"
        aria-label={`${label}: ${barcode.text}`}
        viewBox={`0 0 ${barcode.width} 48`}
        className="h-12 w-full max-w-xs text-foreground"
        preserveAspectRatio="xMidYMid meet"
      >
        {barcode.rects.map((rect, index) => (
          <rect key={`${rect.x}-${index}`} x={rect.x} y={0} width={rect.width} height={48} fill="currentColor" />
        ))}
      </svg>
      <span className="mt-1 font-mono text-xs tracking-widest text-foreground-secondary">{barcode.text}</span>
    </div>
  );
}
