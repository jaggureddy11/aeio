/**
 * Coordinate space conversion helpers between physical capture pixels,
 * downscaled model-image pixels, and global OS logical points.
 */

export interface DisplayCoordinateSpace {
  /** Physical capture width in pixels (e.g. 2880 on 2x Retina). */
  pixelWidth: number;
  /** Physical capture height in pixels (e.g. 1800 on 2x Retina). */
  pixelHeight: number;
  /** Logical display width in OS points (e.g. 1440 on 2x Retina). */
  logicalWidth?: number;
  /** Logical display height in OS points (e.g. 900 on 2x Retina). */
  logicalHeight?: number;
  /** Global logical origin X of the captured display (e.g. 1440 for secondary right monitor). */
  originX?: number;
  /** Global logical origin Y of the captured display. */
  originY?: number;
  /** Display scale factor (pixelWidth / logicalWidth). */
  scaleFactor?: number;
}

/**
 * Resolves effective X/Y pixel-to-point scale factors and display origin.
 * Throws (fails closed) if dimensions or scale factor are invalid/non-positive.
 */
export function resolveDisplayTransform(space: DisplayCoordinateSpace): {
  scaleX: number;
  scaleY: number;
  originX: number;
  originY: number;
  logicalWidth: number;
  logicalHeight: number;
} {
  if (!Number.isFinite(space.pixelWidth) || space.pixelWidth <= 0) {
    throw new Error(`Invalid capture pixelWidth: ${space.pixelWidth}`);
  }
  if (!Number.isFinite(space.pixelHeight) || space.pixelHeight <= 0) {
    throw new Error(`Invalid capture pixelHeight: ${space.pixelHeight}`);
  }

  const originX = Number.isFinite(space.originX) ? Number(space.originX) : 0;
  const originY = Number.isFinite(space.originY) ? Number(space.originY) : 0;

  let scaleX: number;
  let scaleY: number;
  let logicalWidth: number;
  let logicalHeight: number;

  if (
    typeof space.logicalWidth === 'number' &&
    space.logicalWidth > 0 &&
    typeof space.logicalHeight === 'number' &&
    space.logicalHeight > 0
  ) {
    logicalWidth = space.logicalWidth;
    logicalHeight = space.logicalHeight;
    scaleX = space.pixelWidth / logicalWidth;
    scaleY = space.pixelHeight / logicalHeight;
  } else if (typeof space.scaleFactor === 'number') {
    if (!Number.isFinite(space.scaleFactor) || space.scaleFactor <= 0) {
      throw new Error(`Invalid display scaleFactor: ${space.scaleFactor}`);
    }
    scaleX = space.scaleFactor;
    scaleY = space.scaleFactor;
    logicalWidth = space.pixelWidth / scaleX;
    logicalHeight = space.pixelHeight / scaleY;
  } else {
    scaleX = 1;
    scaleY = 1;
    logicalWidth = space.pixelWidth;
    logicalHeight = space.pixelHeight;
  }

  return { scaleX, scaleY, originX, originY, logicalWidth, logicalHeight };
}

/**
 * Converts a coordinate in physical capture pixels to global OS logical points.
 */
export function pixelToLogicalPoint(
  px: number,
  py: number,
  space: DisplayCoordinateSpace
): { x: number; y: number } {
  const { scaleX, scaleY, originX, originY } = resolveDisplayTransform(space);
  return {
    x: Math.round(originX + px / scaleX),
    y: Math.round(originY + py / scaleY),
  };
}

/**
 * Converts a bounding box [x1, y1, x2, y2] in physical capture pixels to logical points.
 */
export function pixelBoxToLogicalBox(
  box: [number, number, number, number],
  space: DisplayCoordinateSpace
): [number, number, number, number] {
  const tl = pixelToLogicalPoint(box[0], box[1], space);
  const br = pixelToLogicalPoint(box[2], box[3], space);
  return [tl.x, tl.y, br.x, br.y];
}

/**
 * Converts a coordinate predicted on a downscaled image directly back to
 * global OS logical points on the originating display.
 */
export function scaledImageToLogicalPoint(
  ix: number,
  iy: number,
  imageWidth: number,
  imageHeight: number,
  space: DisplayCoordinateSpace
): { x: number; y: number } {
  if (!Number.isFinite(imageWidth) || imageWidth <= 0 || !Number.isFinite(imageHeight) || imageHeight <= 0) {
    throw new Error(`Invalid downscaled image dimensions: ${imageWidth}x${imageHeight}`);
  }
  const { originX, originY, logicalWidth, logicalHeight } = resolveDisplayTransform(space);
  return {
    x: Math.round(originX + (ix / imageWidth) * logicalWidth),
    y: Math.round(originY + (iy / imageHeight) * logicalHeight),
  };
}
