import { GlyphPoint, GlyphStroke } from '../types/font';

/**
 * Linearly interpolates between two GlyphPoints at parameter t in [0, 1].
 */
function interpolatePoint(A: GlyphPoint, B: GlyphPoint, t: number): GlyphPoint {
  const clampedT = Math.max(0, Math.min(1, t));
  const pA = A.pressure !== undefined ? A.pressure : 1;
  const pB = B.pressure !== undefined ? B.pressure : 1;
  return {
    x: Math.round(A.x + (B.x - A.x) * clampedT),
    y: Math.round(A.y + (B.y - A.y) * clampedT),
    pressure: Math.round((pA + (pB - pA) * clampedT) * 100) / 100,
  };
}

/**
 * Selectively erases portions of a single continuous stroke within a circle of (cx, cy, r).
 * Intersects each segment with the circle boundary and cleanly splits the stroke
 * into sub-strokes if cut through the middle, excising only the exact internal points.
 */
function eraseSingleStroke(
  stroke: GlyphStroke,
  cx: number,
  cy: number,
  r: number,
  taperCutEnds = false
): { subStrokes: GlyphStroke[]; changed: boolean } {
  if (!stroke || stroke.length === 0) {
    return { subStrokes: [], changed: false };
  }

  // Fast bounding box check
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const pt of stroke) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }

  if (cx + r < minX || cx - r > maxX || cy + r < minY || cy - r > maxY) {
    // Entire stroke is outside eraser circle bounding box
    return { subStrokes: [stroke], changed: false };
  }

  // Single-point dot case
  if (stroke.length === 1) {
    const dist = Math.hypot(stroke[0].x - cx, stroke[0].y - cy);
    if (dist <= r) {
      return { subStrokes: [], changed: true };
    }
    return { subStrokes: [stroke], changed: false };
  }

  let changed = false;
  const subStrokes: GlyphStroke[] = [];
  let currentSub: GlyphPoint[] = [];

  const rSq = r * r;

  for (let i = 0; i < stroke.length - 1; i++) {
    const A = stroke[i];
    const B = stroke[i + 1];

    const distSqA = (A.x - cx) ** 2 + (A.y - cy) ** 2;
    const distSqB = (B.x - cx) ** 2 + (B.y - cy) ** 2;

    const inA = distSqA <= rSq;
    const inB = distSqB <= rSq;

    const dx = B.x - A.x;
    const dy = B.y - A.y;
    const lenSq = dx * dx + dy * dy;

    if (lenSq === 0) {
      // Zero length segment
      if (!inA) {
        if (currentSub.length === 0) currentSub.push(A);
      } else {
        changed = true;
      }
      continue;
    }

    // Solve quadratic equation for intersection with circle:
    // |A + t*(B - A) - C|^2 = r^2
    const fx = A.x - cx;
    const fy = A.y - cy;
    const a = lenSq;
    const b = 2 * (fx * dx + fy * dy);
    const c = fx * fx + fy * fy - rSq;
    const discriminant = b * b - 4 * a * c;

    if (!inA && !inB) {
      // Both points are outside. Does the line segment cut across the circle interior?
      if (discriminant > 0) {
        const sqrtDisc = Math.sqrt(discriminant);
        const t1 = (-b - sqrtDisc) / (2 * a);
        const t2 = (-b + sqrtDisc) / (2 * a);

        if (t1 > 0 && t2 < 1 && t1 < t2) {
          // Segment enters circle at t1 and exits at t2
          changed = true;
          const pEnter = interpolatePoint(A, B, t1);
          const pExit = interpolatePoint(A, B, t2);
          if (taperCutEnds) {
            pEnter.pressure = Math.max(0.25, Math.round((pEnter.pressure ?? 1) * 0.55 * 100) / 100);
            pExit.pressure = Math.max(0.25, Math.round((pExit.pressure ?? 1) * 0.55 * 100) / 100);
          }

          if (currentSub.length === 0) currentSub.push(A);
          currentSub.push(pEnter);
          if (currentSub.length >= 2) {
            subStrokes.push(currentSub);
          }
          currentSub = [pExit, B];
          continue;
        }
      }

      // Completely outside the circle
      if (currentSub.length === 0) currentSub.push(A);
      currentSub.push(B);
    } else if (!inA && inB) {
      // Enters the circle
      changed = true;
      let t = 0.5;
      if (discriminant >= 0) {
        const sqrtDisc = Math.sqrt(discriminant);
        const t1 = (-b - sqrtDisc) / (2 * a);
        const t2 = (-b + sqrtDisc) / (2 * a);
        if (t1 >= 0 && t1 <= 1) t = t1;
        else if (t2 >= 0 && t2 <= 1) t = t2;
      }
      const pEnter = interpolatePoint(A, B, t);
      if (taperCutEnds) {
        pEnter.pressure = Math.max(0.25, Math.round((pEnter.pressure ?? 1) * 0.55 * 100) / 100);
      }

      if (currentSub.length === 0) currentSub.push(A);
      currentSub.push(pEnter);
      if (currentSub.length >= 2) {
        subStrokes.push(currentSub);
      }
      currentSub = [];
    } else if (inA && !inB) {
      // Exits the circle
      changed = true;
      let t = 0.5;
      if (discriminant >= 0) {
        const sqrtDisc = Math.sqrt(discriminant);
        const t1 = (-b - sqrtDisc) / (2 * a);
        const t2 = (-b + sqrtDisc) / (2 * a);
        if (t2 >= 0 && t2 <= 1) t = t2;
        else if (t1 >= 0 && t1 <= 1) t = t1;
      }
      const pExit = interpolatePoint(A, B, t);
      if (taperCutEnds) {
        pExit.pressure = Math.max(0.25, Math.round((pExit.pressure ?? 1) * 0.55 * 100) / 100);
      }
      currentSub = [pExit, B];
    } else {
      // Both inA and inB are inside the circle: wholly excised
      changed = true;
      if (currentSub.length >= 2) {
        subStrokes.push(currentSub);
      }
      currentSub = [];
    }
  }

  // Push final remaining sub-stroke
  if (currentSub.length >= 2) {
    subStrokes.push(currentSub);
  }

  return { subStrokes, changed };
}

