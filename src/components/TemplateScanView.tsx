import React, { useState, useRef } from 'react';
import {
  Download,
  Upload,
  CheckCircle2,
  Camera,
  RefreshCw,
  Grid,
  Trash2,
  Check,
  Layers,
  Ruler,
} from 'lucide-react';
import {
  downloadPrintableTemplate,
  downloadPopulatedTemplate,
  sliceTemplateGrid,
  TEMPLATE_CHARS,
} from '../utils/templateScanner';
import { GlyphData, GlyphStroke } from '../types/font';
import {
  strokesToSvgPath,
  CANVAS_BASELINE,
  rotateGlyphStrokes,
  skewGlyphStrokes,
} from '../utils/fontEngine';
import { PhotoCharacterIsolator } from './PhotoCharacterIsolator';

interface TemplateScanViewProps {
  onApplyScannedGlyphs: (scanned: Record<string, GlyphStroke[]>) => void;
  onApplySingleGlyph: (char: string, strokes: GlyphStroke[]) => void;
  currentChar: string;
  glyphs?: Record<string, GlyphData>;
}

export const TemplateScanView: React.FC<TemplateScanViewProps> = ({
  onApplyScannedGlyphs,
  onApplySingleGlyph,
  currentChar,
  glyphs = {},
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'photo' | 'grid'>('photo');

  // Grid scan & populated template states
  const [uploadedImage, setUploadedImage] = useState<string | null>(null);
  const [threshold, setThreshold] = useState<number>(140);
  const [isProcessing, setIsProcessing] = useState(false);
  const [scannedGlyphs, setScannedGlyphs] = useState<Record<string, GlyphStroke[]>>({});
  const [templateRenderMode, setTemplateRenderMode] = useState<'solid' | 'ghost-trace'>('solid');
  const [showCellGuides, setShowCellGuides] = useState<boolean>(true);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      setUploadedImage(dataUrl);
      processGridImage(dataUrl, threshold);
    };
    reader.readAsDataURL(file);
  };

  const processGridImage = async (dataUrl: string, thresh: number) => {
    setIsProcessing(true);
    const img = new Image();
    img.src = dataUrl;
    img.onload = async () => {
      try {
        const results = await sliceTemplateGrid(img, thresh);
        setScannedGlyphs((prev) => ({ ...prev, ...results }));
      } catch (err) {
        console.error('Error slicing grid:', err);
      } finally {
        setIsProcessing(false);
      }
    };
  };

  const handleThresholdChange = (val: number) => {
    setThreshold(val);
    if (uploadedImage) {
      processGridImage(uploadedImage, val);
    }
  };

  const handleApplyAllGrid = () => {
    onApplyScannedGlyphs(scannedGlyphs);
    setStatusBanner(
      `Applied ${Object.keys(scannedGlyphs).length} character(s) from the template sheet to your font!`
    );
    setTimeout(() => setStatusBanner(null), 3000);
  };

  // Receive extracted characters from PhotoCharacterIsolator and place them onto the 8x8 Template Grid
  const handlePlaceExtractedOnTemplate = (extracted: Record<string, GlyphStroke[]>) => {
    setScannedGlyphs((prev) => ({ ...prev, ...extracted }));
    setActiveSubTab('grid');
    const count = Object.keys(extracted).length;
    setStatusBanner(
      `Placed ${count} extracted character${count === 1 ? '' : 's'} onto the 8×8 Template Sheet!`
    );
    setTimeout(() => setStatusBanner(null), 3500);
  };

  // Extract currently active characters from the font and place them onto the 8x8 Template Grid
  const handleExtractActiveFontToTemplate = (filter: 'all' | 'uppercase' | 'lowercase' | 'numerals') => {
    const extracted: Record<string, GlyphStroke[]> = {};
    for (const ch of TEMPLATE_CHARS) {
      if (filter === 'uppercase' && !/[A-Z]/.test(ch)) continue;
      if (filter === 'lowercase' && !/[a-z]/.test(ch)) continue;
      if (filter === 'numerals' && !/[0-9]/.test(ch)) continue;

      const g = glyphs[ch];
      if (g && g.strokes && g.strokes.length > 0) {
        let s = g.strokes;
        if (g.slant && g.slant !== 0) {
          s = skewGlyphStrokes(s, g.slant, CANVAS_BASELINE);
        }
        if (g.rotation && g.rotation !== 0) {
          s = rotateGlyphStrokes(s, g.rotation);
        }
        extracted[ch] = s;
      }
    }
    const count = Object.keys(extracted).length;
    if (count === 0) {
      setStatusBanner('No matching active characters found to extract onto the template.');
      setTimeout(() => setStatusBanner(null), 2500);
      return;
    }
    setScannedGlyphs((prev) => ({ ...prev, ...extracted }));
    setStatusBanner(`Extracted ${count} active font character(s) onto the 8×8 Template Sheet!`);
    setTimeout(() => setStatusBanner(null), 3000);
  };

  const handleRemoveTemplateChar = (char: string) => {
    setScannedGlyphs((prev) => {
      const next = { ...prev };
      delete next[char];
      return next;
    });
  };

  const scannedCount = Object.keys(scannedGlyphs).filter(
    (k) => scannedGlyphs[k] && scannedGlyphs[k].length > 0
  ).length;

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-8">
      {/* Editorial Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-6 border-b border-slate-200">
        <div className="space-y-2 max-w-2xl">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-slate-500">
            <span>Physical to Digital</span>
            <span aria-hidden="true">·</span>
            <span>Character Extraction & Template Builder</span>
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 font-['Plus_Jakarta_Sans']">
            Import Picture, Isolate & Place on Template
          </h1>
          <p className="text-slate-600 text-sm leading-relaxed">
            Upload any picture of your handwriting to isolate individual characters, place extracted characters directly onto a standardized 8×8 template sheet, or export a populated template for tracing and scanning.
          </p>
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center p-1 bg-slate-200/80 rounded-xl shrink-0 self-start md:self-auto">
          <button
            onClick={() => setActiveSubTab('photo')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all ${
              activeSubTab === 'photo'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Camera className="w-4 h-4 text-emerald-600" />
            <span>Photo & Document Isolator</span>
          </button>

          <button
            onClick={() => setActiveSubTab('grid')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all ${
              activeSubTab === 'grid'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Grid className="w-4 h-4 text-indigo-600" />
            <span>8×8 Template Sheet ({scannedCount}/{TEMPLATE_CHARS.length})</span>
          </button>
        </div>
      </div>

      {statusBanner && (
        <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl flex items-center justify-between text-xs text-indigo-950 font-medium">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>{statusBanner}</span>
          </div>
          <button
            onClick={() => setStatusBanner(null)}
            className="text-indigo-600 hover:text-indigo-900 font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Mode A: Photo Character Isolator */}
      {activeSubTab === 'photo' && (
        <PhotoCharacterIsolator
          onApplyGlyphs={onApplyScannedGlyphs}
          onApplySingleGlyph={onApplySingleGlyph}
          onPlaceOnTemplateGrid={handlePlaceExtractedOnTemplate}
          currentChar={currentChar}
        />
      )}

      {/* Mode B: Printable & Populated 8x8 Grid Template Sheet */}
      {activeSubTab === 'grid' && (
        <div className="space-y-8">
          {/* 3 Step Workflow Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Step 1: Extract Active or Photo Chars to Template */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 flex flex-col justify-between shadow-xs">
              <div className="space-y-2">
                <span className="text-xs font-mono text-slate-400 font-semibold">
                  01. EXTRACT TO TEMPLATE
                </span>
                <h3 className="text-sm font-bold text-slate-900 font-['Plus_Jakarta_Sans']">
                  Populate 64-Box Template
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Extract currently active characters from your font or isolated photo crops and place them into the 8×8 template boxes.
                </p>
              </div>
              <div className="space-y-2">
                <button
                  onClick={() => handleExtractActiveFontToTemplate('all')}
                  className="flex items-center justify-center gap-2 w-full py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold transition-colors shadow-xs"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Extract All Active Chars to Template</span>
                </button>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    onClick={() => handleExtractActiveFontToTemplate('uppercase')}
                    className="py-1 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-medium transition-colors"
                  >
                    Only A–Z
                  </button>
                  <button
                    onClick={() => handleExtractActiveFontToTemplate('lowercase')}
                    className="py-1 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-medium transition-colors"
                  >
                    Only a–z
                  </button>
                  <button
                    onClick={() => handleExtractActiveFontToTemplate('numerals')}
                    className="py-1 px-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-[11px] font-medium transition-colors"
                  >
                    Only 0–9
                  </button>
                </div>
              </div>
            </div>

            {/* Step 2: Download Populated or Blank A4 Template */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 flex flex-col justify-between shadow-xs">
              <div className="space-y-2">
                <span className="text-xs font-mono text-slate-400 font-semibold">
                  02. EXPORT TEMPLATE SHEET
                </span>
                <h3 className="text-sm font-bold text-slate-900 font-['Plus_Jakarta_Sans']">
                  Download Populated or Blank Sheet
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Download the 300 DPI A4 template populated with your extracted characters (as solid ink or tracing guide) or as a blank grid.
                </p>
              </div>
              <div className="space-y-2">
                <button
                  onClick={() =>
                    downloadPopulatedTemplate(
                      scannedGlyphs,
                      {
                        renderMode: templateRenderMode,
                        title: 'ScriptCraft Extracted Character Template',
                      },
                      `ScriptCraft_Populated_Template_${templateRenderMode}.png`
                    )
                  }
                  disabled={scannedCount === 0}
                  className="flex items-center justify-center gap-2 w-full py-2 px-3 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white rounded-lg text-xs font-semibold transition-colors shadow-xs"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Download Populated Template ({scannedCount})</span>
                </button>
                <button
                  onClick={downloadPrintableTemplate}
                  className="flex items-center justify-center gap-2 w-full py-1.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-xs font-medium transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-slate-600" />
                  <span>Download Blank 8×8 Grid Sheet</span>
                </button>
              </div>
            </div>

            {/* Step 3: Upload & Scan Completed Sheet */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 flex flex-col justify-between shadow-xs">
              <div className="space-y-2">
                <span className="text-xs font-mono text-slate-400 font-semibold">
                  03. SCAN & VECTORIZE GRID
                </span>
                <h3 className="text-sm font-bold text-slate-900 font-['Plus_Jakarta_Sans']">
                  Auto-Crop & Extract from Scan
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Upload a photo or scan of a filled 8×8 template sheet to automatically slice all 64 boxes and trace them into vectors.
                </p>
              </div>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center justify-center gap-2 w-full py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold transition-colors shadow-sm"
              >
                <Upload className="w-4 h-4" />
                <span>Upload Filled Grid Scan / Photo</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileUpload}
                className="hidden"
              />
            </div>
          </div>

          {/* Interactive 8x8 Populated Character Template Sheet */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900 font-['Plus_Jakarta_Sans']">
                    8×8 Character Template Sheet Preview
                  </h3>
                  <span className="text-xs font-mono text-slate-500">
                    · {scannedCount}/{TEMPLATE_CHARS.length} boxes populated
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isProcessing
                    ? 'Analyzing ink contours and baselines...'
                    : 'Extracted characters are aligned to each box’s cap-height, x-height, and baseline guides.'}
                </p>
              </div>

              {/* Template Controls Bar */}
              <div className="flex items-center gap-2.5 flex-wrap">
                {uploadedImage && (
                  <div className="flex items-center gap-2 bg-slate-100 px-2.5 py-1 rounded-lg">
                    <span className="text-xs font-mono text-slate-600">
                      Threshold: {threshold}
                    </span>
                    <input
                      type="range"
                      min="60"
                      max="220"
                      value={threshold}
                      onChange={(e) => handleThresholdChange(Number(e.target.value))}
                      className="w-24 accent-slate-900"
                    />
                    <button
                      onClick={() => processGridImage(uploadedImage, threshold)}
                      className="p-1 text-slate-500 hover:text-slate-800 rounded"
                      title="Re-run analysis"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Solid Ink vs Tracing Ghost Mode */}
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-xs">
                  <button
                    onClick={() => setTemplateRenderMode('solid')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      templateRenderMode === 'solid'
                        ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Solid Ink
                  </button>
                  <button
                    onClick={() => setTemplateRenderMode('ghost-trace')}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      templateRenderMode === 'ghost-trace'
                        ? 'bg-white text-indigo-700 shadow-2xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Tracing Ghost
                  </button>
                </div>

                {/* Guide lines toggle */}
                <button
                  onClick={() => setShowCellGuides((prev) => !prev)}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                    showCellGuides
                      ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                      : 'bg-white text-slate-600 border-slate-200'
                  }`}
                >
                  <Ruler className="w-3.5 h-3.5" />
                  <span>Guides</span>
                </button>

                {scannedCount > 0 && (
                  <>
                    <button
                      onClick={() => setScannedGlyphs({})}
                      className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear Sheet</span>
                    </button>

                    <button
                      onClick={handleApplyAllGrid}
                      className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg shadow-sm transition-all"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Apply All {scannedCount} to Font</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* 8x8 Template Grid Boxes */}
            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2.5 p-4 bg-slate-50 rounded-xl border border-slate-200">
              {TEMPLATE_CHARS.map((char) => {
                const strokes = scannedGlyphs[char];
                const hasGlyph = strokes && strokes.length > 0;

                return (
                  <div
                    key={char}
                    className={`group aspect-square rounded-lg border p-2 flex flex-col items-center justify-between relative overflow-hidden transition-all ${
                      hasGlyph
                        ? 'bg-white border-slate-300 shadow-2xs'
                        : 'bg-white/60 border-dashed border-slate-200'
                    }`}
                  >
                    {/* Top bar inside template cell */}
                    <div className="w-full flex items-center justify-between z-10">
                      <span
                        className={`text-[10px] font-mono font-bold ${
                          hasGlyph ? 'text-slate-700' : 'text-slate-400'
                        }`}
                      >
                        {char}
                      </span>
                      {hasGlyph && (
                        <button
                          onClick={() => handleRemoveTemplateChar(char)}
                          className="opacity-0 group-hover:opacity-100 text-slate-300 hover:text-rose-500 transition-opacity"
                          title={`Clear '${char}' from template`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {/* Internal Typographic Guidelines */}
                    {showCellGuides && (
                      <div className="absolute inset-x-1.5 inset-y-0 pointer-events-none">
                        <div
                          className="w-full border-t border-dashed border-slate-200"
                          style={{ position: 'absolute', top: '30%' }}
                        />
                        <div
                          className="w-full border-t border-dotted border-indigo-200/80"
                          style={{ position: 'absolute', top: '50%' }}
                        />
                        <div
                          className="w-full border-t border-slate-300"
                          style={{ position: 'absolute', top: '75%' }}
                        />
                      </div>
                    )}

                    {/* Extracted Character Vector or Watermark */}
                    <div className="w-full flex-1 flex items-center justify-center overflow-hidden relative z-10">
                      {hasGlyph ? (
                        <svg viewBox="0 0 800 800" className="w-full h-full">
                          <path
                            d={strokesToSvgPath(strokes)}
                            fill="none"
                            stroke={
                              templateRenderMode === 'ghost-trace'
                                ? 'rgba(99, 102, 241, 0.4)'
                                : '#0f172a'
                            }
                            strokeWidth="22"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      ) : (
                        <span className="text-xl font-bold font-sans text-slate-200/80 select-none">
                          {char}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
