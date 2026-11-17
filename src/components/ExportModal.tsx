import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Download,
  X,
  Check,
  Copy,
  Laptop,
  Eye,
  Type,
  RefreshCw,
  Sparkles,
  Split,
  MoveHorizontal,
  CheckCircle2,
  AlertCircle,
  LayoutGrid,
  FileText,
  Columns,
  PenTool,
  Image as ImageIcon,
  Ruler,
  Grid,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { FontMetadata, GlyphData, KerningMap, LigatureData, GlyphStroke } from '../types/font';
import {
  buildOpenTypeFont,
  registerLiveFontFace,
  CANVAS_BASELINE,
  rotateGlyphStrokes,
  skewGlyphStrokes,
  strokesToSvgPath,
} from '../utils/fontEngine';
import { strokesToContourSvgPath } from '../utils/strokeWidthDynamics';
import { downloadPopulatedTemplate, TEMPLATE_CHARS } from '../utils/templateScanner';

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  metadata: FontMetadata;
  setMetadata: React.Dispatch<React.SetStateAction<FontMetadata>>;
  glyphs: Record<string, GlyphData>;
  baseWidth: number;
  tool: 'fountain' | 'drafting' | 'rollerball' | 'calligraphy';
  kerningMap?: KerningMap;
  ligaturesMap?: Record<string, LigatureData>;
  pressureSensitivity?: boolean;
  nibAngle?: number;
  onOpenOfflineExport?: () => void;
  onSelectCharForStudio?: (char: string) => void;
}

const INK_PRESETS = [
  { name: 'Carbon Black', color: '#0f172a' },
  { name: 'Royal Cerulean', color: '#0284c7' },
  { name: 'Vintage Oxblood', color: '#881337' },
  { name: 'Forest Emerald', color: '#065f46' },
  { name: 'Deep Indigo', color: '#4338ca' },
];

const PAPER_PRESETS = [
  {
    id: 'ivory',
    name: 'Archival Ivory',
    bg: '#faf9f5',
    border: 'border-amber-200/70',
    style: {},
  },
  {
    id: 'white',
    name: 'Crisp White',
    bg: '#ffffff',
    border: 'border-slate-200',
    style: {},
  },
  {
    id: 'lined',
    name: 'Ruled Notebook',
    bg: '#faf9f5',
    border: 'border-blue-200/80',
    style: {
      backgroundImage: 'repeating-linear-gradient(transparent, transparent 35px, #e2e8f0 36px)',
      backgroundAttachment: 'local',
    },
  },
  {
    id: 'dark',
    name: 'Slate Darkroom',
    bg: '#0f172a',
    border: 'border-slate-700',
    style: {},
    defaultInk: '#f8fafc',
  },
];

const CHARACTER_SHEET_GROUPS = [
  {
    id: 'uppercase',
    label: 'Uppercase',
    chars: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
  },
  {
    id: 'lowercase',
    label: 'Lowercase',
    chars: 'abcdefghijklmnopqrstuvwxyz'.split(''),
  },
  {
    id: 'numerals',
    label: 'Numerals',
    chars: '0123456789'.split(''),
  },
  {
    id: 'punctuation',
    label: 'Punctuation',
    chars: ['.', ',', '!', '?', '-', '+', '=', '/', ':', ';', "'", '"', '(', ')', '&'],
  },
] as const;

const ALL_STANDARD_CHARS: string[] = CHARACTER_SHEET_GROUPS.flatMap((g) => [...g.chars]);

const PARAGRAPH_SPECIMEN_TEMPLATES = [
  {
    id: 'editorial',
    label: 'Editorial Paragraph',
    title: 'On the Art of Handwritten Typography',
    body: 'Every handwritten letter carries the unmistakable rhythm of the human hand. When individual glyphs gather into words and sentences, subtle variations in slant, pressure, and baseline flow transform digital text into an intimate, living manuscript.',
  },
  {
    id: 'correspondence',
    label: 'Personal Letter',
    title: 'Autumn Correspondence — October 14, 2026',
    body: 'Dear Friend, I am writing to you from the quiet studio desk by the window. Outside, golden leaves drift across the courtyard while I test the newly inked characters of this typeface. Tell me how the letters read on your page!',
  },
  {
    id: 'pangram',
    label: 'Pangram & Numerals',
    title: 'Full Alphabet & Numeric Rhythm Check',
    body: 'Sphinx of black quartz, judge my vow! The quick brown fox jumps over 12 lazy dogs & 345 sleeping cats at 6:48 PM (90% complete). Pack my box with five dozen liquor jugs.',
  },
  {
    id: 'poetry',
    label: 'Verse & Cadence',
    title: 'Nocturne in Ink & Paper',
    body: 'Beneath the silver lantern light,\nA slender nib begins to glide;\nFrom hairline upstroke, swift and bright,\nTo shaded swells where thoughts reside.',
  },
] as const;