/**
 * Selectively erases segments of glyph strokes within an eraser circular radius at (eraserX, eraserY).
 *
 * @param strokes The current array of glyph strokes.
 * @param eraserX Center X coordinate of eraser in canvas space.
 * @param eraserY Center Y coordinate of eraser in canvas space.
 * @param radius Radius of the circular eraser.
 * @param taperCutEnds Optional flag to smoothly taper pressure at newly sliced endpoints.
 * @returns Object with updated strokes and a boolean indicating if any strokes changed.
 */
export function eraseStrokeSegments(
  strokes: GlyphStroke[],
  eraserX: number,
  eraserY: number,
  radius: number,
  taperCutEnds = false
): { strokes: GlyphStroke[]; changed: boolean } {
  if (!strokes || strokes.length === 0) {
    return { strokes, changed: false };
  }

  let anyChanged = false;
  const resultStrokes: GlyphStroke[] = [];

  for (const stroke of strokes) {
    const { subStrokes, changed } = eraseSingleStroke(stroke, eraserX, eraserY, radius, taperCutEnds);
    if (changed) {
      anyChanged = true;
    }
    resultStrokes.push(...subStrokes);
  }

  return { strokes: resultStrokes, changed: anyChanged };
}

/**
 * Sweeps the eraser along a continuous line path from (x1, y1) to (x2, y2).
 * This ensures that rapid mouse or stylus drags don't skip over strokes between pointer event frames.
 */
export function eraseStrokeSegmentsAlongPath(
  strokes: GlyphStroke[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  radius: number,
  taperCutEnds = false
): { strokes: GlyphStroke[]; changed: boolean } {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const stepSize = Math.max(4, radius * 0.45);
  const steps = Math.max(1, Math.ceil(dist / stepSize));

  let currentStrokes = strokes;
  let anyChanged = false;

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const cx = Math.round(x1 + (x2 - x1) * t);
    const cy = Math.round(y1 + (y2 - y1) * t);

    const result = eraseStrokeSegments(currentStrokes, cx, cy, radius, taperCutEnds);
    if (result.changed) {
      anyChanged = true;
      currentStrokes = result.strokes;
    }
  }

  return { strokes: currentStrokes, changed: anyChanged };
}

/**
 * Removes whole strokes if any of their points or segments fall within radius of (eraserX, eraserY).
 */
export function eraseWholeStrokesAtPoint(
  strokes: GlyphStroke[],
  eraserX: number,
  eraserY: number,
  radius: number
): { strokes: GlyphStroke[]; changed: boolean } {
  if (!strokes || strokes.length === 0) {
    return { strokes, changed: false };
  }

  let anyChanged = false;
  const remaining = strokes.filter((stroke) => {
    const { changed } = eraseSingleStroke(stroke, eraserX, eraserY, radius, false);
    if (changed) {
      anyChanged = true;
      return false;
    }
    return true;
  });

  return { strokes: remaining, changed: anyChanged };
}

