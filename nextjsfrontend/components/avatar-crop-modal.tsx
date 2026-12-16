"use client";

import { Maximize2, RotateCcw } from "lucide-react";
import { useRef, useState, type PointerEvent } from "react";
import { usePreferences } from "@/components/app-preferences-provider";
import { PageAction } from "@/components/dashboard-ui";
import {
  clampCropBoxCenter,
  computeSquareCropFromStage,
  fitImageToStage,
  type CropCenter,
} from "@/lib/avatar-crop";

const STAGE_MAX_WIDTH = 360;
const STAGE_MAX_HEIGHT = 300;
const OUTPUT_SIZE = 512;

export function AvatarCropModal({
  sourceUrl,
  onCancel,
  onConfirm,
}: {
  sourceUrl: string;
  onCancel: () => void;
  onConfirm: (croppedDataUrl: string) => void;
}) {
  const { t } = usePreferences();
  const imgRef = useRef<HTMLImageElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragOriginRef = useRef<{
    pointerX: number;
    pointerY: number;
    startCx: number;
    startCy: number;
  } | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [sizeRatio, setSizeRatio] = useState(1);
  const [center, setCenter] = useState<CropCenter | null>(null);
  const [dragging, setDragging] = useState(false);

  const naturalWidth = naturalSize?.width ?? STAGE_MAX_WIDTH;
  const naturalHeight = naturalSize?.height ?? STAGE_MAX_HEIGHT;
  const stage = fitImageToStage(
    naturalWidth,
    naturalHeight,
    STAGE_MAX_WIDTH,
    STAGE_MAX_HEIGHT,
  );
  const maxSquare = Math.min(stage.width, stage.height);
  const cropBoxSize = Math.max(48, maxSquare * sizeRatio);
  const activeCenter = clampCropBoxCenter(
    center?.cx ?? stage.width / 2,
    center?.cy ?? stage.height / 2,
    stage.width,
    stage.height,
    cropBoxSize,
  );
  const boxLeft = activeCenter.cx - cropBoxSize / 2;
  const boxTop = activeCenter.cy - cropBoxSize / 2;

  function handleBoxPointerDown(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragOriginRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      startCx: activeCenter.cx,
      startCy: activeCenter.cy,
    };
    setDragging(true);
  }

  function handleBoxPointerMove(event: PointerEvent<HTMLDivElement>) {
    const origin = dragOriginRef.current;
    if (!origin) return;
    const nextCx = origin.startCx + (event.clientX - origin.pointerX);
    const nextCy = origin.startCy + (event.clientY - origin.pointerY);
    setCenter(
      clampCropBoxCenter(nextCx, nextCy, stage.width, stage.height, cropBoxSize),
    );
  }

  function handleBoxPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragOriginRef.current = null;
    setDragging(false);
  }

  function handleStagePointerDown(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const clickedX = event.clientX - rect.left;
    const clickedY = event.clientY - rect.top;
    setCenter(
      clampCropBoxCenter(clickedX, clickedY, stage.width, stage.height, cropBoxSize),
    );
  }

  function handleSizeChange(nextRatio: number) {
    setSizeRatio(nextRatio);
    const nextBox = Math.max(48, maxSquare * nextRatio);
    setCenter(
      clampCropBoxCenter(
        activeCenter.cx,
        activeCenter.cy,
        stage.width,
        stage.height,
        nextBox,
      ),
    );
  }

  function handleApply() {
    const image = imgRef.current;
    if (!image || !image.naturalWidth || !image.naturalHeight) {
      onConfirm(sourceUrl);
      return;
    }

    const { sx, sy, sSize } = computeSquareCropFromStage(
      image.naturalWidth,
      image.naturalHeight,
      stage.width,
      stage.height,
      activeCenter.cx,
      activeCenter.cy,
      cropBoxSize,
    );

    const canvas = document.createElement("canvas");
    canvas.width = OUTPUT_SIZE;
    canvas.height = OUTPUT_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      onConfirm(sourceUrl);
      return;
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, sx, sy, sSize, sSize, 0, 0, OUTPUT_SIZE, OUTPUT_SIZE);

    const webp = canvas.toDataURL("image/webp", 0.9);
    const result = webp.startsWith("data:image/webp")
      ? webp
      : canvas.toDataURL("image/png");
    onConfirm(result);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label={t("cancel")}
        onClick={onCancel}
        className="fixed inset-0 bg-black/60"
      />
      <dialog
        open
        aria-modal="true"
        aria-label={t("cropProfileImage")}
        className="relative z-10 m-0 w-full max-w-md rounded-xl border border-ui-border bg-surface p-5 text-foreground shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between gap-3 border-b border-ui-border/80 pb-3">
          <div>
            <h3 className="text-base font-bold text-foreground">{t("cropProfileImage")}</h3>
            <p className="mt-0.5 text-xs text-foreground-secondary">{t("cropDragHint")}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-ui-border px-2.5 py-1 text-xs font-semibold text-foreground-secondary hover:bg-surface-muted"
          >
            {t("cancel")}
          </button>
        </div>

        <div className="flex flex-col items-center gap-4">
          <div className="flex min-h-[220px] w-full items-center justify-center rounded-xl border border-ui-border bg-background/80 p-3">
            <div
              ref={stageRef}
              onPointerDown={handleStagePointerDown}
              style={{ width: stage.width, height: stage.height }}
              className="relative select-none overflow-hidden rounded-md bg-surface-muted touch-none"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                ref={imgRef}
                src={sourceUrl}
                alt={t("cropProfileImage")}
                draggable={false}
                onLoad={(event) => {
                  const target = event.currentTarget;
                  const nw = target.naturalWidth || STAGE_MAX_WIDTH;
                  const nh = target.naturalHeight || STAGE_MAX_HEIGHT;
                  setNaturalSize({ width: nw, height: nh });
                  setSizeRatio(1);
                  setCenter(null);
                }}
                style={{ width: stage.width, height: stage.height }}
                className="pointer-events-none block select-none"
              />

              <div
                role="presentation"
                data-testid="avatar-crop-box"
                onPointerDown={handleBoxPointerDown}
                onPointerMove={handleBoxPointerMove}
                onPointerUp={handleBoxPointerUp}
                onPointerCancel={handleBoxPointerUp}
                style={{
                  left: boxLeft,
                  top: boxTop,
                  width: cropBoxSize,
                  height: cropBoxSize,
                  boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.58)",
                }}
                className={`absolute rounded-lg border-2 border-primary touch-none ${
                  dragging ? "cursor-grabbing" : "cursor-grab"
                }`}
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-white/40"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/40"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -left-0.5 -top-0.5 h-3 w-3 rounded-tl border-l-2 border-t-2 border-white"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -right-0.5 -top-0.5 h-3 w-3 rounded-tr border-r-2 border-t-2 border-white"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-0.5 -left-0.5 h-3 w-3 rounded-bl border-b-2 border-l-2 border-white"
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-br border-b-2 border-r-2 border-white"
                />
              </div>
            </div>
          </div>

          <div className="w-full space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-foreground-secondary">
              <span className="inline-flex items-center gap-1.5">
                <Maximize2 size={14} aria-hidden="true" />
                {t("zoom")}
              </span>
              <span className="tabular-nums">{Math.round(sizeRatio * 100)}%</span>
            </div>
            <input
              type="range"
              aria-label={t("zoom")}
              min={0.35}
              max={1}
              step={0.05}
              value={sizeRatio}
              onChange={(event) => handleSizeChange(Number(event.target.value))}
              className="w-full accent-primary"
            />
          </div>

          <div className="flex w-full items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setSizeRatio(1);
                setCenter(null);
              }}
              className="inline-flex h-10 items-center gap-1.5 rounded-md border border-ui-border bg-surface px-3 text-xs font-semibold text-foreground-secondary shadow-ui-control transition hover:bg-surface-muted hover:text-foreground"
            >
              <RotateCcw size={13} aria-hidden="true" />
              {t("resetCenter")}
            </button>
            <PageAction type="button" onClick={handleApply}>
              {t("applyCrop")}
            </PageAction>
          </div>
        </div>
      </dialog>
    </div>
  );
}
