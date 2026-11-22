import { GlyphStroke } from '../types/font';
import {
  CANVAS_ASCENDER,
  CANVAS_BASELINE,
  CANVAS_CAP_HEIGHT,
  CANVAS_DESCENDER,
  CANVAS_ORIGIN_X,
  CANVAS_SIZE,
  CANVAS_X_HEIGHT,
} from './fontEngine';

export interface IsolatedBoundingBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  pixelCount: number;
  assignedChar?: string;
  previewDataUrl?: string;
  cutoutDataUrl?: string;
  strokes?: GlyphStroke[];
  baselineOffset?: number; // manual fine-tune offset in font units
  extractionMethod?: 'auto' | 'manual' | 'magic-wand' | 'auto-cut';
}

export interface IsolatorOptions {
  threshold: number; // 0 - 255 (default ~130)
  minArea: number; // minimum pixels to count as ink (default 25)
  maxArea?: number; // maximum pixels (to filter full page borders)
  invert: boolean; // if true, treat white/light as ink
  mergeAdjacent: boolean; // merge dots on i, j, accents, and crossbars
  smoothRadius: number; // polyline smoothing
}

export const DEFAULT_ISOLATOR_OPTIONS: IsolatorOptions = {
  threshold: 135,
  minArea: 30,
  invert: false,
  mergeAdjacent: true,
  smoothRadius: 1,
};

/**
 * Creates an authentic sample handwriting image with A-Z, a-z, and 0-9
 * on archival lined paper so users can test picture isolation right away.
 */
export function createSampleHandwritingImage(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 1100;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Archival warm paper background
  ctx.fillStyle = '#faf8f2';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Faint French Seyès / ruled lines
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = 1.5;
  for (let y = 160; y < canvas.height - 40; y += 140) {
    ctx.beginPath();
    ctx.moveTo(80, y);
    ctx.lineTo(canvas.width - 80, y);
    ctx.stroke();

    // Dotted guide
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.35)';
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(80, y - 50);
    ctx.lineTo(canvas.width - 80, y - 50);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  }

  // Header notes
  ctx.fillStyle = '#64748b';
  ctx.font = 'italic 28px "Caveat", "Playfair Display", Georgia, serif';
  ctx.fillText('Natural Penmanship Specimen — r/Handwriting Study #42', 90, 80);

  ctx.fillStyle = '#1e293b'; // Natural fountain pen ink
  ctx.font = '72px "Caveat", "Cedarville Cursive", cursive, serif';

  // Line 1: Uppercase A - M
  const line1 = 'A B C D E F G H I J K L M';
  ctx.fillText(line1, 100, 240);

  // Line 2: Uppercase N - Z
  const line2 = 'N O P Q R S T U V W X Y Z';
  ctx.fillText(line2, 100, 380);

  // Line 3: Lowercase a - m
  const line3 = 'a b c d e f g h i j k l m';
  ctx.fillText(line3, 100, 520);

  // Line 4: Lowercase n - z
  const line4 = 'n o p q r s t u v w x y z';
  ctx.fillText(line4, 100, 660);

  // Line 5: Numerals & sample phrase
  const line5 = '0 1 2 3 4 5 6 7 8 9 ! ? &';
  ctx.fillText(line5, 100, 800);

  // Line 6: Quote
  ctx.font = 'italic 46px "Caveat", cursive, serif';
  ctx.fillStyle = '#334155';
  ctx.fillText('"The quick brown fox jumps gracefully over the lazy dog."', 100, 940);

  return canvas.toDataURL('image/png');
}

/**
 * Connected Component Labeling and Character Isolation from any Canvas or Image
 */