/**
 * Sweeps whole-stroke erasure along a drag path from (x1, y1) to (x2, y2).
 */
export function eraseWholeStrokesAlongPath(
  strokes: GlyphStroke[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  radius: number
): { strokes: GlyphStroke[]; changed: boolean } {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const stepSize = Math.max(4, radius * 0.45);
  const steps = Math.max(1, Math.ceil(dist / stepSize));

  let currentStrokes = strokes;
  let anyChanged = false;

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const cx = Math.round(x1 + (x2 - x1) * t);
    const cy = Math.round(y1 + (y2 - y1) * t);

    const result = eraseWholeStrokesAtPoint(currentStrokes, cx, cy, radius);
    if (result.changed) {
      anyChanged = true;
      currentStrokes = result.strokes;
    }
  }

  return { strokes: currentStrokes, changed: anyChanged };
}

/**
 * Removes tiny stray stroke fragments or isolated specks shorter than minLengthPx
 * (often left behind after slicing through intersecting strokes).
 */
export function removeStrayFragments(
  strokes: GlyphStroke[],
  minLengthPx = 10
): { strokes: GlyphStroke[]; removedCount: number } {
  if (!strokes || strokes.length === 0) {
    return { strokes: [], removedCount: 0 };
  }

  let removedCount = 0;
  const filtered = strokes.filter((stroke) => {
    if (!stroke || stroke.length < 2) {
      removedCount++;
      return false;
    }
    let totalLen = 0;
    for (let i = 0; i < stroke.length - 1; i++) {
      totalLen += Math.hypot(stroke[i + 1].x - stroke[i].x, stroke[i + 1].y - stroke[i].y);
    }
    if (totalLen < minLengthPx) {
      removedCount++;
      return false;
    }
    return true;
  });

  return { strokes: filtered, removedCount };
}

/**
 * Computes which segments or strokes are currently intersected by the eraser brush at (cx, cy, r)
 * so the canvas can highlight the exact segments about to be excised in real time.
 */
export function getEraserIntersectedStrokes(
  strokes: GlyphStroke[],
  cx: number,
  cy: number,
  r: number,
  subMode: 'segment' | 'whole'
): { intersectedSegments: GlyphStroke[]; affectedStrokeCount: number } {
  if (!strokes || strokes.length === 0) {
    return { intersectedSegments: [], affectedStrokeCount: 0 };
  }

  const intersectedSegments: GlyphStroke[] = [];
  let affectedStrokeCount = 0;
  const rSq = r * r;

  for (const stroke of strokes) {
    if (!stroke || stroke.length === 0) continue;
    const { changed } = eraseSingleStroke(stroke, cx, cy, r, false);
    if (!changed) continue;

    affectedStrokeCount++;

    if (subMode === 'whole') {
      intersectedSegments.push(stroke);
      continue;
    }

    // For 'segment' mode, extract the exact segments inside the circle
    let currentInside: GlyphPoint[] = [];
    for (let i = 0; i < stroke.length - 1; i++) {
      const A = stroke[i];
      const B = stroke[i + 1];
      const inA = (A.x - cx) ** 2 + (A.y - cy) ** 2 <= rSq;
      const inB = (B.x - cx) ** 2 + (B.y - cy) ** 2 <= rSq;

      const dx = B.x - A.x;
      const dy = B.y - A.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq === 0) continue;

      const fx = A.x - cx;
      const fy = A.y - cy;
      const a = lenSq;
      const b = 2 * (fx * dx + fy * dy);
      const c = fx * fx + fy * fy - rSq;
      const discriminant = b * b - 4 * a * c;

      if (inA && inB) {
        if (currentInside.length === 0) currentInside.push(A);
        currentInside.push(B);
      } else if (!inA && inB && discriminant >= 0) {
        const sqrtDisc = Math.sqrt(discriminant);
        const t1 = (-b - sqrtDisc) / (2 * a);
        const t2 = (-b + sqrtDisc) / (2 * a);
        const t = t1 >= 0 && t1 <= 1 ? t1 : t2 >= 0 && t2 <= 1 ? t2 : 0.5;
        const pEnter = interpolatePoint(A, B, t);
        currentInside = [pEnter, B];
      } else if (inA && !inB && discriminant >= 0) {
        const sqrtDisc = Math.sqrt(discriminant);
        const t1 = (-b - sqrtDisc) / (2 * a);
        const t2 = (-b + sqrtDisc) / (2 * a);
        const t = t2 >= 0 && t2 <= 1 ? t2 : t1 >= 0 && t1 <= 1 ? t1 : 0.5;
        const pExit = interpolatePoint(A, B, t);
        if (currentInside.length === 0) currentInside.push(A);
        currentInside.push(pExit);
        if (currentInside.length >= 2) {
          intersectedSegments.push(currentInside);
        }
        currentInside = [];
      } else if (!inA && !inB && discriminant > 0) {
        const sqrtDisc = Math.sqrt(discriminant);
        const t1 = (-b - sqrtDisc) / (2 * a);
        const t2 = (-b + sqrtDisc) / (2 * a);
        if (t1 > 0 && t2 < 1 && t1 < t2) {
          const pEnter = interpolatePoint(A, B, t1);
          const pExit = interpolatePoint(A, B, t2);
          intersectedSegments.push([pEnter, pExit]);
        }
      }
    }
    if (currentInside.length >= 2) {
      intersectedSegments.push(currentInside);
    }
  }

  return { intersectedSegments, affectedStrokeCount };
}

