import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Upload,
  CheckCircle2,
  ZoomIn,
  ZoomOut,
  RefreshCw,
  Trash2,
  Crop,
  ChevronDown,
  ChevronUp,
  FileText,
  Check,
  Grid,
  Download,
  Wand2,
  Scissors,
  Eraser,
  MousePointer2,
  Undo2,
  RotateCcw,
} from 'lucide-react';
import {
  autoCutCharactersFromImage,
  createSampleHandwritingImage,
  DEFAULT_ISOLATOR_OPTIONS,
  isolateCharactersFromImage,
  IsolatedBoundingBox,
  IsolatorOptions,
  magicWandEraseBackground,
  magicWandExtractCharacter,
  removeBoxFromImage,
  traceCropToGlyphStrokes,
} from '../utils/imageIsolator';
import { downloadPopulatedTemplate } from '../utils/templateScanner';
import { GlyphStroke } from '../types/font';
import { strokesToSvgPath } from '../utils/fontEngine';

interface PhotoCharacterIsolatorProps {
  onApplyGlyphs: (glyphs: Record<string, GlyphStroke[]>) => void;
  onApplySingleGlyph?: (char: string, strokes: GlyphStroke[]) => void;
  onPlaceOnTemplateGrid?: (glyphs: Record<string, GlyphStroke[]>) => void;
  currentChar?: string;
}