export function isolateCharactersFromImage(
  imageSource: HTMLImageElement | HTMLCanvasElement,
  options: Partial<IsolatorOptions> = {}
): {
  boxes: IsolatedBoundingBox[];
  binaryCanvas: HTMLCanvasElement;
  normalizedDataUrl: string;
  width: number;
  height: number;
} {
  const opts = { ...DEFAULT_ISOLATOR_OPTIONS, ...options };

  // Prepare source canvas
  const canvas = document.createElement('canvas');
  const w = 'naturalWidth' in imageSource ? imageSource.naturalWidth || imageSource.width : imageSource.width;
  const h = 'naturalHeight' in imageSource ? imageSource.naturalHeight || imageSource.height : imageSource.height;

  // Max dimension downscale for fast responsive web processing if image is huge (e.g. 4000x3000)
  const maxDim = 1800;
  const scale = Math.min(1, maxDim / Math.max(w, h));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return {
      boxes: [],
      binaryCanvas: canvas,
      normalizedDataUrl: '',
      width: canvas.width,
      height: canvas.height,
    };
  }

  ctx.drawImage(imageSource, 0, 0, canvas.width, canvas.height);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = imgData.data;
  const totalPixels = canvas.width * canvas.height;

  // Step 1: Binarization with Luminance calculation
  const binary = new Uint8Array(totalPixels);
  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const a = data[idx + 3];

    if (a < 80) {
      binary[i] = 0;
      continue;
    }

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const isInk = opts.invert ? lum > opts.threshold : lum < opts.threshold;
    binary[i] = isInk ? 1 : 0;
  }

  // Step 2: Connected Component Labeling using 8-connectivity Breadth-First-Search
  const visited = new Uint8Array(totalPixels);
  const rawBoxes: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    pixels: number;
    points: { x: number; y: number }[];
  }[] = [];

  const width = canvas.width;
  const height = canvas.height;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIdx = y * width + x;
      if (!binary[startIdx] || visited[startIdx]) continue;

      // Start new component flood-fill
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let pixelCount = 0;
      const points: { x: number; y: number }[] = [];

      const queue: number[] = [startIdx];
      visited[startIdx] = 1;

      while (queue.length > 0) {
        const curIdx = queue.pop()!;
        const cy = Math.floor(curIdx / width);
        const cx = curIdx % width;

        pixelCount++;
        points.push({ x: cx, y: cy });

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        // Check 8 neighbors
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= height) continue;

          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= width) continue;

            const nIdx = ny * width + nx;
            if (binary[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }
      }

      // Filter out dust, stray specks, and enormous sheet borders
      const boxW = maxX - minX + 1;
      const boxH = maxY - minY + 1;
      const isNoise = pixelCount < opts.minArea || (boxW <= 2 && boxH <= 2);
      const isFullBorder = boxW > width * 0.96 && boxH > height * 0.96;

      if (!isNoise && !isFullBorder) {
        rawBoxes.push({ minX, minY, maxX, maxY, pixels: pixelCount, points });
      }
    }
  }

  // Step 3: Heuristic Multi-Stroke Character Merger
  // Merges dots (like i, j), umlauts/accents (e.g. é, ö), quotation marks, and overlapping strokes
  let merged = [...rawBoxes];
  if (opts.mergeAdjacent) {
    let changed = true;
    while (changed) {
      changed = false;
      const nextMerged: typeof rawBoxes = [];
      const used = new Set<number>();

      for (let i = 0; i < merged.length; i++) {
        if (used.has(i)) continue;
        let b1 = merged[i];

        for (let j = i + 1; j < merged.length; j++) {
          if (used.has(j)) continue;
          const b2 = merged[j];

          const w1 = b1.maxX - b1.minX + 1;
          const h1 = b1.maxY - b1.minY + 1;
          const w2 = b2.maxX - b2.minX + 1;
          const h2 = b2.maxY - b2.minY + 1;

          // Check if horizontally aligned and vertically close (like dot over i or j)
          const horizOverlap =
            Math.min(b1.maxX, b2.maxX) - Math.max(b1.minX, b2.minX);
          const vertDist =
            Math.max(b1.minY, b2.minY) - Math.min(b1.maxY, b2.maxY);

          const isDotOrAccent =
            horizOverlap > -Math.min(w1, w2) * 0.5 &&
            vertDist >= 0 &&
            vertDist < Math.max(h1, h2) * 0.75 &&
            (Math.min(w1, w2) < Math.max(w1, w2) * 0.6 || Math.min(h1, h2) < Math.max(h1, h2) * 0.6);

          // Check if bounding boxes overlap or touch significantly (like crossed 't' or disconnected stroke)
          const overlapX =
            Math.min(b1.maxX, b2.maxX) >= Math.max(b1.minX, b2.minX) - 4;
          const overlapY =
            Math.min(b1.maxY, b2.maxY) >= Math.max(b1.minY, b2.minY) - 4;
          const isOverlappingStrokes =
            overlapX && overlapY && Math.abs((b1.minY + b1.maxY) / 2 - (b2.minY + b2.maxY) / 2) < Math.max(h1, h2) * 0.8;

          if (isDotOrAccent || isOverlappingStrokes) {
            b1 = {
              minX: Math.min(b1.minX, b2.minX),
              minY: Math.min(b1.minY, b2.minY),
              maxX: Math.max(b1.maxX, b2.maxX),
              maxY: Math.max(b1.maxY, b2.maxY),
              pixels: b1.pixels + b2.pixels,
              points: [...b1.points, ...b2.points],
            };
            used.add(j);
            changed = true;
          }
        }

        nextMerged.push(b1);
      }
      merged = nextMerged;
    }
  }

  // Step 4: Sort in Natural Reading Order (Line by Line, Left to Right)
  // Compute average line height
  const avgHeight =
    merged.length > 0
      ? merged.reduce((sum, b) => sum + (b.maxY - b.minY + 1), 0) / merged.length
      : 50;

  // Group by vertical bands
  merged.sort((a, b) => {
    const centerAy = (a.minY + a.maxY) / 2;
    const centerBy = (b.minY + b.maxY) / 2;
    const lineDiff = Math.abs(centerAy - centerBy);

    // If on roughly the same line (within half average height), sort left-to-right
    if (lineDiff < avgHeight * 0.55) {
      return a.minX - b.minX;
    }
    return centerAy - centerBy;
  });

  // Step 5: Convert into Isolated Bounding Boxes with Vector Strokes and Thumbnails
  const binaryCanvas = document.createElement('canvas');
  binaryCanvas.width = width;
  binaryCanvas.height = height;
  const bCtx = binaryCanvas.getContext('2d');
  if (bCtx) {
    const bImg = bCtx.createImageData(width, height);
    for (let i = 0; i < totalPixels; i++) {
      const idx = i * 4;
      if (binary[i]) {
        bImg.data[idx] = 15;
        bImg.data[idx + 1] = 23;
        bImg.data[idx + 2] = 42;
        bImg.data[idx + 3] = 255;
      } else {
        bImg.data[idx] = 255;
        bImg.data[idx + 1] = 255;
        bImg.data[idx + 2] = 255;
        bImg.data[idx + 3] = 0;
      }
    }
    bCtx.putImageData(bImg, 0, 0);
  }

  const boxes: IsolatedBoundingBox[] = merged.map((b, idx) => {
    const boxW = b.maxX - b.minX + 1;
    const boxH = b.maxY - b.minY + 1;
    const padding = Math.max(4, Math.round(Math.min(boxW, boxH) * 0.12));

    const cropX = Math.max(0, b.minX - padding);
    const cropY = Math.max(0, b.minY - padding);
    const cropW = Math.min(width - cropX, boxW + padding * 2);
    const cropH = Math.min(height - cropY, boxH + padding * 2);

    // Create thumbnail preview
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = cropW;
    thumbCanvas.height = cropH;
    const tCtx = thumbCanvas.getContext('2d');
    if (tCtx) {
      tCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    }
    const previewDataUrl = thumbCanvas.toDataURL('image/png');

    // Create clean transparent cutout PNG from exact component points
    const cutoutDataUrl = createTransparentCutoutFromPoints(
      imgData,
      width,
      b.points,
      cropX,
      cropY,
      cropW,
      cropH
    );

    // Vectorize strokes from the binary ink points
    const strokes = vectorizeInkPoints(
      b.points,
      b.minX,
      b.minY,
      boxW,
      boxH,
      0 // baseline offset default
    );

    return {
      id: `char-iso-${idx}-${Date.now().toString(36)}`,
      x: cropX,
      y: cropY,
      width: cropW,
      height: cropH,
      pixelCount: b.pixels,
      previewDataUrl,
      cutoutDataUrl,
      strokes,
      baselineOffset: 0,
      extractionMethod: 'auto',
    };
  });

  return {
    boxes,
    binaryCanvas,
    normalizedDataUrl: canvas.toDataURL('image/png'),
    width,
    height,
  };
}

/**
 * Vectorizes ink points of an isolated character into smooth font polylines
 * mapped to standard canvas coordinates (baseline 600, ascender 160)
 */