/**
 * Renders the interactive Eraser reticle and highlights any stroke segments or whole strokes
 * currently under the eraser brush before/during excision.
 */
export function drawEraserCanvasOverlay(
  ctx: CanvasRenderingContext2D,
  strokes: GlyphStroke[],
  cursor: { x: number; y: number },
  radius: number,
  subMode: 'segment' | 'whole',
  baseWidth: number
): void {
  ctx.save();

  const isSegment = subMode === 'segment';
  const strokeColor = isSegment ? '#f43f5e' : '#f97316';
  const fillColor = isSegment ? 'rgba(244, 63, 94, 0.14)' : 'rgba(249, 115, 22, 0.16)';

  // 1. Highlight intersected stroke segments or whole strokes about to be erased
  const { intersectedSegments, affectedStrokeCount } = getEraserIntersectedStrokes(
    strokes,
    cursor.x,
    cursor.y,
    radius,
    subMode
  );

  if (intersectedSegments.length > 0) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = isSegment ? 'rgba(244, 63, 94, 0.85)' : 'rgba(249, 115, 22, 0.85)';
    ctx.lineWidth = Math.max(4, baseWidth * 0.95);

    for (const seg of intersectedSegments) {
      if (seg.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(seg[0].x, seg[0].y);
      for (let i = 1; i < seg.length; i++) {
        ctx.lineTo(seg[i].x, seg[i].y);
      }
      ctx.stroke();
    }

    // Dashed white inner centerline to make excised region unmistakable
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    for (const seg of intersectedSegments) {
      if (seg.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(seg[0].x, seg[0].y);
      for (let i = 1; i < seg.length; i++) {
        ctx.lineTo(seg[i].x, seg[i].y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // 2. Draw circular eraser brush boundary
  ctx.strokeStyle = strokeColor;
  ctx.fillStyle = fillColor;
  ctx.lineWidth = affectedStrokeCount > 0 ? 2.2 : 1.5;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.arc(cursor.x, cursor.y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([]);

  // 3. Draw precision scissors / target crosshair at center
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1.2;
  const ch = 4;
  ctx.beginPath();
  ctx.moveTo(cursor.x - ch, cursor.y);
  ctx.lineTo(cursor.x + ch, cursor.y);
  ctx.moveTo(cursor.x, cursor.y - ch);
  ctx.lineTo(cursor.x, cursor.y + ch);
  ctx.stroke();

  // 4. Floating mini-badge near cursor when intersecting strokes
  if (affectedStrokeCount > 0) {
    const label = isSegment ? 'Cut Segment' : `Delete ${affectedStrokeCount} Stroke${affectedStrokeCount > 1 ? 's' : ''}`;
    ctx.font = 'bold 10px "JetBrains Mono", monospace';
    const textW = ctx.measureText(label).width;
    const bx = cursor.x + radius + 8;
    const by = cursor.y - 6;
    ctx.fillStyle = isSegment ? 'rgba(159, 18, 57, 0.92)' : 'rgba(154, 52, 18, 0.92)';
    ctx.beginPath();
    ctx.roundRect(bx, by - 10, textW + 10, 16, 4);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + 5, by - 2);
  }

  ctx.restore();
}