const SEQUENCE_PRESETS = [
  { id: 'upper', label: 'A – Z (26)', chars: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' },
  { id: 'lower', label: 'a – z (26)', chars: 'abcdefghijklmnopqrstuvwxyz' },
  { id: 'digits', label: '0 – 9 (10)', chars: '0123456789' },
  { id: 'alphanumeric', label: 'A-Z + a-z + 0-9', chars: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' },
];

export const PhotoCharacterIsolator: React.FC<PhotoCharacterIsolatorProps> = ({
  onApplyGlyphs,
  onApplySingleGlyph,
  onPlaceOnTemplateGrid,
  currentChar = 'A',
}) => {
  const [originalImageSrc, setOriginalImageSrc] = useState<string | null>(null);
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [options, setOptions] = useState<IsolatorOptions>(DEFAULT_ISOLATOR_OPTIONS);
  const [boxes, setBoxes] = useState<IsolatedBoundingBox[]>([]);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'boxes' | 'binary' | 'original'>('boxes');
  const [customSequence, setCustomSequence] = useState<string>('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  const [zoom, setZoom] = useState<number>(1);
  const [appliedCount, setAppliedCount] = useState<number | null>(null);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);

  // Interactive Extraction Tool State
  const [activeTool, setActiveTool] = useState<'inspect' | 'wand-cut' | 'wand-erase' | 'crop'>('inspect');
  const [wandTolerance, setWandTolerance] = useState<number>(38);
  const [wandLiftFromPhoto, setWandLiftFromPhoto] = useState<boolean>(true);
  const [wandMergeDiacritics, setWandMergeDiacritics] = useState<boolean>(true);
  const [wandContiguousErase, setWandContiguousErase] = useState<boolean>(false);

  // Auto-Cut State
  const [autoCutSensitivity, setAutoCutSensitivity] = useState<number>(48);
  const [autoCutRemoveLines, setAutoCutRemoveLines] = useState<boolean>(true);
  const [hasTransparencyEdits, setHasTransparencyEdits] = useState<boolean>(false);
  const [toolFeedback, setToolFeedback] = useState<string | null>(null);
  const [wandClickPulse, setWandClickPulse] = useState<{ x: number; y: number; id: number } | null>(null);

  // Undo History for Image & Box Edits
  const [history, setHistory] = useState<
    { imageSrc: string; boxes: IsolatedBoundingBox[]; hasTransparencyEdits: boolean }[]
  >([]);

  // Manual Crop state
  const [cropStart, setCropStart] = useState<{ x: number; y: number } | null>(null);
  const [cropCurrent, setCropCurrent] = useState<{ x: number; y: number } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imgElementRef = useRef<HTMLImageElement | null>(null);
  const renderedImgRef = useRef<HTMLImageElement | null>(null);
  const imageContainerRef = useRef<HTMLDivElement | null>(null);

  const showFeedback = useCallback((msg: string) => {
    setToolFeedback(msg);
    setTimeout(() => {
      setToolFeedback((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  const loadImageElement = (src: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  // Process the image to isolate characters
  const processImage = useCallback(
    async (src: string, opts: IsolatorOptions, isNewUpload = false) => {
      setIsProcessing(true);
      try {
        const img = await loadImageElement(src);
        const result = isolateCharactersFromImage(img, opts);

        // Keep displayed image normalized to exact detection coordinate dimensions (1:1 pixel sync)
        const displaySrc = result.normalizedDataUrl || src;
        const normalizedImg = displaySrc !== src ? await loadImageElement(displaySrc) : img;
        imgElementRef.current = normalizedImg;
        setImageSrc(displaySrc);

        if (isNewUpload) {
          setOriginalImageSrc(displaySrc);
          setHistory([]);
          setHasTransparencyEdits(false);
        }

        // Auto-assign characters based on custom sequence or reading order
        const seq = customSequence || 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        const updatedBoxes = result.boxes.map((box, idx) => {
          const char = idx < seq.length ? seq[idx] : undefined;
          return {
            ...box,
            assignedChar: char,
          };
        });

        setBoxes(updatedBoxes);
        if (updatedBoxes.length > 0) {
          setSelectedBoxId(updatedBoxes[0].id);
        } else {
          setSelectedBoxId(null);
        }
      } catch (err) {
        console.error('Failed to isolate characters:', err);
      } finally {
        setIsProcessing(false);
      }
    },
    [customSequence]
  );

  // Load sample image on initial mount if none loaded
  useEffect(() => {
    const sample = createSampleHandwritingImage();
    setOriginalImageSrc(sample);
    setImageSrc(sample);
    processImage(sample, options, true);
  }, []);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      processImage(dataUrl, options, true);
    };
    reader.readAsDataURL(file);
  };

  // Paste from clipboard anywhere
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
          const blob = items[i].getAsFile();
          if (blob) {
            const reader = new FileReader();
            reader.onload = (event) => {
              const dataUrl = event.target?.result as string;
              processImage(dataUrl, options, true);
            };
            reader.readAsDataURL(blob);
          }
          break;
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [options, processImage]);

  // Save current state to undo stack
  const pushHistory = useCallback(() => {
    if (!imageSrc) return;
    setHistory((prev) => [
      ...prev.slice(-14),
      { imageSrc, boxes, hasTransparencyEdits },
    ]);
  }, [imageSrc, boxes, hasTransparencyEdits]);

  // Undo last Magic Wand / Auto-Cut / Lift edit
  const handleUndo = async () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setImageSrc(prev.imageSrc);
    setBoxes(prev.boxes);
    setHasTransparencyEdits(prev.hasTransparencyEdits);
    try {
      imgElementRef.current = await loadImageElement(prev.imageSrc);
    } catch {
      // ignore
    }
    showFeedback('Reverted last edit');
  };

  // Restore pristine original photo
  const handleRestoreOriginal = async () => {
    if (!originalImageSrc) return;
    pushHistory();
    setHasTransparencyEdits(false);
    await processImage(originalImageSrc, options, false);
    showFeedback('Restored original picture');
  };

  // One-click Auto-Cut: strip paper background & notebook lines, cut out all characters cleanly
  const handleRunAutoCut = async () => {
    const sourceToCut = originalImageSrc || imageSrc;
    if (!sourceToCut) return;
    setIsProcessing(true);
    try {
      pushHistory();
      const srcImg = await loadImageElement(sourceToCut);
      const result = autoCutCharactersFromImage(srcImg, {
        sensitivity: autoCutSensitivity,
        removeLines: autoCutRemoveLines,
        minArea: options.minArea,
        invert: options.invert,
        mergeAdjacent: options.mergeAdjacent,
      });

      if (result.cutoutImageDataUrl) {
        const cutImg = await loadImageElement(result.cutoutImageDataUrl);
        imgElementRef.current = cutImg;
        setImageSrc(result.cutoutImageDataUrl);
        setHasTransparencyEdits(true);
      }

      const seq = customSequence || 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const updatedBoxes = result.boxes.map((box, idx) => ({
        ...box,
        assignedChar: idx < seq.length ? seq[idx] : undefined,
      }));
      setBoxes(updatedBoxes);
      if (updatedBoxes.length > 0) {
        setSelectedBoxId(updatedBoxes[0].id);
      }

      showFeedback(
        `Auto-Cut removed ${result.removedBackgroundPercent}% background and cut out ${updatedBoxes.length} character${
          updatedBoxes.length === 1 ? '' : 's'
        }`
      );
    } catch (err) {
      console.error('Auto-Cut failed:', err);
    } finally {
      setIsProcessing(false);
    }
  };

  // Lift/Remove an already-isolated box out of the working source picture
  const handleLiftBoxFromPhoto = async (box: IsolatedBoundingBox) => {
    if (!imgElementRef.current || !imageSrc) return;
    pushHistory();
    const updatedUrl = removeBoxFromImage(
      imgElementRef.current,
      { x: box.x, y: box.y, width: box.width, height: box.height },
      options.threshold,
      options.invert
    );
    if (updatedUrl) {
      const updatedImg = await loadImageElement(updatedUrl);
      imgElementRef.current = updatedImg;
      setImageSrc(updatedUrl);
      showFeedback(`Removed '${box.assignedChar || 'character'}' from the original picture`);
    }
  };

  // Download a single transparent cutout PNG
  const handleDownloadCutoutPng = (box: IsolatedBoundingBox) => {
    const dataUrl = box.cutoutDataUrl || box.previewDataUrl;
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    const safeChar = box.assignedChar ? box.assignedChar.replace(/[^a-zA-Z0-9]/g, 'char') : 'cutout';
    link.download = `ScriptCraft_${safeChar}_cutout.png`;
    link.click();
  };

  // Download current working/cleaned picture (transparent cutout or characters removed)
  const handleDownloadWorkingImage = () => {
    if (!imageSrc) return;
    const link = document.createElement('a');
    link.href = imageSrc;
    link.download = hasTransparencyEdits
      ? 'ScriptCraft_AutoCut_Characters.png'
      : 'ScriptCraft_Cleaned_Photo.png';
    link.click();
  };

  // Apply a preset sequence to all detected boxes
  const handleApplySequence = (seq: string) => {
    setCustomSequence(seq);
    setBoxes((prev) =>
      prev.map((box, idx) => ({
        ...box,
        assignedChar: idx < seq.length ? seq[idx] : undefined,
      }))
    );
  };

  // Change assignment for a specific box
  const handleAssignChar = (boxId: string, char: string) => {
    setBoxes((prev) =>
      prev.map((b) => (b.id === boxId ? { ...b, assignedChar: char } : b))
    );
  };

  // Adjust baseline offset for a box and recompute strokes
  const handleAdjustBaseline = (boxId: string, delta: number) => {
    if (!imgElementRef.current) return;
    setBoxes((prev) =>
      prev.map((b) => {
        if (b.id !== boxId) return b;
        const newOffset = (b.baselineOffset || 0) + delta;
        const strokes = traceCropToGlyphStrokes(
          imgElementRef.current!,
          { x: b.x, y: b.y, width: b.width, height: b.height },
          options.threshold,
          options.invert,
          newOffset
        );
        return {
          ...b,
          baselineOffset: newOffset,
          strokes,
        };
      })
    );
  };

  // Delete a false-positive box
  const handleDeleteBox = (boxId: string) => {
    setBoxes((prev) => prev.filter((b) => b.id !== boxId));
    if (selectedBoxId === boxId) {
      setSelectedBoxId(null);
    }
  };

  // Build map of extracted assigned character strokes
  const getExtractedStrokesMap = (): Record<string, GlyphStroke[]> => {
    const map: Record<string, GlyphStroke[]> = {};
    for (const box of boxes) {
      if (box.assignedChar && box.strokes && box.strokes.length > 0) {
        map[box.assignedChar] = box.strokes;
      }
    }
    return map;
  };

  // Apply all assigned characters to font
  const handleApplyAllToFont = () => {
    const toApply = getExtractedStrokesMap();
    const count = Object.keys(toApply).length;
    if (count > 0) {
      onApplyGlyphs(toApply);
      setAppliedCount(count);
      setTimeout(() => setAppliedCount(null), 3000);
    }
  };

  // Place all extracted characters onto the 8x8 Template Sheet
  const handlePutAllOnTemplate = () => {
    const extracted = getExtractedStrokesMap();
    const count = Object.keys(extracted).length;
    if (count === 0) return;
    if (onPlaceOnTemplateGrid) {
      onPlaceOnTemplateGrid(extracted);
    } else {
      downloadPopulatedTemplate(extracted, {
        title: 'Extracted Photo Characters — 8×8 Template Sheet',
        renderMode: 'solid',
      });
      setTemplateNotice(`Exported ${count} extracted character(s) onto A4 Template Sheet!`);
      setTimeout(() => setTemplateNotice(null), 3000);
    }
  };

  // Download extracted characters directly on a printable A4 template PNG
  const handleDownloadExtractedTemplatePng = (mode: 'solid' | 'ghost-trace') => {
    const extracted = getExtractedStrokesMap();
    const count = Object.keys(extracted).length;
    if (count === 0) return;
    downloadPopulatedTemplate(
      extracted,
      {
        title: 'ScriptCraft Extracted Character Template Sheet',
        renderMode: mode,
      },
      `ScriptCraft_Extracted_Template_${mode === 'ghost-trace' ? 'Trace' : 'Ink'}.png`
    );
    setTemplateNotice(
      `Downloaded A4 Template with ${count} extracted character(s) (${
        mode === 'ghost-trace' ? 'Tracing Guide' : 'Solid Ink'
      })!`
    );
    setTimeout(() => setTemplateNotice(null), 3000);
  };

  // Apply selected single character to font
  const handleApplySelected = (box: IsolatedBoundingBox) => {
    if (box.assignedChar && box.strokes && box.strokes.length > 0) {
      if (onApplySingleGlyph) {
        onApplySingleGlyph(box.assignedChar, box.strokes);
      } else {
        onApplyGlyphs({ [box.assignedChar]: box.strokes });
      }
      setAppliedCount(1);
      setTimeout(() => setAppliedCount(null), 2500);
    }
  };

  // Pinpoint image pixel coordinates regardless of scroll or zoom
  const getImagePixelCoords = (e: React.MouseEvent): { x: number; y: number } | null => {
    const imgEl = renderedImgRef.current;
    if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return null;
    const rect = imgEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const x = ((e.clientX - rect.left) / rect.width) * imgEl.naturalWidth;
    const y = ((e.clientY - rect.top) / rect.height) * imgEl.naturalHeight;
    if (x < 0 || y < 0 || x > imgEl.naturalWidth || y > imgEl.naturalHeight) return null;
    return { x, y };
  };

  // Pick next unassigned character in the sequence for newly cut characters
  const getNextAssignedChar = (): string => {
    const used = new Set(boxes.map((b) => b.assignedChar).filter(Boolean));
    for (const ch of customSequence) {
      if (!used.has(ch)) return ch;
    }
    return currentChar;
  };

  // Viewport Pointer Handlers (Magic Wand Cut, Magic Wand Erase BG, Manual Crop)
  const handleCanvasMouseDown = async (e: React.MouseEvent<HTMLDivElement>) => {
    if (!imgElementRef.current) return;
    const coords = getImagePixelCoords(e);
    if (!coords) return;

    // 1. Magic Wand: Click to Extract & Optionally Lift Character from Photo
    if (activeTool === 'wand-cut') {
      e.preventDefault();
      setWandClickPulse({ x: coords.x, y: coords.y, id: Date.now() });
      setTimeout(() => setWandClickPulse(null), 550);

      const res = magicWandExtractCharacter(imgElementRef.current, coords.x, coords.y, {
        tolerance: wandTolerance,
        mergeNearbyStrokes: wandMergeDiacritics,
        removeFromSource: wandLiftFromPhoto,
        invert: options.invert,
      });

      if (!res.box) {
        showFeedback('No ink stroke found there — click directly on a letter or raise Tolerance');
        return;
      }

      pushHistory();

      // Inherit char label if an existing overlapping box already had one
      const overlapping = boxes.find(
        (b) =>
          coords.x >= b.x - 4 &&
          coords.x <= b.x + b.width + 4 &&
          coords.y >= b.y - 4 &&
          coords.y <= b.y + b.height + 4
      );
      const assigned = overlapping?.assignedChar || getNextAssignedChar();
      const finalBox: IsolatedBoundingBox = {
        ...res.box,
        assignedChar: assigned,
      };

      if (res.updatedSourceDataUrl) {
        const updatedImg = await loadImageElement(res.updatedSourceDataUrl);
        imgElementRef.current = updatedImg;
        setImageSrc(res.updatedSourceDataUrl);
      }

      setBoxes((prev) => {
        const filtered = overlapping ? prev.filter((b) => b.id !== overlapping.id) : prev;
        return [finalBox, ...filtered];
      });
      setSelectedBoxId(finalBox.id);
      showFeedback(
        wandLiftFromPhoto
          ? `Magic Wand cut & lifted '${assigned}' (${res.matchedPixels} ink px) from photo`
          : `Magic Wand isolated '${assigned}' (${res.matchedPixels} ink px)`
      );
      return;
    }

    // 2. Magic Wand: Erase Background / Ruled Lines
    if (activeTool === 'wand-erase') {
      e.preventDefault();
      setWandClickPulse({ x: coords.x, y: coords.y, id: Date.now() });
      setTimeout(() => setWandClickPulse(null), 550);

      const res = magicWandEraseBackground(imgElementRef.current, coords.x, coords.y, {
        tolerance: wandTolerance,
        contiguous: wandContiguousErase,
      });

      if (!res.updatedSourceDataUrl || res.removedPixels === 0) {
        showFeedback('Area is already transparent');
        return;
      }

      pushHistory();
      const updatedImg = await loadImageElement(res.updatedSourceDataUrl);
      imgElementRef.current = updatedImg;
      setImageSrc(res.updatedSourceDataUrl);
      setHasTransparencyEdits(true);
      showFeedback(
        `Erased ${res.removedPixels.toLocaleString()} background pixels (${
          wandContiguousErase ? 'contiguous region' : 'all matching tones'
        })`
      );
      return;
    }

    // 3. Manual Crop Box
    if (activeTool === 'crop') {
      setCropStart(coords);
      setCropCurrent(coords);
    }
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== 'crop' || !cropStart) return;
    const coords = getImagePixelCoords(e);
    if (!coords) return;
    setCropCurrent(coords);
  };

  const handleCanvasMouseUp = () => {
    if (activeTool !== 'crop' || !cropStart || !cropCurrent || !imgElementRef.current) {
      setCropStart(null);
      setCropCurrent(null);
      return;
    }

    const x = Math.min(cropStart.x, cropCurrent.x);
    const y = Math.min(cropStart.y, cropCurrent.y);
    const width = Math.abs(cropCurrent.x - cropStart.x);
    const height = Math.abs(cropCurrent.y - cropStart.y);

    if (width > 8 && height > 8) {
      pushHistory();
      const strokes = traceCropToGlyphStrokes(
        imgElementRef.current,
        { x, y, width, height },
        options.threshold,
        options.invert,
        0
      );

      // Create thumbnail
      const thumbCanvas = document.createElement('canvas');
      thumbCanvas.width = Math.round(width);
      thumbCanvas.height = Math.round(height);
      const tCtx = thumbCanvas.getContext('2d');
      if (tCtx) {
        tCtx.drawImage(
          imgElementRef.current,
          x,
          y,
          width,
          height,
          0,
          0,
          thumbCanvas.width,
          thumbCanvas.height
        );
      }

      const newBox: IsolatedBoundingBox = {
        id: `manual-iso-${Date.now()}`,
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(width),
        height: Math.round(height),
        pixelCount: Math.round(width * height * 0.3),
        previewDataUrl: thumbCanvas.toDataURL('image/png'),
        cutoutDataUrl: hasTransparencyEdits ? thumbCanvas.toDataURL('image/png') : undefined,
        strokes,
        assignedChar: getNextAssignedChar(),
        baselineOffset: 0,
        extractionMethod: 'manual',
      };

      setBoxes((prev) => [newBox, ...prev]);
      setSelectedBoxId(newBox.id);
      setActiveTool('inspect');
    }

    setCropStart(null);
    setCropCurrent(null);
  };

  const selectedBox = boxes.find((b) => b.id === selectedBoxId);
  const assignedCount = boxes.filter((b) => b.assignedChar).length;

  return (
    <div className="space-y-6">
      {/* Top Controls Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-2 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold shadow-sm transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4 text-emerald-400" />
              <span>Upload Picture</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileUpload}
              className="hidden"
            />

            <button
              onClick={() => {
                const sample = createSampleHandwritingImage();
                processImage(sample, options, true);
              }}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0"
              title="Load an authentic cursive specimen note to test"
            >
              <FileText className="w-3.5 h-3.5 text-slate-600" />
              <span>Sample Specimen</span>
            </button>

            <span className="text-xs text-slate-400 hidden xl:inline">
              or paste image (Ctrl+V)
            </span>
          </div>

          {/* Primary Auto-Cut & Extraction Tool Segmented Control */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleRunAutoCut}
              disabled={!imageSrc || isProcessing}
              className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors whitespace-nowrap shrink-0"
              title="Automatically strip paper background & ruled lines and cut out all characters cleanly"
            >
              <Scissors className="w-3.5 h-3.5" />
              <span>Auto-Cut Background</span>
            </button>

            <div className="flex items-center bg-slate-100 p-1 rounded-lg text-xs gap-0.5">
              <button
                onClick={() => setActiveTool('inspect')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTool === 'inspect'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title="Click detected character boxes to inspect and assign letters"
              >
                <MousePointer2 className="w-3.5 h-3.5" />
                <span>Inspect</span>
              </button>

              <button
                onClick={() => setActiveTool('wand-cut')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTool === 'wand-cut'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
                title="Magic Wand: Click any character on the photo to cleanly extract & lift it out"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Magic Wand</span>
              </button>

              <button
                onClick={() => setActiveTool('wand-erase')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTool === 'wand-erase'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
                title="Background Eraser Wand: Click paper, shadows, or notebook lines to erase matching colors"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Erase BG</span>
              </button>

              <button
                onClick={() => setActiveTool('crop')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTool === 'crop'
                    ? 'bg-amber-500 text-white shadow-xs'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
                title="Click and drag on image to manually isolate any character box"
              >
                <Crop className="w-3.5 h-3.5" />
                <span>Crop</span>
              </button>
            </div>
          </div>
        </div>

        {/* Contextual Magic Wand / Auto-Cut Settings Strip */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            {activeTool === 'wand-cut' && (
              <>
                <div className="flex items-center gap-2">
                  <span className="font-medium text-indigo-900 whitespace-nowrap">Wand Tolerance</span>
                  <input
                    type="range"
                    min="8"
                    max="95"
                    value={wandTolerance}
                    onChange={(e) => setWandTolerance(Number(e.target.value))}
                    className="w-24 accent-indigo-600"
                  />
                  <span className="font-mono tabular-nums text-slate-700 w-7">{wandTolerance}</span>
                </div>

                <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={wandLiftFromPhoto}
                    onChange={(e) => setWandLiftFromPhoto(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-0"
                  />
                  <span>Remove from original photo</span>
                </label>

                <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={wandMergeDiacritics}
                    onChange={(e) => setWandMergeDiacritics(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-0"
                  />
                  <span>Include i/j dots &amp; accents</span>
                </label>
              </>
            )}

            {activeTool === 'wand-erase' && (
              <>
                <div className="flex items-center gap-2">
                  <span className="font-medium text-rose-900 whitespace-nowrap">Color Tolerance</span>
                  <input
                    type="range"
                    min="6"
                    max="90"
                    value={wandTolerance}
                    onChange={(e) => setWandTolerance(Number(e.target.value))}
                    className="w-24 accent-rose-600"
                  />
                  <span className="font-mono tabular-nums text-slate-700 w-7">{wandTolerance}</span>
                </div>

                <div className="flex items-center bg-slate-100 p-0.5 rounded-md">
                  <button
                    onClick={() => setWandContiguousErase(false)}
                    className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                      !wandContiguousErase ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                    title="Erase all pixels matching the clicked paper/line color across the whole picture"
                  >
                    All Matching
                  </button>
                  <button
                    onClick={() => setWandContiguousErase(true)}
                    className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                      wandContiguousErase ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                    title="Erase only the connected area touching your click"
                  >
                    Contiguous
                  </button>
                </div>

                <span className="text-slate-500">Click paper, shadows, or ruled lines to strip them away</span>
              </>
            )}

            {(activeTool === 'inspect' || activeTool === 'crop') && (
              <>
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-700 whitespace-nowrap">Auto-Cut Sensitivity</span>
                  <input
                    type="range"
                    min="15"
                    max="85"
                    value={autoCutSensitivity}
                    onChange={(e) => setAutoCutSensitivity(Number(e.target.value))}
                    className="w-24 accent-emerald-600"
                  />
                  <span className="font-mono tabular-nums text-slate-700 w-7">{autoCutSensitivity}</span>
                </div>

                <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 select-none whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={autoCutRemoveLines}
                    onChange={(e) => setAutoCutRemoveLines(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-0"
                  />
                  <span>Strip notebook ruled lines</span>
                </label>

                {activeTool === 'crop' && (
                  <span className="text-amber-700 font-medium">
                    Drag a rectangle over any letter to isolate manually
                  </span>
                )}
              </>
            )}
          </div>

          {/* Undo / Restore / Download Cleaned Image + View Mode */}
          <div className="flex items-center gap-2 flex-wrap">
            {history.length > 0 && (
              <>
                <button
                  onClick={handleUndo}
                  className="flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md font-medium transition-colors whitespace-nowrap shrink-0"
                  title="Undo last Magic Wand or Auto-Cut action"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>Undo ({history.length})</span>
                </button>
                <button
                  onClick={handleRestoreOriginal}
                  className="flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-md font-medium transition-colors whitespace-nowrap shrink-0"
                  title="Restore the unmodified original picture"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore Original</span>
                </button>
                <button
                  onClick={handleDownloadWorkingImage}
                  className="flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-md font-medium transition-colors whitespace-nowrap shrink-0"
                  title="Download the edited transparent cutout or cleaned photo as PNG"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Save PNG</span>
                </button>
              </>
            )}

            <div className="flex items-center bg-slate-100 p-0.5 rounded-lg text-xs">
              <button
                onClick={() => setViewMode('boxes')}
                className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'boxes'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Boxes
              </button>
              <button
                onClick={() => setViewMode('original')}
                className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'original'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {hasTransparencyEdits ? 'Cutout' : 'Photo'}
              </button>
              <button
                onClick={() => setViewMode('binary')}
                className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'binary'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Ink Mask
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Main Studio Area: Image Viewport + Character Tray */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Image Viewport (7 Cols) */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col shadow-sm">
          {/* Viewport Header */}
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-slate-800 whitespace-nowrap tabular-nums">
                {isProcessing
                  ? 'Processing handwriting...'
                  : `${boxes.length} Characters Isolated`}
              </span>
              {isProcessing && (
                <RefreshCw className="w-3.5 h-3.5 text-slate-500 animate-spin shrink-0" />
              )}
              {!isProcessing && activeTool === 'wand-cut' && (
                <span className="text-indigo-700 font-medium truncate">
                  · Click any character to cut{wandLiftFromPhoto ? ' & lift off photo' : ''}
                </span>
              )}
              {!isProcessing && activeTool === 'wand-erase' && (
                <span className="text-rose-700 font-medium truncate">
                  · Click paper or lines to erase background
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="flex items-center gap-1 bg-white border border-slate-200 rounded px-1.5 py-0.5">
                <button
                  onClick={() => setZoom((z) => Math.max(0.4, z - 0.2))}
                  className="p-1 hover:bg-slate-100 rounded text-slate-600"
                  title="Zoom out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-[11px] font-mono tabular-nums w-10 text-center text-slate-600">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  onClick={() => setZoom((z) => Math.min(2.5, z + 0.2))}
                  className="p-1 hover:bg-slate-100 rounded text-slate-600"
                  title="Zoom in"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                onClick={() => setZoom(1)}
                className="text-[11px] text-slate-500 hover:text-slate-800 underline whitespace-nowrap"
              >
                Reset
              </button>
            </div>
          </div>

          {/* Action Feedback Banner */}
          {toolFeedback && (
            <div className="px-4 py-2 bg-slate-900 text-slate-100 text-xs font-medium flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{toolFeedback}</span>
              </div>
              <button
                onClick={() => setToolFeedback(null)}
                className="text-slate-400 hover:text-white text-[11px]"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Canvas Container with Scroll */}
          <div
            ref={imageContainerRef}
            onMouseDown={handleCanvasMouseDown}
            onMouseMove={handleCanvasMouseMove}
            onMouseUp={handleCanvasMouseUp}
            className={`flex-1 min-h-[460px] max-h-[580px] overflow-auto bg-slate-100/70 p-4 flex items-start justify-start relative select-none ${
              activeTool === 'crop' || activeTool === 'wand-cut' || activeTool === 'wand-erase'
                ? 'cursor-crosshair'
                : 'cursor-default'
            }`}
          >
            {imageSrc ? (
              <div
                className="relative inline-block transition-transform duration-75 origin-top-left m-auto"
                style={{ transform: `scale(${zoom})` }}
              >
                <div
                  className={`rounded border border-slate-300 shadow-md overflow-hidden ${
                    hasTransparencyEdits
                      ? 'bg-[conic-gradient(#e2e8f0_90deg,#ffffff_90deg_180deg,#e2e8f0_180deg_270deg,#ffffff_270deg)] bg-[length:16px_16px]'
                      : 'bg-white'
                  }`}
                >
                  <img
                    ref={renderedImgRef}
                    src={imageSrc}
                    alt="Handwriting scan source"
                    className={`max-w-none block ${
                      viewMode === 'binary' ? 'contrast-200 brightness-90 grayscale' : ''
                    }`}
                    draggable={false}
                  />
                </div>

                {/* Magic Wand Click Target Indicator */}
                {wandClickPulse && (
                  <div
                    key={wandClickPulse.id}
                    style={{
                      left: `${wandClickPulse.x - 14}px`,
                      top: `${wandClickPulse.y - 14}px`,
                    }}
                    className={`absolute w-7 h-7 rounded-full border-2 pointer-events-none z-40 animate-ping ${
                      activeTool === 'wand-erase'
                        ? 'border-rose-500 bg-rose-500/20'
                        : 'border-indigo-500 bg-indigo-500/20'
                    }`}
                  />
                )}

                {/* Overlay Bounding Boxes */}
                {viewMode === 'boxes' &&
                  boxes.map((box) => {
                    const isSelected = box.id === selectedBoxId;
                    const isWandInteractive = activeTool === 'wand-cut' || activeTool === 'wand-erase' || activeTool === 'crop';
                    return (
                      <div
                        key={box.id}
                        onClick={(e) => {
                          if (isWandInteractive) return;
                          e.stopPropagation();
                          setSelectedBoxId(box.id);
                        }}
                        style={{
                          left: `${box.x}px`,
                          top: `${box.y}px`,
                          width: `${box.width}px`,
                          height: `${box.height}px`,
                        }}
                        className={`absolute border transition-colors ${
                          isWandInteractive ? 'pointer-events-none' : 'cursor-pointer'
                        } ${
                          isSelected
                            ? 'border-emerald-500 bg-emerald-500/20 ring-2 ring-emerald-400 z-20'
                            : box.extractionMethod === 'magic-wand'
                            ? 'border-indigo-600 bg-indigo-500/15 z-15'
                            : 'border-indigo-500/75 bg-indigo-500/10 hover:border-indigo-600 hover:bg-indigo-500/25 z-10'
                        }`}
                        title={`Click to inspect '${box.assignedChar || '?'}'`}
                      >
                        {box.assignedChar && (
                          <div className="absolute -top-3.5 -left-1 px-1 py-0.5 bg-slate-900 text-emerald-400 text-[10px] font-bold font-mono rounded shadow-xs leading-none">
                            {box.assignedChar}
                          </div>
                        )}
                      </div>
                    );
                  })}

                {/* Active Manual Crop Box */}
                {activeTool === 'crop' && cropStart && cropCurrent && (
                  <div
                    style={{
                      left: `${Math.min(cropStart.x, cropCurrent.x)}px`,
                      top: `${Math.min(cropStart.y, cropCurrent.y)}px`,
                      width: `${Math.abs(cropCurrent.x - cropStart.x)}px`,
                      height: `${Math.abs(cropCurrent.y - cropStart.y)}px`,
                    }}
                    className="absolute border-2 border-dashed border-amber-500 bg-amber-500/20 pointer-events-none z-30"
                  />
                )}
              </div>
            ) : (
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (file && file.type.startsWith('image/')) {
                    const reader = new FileReader();
                    reader.onload = (event) => {
                      const dataUrl = event.target?.result as string;
                      processImage(dataUrl, options, true);
                    };
                    reader.readAsDataURL(file);
                  }
                }}
                className="py-16 px-6 m-auto text-center border-2 border-dashed border-slate-300 rounded-xl bg-slate-50/60 hover:bg-slate-50 transition-colors flex flex-col items-center justify-center space-y-4 cursor-pointer"
                onClick={() => fileInputRef.current?.click()}
              >
                <div className="w-16 h-16 rounded-2xl bg-emerald-100/80 border border-emerald-200 text-emerald-700 flex items-center justify-center shadow-xs">
                  <Upload className="w-8 h-8" />
                </div>
                <div className="space-y-1.5 max-w-md">
                  <h3 className="text-base font-bold text-slate-900 font-['Plus_Jakarta_Sans']">
                    Upload a Photo of Your Handwriting
                  </h3>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Click to browse files, drag and drop an image here, or paste from clipboard (Ctrl+V). Works with photos taken on your phone, notebook pages, envelopes, or written cards.
                  </p>
                </div>
                <div className="flex items-center gap-3 pt-2" onClick={(e) => e.stopPropagation()}>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-lg shadow-sm transition-all"
                  >
                    <Upload className="w-4 h-4 text-emerald-400" />
                    <span>Choose Photo File</span>
                  </button>
                  <button
                    onClick={() => {
                      const sample = createSampleHandwritingImage();
                      processImage(sample, options, true);
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-medium rounded-lg transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-500" />
                    <span>Try Sample Handwriting Note</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Optical Detection Fine-Tuning Controls */}
          <div className="p-4 bg-white border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            {/* Threshold slider */}
            <div className="space-y-1">
              <div className="flex justify-between text-slate-600">
                <span>Ink Threshold</span>
                <span className="font-mono tabular-nums text-slate-800">{options.threshold}</span>
              </div>
              <input
                type="range"
                min="60"
                max="220"
                value={options.threshold}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  const newOpts = { ...options, threshold: val };
                  setOptions(newOpts);
                  if (imageSrc) processImage(imageSrc, newOpts, false);
                }}
                className="w-full accent-slate-900"
              />
            </div>

            {/* Minimum area / noise filter */}
            <div className="space-y-1">
              <div className="flex justify-between text-slate-600">
                <span>Noise Filter (Area)</span>
                <span className="font-mono tabular-nums text-slate-800">{options.minArea}px</span>
              </div>
              <input
                type="range"
                min="10"
                max="100"
                value={options.minArea}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  const newOpts = { ...options, minArea: val };
                  setOptions(newOpts);
                  if (imageSrc) processImage(imageSrc, newOpts, false);
                }}
                className="w-full accent-slate-900"
              />
            </div>

            {/* Invert toggle & Re-detect */}
            <div className="flex items-center justify-between gap-2 pt-2">
              <label className="flex items-center gap-1.5 cursor-pointer text-slate-600 select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={options.invert}
                  onChange={(e) => {
                    const newOpts = { ...options, invert: e.target.checked };
                    setOptions(newOpts);
                    if (imageSrc) processImage(imageSrc, newOpts, false);
                  }}
                  className="rounded border-slate-300 text-slate-900 focus:ring-0"
                />
                <span>Invert (Light Ink)</span>
              </label>

              <button
                onClick={() => imageSrc && processImage(imageSrc, options, false)}
                className="flex items-center gap-1 text-slate-700 hover:text-slate-900 font-medium px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                title="Re-run connected component extraction on the current picture"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Re-detect</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Character Tray & Inspector (5 Cols) */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col shadow-sm">
          {/* Header with Auto-Sequence Selector */}
          <div className="p-4 border-b border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-900 font-['Plus_Jakarta_Sans']">
                Isolated Characters ({boxes.length})
              </h3>

              {boxes.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    onClick={handlePutAllOnTemplate}
                    disabled={assignedCount === 0}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold shadow-xs transition-all"
                    title="Extract isolated characters and place them directly onto the 8×8 Template Sheet"
                  >
                    <Grid className="w-3.5 h-3.5" />
                    <span>Put on Template ({assignedCount})</span>
                  </button>

                  <button
                    onClick={handleApplyAllToFont}
                    disabled={assignedCount === 0}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white rounded-lg text-xs font-semibold shadow-xs transition-all"
                    title="Apply all mapped characters directly to your font"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Apply to Font</span>
                  </button>
                </div>
              )}
            </div>

            {/* Quick Template Sheet Export Bar */}
            {boxes.length > 0 && assignedCount > 0 && (
              <div className="p-2.5 bg-indigo-50/70 border border-indigo-200/80 rounded-lg flex items-center justify-between gap-2 flex-wrap text-xs">
                <span className="text-[11px] font-medium text-indigo-950">
                  Export extracted chars on A4 Template:
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => handleDownloadExtractedTemplatePng('solid')}
                    className="flex items-center gap-1 px-2 py-1 bg-white hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded text-[11px] font-semibold transition-colors"
                    title="Download A4 8×8 Template Sheet with extracted characters in solid ink"
                  >
                    <Download className="w-3 h-3" />
                    <span>Solid Ink PNG</span>
                  </button>
                  <button
                    onClick={() => handleDownloadExtractedTemplatePng('ghost-trace')}
                    className="flex items-center gap-1 px-2 py-1 bg-white hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded text-[11px] font-semibold transition-colors"
                    title="Download A4 8×8 Template Sheet with extracted characters as faint tracing ghosts"
                  >
                    <Download className="w-3 h-3" />
                    <span>Tracing Guide PNG</span>
                  </button>
                </div>
              </div>
            )}

            {appliedCount !== null && (
              <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-md text-emerald-800 text-xs font-medium flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Successfully added {appliedCount} character glyph(s) to your font!</span>
              </div>
            )}

            {templateNotice && (
              <div className="p-2 bg-indigo-50 border border-indigo-200 rounded-md text-indigo-900 text-xs font-medium flex items-center gap-2">
                <Check className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>{templateNotice}</span>
              </div>
            )}

            {/* Quick Auto-Assign Sequence Buttons */}
            <div className="space-y-1.5">
              <span className="text-[11px] font-mono text-slate-500 uppercase">
                Auto-Assign Sequence:
              </span>
              <div className="flex flex-wrap gap-1">
                {SEQUENCE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => handleApplySequence(p.chars)}
                    className="px-2 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition-colors"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Selected Character Inspector Card */}
          {selectedBox && (
            <div className="p-4 bg-amber-50/60 border-b border-amber-200/80 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-700">Selected:</span>
                  <input
                    type="text"
                    maxLength={2}
                    value={selectedBox.assignedChar || ''}
                    onChange={(e) => handleAssignChar(selectedBox.id, e.target.value)}
                    placeholder="?"
                    className="w-10 h-8 text-center text-base font-bold bg-white border border-amber-300 rounded font-mono shadow-xs focus:ring-1 focus:ring-amber-500 outline-none"
                  />
                  <span className="text-xs text-slate-500">
                    {selectedBox.assignedChar
                      ? `U+${selectedBox.assignedChar.charCodeAt(0).toString(16).toUpperCase()}`
                      : 'Unassigned'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {onPlaceOnTemplateGrid && (
                    <button
                      onClick={() => {
                        if (selectedBox.assignedChar && selectedBox.strokes && selectedBox.strokes.length > 0) {
                          onPlaceOnTemplateGrid({
                            [selectedBox.assignedChar]: selectedBox.strokes,
                          });
                        }
                      }}
                      disabled={!selectedBox.assignedChar}
                      className="flex items-center gap-1 px-2 py-1 text-xs bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white rounded font-medium shadow-xs"
                      title="Put this extracted character onto the 8×8 Template Sheet"
                    >
                      <Grid className="w-3 h-3" />
                      <span>To Template</span>
                    </button>
                  )}

                  <button
                    onClick={() => handleApplySelected(selectedBox)}
                    disabled={!selectedBox.assignedChar}
                    className="flex items-center gap-1 px-2.5 py-1 text-xs bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white rounded font-medium shadow-xs"
                  >
                    <span>Apply</span>
                  </button>

                  <button
                    onClick={() => handleDeleteBox(selectedBox.id)}
                    className="p-1 text-rose-500 hover:bg-rose-100 rounded"
                    title="Remove false positive box"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Side-by-side Transparent Cutout vs Vector Glyph Preview */}
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white border border-amber-200 rounded-lg p-2 flex flex-col items-center">
                  <div className="w-full flex items-center justify-between mb-1">
                    <span className="text-[10px] font-mono text-slate-500">
                      {selectedBox.cutoutDataUrl ? 'Transparent Cutout' : 'Photo Crop'}
                    </span>
                    <button
                      onClick={() => handleDownloadCutoutPng(selectedBox)}
                      className="text-slate-400 hover:text-slate-800 transition-colors"
                      title="Download transparent cutout PNG"
                    >
                      <Download className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="w-20 h-20 rounded border border-slate-200/80 flex items-center justify-center overflow-hidden bg-[conic-gradient(#e2e8f0_90deg,#ffffff_90deg_180deg,#e2e8f0_180deg_270deg,#ffffff_270deg)] bg-[length:10px_10px]">
                    {selectedBox.cutoutDataUrl || selectedBox.previewDataUrl ? (
                      <img
                        src={selectedBox.cutoutDataUrl || selectedBox.previewDataUrl}
                        alt="Isolated character cutout"
                        className="max-w-full max-h-full object-contain p-1"
                      />
                    ) : (
                      <span className="text-xs text-slate-300">—</span>
                    )}
                  </div>
                </div>

                <div className="bg-white border border-amber-200 rounded-lg p-2 flex flex-col items-center">
                  <span className="text-[10px] font-mono text-slate-500 mb-1">Vectorized Strokes</span>
                  <div className="w-20 h-20 flex items-center justify-center">
                    {selectedBox.strokes && selectedBox.strokes.length > 0 ? (
                      <svg viewBox="0 0 800 800" className="w-full h-full">
                        <path
                          d={strokesToSvgPath(selectedBox.strokes)}
                          fill="none"
                          stroke="#0f172a"
                          strokeWidth="20"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    ) : (
                      <span className="text-xs text-slate-300">No stroke</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Baseline fine tune + Lift from Photo */}
              <div className="flex items-center justify-between gap-2 text-xs pt-1 flex-wrap">
                <button
                  onClick={() => handleLiftBoxFromPhoto(selectedBox)}
                  className="flex items-center gap-1 px-2 py-1 bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border border-slate-200 hover:border-rose-200 rounded font-medium transition-colors whitespace-nowrap"
                  title="Erase/remove this character from the original source picture"
                >
                  <Scissors className="w-3 h-3" />
                  <span>Remove from Photo</span>
                </button>

                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500">Baseline:</span>
                  <button
                    onClick={() => handleAdjustBaseline(selectedBox.id, -20)}
                    className="flex items-center gap-0.5 px-2 py-0.5 bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-700 font-mono"
                    title="Move strokes up"
                  >
                    <ChevronUp className="w-3 h-3" />
                    <span>Up</span>
                  </button>
                  <button
                    onClick={() => handleAdjustBaseline(selectedBox.id, 20)}
                    className="flex items-center gap-0.5 px-2 py-0.5 bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-700 font-mono"
                    title="Move strokes down"
                  >
                    <ChevronDown className="w-3 h-3" />
                    <span>Down</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Scrollable Character Cards Grid */}
          <div className="flex-1 p-3 overflow-y-auto max-h-[420px] bg-slate-50/50">
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
              {boxes.map((box) => {
                const isSelected = box.id === selectedBoxId;
                return (
                  <div
                    key={box.id}
                    onClick={() => setSelectedBoxId(box.id)}
                    className={`bg-white rounded-lg border p-2 flex flex-col items-center justify-between relative cursor-pointer transition-all ${
                      isSelected
                        ? 'border-emerald-500 shadow-sm ring-1 ring-emerald-400'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="w-full flex items-center justify-between mb-1">
                      <span className="w-5 h-5 rounded flex items-center justify-center font-mono font-bold text-xs bg-slate-900 text-white">
                        {box.assignedChar || '?'}
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteBox(box.id);
                        }}
                        className="text-slate-300 hover:text-rose-500"
                        title="Remove"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    {/* Vector or crop thumbnail */}
                    <div className="w-full h-12 flex items-center justify-center overflow-hidden my-1">
                      {box.strokes && box.strokes.length > 0 ? (
                        <svg viewBox="0 0 800 800" className="w-full h-full max-h-12">
                          <path
                            d={strokesToSvgPath(box.strokes)}
                            fill="none"
                            stroke="#0f172a"
                            strokeWidth="24"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      ) : (
                        <span className="text-xs text-slate-300">—</span>
                      )}
                    </div>

                    <span className="text-[10px] text-slate-400 font-mono">
                      {box.width}×{box.height}px
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