export function vectorizeInkPoints(
  points: { x: number; y: number }[],
  minX: number,
  minY: number,
  boxW: number,
  boxH: number,
  baselineOffset = 0
): GlyphStroke[] {
  if (points.length === 0 || boxW <= 0 || boxH <= 0) return [];

  // Create local character grid
  const pad = 2;
  const gw = boxW + pad * 2;
  const gh = boxH + pad * 2;
  const grid = new Uint8Array(gw * gh);

  for (const pt of points) {
    const lx = pt.x - minX + pad;
    const ly = pt.y - minY + pad;
    if (lx >= 0 && lx < gw && ly >= 0 && ly < gh) {
      grid[ly * gw + lx] = 1;
    }
  }

  // Calculate target scaling and position in font space (800x800)
  // Typical cap height is ~440px (600 baseline - 160 ascender)
  const targetH = CANVAS_BASELINE - CANVAS_ASCENDER; // 440px
  const scale = Math.min(3.8, Math.max(0.4, (targetH * 0.95) / Math.max(boxH, 30)));

  const targetBaseline = CANVAS_BASELINE + baselineOffset;
  const targetCenterX = CANVAS_SIZE / 2;

  // Center horizontally, anchor on baseline
  const offsetX = targetCenterX - (boxW * scale) / 2;
  const offsetY = targetBaseline - boxH * scale;

  // Extract scanline strokes and boundary contours
  const strokes: GlyphStroke[] = [];
  const visited = new Uint8Array(gw * gh);

  // Scanline tracing with step of 2-3px for natural handwriting stroke resolution
  const step = Math.max(2, Math.floor(scale * 1.2));

  for (let ly = 0; ly < gh; ly += step) {
    let currentStroke: { x: number; y: number; pressure: number }[] = [];

    for (let lx = 0; lx < gw; lx += step) {
      const idx = ly * gw + lx;
      if (grid[idx] && !visited[idx]) {
        visited[idx] = 1;

        const fontX = Math.round((lx - pad) * scale + offsetX);
        const fontY = Math.round((ly - pad) * scale + offsetY);

        // Keep inside canvas bounds
        if (fontX >= 30 && fontX <= CANVAS_SIZE - 30 && fontY >= 30 && fontY <= CANVAS_SIZE - 30) {
          currentStroke.push({ x: fontX, y: fontY, pressure: 1.0 });
        }
      } else if (currentStroke.length > 0) {
        if (currentStroke.length >= 2) {
          strokes.push(currentStroke);
        }
        currentStroke = [];
      }
    }

    if (currentStroke.length >= 2) {
      strokes.push(currentStroke);
    }
  }

  // If scanlines produced very few strokes (e.g. thin vertical lines like 'l', '1', 'I'),
  // add a vertical column scan to capture crisp vertical stems
  if (strokes.length <= 1) {
    for (let lx = 0; lx < gw; lx += step) {
      let currentStroke: { x: number; y: number; pressure: number }[] = [];

      for (let ly = 0; ly < gh; ly += step) {
        const idx = ly * gw + lx;
        if (grid[idx] && !visited[idx]) {
          visited[idx] = 1;
          const fontX = Math.round((lx - pad) * scale + offsetX);
          const fontY = Math.round((ly - pad) * scale + offsetY);
          if (fontX >= 30 && fontX <= CANVAS_SIZE - 30 && fontY >= 30 && fontY <= CANVAS_SIZE - 30) {
            currentStroke.push({ x: fontX, y: fontY, pressure: 1.0 });
          }
        } else if (currentStroke.length > 0) {
          if (currentStroke.length >= 2) {
            strokes.push(currentStroke);
          }
          currentStroke = [];
        }
      }
      if (currentStroke.length >= 2) {
        strokes.push(currentStroke);
      }
    }
  }

  return strokes;
}

/**
 * Traces a user-defined manual crop rectangle on an image into font strokes
 */
export function traceCropToGlyphStrokes(
  sourceImage: HTMLImageElement | HTMLCanvasElement,
  crop: { x: number; y: number; width: number; height: number },
  threshold = 135,
  invert = false,
  baselineOffset = 0
): GlyphStroke[] {
  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = Math.max(10, Math.round(crop.width));
  cropCanvas.height = Math.max(10, Math.round(crop.height));
  const ctx = cropCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  ctx.drawImage(
    sourceImage,
    crop.x,
    crop.y,
    crop.width,
    crop.height,
    0,
    0,
    cropCanvas.width,
    cropCanvas.height
  );

  const imgData = ctx.getImageData(0, 0, cropCanvas.width, cropCanvas.height);
  const data = imgData.data;
  const points: { x: number; y: number }[] = [];

  let minX = cropCanvas.width;
  let maxX = 0;
  let minY = cropCanvas.height;
  let maxY = 0;

  for (let y = 0; y < cropCanvas.height; y++) {
    for (let x = 0; x < cropCanvas.width; x++) {
      const idx = (y * cropCanvas.width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];

      if (a < 80) continue;

      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const isInk = invert ? lum > threshold : lum < threshold;

      if (isInk) {
        points.push({ x, y });
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (points.length < 15 || maxX <= minX || maxY <= minY) {
    return [];
  }

  return vectorizeInkPoints(
    points,
    minX,
    minY,
    maxX - minX + 1,
    maxY - minY + 1,
    baselineOffset
  );
}

// ============================================================================
// MAGIC WAND & AUTO-CUT ENGINE
// ============================================================================

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface MagicWandExtractOptions {
  tolerance: number; // 5 - 100 (color distance sensitivity)
  mergeNearbyStrokes: boolean; // capture dots on i/j, crossbars, broken strokes
  removeFromSource: boolean; // lift/erase the cut character out of the source picture
  invert?: boolean;
  snapRadius?: number; // auto-snap click to nearest ink stroke within radius (px)
}

export interface MagicWandEraseOptions {
  tolerance: number; // 5 - 100
  contiguous: boolean; // true = flood-fill connected area; false = global color match
}

export interface AutoCutOptions {
  sensitivity: number; // 10 - 90 (higher = extracts lighter strokes, default ~42)
  removeLines: boolean; // suppress faint horizontal ruled notebook lines
  minArea: number;
  invert: boolean;
  mergeAdjacent: boolean;
}

/**
 * Helper: Creates a crisp transparent-background PNG cutout containing only the
 * isolated ink pixels (with subtle anti-aliased edge retention).
 */
export function createTransparentCutoutFromPoints(
  sourceImgData: ImageData,
  srcWidth: number,
  points: { x: number; y: number }[],
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number
): string {
  const cutoutCanvas = document.createElement('canvas');
  cutoutCanvas.width = Math.max(1, cropW);
  cutoutCanvas.height = Math.max(1, cropH);
  const ctx = cutoutCanvas.getContext('2d');
  if (!ctx) return '';

  const outImg = ctx.createImageData(cutoutCanvas.width, cutoutCanvas.height);
  const out = outImg.data;
  const src = sourceImgData.data;
  const srcHeight = sourceImgData.height;

  // Mark core ink pixels in local coordinates
  const mask = new Uint8Array(cropW * cropH);
  for (const pt of points) {
    const lx = pt.x - cropX;
    const ly = pt.y - cropY;
    if (lx >= 0 && lx < cropW && ly >= 0 && ly < cropH) {
      mask[ly * cropW + lx] = 2; // Core ink
    }
  }

  // Soft 1px fringe for smooth anti-aliased glyph edges
  for (let ly = 0; ly < cropH; ly++) {
    for (let lx = 0; lx < cropW; lx++) {
      const lIdx = ly * cropW + lx;
      if (mask[lIdx] === 2) continue;
      const sx = cropX + lx;
      const sy = cropY + ly;
      if (sx < 0 || sx >= srcWidth || sy < 0 || sy >= srcHeight) continue;

      let hasCoreNeighbor = false;
      if (lx > 0 && mask[lIdx - 1] === 2) hasCoreNeighbor = true;
      else if (lx < cropW - 1 && mask[lIdx + 1] === 2) hasCoreNeighbor = true;
      else if (ly > 0 && mask[lIdx - cropW] === 2) hasCoreNeighbor = true;
      else if (ly < cropH - 1 && mask[lIdx + cropW] === 2) hasCoreNeighbor = true;

      if (hasCoreNeighbor) {
        mask[lIdx] = 1; // Soft edge
      }
    }
  }

  for (let ly = 0; ly < cropH; ly++) {
    const sy = cropY + ly;
    if (sy < 0 || sy >= srcHeight) continue;
    for (let lx = 0; lx < cropW; lx++) {
      const m = mask[ly * cropW + lx];
      if (m === 0) continue;
      const sx = cropX + lx;
      if (sx < 0 || sx >= srcWidth) continue;

      const sIdx = (sy * srcWidth + sx) * 4;
      const dIdx = (ly * cropW + lx) * 4;
      out[dIdx] = src[sIdx];
      out[dIdx + 1] = src[sIdx + 1];
      out[dIdx + 2] = src[sIdx + 2];
      out[dIdx + 3] = m === 2 ? Math.max(src[sIdx + 3], 235) : Math.round(src[sIdx + 3] * 0.45);
    }
  }

  ctx.putImageData(outImg, 0, 0);
  return cutoutCanvas.toDataURL('image/png');
}

/**
 * Estimates the dominant paper background color from border & sparse interior samples.
 */
export function samplePaperBackgroundColor(imgData: ImageData, invert = false): RgbColor {
  const { width, height, data } = imgData;
  const samples: { r: number; g: number; b: number; lum: number }[] = [];

  const stepX = Math.max(1, Math.floor(width / 32));
  const stepY = Math.max(1, Math.floor(height / 32));

  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 120) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      samples.push({ r, g, b, lum: 0.299 * r + 0.587 * g + 0.114 * b });
    }
  }

  if (samples.length === 0) {
    return invert ? { r: 20, g: 24, b: 32 } : { r: 248, g: 246, b: 240 };
  }

  samples.sort((a, b) => a.lum - b.lum);
  const targetIdx = invert
    ? Math.floor(samples.length * 0.18)
    : Math.min(samples.length - 1, Math.floor(samples.length * 0.82));
  const picked = samples[targetIdx];
  return { r: picked.r, g: picked.g, b: picked.b };
}

function colorDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Computes local surrounding background fill color around a set of points (or returns transparent
 * if the surrounding area is already transparent).
 */
function sampleLocalFillAroundBox(
  imgData: ImageData,
  selectedMask: Uint8Array,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  fallback: RgbColor
): { r: number; g: number; b: number; a: number } {
  const { width, height, data } = imgData;
  const ring = 6;
  const x0 = Math.max(0, minX - ring);
  const y0 = Math.max(0, minY - ring);
  const x1 = Math.min(width - 1, maxX + ring);
  const y1 = Math.min(height - 1, maxY + ring);

  let transparentCount = 0;
  let opaqueCount = 0;
  const opaqueSamples: { r: number; g: number; b: number; lum: number }[] = [];

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const pIdx = y * width + x;
      if (selectedMask[pIdx]) continue;
      // Only sample border ring around the bounding box
      if (x >= minX && x <= maxX && y >= minY && y <= maxY) continue;
      const idx = pIdx * 4;
      if (data[idx + 3] < 40) {
        transparentCount++;
      } else {
        opaqueCount++;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        opaqueSamples.push({ r, g, b, lum: 0.299 * r + 0.587 * g + 0.114 * b });
      }
    }
  }

  if (transparentCount > opaqueCount) {
    return { r: 0, g: 0, b: 0, a: 0 };
  }

  if (opaqueSamples.length === 0) {
    return { ...fallback, a: 255 };
  }

  opaqueSamples.sort((a, b) => a.lum - b.lum);
  const med = opaqueSamples[Math.floor(opaqueSamples.length * 0.72)];
  return { r: med.r, g: med.g, b: med.b, a: 255 };
}

/**
 * Magic Wand: Click any character on the image to smart-snap to its ink stroke,
 * flood-fill its connected ink pixels, capture nearby diacritics (like i/j dots),
 * generate a crisp transparent cutout + vector strokes, and optionally lift/remove
 * the character from the source picture.
 */