const DEFAULT_SAMPLE_TEXT =
  'The quick brown fox jumps over the lazy dog. Wait for the little butterfly in the starlight.';

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  onClose,
  metadata,
  setMetadata,
  glyphs,
  baseWidth,
  tool,
  kerningMap = {},
  ligaturesMap = {},
  pressureSensitivity = true,
  nibAngle = 45,
  onOpenOfflineExport,
  onSelectCharForStudio,
}) => {
  const [copiedCss, setCopiedCss] = useState(false);
  const [activeTab, setActiveTab] = useState<'mac' | 'win' | 'ios' | 'web'>('mac');
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [isExportingSheetPng, setIsExportingSheetPng] = useState(false);

  // Live Font Preview State
  const [previewFontFamily, setPreviewFontFamily] = useState<string | null>(null);
  const [isCompilingFont, setIsCompilingFont] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [sampleText, setSampleText] = useState(DEFAULT_SAMPLE_TEXT);
  const [fontSize, setFontSize] = useState<number>(32);
  const [enableLigatures, setEnableLigatures] = useState<boolean>(true);
  const [enableKerning, setEnableKerning] = useState<boolean>(true);
  const [letterSpacing, setLetterSpacing] = useState<number>(0);
  const [paperTheme, setPaperTheme] = useState<'ivory' | 'white' | 'lined' | 'dark'>('ivory');
  const [inkColor, setInkColor] = useState<string>('#0f172a');
  const [activePreset, setActivePreset] = useState<'sample' | 'ligatures' | 'kerning' | 'pangram' | 'alphabet'>('sample');

  // Real-Time Character Sheet & Sample Paragraph Thumbnail State
  const [sheetLayoutMode, setSheetLayoutMode] = useState<'split' | 'grid' | 'waterfall' | 'template'>('split');
  const [templateExtractSource, setTemplateExtractSource] = useState<'all-active' | 'paragraph-only'>('all-active');
  const [templateExtractRenderMode, setTemplateExtractRenderMode] = useState<'solid' | 'ghost-trace'>('solid');
  const [sheetCategoryFilter, setSheetCategoryFilter] = useState<
    'active' | 'all' | 'uppercase' | 'lowercase' | 'numerals' | 'punctuation'
  >('active');
  const [thumbnailRenderStyle, setThumbnailRenderStyle] = useState<'font' | 'vector'>('font');
  const [showThumbGuidelines, setShowThumbGuidelines] = useState<boolean>(true);
  const [selectedParagraphTemplate, setSelectedParagraphTemplate] = useState<
    'editorial' | 'correspondence' | 'pangram' | 'poetry' | 'custom'
  >('editorial');
  const [selectedSheetChar, setSelectedSheetChar] = useState<string | null>(null);
  const [hoveredSheetChar, setHoveredSheetChar] = useState<string | null>(null);
  const [paragraphFontSize, setParagraphFontSize] = useState<number>(24);
  const [paragraphLineHeight, setParagraphLineHeight] = useState<number>(1.55);

  const registeredFontFamilyRef = useRef<string | null>(null);

  const activeGlyphCharsSet = useMemo(() => {
    const set = new Set<string>();
    for (const [char, g] of Object.entries(glyphs)) {
      if (g && g.strokes && g.strokes.length > 0) {
        set.add(char);
      }
    }
    return set;
  }, [glyphs]);

  const validGlyphsCount = activeGlyphCharsSet.size;

  const activeKernPairs = useMemo(
    () => Object.entries(kerningMap).filter(([_, v]) => v !== 0),
    [kerningMap]
  );

  const activeLigaturesList = useMemo(
    () => Object.values(ligaturesMap).filter((l) => l.strokes && l.strokes.length > 0),
    [ligaturesMap]
  );

  // Filtered characters for the Character Sheet thumbnail matrix
  const filteredSheetChars = useMemo(() => {
    if (sheetCategoryFilter === 'active') {
      const standardActive = ALL_STANDARD_CHARS.filter((c) => activeGlyphCharsSet.has(c));
      const extraActive = Object.keys(glyphs).filter(
        (c) => activeGlyphCharsSet.has(c) && !ALL_STANDARD_CHARS.includes(c)
      );
      return [...standardActive, ...extraActive];
    }
    if (sheetCategoryFilter === 'all') {
      return ALL_STANDARD_CHARS;
    }
    const group = CHARACTER_SHEET_GROUPS.find((g) => g.id === sheetCategoryFilter);
    return group ? [...group.chars] : ALL_STANDARD_CHARS;
  }, [sheetCategoryFilter, activeGlyphCharsSet, glyphs]);

  // Active paragraph text for the Character Sheet specimen preview
  const activeParagraphSpecimen = useMemo(() => {
    if (selectedParagraphTemplate === 'custom') {
      return {
        title: `${metadata.familyName || 'MyHandwriting'} — Live Custom Specimen`,
        body: sampleText || DEFAULT_SAMPLE_TEXT,
      };
    }
    const found = PARAGRAPH_SPECIMEN_TEMPLATES.find((t) => t.id === selectedParagraphTemplate);
    return found || PARAGRAPH_SPECIMEN_TEMPLATES[0];
  }, [selectedParagraphTemplate, sampleText, metadata.familyName]);

  // Analyze how many unique characters in the sample paragraph are drawn vs missing
  const paragraphCoverageStats = useMemo(() => {
    const text = activeParagraphSpecimen.body;
    const uniqueNonSpace = Array.from(new Set(text.replace(/\s+/g, '').split('')));
    const drawnInParagraph = uniqueNonSpace.filter((c) => activeGlyphCharsSet.has(c));
    const missingInParagraph = uniqueNonSpace.filter((c) => !activeGlyphCharsSet.has(c));
    const coveragePct =
      uniqueNonSpace.length > 0
        ? Math.round((drawnInParagraph.length / uniqueNonSpace.length) * 100)
        : 100;
    return {
      totalUnique: uniqueNonSpace.length,
      drawnCount: drawnInParagraph.length,
      missingChars: missingInParagraph,
      coveragePct,
    };
  }, [activeParagraphSpecimen.body, activeGlyphCharsSet]);

  // Helper to get transformed strokes (with character slant & rotation) for vector thumbnail rendering
  const getEffectiveGlyphStrokes = (char: string) => {
    const g = glyphs[char];
    if (!g || !g.strokes || g.strokes.length === 0) return [];
    let strokes = g.strokes;
    if (g.slant && g.slant !== 0) {
      strokes = skewGlyphStrokes(strokes, g.slant, CANVAS_BASELINE);
    }
    if (g.rotation && g.rotation !== 0) {
      strokes = rotateGlyphStrokes(strokes, g.rotation);
    }
    return strokes;
  };

  // Build extracted strokes map for the 8x8 Template Sheet based on selected source
  const extractedTemplateStrokesMap = useMemo(() => {
    const map: Record<string, GlyphStroke[]> = {};
    const paragraphChars = new Set(activeParagraphSpecimen.body.split(''));

    for (const ch of TEMPLATE_CHARS) {
      if (templateExtractSource === 'paragraph-only' && !paragraphChars.has(ch)) {
        continue;
      }
      if (activeGlyphCharsSet.has(ch)) {
        const g = glyphs[ch];
        if (g && g.strokes && g.strokes.length > 0) {
          let s = g.strokes;
          if (g.slant && g.slant !== 0) {
            s = skewGlyphStrokes(s, g.slant, CANVAS_BASELINE);
          }
          if (g.rotation && g.rotation !== 0) {
            s = rotateGlyphStrokes(s, g.rotation);
          }
          map[ch] = s;
        }
      }
    }
    return map;
  }, [templateExtractSource, activeParagraphSpecimen.body, activeGlyphCharsSet, glyphs]);

  const handleDownloadExtractedTemplateSheet = () => {
    downloadPopulatedTemplate(
      extractedTemplateStrokesMap,
      {
        title: `${metadata.familyName || 'MyHandwriting'} — Extracted Character Template`,
        renderMode: templateExtractRenderMode,
        inkColor: inkColor,
        strokeWidth: baseWidth,
      },
      `${(metadata.familyName || 'MyHandwriting').replace(/\s+/g, '_')}_Template_Sheet.png`
    );
  };

  // Compile and register the font dynamically in the browser runtime
  const compileLiveFont = () => {
    if (!isOpen) return;
    setIsCompilingFont(true);
    setCompileError(null);

    try {
      const font = buildOpenTypeFont(
        metadata,
        glyphs,
        tool,
        baseWidth,
        kerningMap,
        ligaturesMap,
        pressureSensitivity,
        nibAngle
      );

      const uniqueFamilyName = `ScriptCraft_Preview_${Date.now()}`;
      registerLiveFontFace(font, uniqueFamilyName)
        .then((registeredName) => {
          registeredFontFamilyRef.current = registeredName;
          setPreviewFontFamily(registeredName);
          setIsCompilingFont(false);
        })
        .catch((err) => {
          console.error('Failed to register FontFace:', err);
          setCompileError(err instanceof Error ? err.message : String(err));
          setIsCompilingFont(false);
        });
    } catch (err) {
      console.error('Failed to compile preview font:', err);
      setCompileError(err instanceof Error ? err.message : String(err));
      setIsCompilingFont(false);
    }
  };

  // Compile on modal open and when core font properties change
  useEffect(() => {
    if (isOpen) {
      compileLiveFont();
    }
  }, [
    isOpen,
    metadata.familyName,
    metadata.styleName,
    metadata.unitsPerEm,
    metadata.ascender,
    metadata.descender,
    glyphs,
    baseWidth,
    tool,
    kerningMap,
    ligaturesMap,
    pressureSensitivity,
    nibAngle,
  ]);

  if (!isOpen) return null;

  // Handler for presets
  const handleSelectPreset = (preset: 'sample' | 'ligatures' | 'kerning' | 'pangram' | 'alphabet') => {
    setActivePreset(preset);
    if (preset === 'sample') {
      setSampleText(DEFAULT_SAMPLE_TEXT);
    } else if (preset === 'ligatures') {
      const customLigs = activeLigaturesList.map((l) => l.sequence).join(' ');
      const baseLigText = 'The little butterfly drifts through soft starlight. Crafting fine office typography.';
      setSampleText(customLigs ? `${baseLigText}\nActive ligatures: ${customLigs}` : baseLigText);
      setEnableLigatures(true);
    } else if (preset === 'kerning') {
      const customPairs = activeKernPairs.map(([pair]) => pair).join(' ');
      const standardPairs = 'AV AW WA To Ta Te Ty Vo Va Yo LT FA PA';
      setSampleText(customPairs ? `${customPairs}\nWAR VOTE AWAY WATER YACHT` : `${standardPairs}\nWAR VOTE AWAY WATER YACHT`);
      setEnableKerning(true);
    } else if (preset === 'pangram') {
      setSampleText('Sphinx of black quartz, judge my vow. The quick brown fox jumps over the lazy dog.');
    } else if (preset === 'alphabet') {
      setSampleText(
        'ABCDEFGHIJKLMNOPQRSTUVWXYZ\nabcdefghijklmnopqrstuvwxyz\n0123456789\n.,;:!?()-\'"&'
      );
    }
  };

  // Insert a specific token into sample text
  const handleInsertToken = (token: string) => {
    setSampleText((prev) => (prev ? `${prev} ${token}` : token));
  };

  // Detect which active ligatures or kerning pairs are present in the text
  const detectedLigatures = activeLigaturesList.filter((lig) =>
    sampleText.includes(lig.sequence)
  );

  const detectedKerningPairs = activeKernPairs.filter(([pair]) =>
    sampleText.includes(pair)
  );

  const handleDownloadTTF = () => {
    setIsExporting(true);
    setExportError(null);
    try {
      const font = buildOpenTypeFont(
        metadata,
        glyphs,
        tool,
        baseWidth,
        kerningMap,
        ligaturesMap,
        pressureSensitivity,
        nibAngle
      );
      const safeFilename = `${(metadata.familyName || 'MyHandwriting').replace(/\s+/g, '_')}.ttf`;
      font.download(safeFilename);

      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 },
        colors: ['#0284c7', '#d97706', '#10b981', '#1e293b'],
      });
    } catch (err) {
      console.error('Failed to export TTF:', err);
      setExportError('Error building font: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsExporting(false);
    }
  };

  // Export high-resolution Character Sheet + Sample Paragraph Specimen PNG
  const handleDownloadCharacterSheetPng = async () => {
    setIsExportingSheetPng(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1600;
      canvas.height = 1080;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const isDark = paperTheme === 'dark';
      ctx.fillStyle = isDark ? '#0f172a' : '#faf9f5';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      // Border frame
      ctx.strokeStyle = isDark ? '#334155' : '#e2e8f0';
      ctx.lineWidth = 3;
      ctx.strokeRect(32, 32, canvas.width - 64, canvas.height - 64);

      // Header Banner
      ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
      ctx.font = 'bold 34px "Plus Jakarta Sans", -apple-system, sans-serif';
      ctx.fillText(`${metadata.familyName || 'MyHandwriting'} — Character Sheet & Type Specimen`, 64, 92);

      ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
      ctx.font = '16px monospace';
      ctx.fillText(
        `Style: ${metadata.styleName || 'Regular'}  ·  Designer: ${metadata.designer || 'Studio User'}  ·  Active Glyphs: ${validGlyphsCount}  ·  Ligatures: ${activeLigaturesList.length}  ·  Kerning Pairs: ${activeKernPairs.length}`,
        64,
        124
      );

      // Divider
      ctx.strokeStyle = isDark ? '#1e293b' : '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(64, 146);
      ctx.lineTo(canvas.width - 64, 146);
      ctx.stroke();

      // Left Column: Active Character Sheet Grid (11 cols x 7 rows)
      const charsToDraw = ALL_STANDARD_CHARS;
      const cols = 11;
      const cellW = 74;
      const cellH = 82;
      const startX = 64;
      const startY = 172;

      const fontFam = previewFontFamily ? `"${previewFontFamily}", cursive, sans-serif` : 'cursive, sans-serif';
      const activeInk = isDark && inkColor === '#0f172a' ? '#f8fafc' : inkColor;

      charsToDraw.forEach((ch, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = startX + col * (cellW + 6);
        const y = startY + row * (cellH + 6);
        const hasGlyph = activeGlyphCharsSet.has(ch);

        ctx.fillStyle = hasGlyph
          ? isDark
            ? '#1e293b'
            : '#ffffff'
          : isDark
          ? 'rgba(30, 41, 59, 0.35)'
          : 'rgba(241, 245, 249, 0.6)';
        ctx.fillRect(x, y, cellW, cellH);

        ctx.strokeStyle = hasGlyph
          ? isDark
            ? '#475569'
            : '#cbd5e1'
          : isDark
          ? '#1e293b'
          : '#e2e8f0';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, cellW, cellH);

        // Baseline guide
        ctx.strokeStyle = isDark ? 'rgba(99, 102, 241, 0.22)' : 'rgba(99, 102, 241, 0.18)';
        ctx.beginPath();
        ctx.moveTo(x + 6, y + 54);
        ctx.lineTo(x + cellW - 6, y + 54);
        ctx.stroke();

        // Corner label
        ctx.fillStyle = isDark ? '#64748b' : '#94a3b8';
        ctx.font = 'bold 10px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(ch, x + 5, y + 13);

        // Glyph render
        if (hasGlyph) {
          ctx.fillStyle = activeInk;
          ctx.font = `36px ${fontFam}`;
          ctx.textAlign = 'center';
          ctx.fillText(ch, x + cellW / 2, y + 53);
        } else {
          ctx.fillStyle = isDark ? '#334155' : '#cbd5e1';
          ctx.font = '20px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(ch, x + cellW / 2, y + 48);
        }
      });

      // Right Column: Sample Paragraph Specimen
      const rightX = 960;
      const rightW = canvas.width - rightX - 64;

      ctx.fillStyle = isDark ? '#94a3b8' : '#475569';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'left';
      ctx.fillText('SAMPLE PARAGRAPH SPECIMEN', rightX, 190);

      ctx.fillStyle = isDark ? '#e2e8f0' : '#1e293b';
      ctx.font = 'bold 18px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(activeParagraphSpecimen.title, rightX, 224);

      // Wrap paragraph text
      ctx.fillStyle = activeInk;
      ctx.font = `34px ${fontFam}`;
      const paragraphs = activeParagraphSpecimen.body.split('\n');
      let cursorY = 285;
      const lineHeightPx = 50;

      for (const para of paragraphs) {
        const words = para.split(' ');
        let currentLine = '';
        for (const word of words) {
          const testLine = currentLine ? `${currentLine} ${word}` : word;
          const m = ctx.measureText(testLine);
          if (m.width > rightW && currentLine) {
            ctx.fillText(currentLine, rightX, cursorY);
            currentLine = word;
            cursorY += lineHeightPx;
          } else {
            currentLine = testLine;
          }
        }
        if (currentLine) {
          ctx.fillText(currentLine, rightX, cursorY);
          cursorY += lineHeightPx * 1.15;
        }
      }

      // Pangram waterfall at bottom right
      const wfY = Math.max(cursorY + 30, 740);
      ctx.strokeStyle = isDark ? '#334155' : '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(rightX, wfY - 24);
      ctx.lineTo(canvas.width - 64, wfY - 24);
      ctx.stroke();

      [18, 24, 32].forEach((sz, i) => {
        ctx.fillStyle = isDark ? '#64748b' : '#94a3b8';
        ctx.font = '11px monospace';
        ctx.fillText(`${sz}px`, rightX, wfY + i * 44);

        ctx.fillStyle = activeInk;
        ctx.font = `${sz}px ${fontFam}`;
        ctx.fillText('The quick brown fox jumps over the lazy dog.', rightX + 44, wfY + i * 44);
      });

      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `${(metadata.familyName || 'MyHandwriting').replace(/\s+/g, '_')}_Character_Sheet.png`;
      link.href = dataUrl;
      link.click();
    } finally {
      setIsExportingSheetPng(false);
    }
  };

  const cssSnippet = `@font-face {
  font-family: '${metadata.familyName || 'MyHandwriting'}';
  src: url('${(metadata.familyName || 'MyHandwriting').replace(/\s+/g, '_')}.ttf') format('truetype');
  font-weight: normal;
  font-style: normal;
}

/* Apply to your website elements */
.handwritten {
  font-family: '${metadata.familyName || 'MyHandwriting'}', cursive, sans-serif;
  font-feature-settings: "liga" 1, "calt" 1, "kern" 1;
  font-kerning: normal;
}`;

  const handleCopyCss = () => {
    navigator.clipboard.writeText(cssSnippet);
    setCopiedCss(true);
    setTimeout(() => setCopiedCss(false), 2000);
  };

  const activePaper = PAPER_PRESETS.find((p) => p.id === paperTheme) || PAPER_PRESETS[0];
  const effectiveInkColor = paperTheme === 'dark' && inkColor === '#0f172a' ? '#f8fafc' : inkColor;
  const highlightedChar = hoveredSheetChar || selectedSheetChar;

  // Words from active paragraph that contain the currently inspected character
  const matchingWordsInParagraph = useMemo(() => {
    if (!highlightedChar) return [];
    const rawWords = activeParagraphSpecimen.body
      .replace(/[.,!?;:()"']/g, '')
      .split(/\s+/)
      .filter(Boolean);
    const matches = Array.from(
      new Set(rawWords.filter((w) => w.includes(highlightedChar)))
    );
    return matches.slice(0, 6);
  }, [highlightedChar, activeParagraphSpecimen.body]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl max-w-5xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[93vh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shadow-xs">
              <Download className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-900 font-['Plus_Jakarta_Sans']">
                  Export & Verify Typeface
                </h2>
                <span className="text-xs font-mono text-emerald-700 font-semibold">
                  · OpenType TTF
                </span>
              </div>
              <p className="text-xs text-slate-500 font-mono">
                {metadata.familyName || 'MyHandwriting'} · {validGlyphsCount} Active Glyphs · {activeLigaturesList.length} Ligatures · {activeKernPairs.length} Kerning Pairs
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleDownloadCharacterSheetPng}
              disabled={isExportingSheetPng}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors disabled:opacity-50"
              title="Download a high-resolution PNG specimen sheet with the Character Sheet thumbnails and Sample Paragraph"
            >
              <ImageIcon className="w-3.5 h-3.5 text-indigo-600" />
              <span>{isExportingSheetPng ? 'Rendering Sheet...' : 'Save Specimen PNG'}</span>
            </button>

            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors"
              title="Close [Esc]"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {exportError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between text-xs text-rose-800">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{exportError}</span>
              </div>
              <button
                onClick={() => setExportError(null)}
                className="text-rose-600 hover:text-rose-900 font-semibold"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Metadata Section */}
          <div className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-4">
            <h3 className="text-xs font-semibold text-slate-900 uppercase font-mono tracking-wider mb-3 flex items-center gap-1.5">
              <Type className="w-3.5 h-3.5 text-slate-600" />
              <span>Font Identity & Metadata</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Font Family Name
                </label>
                <input
                  type="text"
                  value={metadata.familyName}
                  onChange={(e) =>
                    setMetadata((prev) => ({ ...prev, familyName: e.target.value }))
                  }
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900 font-semibold text-slate-900 shadow-2xs"
                  placeholder="e.g. Sarah Script"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Style
                </label>
                <input
                  type="text"
                  value={metadata.styleName}
                  onChange={(e) =>
                    setMetadata((prev) => ({ ...prev, styleName: e.target.value }))
                  }
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900 text-slate-700 shadow-2xs"
                  placeholder="Regular"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Designer / Author
                </label>
                <input
                  type="text"
                  value={metadata.designer}
                  onChange={(e) =>
                    setMetadata((prev) => ({ ...prev, designer: e.target.value }))
                  }
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-slate-900 text-slate-700 shadow-2xs"
                  placeholder="Your Name"
                />
              </div>
            </div>
          </div>

          {/* ========================================================================= */}
          {/* REAL-TIME CHARACTER SHEET & SAMPLE PARAGRAPH THUMBNAIL PREVIEW            */}
          {/* ========================================================================= */}
          <div className="border border-slate-200 rounded-2xl p-4 sm:p-5 bg-slate-50/60 shadow-xs space-y-4">
            {/* Section Header */}
            <div className="flex items-start sm:items-center justify-between flex-col sm:flex-row gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shadow-2xs shrink-0">
                  <LayoutGrid className="w-4 h-4 text-amber-400" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-slate-900 font-['Plus_Jakarta_Sans']">
                      Real-Time Character Sheet & Sample Paragraph Preview
                    </h3>
                    <span className="text-xs font-mono text-slate-500">
                      · {validGlyphsCount}/{ALL_STANDARD_CHARS.length} Standard Glyphs Active ({Math.round((validGlyphsCount / ALL_STANDARD_CHARS.length) * 100)}%)
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Inspect individual active glyph thumbnails alongside a live rendered sample paragraph in your generated font. Hover or click any character cell to highlight its occurrences in the paragraph.
                  </p>
                </div>
              </div>

              {/* View Layout Switcher: Split Specimen / Character Grid / Waterfall / Extract to Template */}
              <div className="flex items-center gap-1 p-1 bg-slate-200/80 rounded-lg shrink-0 flex-wrap">
                <button
                  onClick={() => setSheetLayoutMode('split')}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    sheetLayoutMode === 'split'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Side-by-side Character Sheet thumbnails and Sample Paragraph specimen"
                >
                  <Columns className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Split Sheet</span>
                </button>
                <button
                  onClick={() => setSheetLayoutMode('grid')}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    sheetLayoutMode === 'grid'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Expanded Character Sheet thumbnail grid"
                >
                  <LayoutGrid className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Full Grid</span>
                </button>
                <button
                  onClick={() => setSheetLayoutMode('waterfall')}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    sheetLayoutMode === 'waterfall'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Multi-size paragraph waterfall specimen"
                >
                  <FileText className="w-3.5 h-3.5 text-amber-600" />
                  <span>Paragraph & Waterfall</span>
                </button>
                <button
                  onClick={() => setSheetLayoutMode('template')}
                  className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    sheetLayoutMode === 'template'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Extract characters and place them onto a printable/scannable 8×8 template sheet"
                >
                  <Grid className="w-3.5 h-3.5 text-violet-600" />
                  <span>Extract to Template</span>
                </button>
              </div>
            </div>

            {/* Filter & Thumbnail Display Controls Bar */}
            <div className="flex items-center justify-between gap-2 flex-wrap bg-white p-2.5 rounded-xl border border-slate-200 text-xs">
              {/* Category Filter Buttons */}
              <div className="flex items-center gap-1 flex-wrap">
                {(
                  [
                    { id: 'active', label: `Active (${validGlyphsCount})` },
                    { id: 'all', label: `All (${ALL_STANDARD_CHARS.length})` },
                    { id: 'uppercase', label: 'A–Z' },
                    { id: 'lowercase', label: 'a–z' },
                    { id: 'numerals', label: '0–9' },
                    { id: 'punctuation', label: 'Punctuation' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setSheetCategoryFilter(cat.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                      sheetCategoryFilter === cat.id
                        ? 'bg-slate-900 text-white font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {/* Right: Thumbnail Render Mode & Paragraph Template Selector */}
              <div className="flex items-center gap-2.5 flex-wrap">
                {/* Thumbnail Render Mode: Compiled Font vs Vector Contour SVG */}
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                  <button
                    onClick={() => setThumbnailRenderStyle('font')}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                      thumbnailRenderStyle === 'font'
                        ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="Render thumbnails using the compiled OpenType TTF font face"
                  >
                    Compiled Font
                  </button>
                  <button
                    onClick={() => setThumbnailRenderStyle('vector')}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                      thumbnailRenderStyle === 'vector'
                        ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title="Render thumbnails using direct SVG vector stroke contours and metric lines"
                  >
                    Vector Contours
                  </button>
                </div>

                {/* Metric Guide Lines Toggle inside Thumbnails */}
                <button
                  onClick={() => setShowThumbGuidelines((prev) => !prev)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                    showThumbGuidelines
                      ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                      : 'bg-white text-slate-500 border-slate-200 hover:text-slate-800'
                  }`}
                  title="Toggle typographic baseline and x-height reference lines inside character thumbnails"
                >
                  <Ruler className="w-3 h-3" />
                  <span>Guides</span>
                </button>
              </div>
            </div>

            {/* Main Split / Grid / Waterfall / Template Specimen Workspace */}
            {sheetLayoutMode === 'template' ? (
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        Extracted 8×8 Character Template Sheet
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">
                        · {Object.keys(extractedTemplateStrokesMap).length}/{TEMPLATE_CHARS.length} boxes populated
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Places extracted characters onto the 64-box A4 registration template with baseline, x-height, and cap-height guides.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Source selector: All Active vs Paragraph Chars Only */}
                    <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setTemplateExtractSource('all-active')}
                        className={`px-2 py-1 rounded font-medium transition-colors ${
                          templateExtractSource === 'all-active'
                            ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        All Active Glyphs
                      </button>
                      <button
                        type="button"
                        onClick={() => setTemplateExtractSource('paragraph-only')}
                        className={`px-2 py-1 rounded font-medium transition-colors ${
                          templateExtractSource === 'paragraph-only'
                            ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Sample Paragraph Chars
                      </button>
                    </div>

                    {/* Solid Ink vs Tracing Ghost */}
                    <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setTemplateExtractRenderMode('solid')}
                        className={`px-2 py-1 rounded font-medium transition-colors ${
                          templateExtractRenderMode === 'solid'
                            ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Solid Ink
                      </button>
                      <button
                        type="button"
                        onClick={() => setTemplateExtractRenderMode('ghost-trace')}
                        className={`px-2 py-1 rounded font-medium transition-colors ${
                          templateExtractRenderMode === 'ghost-trace'
                            ? 'bg-white text-indigo-700 shadow-2xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Tracing Guide
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleDownloadExtractedTemplateSheet}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shadow-2xs transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download Populated Template (.PNG)</span>
                    </button>
                  </div>
                </div>

                {/* 8x8 Populated Template Preview Grid */}
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200 max-h-[340px] overflow-y-auto">
                  {TEMPLATE_CHARS.map((char) => {
                    const strokes = extractedTemplateStrokesMap[char];
                    const hasStrokes = strokes && strokes.length > 0;
                    return (
                      <div
                        key={char}
                        className={`aspect-square rounded-lg border p-1.5 flex flex-col items-center justify-between relative overflow-hidden ${
                          hasStrokes
                            ? 'bg-white border-slate-300 shadow-2xs'
                            : 'bg-white/50 border-dashed border-slate-200'
                        }`}
                      >
                        <span
                          className={`text-[9px] font-mono font-bold self-start z-10 ${
                            hasStrokes ? 'text-slate-700' : 'text-slate-400'
                          }`}
                        >
                          {char}
                        </span>

                        {showThumbGuidelines && (
                          <div className="absolute inset-x-1 inset-y-0 pointer-events-none">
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

                        <div className="w-full flex-1 flex items-center justify-center relative z-10 overflow-hidden">
                          {hasStrokes ? (
                            <svg viewBox="0 0 800 800" className="w-full h-full">
                              <path
                                d={strokesToSvgPath(strokes)}
                                fill="none"
                                stroke={
                                  templateExtractRenderMode === 'ghost-trace'
                                    ? 'rgba(99, 102, 241, 0.4)'
                                    : '#0f172a'
                                }
                                strokeWidth="22"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          ) : (
                            <span className="text-base font-bold text-slate-200 select-none">
                              {char}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
            <div
              className={`grid gap-4 ${
                sheetLayoutMode === 'split'
                  ? 'grid-cols-1 lg:grid-cols-12'
                  : 'grid-cols-1'
              }`}
            >
              {/* LEFT / TOP PANEL: Character Sheet Thumbnail Matrix */}
              {sheetLayoutMode !== 'waterfall' && (
                <div
                  className={`${
                    sheetLayoutMode === 'split' ? 'lg:col-span-6' : 'col-span-1'
                  } bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between space-y-3`}
                >
                  <div className="flex items-center justify-between text-[11px] text-slate-500 border-b border-slate-100 pb-2">
                    <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                      <span>Character Sheet Thumbnails</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-500">
                        {filteredSheetChars.length} cells
                      </span>
                    </span>
                    <span className="text-[10px] font-mono text-slate-400">
                      {highlightedChar
                        ? `Inspecting '${highlightedChar}' (U+${highlightedChar
                            .charCodeAt(0)
                            .toString(16)
                            .padStart(4, '0')
                            .toUpperCase()})`
                        : 'Hover or click a cell to highlight in paragraph'}
                    </span>
                  </div>

                  {/* Thumbnail Grid */}
                  <div
                    className={`grid ${
                      sheetLayoutMode === 'grid'
                        ? 'grid-cols-6 sm:grid-cols-9 md:grid-cols-12'
                        : 'grid-cols-5 sm:grid-cols-7'
                    } gap-1.5 max-h-[320px] overflow-y-auto pr-1`}
                  >
                    {filteredSheetChars.map((ch) => {
                      const glyphObj = glyphs[ch];
                      const isDrawn = activeGlyphCharsSet.has(ch);
                      const isSelected = selectedSheetChar === ch;
                      const isHovered = hoveredSheetChar === ch;
                      const isUsedInParagraph = activeParagraphSpecimen.body.includes(ch);
                      const effectiveStrokes = isDrawn ? getEffectiveGlyphStrokes(ch) : [];
                      const variantCount = glyphObj?.variants?.length || 0;

                      return (
                        <button
                          key={ch}
                          type="button"
                          onClick={() =>
                            setSelectedSheetChar((prev) => (prev === ch ? null : ch))
                          }
                          onMouseEnter={() => setHoveredSheetChar(ch)}
                          onMouseLeave={() => setHoveredSheetChar(null)}
                          className={`group relative aspect-square rounded-lg border flex flex-col items-center justify-center p-1 transition-all select-none overflow-hidden ${
                            isSelected
                              ? 'bg-indigo-50/90 border-indigo-600 ring-2 ring-indigo-500/30 shadow-xs'
                              : isHovered
                              ? 'bg-slate-50 border-indigo-400 shadow-2xs'
                              : isDrawn
                              ? 'bg-white border-slate-200/90 hover:border-slate-300'
                              : 'bg-slate-50/60 border-dashed border-slate-200 opacity-55 hover:opacity-90'
                          }`}
                          title={
                            isDrawn
                              ? `Character '${ch}' · Width: ${glyphObj?.advanceWidth || 600}u${
                                  variantCount > 0 ? ` · ${variantCount} alternates` : ''
                                }${isUsedInParagraph ? ' · Appears in sample paragraph' : ''}`
                              : `Character '${ch}' (Not drawn yet)`
                          }
                        >
                          {/* Top-left character label */}
                          <span
                            className={`absolute top-1 left-1.5 text-[9px] font-mono leading-none ${
                              isSelected || isHovered
                                ? 'text-indigo-700 font-bold'
                                : 'text-slate-400'
                            }`}
                          >
                            {ch}
                          </span>

                          {/* Top-right indicator dot if present in sample paragraph */}
                          {isDrawn && isUsedInParagraph && (
                            <span
                              className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-500"
                              title="Appears in active sample paragraph"
                            />
                          )}

                          {/* Typographic Reference Lines inside thumbnail */}
                          {showThumbGuidelines && (
                            <div className="absolute inset-x-1 inset-y-0 pointer-events-none">
                              {/* Cap Height */}
                              <div
                                className="w-full border-t border-dashed border-slate-200/80"
                                style={{ position: 'absolute', top: '30%' }}
                              />
                              {/* X-Height */}
                              <div
                                className="w-full border-t border-dotted border-indigo-200/70"
                                style={{ position: 'absolute', top: '50%' }}
                              />
                              {/* Baseline */}
                              <div
                                className="w-full border-t border-indigo-300/60"
                                style={{ position: 'absolute', top: '75%' }}
                              />
                            </div>
                          )}

                          {/* Glyph Thumbnail Content */}
                          {isDrawn ? (
                            thumbnailRenderStyle === 'vector' ? (
                              <svg
                                viewBox="0 0 800 800"
                                className="w-full h-full relative z-10"
                              >
                                <path
                                  d={strokesToContourSvgPath(
                                    effectiveStrokes,
                                    baseWidth,
                                    tool,
                                    pressureSensitivity
                                  )}
                                  fill={
                                    isSelected || isHovered ? '#4338ca' : '#0f172a'
                                  }
                                />
                              </svg>
                            ) : (
                              <span
                                className="relative z-10 leading-none select-none"
                                style={{
                                  fontFamily: previewFontFamily
                                    ? `"${previewFontFamily}", cursive, sans-serif`
                                    : 'cursive, sans-serif',
                                  fontSize: sheetLayoutMode === 'grid' ? '26px' : '28px',
                                  color:
                                    isSelected || isHovered ? '#4338ca' : '#0f172a',
                                }}
                              >
                                {ch}
                              </span>
                            )
                          ) : (
                            <span className="text-sm font-sans text-slate-300 select-none">
                              {ch}
                            </span>
                          )}

                          {/* Bottom metric footer */}
                          {isDrawn && (
                            <span className="absolute bottom-0.5 right-1 text-[8px] font-mono text-slate-400 leading-none">
                              {glyphObj?.advanceWidth || 600}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Selected / Hovered Character Inspection Bar */}
                  {highlightedChar ? (
                    <div className="p-2.5 bg-indigo-50/70 border border-indigo-200/80 rounded-lg flex items-center justify-between gap-2 flex-wrap text-xs">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-md bg-white border border-indigo-200 flex items-center justify-center shrink-0">
                          <span
                            style={{
                              fontFamily: previewFontFamily
                                ? `"${previewFontFamily}", cursive, sans-serif`
                                : 'cursive, sans-serif',
                              fontSize: '22px',
                              color: '#312e81',
                            }}
                          >
                            {highlightedChar}
                          </span>
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                            <span>Glyph '{highlightedChar}'</span>
                            <span className="text-slate-400">·</span>
                            <span className="font-mono text-[11px] text-slate-600">
                              {activeGlyphCharsSet.has(highlightedChar)
                                ? `${glyphs[highlightedChar]?.strokes.length || 0} strokes · ${
                                    glyphs[highlightedChar]?.advanceWidth || 600
                                  }u`
                                : 'Not drawn yet'}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600">
                            {matchingWordsInParagraph.length > 0 ? (
                              <span>
                                In paragraph:{' '}
                                <span
                                  className="font-semibold text-indigo-900 ml-1"
                                  style={{
                                    fontFamily: previewFontFamily
                                      ? `"${previewFontFamily}", cursive, sans-serif`
                                      : 'cursive, sans-serif',
                                    fontSize: '16px',
                                  }}
                                >
                                  {matchingWordsInParagraph.join(', ')}
                                </span>
                              </span>
                            ) : (
                              <span>Not present in current sample paragraph</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {onSelectCharForStudio && (
                        <button
                          type="button"
                          onClick={() => onSelectCharForStudio(highlightedChar)}
                          className="flex items-center gap-1 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md text-[11px] font-semibold transition-colors shrink-0"
                          title={`Jump to GlyphStudio to edit '${highlightedChar}'`}
                        >
                          <PenTool className="w-3 h-3" />
                          <span>Edit '{highlightedChar}' in Studio</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                      <div className="flex items-center gap-3">
                        <span className="flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
                          <span>Used in sample paragraph</span>
                        </span>
                        <span className="text-slate-300">·</span>
                        <span>
                          Paragraph Coverage: <strong className="text-slate-800">{paragraphCoverageStats.coveragePct}%</strong> ({paragraphCoverageStats.drawnCount}/{paragraphCoverageStats.totalUnique} unique chars)
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* RIGHT / BOTTOM PANEL: Sample Paragraph Thumbnail Specimen */}
              {sheetLayoutMode !== 'grid' && (
                <div
                  className={`${
                    sheetLayoutMode === 'split' ? 'lg:col-span-6' : 'col-span-1'
                  } rounded-xl border-2 ${activePaper.border} p-4 sm:p-5 flex flex-col justify-between transition-all shadow-inner`}
                  style={{
                    backgroundColor: activePaper.bg,
                    ...activePaper.style,
                  }}
                >
                  {/* Top Bar: Template Selector & Paragraph Size */}
                  <div className="space-y-2.5 pb-3 mb-3 border-b border-slate-300/40">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1 flex-wrap">
                        {PARAGRAPH_SPECIMEN_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={() => setSelectedParagraphTemplate(tpl.id)}
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                              selectedParagraphTemplate === tpl.id
                                ? 'bg-slate-900 text-white'
                                : paperTheme === 'dark'
                                ? 'text-slate-300 hover:bg-slate-800'
                                : 'text-slate-600 hover:bg-slate-200/70'
                            }`}
                          >
                            {tpl.label}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setSelectedParagraphTemplate('custom')}
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                            selectedParagraphTemplate === 'custom'
                              ? 'bg-indigo-600 text-white'
                              : paperTheme === 'dark'
                              ? 'text-slate-300 hover:bg-slate-800'
                              : 'text-slate-600 hover:bg-slate-200/70'
                          }`}
                        >
                          Live Input Text
                        </button>
                      </div>

                      {/* Paragraph Font Size & Leading Controls */}
                      <div className="flex items-center gap-3 text-[10px] font-mono text-slate-500">
                        <div className="flex items-center gap-1.5">
                          <span>Size: {paragraphFontSize}px</span>
                          <input
                            type="range"
                            min="16"
                            max="42"
                            step="2"
                            value={paragraphFontSize}
                            onChange={(e) => setParagraphFontSize(Number(e.target.value))}
                            className="w-14 accent-slate-900 cursor-pointer"
                            title="Adjust sample paragraph font size"
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span>Leading: {paragraphLineHeight.toFixed(2)}</span>
                          <input
                            type="range"
                            min="1.15"
                            max="2.1"
                            step="0.05"
                            value={paragraphLineHeight}
                            onChange={(e) => setParagraphLineHeight(Number(e.target.value))}
                            className="w-12 accent-slate-900 cursor-pointer"
                            title="Adjust sample paragraph line-height (leading)"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Specimen Kicker */}
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                      <span
                        className={
                          paperTheme === 'dark'
                            ? 'text-slate-300 font-semibold'
                            : 'text-slate-700 font-semibold'
                        }
                      >
                        {activeParagraphSpecimen.title}
                      </span>
                      <span>
                        {paragraphCoverageStats.drawnCount}/{paragraphCoverageStats.totalUnique} unique chars active
                      </span>
                    </div>
                  </div>

                  {/* Rendered Sample Paragraph in Generated Font with Character Highlight Sync */}
                  <div
                    className="my-auto py-1 whitespace-pre-wrap break-words transition-all"
                    style={{
                      fontFamily: previewFontFamily
                        ? `"${previewFontFamily}", cursive, sans-serif`
                        : 'cursive, sans-serif',
                      fontSize: `${paragraphFontSize}px`,
                      lineHeight: paragraphLineHeight,
                      color: effectiveInkColor,
                      letterSpacing: `${letterSpacing}px`,
                      fontFeatureSettings: `${
                        enableLigatures ? '"liga" 1, "calt" 1' : '"liga" 0, "calt" 0'
                      }, ${enableKerning ? '"kern" 1' : '"kern" 0'}`,
                      fontKerning: enableKerning ? 'normal' : 'none',
                    }}
                  >
                    {highlightedChar
                      ? activeParagraphSpecimen.body.split('').map((ch, idx) => {
                          const isMatch = ch === highlightedChar;
                          return (
                            <span
                              key={idx}
                              className={
                                isMatch
                                  ? 'bg-amber-300/80 text-slate-950 rounded px-0.5 ring-1 ring-amber-500'
                                  : undefined
                              }
                            >
                              {ch}
                            </span>
                          );
                        })
                      : activeParagraphSpecimen.body}
                  </div>

                  {/* Optional Multi-Size Waterfall when in 'waterfall' mode */}
                  {sheetLayoutMode === 'waterfall' && (
                    <div className="mt-4 pt-3 border-t border-slate-300/40 space-y-2">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Type Scale Waterfall Specimen
                      </div>
                      {[16, 22, 30, 40].map((scaleSize) => (
                        <div key={scaleSize} className="flex items-baseline gap-3">
                          <span className="text-[10px] font-mono text-slate-400 w-8 shrink-0">
                            {scaleSize}px
                          </span>
                          <p
                            className="truncate"
                            style={{
                              fontFamily: previewFontFamily
                                ? `"${previewFontFamily}", cursive, sans-serif`
                                : 'cursive, sans-serif',
                              fontSize: `${scaleSize}px`,
                              color: effectiveInkColor,
                              lineHeight: 1.35,
                            }}
                          >
                            The quick brown fox jumps over the lazy dog.
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Paragraph Specimen Footer Diagnostics */}
                  <div className="mt-4 pt-2.5 border-t border-slate-300/40 flex items-center justify-between gap-2 flex-wrap text-[10px] font-mono text-slate-500">
                    <div className="flex items-center gap-2">
                      <span>{metadata.familyName || 'MyHandwriting'}</span>
                      <span>·</span>
                      <span>{validGlyphsCount} active glyphs rendered</span>
                    </div>

                    {paragraphCoverageStats.missingChars.length > 0 ? (
                      <span className="text-amber-700">
                        Missing in paragraph: {paragraphCoverageStats.missingChars.slice(0, 6).join(' ')}
                      </span>
                    ) : (
                      <span className="text-emerald-700 font-semibold">
                        100% of paragraph characters drawn
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
            )}
          </div>

          {/* ========================================================================= */}
          {/* INTERACTIVE TYPE TESTER & OPENTYPE VERIFICATION SECTION                   */}
          {/* ========================================================================= */}
          <div className="border border-indigo-200/80 rounded-2xl p-4 sm:p-5 bg-gradient-to-b from-indigo-50/40 via-white to-slate-50/50 shadow-xs space-y-4">
            {/* Header with Title and Verification Status */}
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-2xs">
                  <Eye className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-indigo-950 font-['Plus_Jakarta_Sans']">
                      Interactive Type Tester & Ligature / Kerning Verification
                    </h3>
                    {isCompilingFont ? (
                      <span className="flex items-center gap-1 text-[11px] text-amber-600 font-mono animate-pulse">
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        Compiling TTF...
                      </span>
                    ) : compileError ? (
                      <span className="flex items-center gap-1 text-[11px] text-rose-600 font-mono">
                        <AlertCircle className="w-3 h-3" />
                        Compilation Notice
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-[11px] text-emerald-700 font-mono font-medium">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        OpenType Engine Ready
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Type custom sentences below to test OpenType GSUB ligatures and GPOS kerning pairs before downloading.
                  </p>
                </div>
              </div>

              {/* Re-compile button */}
              <button
                onClick={compileLiveFont}
                disabled={isCompilingFont}
                className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-white hover:bg-indigo-50 border border-indigo-200 rounded-lg shadow-2xs transition-all active:scale-95 disabled:opacity-50"
                title="Re-compile font binary to refresh preview"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCompilingFont ? 'animate-spin' : ''}`} />
                <span>Refresh Font</span>
              </button>
            </div>

            {/* Quick Test Presets Row */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-mono text-slate-500 font-medium mr-1">
                Test Presets:
              </span>
              <button
                onClick={() => handleSelectPreset('ligatures')}
                className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border transition-all ${
                  activePreset === 'ligatures'
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                    : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
                }`}
                title="Load sample phrase designed to test ligature connections (th, fi, fl, st, etc.)"
              >
                <Split className="w-3 h-3" />
                <span>Ligatures Check ({activeLigaturesList.length})</span>
              </button>

              <button
                onClick={() => handleSelectPreset('kerning')}
                className={`flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border transition-all ${
                  activePreset === 'kerning'
                    ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                    : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50'
                }`}
                title="Load letter pairs designed to test kerning balance (AV, To, Ta, We, Yo, etc.)"
              >
                <MoveHorizontal className="w-3 h-3" />
                <span>Kerning Check ({activeKernPairs.length})</span>
              </button>

              <button
                onClick={() => handleSelectPreset('pangram')}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all ${
                  activePreset === 'pangram'
                    ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
                title="Classic Sphinx pangram with all 26 English letters"
              >
                Full Pangram
              </button>

              <button
                onClick={() => handleSelectPreset('alphabet')}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all ${
                  activePreset === 'alphabet'
                    ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
                title="All uppercase, lowercase, numbers, and punctuation"
              >
                Alphabet & Numbers
              </button>

              <button
                onClick={() => handleSelectPreset('sample')}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-all ${
                  activePreset === 'sample'
                    ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
                title="Default mixed sentence"
              >
                Default
              </button>
            </div>

            {/* Verification Controls Toolbar */}
            <div className="flex items-center justify-between gap-3 p-2.5 bg-slate-100/90 rounded-xl border border-slate-200 text-xs flex-wrap">
              {/* Left: Ligatures & Kerning Toggles for Before-and-After Comparison */}
              <div className="flex items-center gap-2">
                {/* Ligatures Toggle */}
                <button
                  onClick={() => setEnableLigatures((prev) => !prev)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-semibold border transition-all shadow-2xs ${
                    enableLigatures
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-slate-500 border-slate-300 hover:bg-slate-50'
                  }`}
                  title="Toggle OpenType GSUB Ligatures ('liga'). Turn OFF to inspect individual unjoined letterforms."
                >
                  <Split className="w-3.5 h-3.5" />
                  <span>Ligatures (liga): {enableLigatures ? 'ON' : 'OFF'}</span>
                </button>

                {/* Kerning Toggle */}
                <button
                  onClick={() => setEnableKerning((prev) => !prev)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-semibold border transition-all shadow-2xs ${
                    enableKerning
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-500 border-slate-300 hover:bg-slate-50'
                  }`}
                  title="Toggle OpenType GPOS Kerning ('kern'). Turn OFF to inspect unadjusted natural character widths."
                >
                  <MoveHorizontal className="w-3.5 h-3.5" />
                  <span>Kerning (kern): {enableKerning ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              {/* Right: Size Slider & Paper Backgrounds */}
              <div className="flex items-center gap-3 flex-wrap">
                {/* Size Slider */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono text-slate-600">Size: {fontSize}px</span>
                  <input
                    type="range"
                    min="18"
                    max="64"
                    step="2"
                    value={fontSize}
                    onChange={(e) => setFontSize(parseInt(e.target.value))}
                    className="w-18 accent-indigo-600 cursor-pointer"
                  />
                </div>

                {/* Tracking / Letter Spacing */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono text-slate-600">Tracking</span>
                  <input
                    type="range"
                    min="-4"
                    max="10"
                    step="1"
                    value={letterSpacing}
                    onChange={(e) => setLetterSpacing(parseInt(e.target.value))}
                    className="w-14 accent-indigo-600 cursor-pointer"
                    title="Letter Spacing Offset"
                  />
                  <span className="text-[10px] font-mono text-slate-500 w-5">
                    {letterSpacing > 0 ? `+${letterSpacing}` : letterSpacing}px
                  </span>
                </div>

                {/* Paper Theme Selector */}
                <div className="flex items-center gap-1 bg-white p-0.5 rounded-lg border border-slate-200">
                  {PAPER_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => setPaperTheme(p.id as 'ivory' | 'white' | 'lined' | 'dark')}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-all ${
                        paperTheme === p.id
                          ? 'bg-slate-900 text-white shadow-2xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                      title={p.name}
                    >
                      {p.name.split(' ')[0]}
                    </button>
                  ))}
                </div>

                {/* Ink Color Selector */}
                <div className="flex items-center gap-1">
                  {INK_PRESETS.map((ink) => (
                    <button
                      key={ink.color}
                      onClick={() => setInkColor(ink.color)}
                      style={{ backgroundColor: ink.color }}
                      className={`w-4 h-4 rounded-full border transition-all ${
                        inkColor === ink.color
                          ? 'ring-2 ring-indigo-500 ring-offset-1 scale-110 border-white'
                          : 'border-slate-300 opacity-80 hover:opacity-100'
                      }`}
                      title={ink.name}
                    />
                  ))}
                </div>
              </div>
            </div>

            {/* Quick-Insert Ligature & Kerning Buttons */}
            {(activeLigaturesList.length > 0 || activeKernPairs.length > 0) && (
              <div className="p-2.5 bg-indigo-50/50 rounded-xl border border-indigo-100 text-xs space-y-1.5">
                {activeLigaturesList.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] font-semibold text-indigo-900 uppercase font-mono tracking-wider">
                      Active Ligatures ({activeLigaturesList.length}):
                    </span>
                    {activeLigaturesList.map((lig) => {
                      const isPresent = sampleText.includes(lig.sequence);
                      return (
                        <button
                          key={lig.id}
                          onClick={() => handleInsertToken(lig.sequence)}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-mono transition-all border ${
                            isPresent
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300 font-bold shadow-2xs'
                              : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                          }`}
                          title={`Insert '${lig.sequence}' into sample text to verify ligature`}
                        >
                          {lig.sequence} {isPresent ? '✓' : '+'}
                        </button>
                      );
                    })}
                  </div>
                )}

                {activeKernPairs.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[10px] font-semibold text-blue-900 uppercase font-mono tracking-wider">
                      Active Kerning ({activeKernPairs.length}):
                    </span>
                    {activeKernPairs.slice(0, 8).map(([pair, val]) => {
                      const isPresent = sampleText.includes(pair);
                      return (
                        <button
                          key={pair}
                          onClick={() => handleInsertToken(pair)}
                          className={`px-2 py-0.5 rounded-md text-[11px] font-mono transition-all border ${
                            isPresent
                              ? 'bg-blue-100 text-blue-800 border-blue-300 font-bold shadow-2xs'
                              : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-100'
                          }`}
                          title={`Insert pair '${pair}' (kerning: ${val} units)`}
                        >
                          {pair} ({val > 0 ? `+${val}` : val}) {isPresent ? '✓' : '+'}
                        </button>
                      );
                    })}
                    {activeKernPairs.length > 8 && (
                      <span className="text-[10px] text-slate-500 font-mono">
                        +{activeKernPairs.length - 8} more
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Live Interactive Specimen Display Canvas / Textarea */}
            <div
              className={`relative rounded-xl border-2 ${activePaper.border} p-5 transition-all shadow-inner overflow-hidden min-h-[150px]`}
              style={{
                backgroundColor: activePaper.bg,
                ...activePaper.style,
              }}
            >
              {/* Status Header inside preview paper */}
              <div className="flex items-center justify-between text-[10px] font-mono pb-3 border-b border-slate-300/40 mb-3 select-none flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-800">
                    {metadata.familyName || 'MyHandwriting'}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500">{metadata.styleName || 'Regular'}</span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500 font-mono">{fontSize}px</span>
                </div>

                <div className="flex items-center gap-2">
                  {detectedLigatures.length > 0 && (
                    <span className="text-emerald-700 font-semibold">
                      {detectedLigatures.length} Ligatures Active
                    </span>
                  )}
                  {detectedLigatures.length > 0 && detectedKerningPairs.length > 0 && (
                    <span className="text-slate-300">·</span>
                  )}
                  {detectedKerningPairs.length > 0 && (
                    <span className="text-blue-700 font-semibold">
                      {detectedKerningPairs.length} Kerning Pairs Active
                    </span>
                  )}
                  {!enableLigatures && (
                    <span className="text-amber-700">
                      Ligatures Disabled (Comparison Mode)
                    </span>
                  )}
                  {!enableKerning && (
                    <span className="text-amber-700">
                      Kerning Disabled (Natural Spacing)
                    </span>
                  )}
                </div>
              </div>

              {/* Editable Sample Text Block */}
              <textarea
                value={sampleText}
                onChange={(e) => {
                  setSampleText(e.target.value);
                  setActivePreset('sample');
                }}
                rows={3}
                placeholder="Type anything to test ligatures, kerning, and letterforms..."
                style={{
                  fontFamily: previewFontFamily
                    ? `"${previewFontFamily}", cursive, sans-serif`
                    : 'cursive, sans-serif',
                  fontSize: `${fontSize}px`,
                  color: effectiveInkColor,
                  fontFeatureSettings: `${enableLigatures ? '"liga" 1, "calt" 1' : '"liga" 0, "calt" 0'}, ${
                    enableKerning ? '"kern" 1' : '"kern" 0'
                  }`,
                  fontKerning: enableKerning ? 'normal' : 'none',
                  letterSpacing: `${letterSpacing}px`,
                  lineHeight: 1.45,
                }}
                className="w-full bg-transparent resize-y outline-none border-none p-0 focus:ring-0 leading-relaxed transition-all placeholder:text-slate-400/60"
              />

              {/* Informative bottom footer inside paper */}
              <div className="mt-3 pt-2 border-t border-slate-300/30 flex items-center justify-between text-[10px] text-slate-500 font-mono select-none">
                <span className="flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-amber-500" />
                  Direct browser OpenType engine rendering
                </span>
                <span>Click text to edit or type custom words</span>
              </div>
            </div>
          </div>

          {/* Primary Action Buttons */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <button
                onClick={handleDownloadTTF}
                disabled={isExporting}
                className="flex-1 flex items-center justify-center gap-2 py-3 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-sm font-semibold transition-all shadow-md active:scale-[0.99] disabled:opacity-50"
              >
                <Download className="w-4 h-4 text-emerald-400" />
                <span>Download TrueType Font (.TTF)</span>
              </button>

              <button
                onClick={handleDownloadCharacterSheetPng}
                disabled={isExportingSheetPng}
                className="flex items-center justify-center gap-2 py-3 px-4 bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-lg text-sm font-semibold transition-all shadow-2xs active:scale-[0.99] disabled:opacity-50"
              >
                <ImageIcon className="w-4 h-4 text-indigo-600" />
                <span>Download Character Sheet (.PNG)</span>
              </button>

              <button
                onClick={handleDownloadExtractedTemplateSheet}
                className="flex items-center justify-center gap-2 py-3 px-4 bg-white hover:bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-lg text-sm font-semibold transition-all shadow-2xs active:scale-[0.99]"
                title="Extract active characters and place them onto a printable/scannable 8×8 template sheet"
              >
                <Grid className="w-4 h-4 text-indigo-600" />
                <span>Extract Chars to Template (.PNG)</span>
              </button>
            </div>
            <p className="text-[11px] text-center text-slate-500">
              Compatible with Microsoft Word, Apple Pages, Adobe Creative Cloud, Canva, Figma, and all standard typography applications.
            </p>
          </div>

          {/* Export WebApp Offline Option */}
          {onOpenOfflineExport && (
            <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-700 flex items-center justify-center shrink-0">
                  <Laptop className="w-4 h-4 text-emerald-700" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-slate-900">Want to run ScriptCraft completely offline?</h4>
                  <p className="text-[11px] text-slate-600">Export standalone single-file HTML or portable offline ZIP package.</p>
                </div>
              </div>
              <button
                onClick={() => {
                  onClose();
                  onOpenOfflineExport();
                }}
                className="shrink-0 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg shadow-2xs transition-all active:scale-[0.98]"
              >
                Export WebApp Offline
              </button>
            </div>
          )}

          {/* Step-by-Step Installation Guides */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900 uppercase font-mono tracking-wider">
                How to Install & Use
              </h3>

              {/* Platform Selector Tabs */}
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                {(
                  [
                    { id: 'mac', label: 'macOS' },
                    { id: 'win', label: 'Windows' },
                    { id: 'ios', label: 'iPad / iOS' },
                    { id: 'web', label: 'Web CSS' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                      activeTab === tab.id
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Instruction content */}
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-600 leading-relaxed space-y-2">
              {activeTab === 'mac' && (
                <ol className="list-decimal pl-4 space-y-1.5">
                  <li>Download the <strong>.ttf</strong> file to your Mac Downloads folder.</li>
                  <li>Double-click the downloaded file. macOS will open <strong>Font Book</strong>.</li>
                  <li>Click the blue <strong>"Install"</strong> button in Font Book.</li>
                  <li>Restart or open any app (Pages, Word, Figma, Photoshop, Illustrator) — your custom font will appear in the font picker under <em>"{metadata.familyName || 'MyHandwriting'}"</em>!</li>
                </ol>
              )}

              {activeTab === 'win' && (
                <ol className="list-decimal pl-4 space-y-1.5">
                  <li>Download the <strong>.ttf</strong> file to your computer.</li>
                  <li>Right-click the file in Windows File Explorer and select <strong>"Install"</strong> (or <em>"Install for all users"</em>).</li>
                  <li>Alternatively, drag and drop the file into <code>Settings &gt; Personalization &gt; Fonts</code>.</li>
                  <li>Open Microsoft Word, Excel, PowerPoint, or Canva desktop — select your handwriting font from the typography list!</li>
                </ol>
              )}

              {activeTab === 'ios' && (
                <ol className="list-decimal pl-4 space-y-1.5">
                  <li>Download the <strong>.ttf</strong> file in Safari on your iPad or iPhone.</li>
                  <li>Open the free <strong>iFont</strong> or <strong>AnyFont</strong> app from the App Store.</li>
                  <li>Import the font file and tap <strong>Install Configuration Profile</strong>.</li>
                  <li>Use your handwriting directly in GoodNotes, Procreate, Apple Pages, and Keynote!</li>
                </ol>
              )}

              {activeTab === 'web' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono text-slate-500">CSS @font-face</span>
                    <button
                      onClick={handleCopyCss}
                      className="flex items-center gap-1 text-[11px] text-slate-700 hover:text-slate-900"
                    >
                      {copiedCss ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy CSS</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="p-3 bg-slate-900 text-slate-200 rounded-lg text-[11px] font-mono overflow-x-auto">
                    {cssSnippet}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
