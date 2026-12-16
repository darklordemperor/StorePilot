export type StageSize = {
  width: number;
  height: number;
};

export type CropCenter = {
  cx: number;
  cy: number;
};

export type SourceCropRect = {
  sx: number;
  sy: number;
  sSize: number;
};

export function fitImageToStage(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number,
  maxHeight: number,
): StageSize {
  const safeW = Math.max(1, naturalWidth);
  const safeH = Math.max(1, naturalHeight);
  const scale = Math.min(maxWidth / safeW, maxHeight / safeH);
  return {
    width: safeW * scale,
    height: safeH * scale,
  };
}

export function clampCropBoxCenter(
  cx: number,
  cy: number,
  stageWidth: number,
  stageHeight: number,
  cropBoxSize: number,
): CropCenter {
  const safeBox = Math.min(Math.max(1, cropBoxSize), stageWidth, stageHeight);
  const half = safeBox / 2;
  return {
    cx: Math.min(stageWidth - half, Math.max(half, cx)) + 0,
    cy: Math.min(stageHeight - half, Math.max(half, cy)) + 0,
  };
}

export function computeSquareCropFromStage(
  naturalWidth: number,
  naturalHeight: number,
  stageWidth: number,
  stageHeight: number,
  cx: number,
  cy: number,
  cropBoxSize: number,
): SourceCropRect {
  const safeBox = Math.min(Math.max(1, cropBoxSize), stageWidth, stageHeight);
  const clamped = clampCropBoxCenter(cx, cy, stageWidth, stageHeight, safeBox);
  const scaleToSource = naturalWidth / Math.max(1, stageWidth);
  const sSize = Math.min(naturalWidth, naturalHeight, safeBox * scaleToSource);
  const sx = Math.min(
    Math.max(0, (clamped.cx - safeBox / 2) * scaleToSource),
    Math.max(0, naturalWidth - sSize),
  );
  const sy = Math.min(
    Math.max(0, (clamped.cy - safeBox / 2) * scaleToSource),
    Math.max(0, naturalHeight - sSize),
  );

  return {
    sx: sx + 0,
    sy: sy + 0,
    sSize: sSize + 0,
  };
}