export function magicWandExtractCharacter(
  imageSource: HTMLImageElement | HTMLCanvasElement,
  clickX: number,
  clickY: number,
  options: MagicWandExtractOptions
): {
  box: IsolatedBoundingBox | null;
  updatedSourceDataUrl: string | null;
  matchedPixels: number;
} {
  const canvas = document.createElement('canvas');
  const w = 'naturalWidth' in imageSource ? imageSource.naturalWidth || imageSource.width : imageSource.width;
  const h = 'naturalHeight' in imageSource ? imageSource.naturalHeight || imageSource.height : imageSource.height;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { box: null, updatedSourceDataUrl: null, matchedPixels: 0 };

  ctx.drawImage(imageSource, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const cx0 = Math.max(0, Math.min(w - 1, Math.round(clickX)));
  const cy0 = Math.max(0, Math.min(h - 1, Math.round(clickY)));

  const paper = samplePaperBackgroundColor(imgData, Boolean(options.invert));
  const paperLum = 0.299 * paper.r + 0.587 * paper.g + 0.114 * paper.b;

  // Smart Ink Snap: if user clicked right beside a thin stroke, snap to the highest-contrast ink pixel within snapRadius
  const snapRadius = options.snapRadius ?? 14;
  let seedX = cx0;
  let seedY = cy0;

  const evalInkScore = (x: number, y: number): number => {
    const idx = (y * w + x) * 4;
    const a = data[idx + 3];
    if (a < 60) return -1;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const lumDiff = options.invert ? lum - paperLum : paperLum - lum;
    const dist = colorDist(r, g, b, paper.r, paper.g, paper.b);
    return Math.max(lumDiff, dist * 0.65);
  };

  let bestScore = evalInkScore(cx0, cy0);
  if (bestScore < 34) {
    let bestCandidateScore = bestScore;
    for (let rad = 1; rad <= snapRadius; rad++) {
      for (let dy = -rad; dy <= rad; dy++) {
        const ny = cy0 + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -rad; dx <= rad; dx++) {
          if (Math.abs(dx) !== rad && Math.abs(dy) !== rad) continue;
          const nx = cx0 + dx;
          if (nx < 0 || nx >= w) continue;
          const score = evalInkScore(nx, ny);
          if (score > bestCandidateScore + 8 && score >= 32) {
            bestCandidateScore = score;
            seedX = nx;
            seedY = ny;
          }
        }
      }
      if (bestCandidateScore >= 42) break;
    }
    bestScore = bestCandidateScore;
  }

  if (bestScore < 18) {
    return { box: null, updatedSourceDataUrl: null, matchedPixels: 0 };
  }

  const seedIdx = (seedY * w + seedX) * 4;
  const sr = data[seedIdx];
  const sg = data[seedIdx + 1];
  const sb = data[seedIdx + 2];

  // Effective color tolerance and minimum distance from paper so flood-fill never spills onto background
  const maxSeedDist = Math.max(22, options.tolerance * 2.5);
  const minPaperContrast = Math.max(16, Math.min(48, bestScore * 0.34));

  const isMatchingInk = (x: number, y: number): boolean => {
    const idx = (y * w + x) * 4;
    if (data[idx + 3] < 55) return false;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const distFromPaper = colorDist(r, g, b, paper.r, paper.g, paper.b);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const lumContrast = options.invert ? lum - paperLum : paperLum - lum;
    if (Math.max(lumContrast, distFromPaper * 0.65) < minPaperContrast) return false;

    const dSeed = colorDist(r, g, b, sr, sg, sb);
    return dSeed <= maxSeedDist;
  };

  // 8-connected BFS flood fill
  const selectedMask = new Uint8Array(w * h);
  const points: { x: number; y: number }[] = [];
  const queue: number[] = [seedY * w + seedX];
  selectedMask[seedY * w + seedX] = 1;

  let minX = seedX;
  let maxX = seedX;
  let minY = seedY;
  let maxY = seedY;

  // Guard max pixels (don't select the whole page)
  const maxAllowedPixels = Math.floor(w * h * 0.22);

  while (queue.length > 0 && points.length < maxAllowedPixels) {
    const cur = queue.pop()!;
    const cy = Math.floor(cur / w);
    const cx = cur % w;

    points.push({ x: cx, y: cy });
    if (cx < minX) minX = cx;
    if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;

    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx;
        if (nx < 0 || nx >= w) continue;
        const nIdx = ny * w + nx;
        if (selectedMask[nIdx]) continue;
        if (isMatchingInk(nx, ny)) {
          selectedMask[nIdx] = 1;
          queue.push(nIdx);
        }
      }
    }
  }

  // Optional: capture closely aligned nearby diacritics / dots (e.g. dot over i/j or split stroke)
  if (options.mergeNearbyStrokes && points.length >= 8 && points.length < maxAllowedPixels) {
    const compW = maxX - minX + 1;
    const compH = maxY - minY + 1;
    const searchLeft = Math.max(0, minX - Math.round(Math.max(4, compW * 0.15)));
    const searchRight = Math.min(w - 1, maxX + Math.round(Math.max(4, compW * 0.15)));
    const searchTop = Math.max(0, minY - Math.round(Math.max(16, compH * 0.48)));
    const searchBottom = Math.min(h - 1, maxY + Math.round(Math.max(8, compH * 0.18)));

    const subVisited = new Uint8Array(w * h);
    for (let y = searchTop; y <= searchBottom; y++) {
      for (let x = searchLeft; x <= searchRight; x++) {
        const pIdx = y * w + x;
        if (selectedMask[pIdx] || subVisited[pIdx]) continue;
        if (!isMatchingInk(x, y)) continue;

        // Explore candidate nearby component
        const subQueue = [pIdx];
        subVisited[pIdx] = 1;
        const subPts: { x: number; y: number }[] = [];
        let sMinX = x;
        let sMaxX = x;
        let sMinY = y;
        let sMaxY = y;

        while (subQueue.length > 0 && subPts.length < 4000) {
          const cur = subQueue.pop()!;
          const cy = Math.floor(cur / w);
          const cx = cur % w;
          subPts.push({ x: cx, y: cy });
          if (cx < sMinX) sMinX = cx;
          if (cx > sMaxX) sMaxX = cx;
          if (cy < sMinY) sMinY = cy;
          if (cy > sMaxY) sMaxY = cy;

          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < 0 || ny >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = cx + dx;
              if (nx < 0 || nx >= w) continue;
              const nIdx = ny * w + nx;
              if (selectedMask[nIdx] || subVisited[nIdx]) continue;
              if (isMatchingInk(nx, ny)) {
                subVisited[nIdx] = 1;
                subQueue.push(nIdx);
              }
            }
          }
        }

        // Only merge if it's a compact diacritic/dot/stroke aligned horizontally with the main letter
        const sW = sMaxX - sMinX + 1;
        const sH = sMaxY - sMinY + 1;
        const horizOverlap = Math.min(maxX, sMaxX) - Math.max(minX, sMinX);
        const isSmallDotOrBar =
          subPts.length >= 5 &&
          subPts.length <= Math.max(points.length * 0.65, 350) &&
          sW <= Math.max(compW * 1.1, 24) &&
          sH <= Math.max(compH * 0.65, 24) &&
          horizOverlap >= -Math.min(compW, sW) * 0.35;

        if (isSmallDotOrBar) {
          for (const pt of subPts) {
            selectedMask[pt.y * w + pt.x] = 1;
            points.push(pt);
            if (pt.x < minX) minX = pt.x;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.y > maxY) maxY = pt.y;
          }
        }
      }
    }
  }

  if (points.length < 8) {
    return { box: null, updatedSourceDataUrl: null, matchedPixels: points.length };
  }

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  const padding = Math.max(4, Math.round(Math.min(boxW, boxH) * 0.14));
  const cropX = Math.max(0, minX - padding);
  const cropY = Math.max(0, minY - padding);
  const cropW = Math.min(w - cropX, boxW + padding * 2);
  const cropH = Math.min(h - cropY, boxH + padding * 2);

  // Regular thumbnail crop
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = cropW;
  thumbCanvas.height = cropH;
  const tCtx = thumbCanvas.getContext('2d');
  if (tCtx) {
    tCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  }

  // Crisp transparent cutout PNG
  const cutoutDataUrl = createTransparentCutoutFromPoints(
    imgData,
    w,
    points,
    cropX,
    cropY,
    cropW,
    cropH
  );

  // Vectorized strokes cleanly from exact wand mask
  const strokes = vectorizeInkPoints(points, minX, minY, boxW, boxH, 0);

  // Optionally lift/remove the selected character out of the original picture
  let updatedSourceDataUrl: string | null = null;
  if (options.removeFromSource) {
    const fill = sampleLocalFillAroundBox(imgData, selectedMask, minX, minY, maxX, maxY, paper);
    // Dilate mask by 1px to eliminate dark anti-aliased fringe halos
    const toErase = new Uint8Array(w * h);
    for (const pt of points) {
      for (let dy = -1; dy <= 1; dy++) {
        const ny = pt.y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = pt.x + dx;
          if (nx < 0 || nx >= w) continue;
          toErase[ny * w + nx] = 1;
        }
      }
    }

    const updatedData = new Uint8ClampedArray(data);
    for (let i = 0; i < w * h; i++) {
      if (!toErase[i]) continue;
      const idx = i * 4;
      updatedData[idx] = fill.r;
      updatedData[idx + 1] = fill.g;
      updatedData[idx + 2] = fill.b;
      updatedData[idx + 3] = fill.a;
    }

    const outImgData = new ImageData(updatedData, w, h);
    ctx.putImageData(outImgData, 0, 0);
    updatedSourceDataUrl = canvas.toDataURL('image/png');
  }

  const newBox: IsolatedBoundingBox = {
    id: `wand-iso-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    x: cropX,
    y: cropY,
    width: cropW,
    height: cropH,
    pixelCount: points.length,
    previewDataUrl: thumbCanvas.toDataURL('image/png'),
    cutoutDataUrl,
    strokes,
    baselineOffset: 0,
    extractionMethod: 'magic-wand',
  };

  return {
    box: newBox,
    updatedSourceDataUrl,
    matchedPixels: points.length,
  };
}

/**
 * Magic Wand Background / Noise Eraser:
 * Click on paper background, shadow, or notebook line to strip matching color pixels
 * to transparency (contiguous flood-fill or global color replacement).
 */
export function magicWandEraseBackground(
  imageSource: HTMLImageElement | HTMLCanvasElement,
  clickX: number,
  clickY: number,
  options: MagicWandEraseOptions
): {
  updatedSourceDataUrl: string | null;
  removedPixels: number;
} {
  const canvas = document.createElement('canvas');
  const w = 'naturalWidth' in imageSource ? imageSource.naturalWidth || imageSource.width : imageSource.width;
  const h = 'naturalHeight' in imageSource ? imageSource.naturalHeight || imageSource.height : imageSource.height;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { updatedSourceDataUrl: null, removedPixels: 0 };

  ctx.drawImage(imageSource, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const cx0 = Math.max(0, Math.min(w - 1, Math.round(clickX)));
  const cy0 = Math.max(0, Math.min(h - 1, Math.round(clickY)));
  const sIdx = (cy0 * w + cx0) * 4;

  // Already transparent
  if (data[sIdx + 3] < 20) {
    return { updatedSourceDataUrl: null, removedPixels: 0 };
  }

  const sr = data[sIdx];
  const sg = data[sIdx + 1];
  const sb = data[sIdx + 2];

  const hardDist = Math.max(10, options.tolerance * 2.35);
  const featherDist = hardDist * 1.28;
  let removedPixels = 0;

  if (!options.contiguous) {
    // Global color match across entire image
    for (let i = 0; i < w * h; i++) {
      const idx = i * 4;
      if (data[idx + 3] === 0) continue;
      const d = colorDist(data[idx], data[idx + 1], data[idx + 2], sr, sg, sb);
      if (d <= hardDist) {
        data[idx + 3] = 0;
        removedPixels++;
      } else if (d < featherDist) {
        const ratio = (d - hardDist) / (featherDist - hardDist);
        data[idx + 3] = Math.round(data[idx + 3] * ratio);
      }
    }
  } else {
    // Contiguous 4-connected BFS flood fill
    const visited = new Uint8Array(w * h);
    const erased = new Uint8Array(w * h);
    const start = cy0 * w + cx0;
    const queue = [start];
    visited[start] = 1;

    while (queue.length > 0) {
      const cur = queue.pop()!;
      const idx = cur * 4;
      data[idx + 3] = 0;
      erased[cur] = 1;
      removedPixels++;

      const cy = Math.floor(cur / w);
      const cx = cur % w;

      const neighbors = [
        cx > 0 ? cur - 1 : -1,
        cx < w - 1 ? cur + 1 : -1,
        cy > 0 ? cur - w : -1,
        cy < h - 1 ? cur + w : -1,
      ];

      for (const n of neighbors) {
        if (n < 0 || visited[n]) continue;
        visited[n] = 1;
        const nIdx = n * 4;
        if (data[nIdx + 3] === 0) continue;
        const d = colorDist(data[nIdx], data[nIdx + 1], data[nIdx + 2], sr, sg, sb);
        if (d <= hardDist) {
          queue.push(n);
        } else if (d < featherDist) {
          const ratio = (d - hardDist) / (featherDist - hardDist);
          data[nIdx + 3] = Math.round(data[nIdx + 3] * ratio);
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return {
    updatedSourceDataUrl: canvas.toDataURL('image/png'),
    removedPixels,
  };
}

/**
 * Removes (lifts/inpaints) an already-isolated character bounding box out of the source picture,
 * replacing its ink pixels with the local surrounding paper color (or transparency).
 */
export function removeBoxFromImage(
  imageSource: HTMLImageElement | HTMLCanvasElement,
  box: { x: number; y: number; width: number; height: number },
  threshold = 135,
  invert = false
): string | null {
  const canvas = document.createElement('canvas');
  const w = 'naturalWidth' in imageSource ? imageSource.naturalWidth || imageSource.width : imageSource.width;
  const h = 'naturalHeight' in imageSource ? imageSource.naturalHeight || imageSource.height : imageSource.height;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(imageSource, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  const minX = Math.max(0, Math.floor(box.x));
  const minY = Math.max(0, Math.floor(box.y));
  const maxX = Math.min(w - 1, Math.ceil(box.x + box.width));
  const maxY = Math.min(h - 1, Math.ceil(box.y + box.height));

  const paper = samplePaperBackgroundColor(imgData, invert);
  const selectedMask = new Uint8Array(w * h);

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const pIdx = y * w + x;
      const idx = pIdx * 4;
      if (data[idx + 3] < 40) continue;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      const isInk = invert ? lum > threshold - 15 : lum < threshold + 18;
      if (isInk) {
        selectedMask[pIdx] = 1;
      }
    }
  }

  const fill = sampleLocalFillAroundBox(imgData, selectedMask, minX, minY, maxX, maxY, paper);

  // Dilate slightly by 1px for clean removal without dark outline residue
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const pIdx = y * w + x;
      if (!selectedMask[pIdx]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const idx = (ny * w + nx) * 4;
          data[idx] = fill.r;
          data[idx + 1] = fill.g;
          data[idx + 2] = fill.b;
          data[idx + 3] = fill.a;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * One-Click Auto-Cut:
 * Adaptively estimates local lighting & paper background across a coarse grid,
 * optionally suppresses faint horizontal notebook ruled lines, strips the background
 * cleanly to alpha transparency, and isolates every character as a clean cutout + vector strokes.
 */
export function autoCutCharactersFromImage(
  imageSource: HTMLImageElement | HTMLCanvasElement,
  options: AutoCutOptions
): {
  cutoutImageDataUrl: string;
  boxes: IsolatedBoundingBox[];
  width: number;
  height: number;
  removedBackgroundPercent: number;
} {
  const canvas = document.createElement('canvas');
  const rawW = 'naturalWidth' in imageSource ? imageSource.naturalWidth || imageSource.width : imageSource.width;
  const rawH = 'naturalHeight' in imageSource ? imageSource.naturalHeight || imageSource.height : imageSource.height;
  const maxDim = 1800;
  const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
  const width = Math.round(rawW * scale);
  const height = Math.round(rawH * scale);
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { cutoutImageDataUrl: '', boxes: [], width, height, removedBackgroundPercent: 0 };
  }

  ctx.drawImage(imageSource, 0, 0, width, height);
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  // Step 1: Adaptive local background grid (handles uneven shadows & warm paper)
  const blockSize = Math.max(32, Math.round(Math.min(width, height) / 14));
  const cols = Math.max(1, Math.ceil(width / blockSize));
  const rows = Math.max(1, Math.ceil(height / blockSize));
  const bgGridR = new Float32Array(cols * rows);
  const bgGridG = new Float32Array(cols * rows);
  const bgGridB = new Float32Array(cols * rows);
  const bgGridLum = new Float32Array(cols * rows);

  const globalPaper = samplePaperBackgroundColor(imgData, options.invert);
  const globalPaperLum = 0.299 * globalPaper.r + 0.587 * globalPaper.g + 0.114 * globalPaper.b;

  for (let by = 0; by < rows; by++) {
    for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * blockSize;
      const y0 = by * blockSize;
      const x1 = Math.min(width, x0 + blockSize);
      const y1 = Math.min(height, y0 + blockSize);

      const blockSamples: { r: number; g: number; b: number; lum: number }[] = [];
      for (let y = y0; y < y1; y += 3) {
        for (let x = x0; x < x1; x += 3) {
          const idx = (y * width + x) * 4;
          if (data[idx + 3] < 80) continue;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          blockSamples.push({ r, g, b, lum: 0.299 * r + 0.587 * g + 0.114 * b });
        }
      }

      const gIdx = by * cols + bx;
      if (blockSamples.length < 4) {
        bgGridR[gIdx] = globalPaper.r;
        bgGridG[gIdx] = globalPaper.g;
        bgGridB[gIdx] = globalPaper.b;
        bgGridLum[gIdx] = globalPaperLum;
      } else {
        blockSamples.sort((a, b) => a.lum - b.lum);
        const pickIdx = options.invert
          ? Math.floor(blockSamples.length * 0.18)
          : Math.min(blockSamples.length - 1, Math.floor(blockSamples.length * 0.82));
        const p = blockSamples[pickIdx];
        bgGridR[gIdx] = p.r;
        bgGridG[gIdx] = p.g;
        bgGridB[gIdx] = p.b;
        bgGridLum[gIdx] = p.lum;
      }
    }
  }

  // Bilinear sample helper for smooth local paper background
  const getLocalBg = (x: number, y: number): [number, number, number, number] => {
    const gx = Math.max(0, Math.min(cols - 1, (x - blockSize * 0.5) / blockSize));
    const gy = Math.max(0, Math.min(rows - 1, (y - blockSize * 0.5) / blockSize));
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const x1 = Math.min(cols - 1, x0 + 1);
    const y1 = Math.min(rows - 1, y0 + 1);
    const tx = gx - x0;
    const ty = gy - y0;

    const i00 = y0 * cols + x0;
    const i10 = y0 * cols + x1;
    const i01 = y1 * cols + x0;
    const i11 = y1 * cols + x1;

    const w00 = (1 - tx) * (1 - ty);
    const w10 = tx * (1 - ty);
    const w01 = (1 - tx) * ty;
    const w11 = tx * ty;

    return [
      bgGridR[i00] * w00 + bgGridR[i10] * w10 + bgGridR[i01] * w01 + bgGridR[i11] * w11,
      bgGridG[i00] * w00 + bgGridG[i10] * w10 + bgGridG[i01] * w01 + bgGridG[i11] * w11,
      bgGridB[i00] * w00 + bgGridB[i10] * w10 + bgGridB[i01] * w01 + bgGridB[i11] * w11,
      bgGridLum[i00] * w00 + bgGridLum[i10] * w10 + bgGridLum[i01] * w01 + bgGridLum[i11] * w11,
    ];
  };

  // Step 2: Compute per-pixel ink strength against local background
  // Higher sensitivity => lower cutoff delta required to qualify as ink
  const cutoff = Math.max(12, 84 - options.sensitivity * 0.72);
  const softRange = 18;
  const totalPixels = width * height;
  const inkScore = new Float32Array(totalPixels);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pIdx = y * width + x;
      const idx = pIdx * 4;
      if (data[idx + 3] < 40) {
        inkScore[pIdx] = 0;
        continue;
      }
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const [br, bg, bb, bLum] = getLocalBg(x, y);
      const lumDiff = options.invert ? lum - bLum : bLum - lum;
      const chromaDist = colorDist(r, g, b, br, bg, bb);
      inkScore[pIdx] = Math.max(lumDiff, chromaDist * 0.62);
    }
  }

  // Step 3: Optional faint horizontal notebook ruled-line detector & suppressor
  const ruledLineRow = new Uint8Array(height);
  if (options.removeLines) {
    for (let y = 0; y < height; y++) {
      let faintHits = 0;
      let strongHits = 0;
      for (let x = 0; x < width; x += 2) {
        const s = inkScore[y * width + x];
        if (s >= 8 && s < cutoff * 1.45) faintHits++;
        if (s >= cutoff * 1.45) strongHits++;
      }
      const coverage = (faintHits + strongHits) / (width / 2);
      // Long continuous horizontal band of faint contrast => notebook line!
      if (coverage > 0.42 && faintHits > strongHits * 1.5) {
        ruledLineRow[y] = 1;
        if (y > 0) ruledLineRow[y - 1] = 1;
        if (y < height - 1) ruledLineRow[y + 1] = 1;
      }
    }
  }

  // Step 4: Build transparent cutout image + binary ink mask
  const binary = new Uint8Array(totalPixels);
  const outImg = ctx.createImageData(width, height);
  const out = outImg.data;
  let removedBgCount = 0;

  for (let y = 0; y < height; y++) {
    const rowCutoff = ruledLineRow[y] ? cutoff * 1.65 : cutoff;
    for (let x = 0; x < width; x++) {
      const pIdx = y * width + x;
      const idx = pIdx * 4;
      const s = inkScore[pIdx];

      if (s >= rowCutoff) {
        binary[pIdx] = 1;
        out[idx] = data[idx];
        out[idx + 1] = data[idx + 1];
        out[idx + 2] = data[idx + 2];
        // Crisp opaque alpha for strong ink, smooth anti-alias ramp near edge
        const alphaBoost = Math.min(1, (s - rowCutoff + softRange * 0.4) / softRange);
        out[idx + 3] = Math.round(Math.min(255, data[idx + 3] * Math.max(0.55, alphaBoost)));
      } else if (s > rowCutoff - softRange * 0.55) {
        // Soft anti-aliased fringe pixel
        const t = (s - (rowCutoff - softRange * 0.55)) / (softRange * 0.55);
        out[idx] = data[idx];
        out[idx + 1] = data[idx + 1];
        out[idx + 2] = data[idx + 2];
        out[idx + 3] = Math.round(data[idx + 3] * t * 0.45);
        removedBgCount++;
      } else {
        out[idx] = 0;
        out[idx + 1] = 0;
        out[idx + 2] = 0;
        out[idx + 3] = 0;
        removedBgCount++;
      }
    }
  }

  ctx.putImageData(outImg, 0, 0);
  const cutoutImageDataUrl = canvas.toDataURL('image/png');

  // Step 5: Isolate connected components directly from our cleaned cutout
  const visited = new Uint8Array(totalPixels);
  const rawBoxes: {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    pixels: number;
    points: { x: number; y: number }[];
  }[] = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIdx = y * width + x;
      if (!binary[startIdx] || visited[startIdx]) continue;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let pixelCount = 0;
      const points: { x: number; y: number }[] = [];
      const queue = [startIdx];
      visited[startIdx] = 1;

      while (queue.length > 0) {
        const curIdx = queue.pop()!;
        const cy = Math.floor(curIdx / width);
        const cx = curIdx % width;
        pixelCount++;
        points.push({ x: cx, y: cy });
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = ny * width + nx;
            if (binary[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }
      }

      const boxW = maxX - minX + 1;
      const boxH = maxY - minY + 1;
      const isNoise = pixelCount < options.minArea || (boxW <= 2 && boxH <= 2);
      const isFullBorder = boxW > width * 0.94 && boxH > height * 0.94;
      if (!isNoise && !isFullBorder) {
        rawBoxes.push({ minX, minY, maxX, maxY, pixels: pixelCount, points });
      }
    }
  }

  // Merge adjacent diacritics / overlapping strokes
  let merged = [...rawBoxes];
  if (options.mergeAdjacent) {
    let changed = true;
    while (changed) {
      changed = false;
      const nextMerged: typeof rawBoxes = [];
      const used = new Set<number>();

      for (let i = 0; i < merged.length; i++) {
        if (used.has(i)) continue;
        let b1 = merged[i];
        for (let j = i + 1; j < merged.length; j++) {
          if (used.has(j)) continue;
          const b2 = merged[j];
          const w1 = b1.maxX - b1.minX + 1;
          const h1 = b1.maxY - b1.minY + 1;
          const w2 = b2.maxX - b2.minX + 1;
          const h2 = b2.maxY - b2.minY + 1;

          const horizOverlap = Math.min(b1.maxX, b2.maxX) - Math.max(b1.minX, b2.minX);
          const vertDist = Math.max(b1.minY, b2.minY) - Math.min(b1.maxY, b2.maxY);

          const isDotOrAccent =
            horizOverlap > -Math.min(w1, w2) * 0.5 &&
            vertDist >= 0 &&
            vertDist < Math.max(h1, h2) * 0.75 &&
            (Math.min(w1, w2) < Math.max(w1, w2) * 0.6 || Math.min(h1, h2) < Math.max(h1, h2) * 0.6);

          const overlapX = Math.min(b1.maxX, b2.maxX) >= Math.max(b1.minX, b2.minX) - 4;
          const overlapY = Math.min(b1.maxY, b2.maxY) >= Math.max(b1.minY, b2.minY) - 4;
          const isOverlappingStrokes =
            overlapX &&
            overlapY &&
            Math.abs((b1.minY + b1.maxY) / 2 - (b2.minY + b2.maxY) / 2) < Math.max(h1, h2) * 0.8;

          if (isDotOrAccent || isOverlappingStrokes) {
            b1 = {
              minX: Math.min(b1.minX, b2.minX),
              minY: Math.min(b1.minY, b2.minY),
              maxX: Math.max(b1.maxX, b2.maxX),
              maxY: Math.max(b1.maxY, b2.maxY),
              pixels: b1.pixels + b2.pixels,
              points: [...b1.points, ...b2.points],
            };
            used.add(j);
            changed = true;
          }
        }
        nextMerged.push(b1);
      }
      merged = nextMerged;
    }
  }

  // Sort in natural reading order
  const avgHeight =
    merged.length > 0
      ? merged.reduce((sum, b) => sum + (b.maxY - b.minY + 1), 0) / merged.length
      : 50;

  merged.sort((a, b) => {
    const centerAy = (a.minY + a.maxY) / 2;
    const centerBy = (b.minY + b.maxY) / 2;
    if (Math.abs(centerAy - centerBy) < avgHeight * 0.55) {
      return a.minX - b.minX;
    }
    return centerAy - centerBy;
  });

  const boxes: IsolatedBoundingBox[] = merged.map((b, idx) => {
    const boxW = b.maxX - b.minX + 1;
    const boxH = b.maxY - b.minY + 1;
    const padding = Math.max(4, Math.round(Math.min(boxW, boxH) * 0.12));
    const cropX = Math.max(0, b.minX - padding);
    const cropY = Math.max(0, b.minY - padding);
    const cropW = Math.min(width - cropX, boxW + padding * 2);
    const cropH = Math.min(height - cropY, boxH + padding * 2);

    const cutoutCanvas = document.createElement('canvas');
    cutoutCanvas.width = cropW;
    cutoutCanvas.height = cropH;
    const cCtx = cutoutCanvas.getContext('2d');
    if (cCtx) {
      cCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    }
    const cutoutDataUrl = cutoutCanvas.toDataURL('image/png');
    const strokes = vectorizeInkPoints(b.points, b.minX, b.minY, boxW, boxH, 0);

    return {
      id: `autocut-iso-${idx}-${Date.now().toString(36)}`,
      x: cropX,
      y: cropY,
      width: cropW,
      height: cropH,
      pixelCount: b.pixels,
      previewDataUrl: cutoutDataUrl,
      cutoutDataUrl,
      strokes,
      baselineOffset: 0,
      extractionMethod: 'auto-cut',
    };
  });

  return {
    cutoutImageDataUrl,
    boxes,
    width,
    height,
    removedBackgroundPercent: Math.round((removedBgCount / Math.max(1, totalPixels)) * 100),
  };
}
