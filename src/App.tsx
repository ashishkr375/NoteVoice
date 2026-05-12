import { marked } from 'marked';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { 
  BookOpen, 
  FileText, 
  Pause, 
  Play, 
  Square, 
  Upload, 
  Volume2, 
  Settings, 
  Plus, 
  Trash2, 
  ChevronRight, 
  ChevronDown,
  Highlighter,
  StickyNote,
  X
} from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import CryptoJS from 'crypto-js';

// Helper for Tailwind classes
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Ensure marked uses breaks for newlines in markdown
marked.setOptions({
  breaks: true,
  gfm: true,
});

const DEFAULT_MARKDOWN = `# Welcome to Read Aloud Markdown!

This is a **proper preview** where you can paste any text you want and listen to it being read aloud. 

## Features
* Upload a \`.md\` file or paste directly.
* Real-time Markdown rendering.
* Uses native browser Text-to-Speech (no AI used).
* Highlights the *exact word* being spoken.

Go ahead, press the **Play** button below to try it out!
`;

type Status = 'idle' | 'playing' | 'paused';

interface CharMapEntry {
  index: number;
  len: number;
  el: HTMLElement;
}

interface StickyNoteItem {
  id: string;
  content: string;
  createdAt: number;
}

export default function App() {
  const [markdown, setMarkdown] = useState(() => {
    return localStorage.getItem('notevoice_markdown') || DEFAULT_MARKDOWN;
  });
  const [htmlContent, setHtmlContent] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [activeWord, setActiveWord] = useState('');
  
  // TTS Settings
  const [speed, setSpeed] = useState(() => Number(localStorage.getItem('notevoice_speed')) || 1);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceName, setSelectedVoiceName] = useState(() => localStorage.getItem('notevoice_voice') || '');
  
  // Sticky Notes
  const [stickyNotes, setStickyNotes] = useState<StickyNoteItem[]>(() => {
    const saved = localStorage.getItem('notevoice_stickies');
    return saved ? JSON.parse(saved) : [];
  });
  const [newSticky, setNewSticky] = useState('');
  const [isNotesExpanded, setIsNotesExpanded] = useState(false);

  // Highlighting
  const [isHighlighterMode, setIsHighlighterMode] = useState(false);
  const [highlights, setHighlights] = useState<Record<string, number[]>>(() => {
    const saved = localStorage.getItem('notevoice_highlights');
    return saved ? JSON.parse(saved) : {};
  });

  const previewContainerRef = useRef<HTMLDivElement>(null);
  const fullTextRef = useRef<string>('');
  const charMapRef = useRef<CharMapEntry[]>([]);
  const currentHighlightRef = useRef<HTMLElement | null>(null);

  // Generate a hash for the current markdown to store highlights
  const markdownHash = useRef(CryptoJS.MD5(markdown).toString());

  // Update HTML when markdown changes
  useEffect(() => {
    const html = marked.parse(markdown);
    if (typeof html === 'string') {
      setHtmlContent(html);
    } else {
      html.then(setHtmlContent);
    }
    
    // Update hash for persistent highlights
    markdownHash.current = CryptoJS.MD5(markdown).toString();
    
    // Save to local storage
    localStorage.setItem('notevoice_markdown', markdown);
    
    // Automatically stop playback if text changes
    stopReading();
  }, [markdown]);

  // Load voices
  useEffect(() => {
    const updateVoices = () => {
      const availableVoices = window.speechSynthesis.getVoices();
      setVoices(availableVoices);
      
      // Select default if none chosen
      if (!selectedVoiceName && availableVoices.length > 0) {
        const preferred = availableVoices.find(v => v.default) || availableVoices[0];
        setSelectedVoiceName(preferred.name);
      }
    };

    updateVoices();
    window.speechSynthesis.onvoiceschanged = updateVoices;
    return () => { window.speechSynthesis.onvoiceschanged = null; };
  }, [selectedVoiceName]);

  // Persistence effects
  useEffect(() => {
    localStorage.setItem('notevoice_speed', speed.toString());
  }, [speed]);

  useEffect(() => {
    localStorage.setItem('notevoice_voice', selectedVoiceName);
  }, [selectedVoiceName]);

  useEffect(() => {
    localStorage.setItem('notevoice_stickies', JSON.stringify(stickyNotes));
  }, [stickyNotes]);

  useEffect(() => {
    localStorage.setItem('notevoice_highlights', JSON.stringify(highlights));
  }, [highlights]);

  // Toggle Highlight for a word
  const toggleHighlight = useCallback((wordIndex: number) => {
    setHighlights(prev => {
      const current = prev[markdownHash.current] || [];
      const isHighlighted = current.includes(wordIndex);
      const next = isHighlighted 
        ? current.filter(i => i !== wordIndex)
        : [...current, wordIndex];
      
      return {
        ...prev,
        [markdownHash.current]: next
      };
    });
  }, []);

  // Process DOM for TTS once HTML is rendered
  const processDOM = useCallback(() => {
    if (!previewContainerRef.current) return;

    let currentText = "";
    const map: CharMapEntry[] = [];
    const currentHighlights = highlights[markdownHash.current] || [];

    function traverse(node: Node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.nodeValue || "";
        const parts = text.split(/(\s+)/);
        const fragment = document.createDocumentFragment();

        parts.forEach((part) => {
          if (part.length === 0) return;
          if (/^\s+$/.test(part)) {
            currentText += part;
            fragment.appendChild(document.createTextNode(part));
          } else {
            const wordIdx = map.length;
            const span = document.createElement('span');
            span.textContent = part;
            
            // Add persistent highlight if stored
            const isManualHighlight = currentHighlights.includes(wordIdx);
            
            span.className = cn(
              'tts-word transition-all duration-150 rounded-[2px] cursor-default',
              isManualHighlight ? 'bg-orange-200 ring-1 ring-orange-300' : ''
            );
            
            // Interaction logic
            span.onclick = (e) => {
              if (isHighlighterMode) {
                e.stopPropagation();
                toggleHighlight(wordIdx);
              }
            };
            
            map.push({ index: currentText.length, len: part.length, el: span });
            currentText += part;
            fragment.appendChild(span);
          }
        });
        node.parentNode?.replaceChild(fragment, node);
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const element = node as Element;
        const children = Array.from(node.childNodes);
        children.forEach(traverse);

        const blockTags = ['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'DIV', 'TR', 'TABLE', 'BR'];
        if (blockTags.includes(element.tagName.toUpperCase())) {
          currentText += " \n\n "; 
        }
      }
    }

    // Traverse the content container
    Array.from(previewContainerRef.current.childNodes).forEach(traverse);
    
    fullTextRef.current = currentText;
    charMapRef.current = map;
  }, [highlights, isHighlighterMode, toggleHighlight]);

  // Trigger processing when html content is applied
  useEffect(() => {
    processDOM();
  }, [htmlContent, processDOM]);

  const clearHighlight = useCallback(() => {
    if (currentHighlightRef.current) {
      currentHighlightRef.current.classList.remove('tts-highlight');
      currentHighlightRef.current = null;
    }
  }, []);

  const highlightWord = useCallback((charIndex: number) => {
    clearHighlight();
    const map = charMapRef.current;
    
    // Find the closest word span corresponding to the charIndex from the speech synthesis utterance
    let hit: CharMapEntry | null = null;
    for (let i = map.length - 1; i >= 0; i--) {
      if (map[i].index <= charIndex) {
        hit = map[i];
        break;
      }
    }

    if (hit) {
      hit.el.classList.add('tts-highlight');
      currentHighlightRef.current = hit.el;
      setActiveWord(hit.el.textContent || '');
      
      // Auto-scroll the container so text is visible
      hit.el.scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      });
    }
  }, [clearHighlight]);

  const stopReading = useCallback(() => {
    window.speechSynthesis.cancel();
    setStatus('idle');
    setActiveWord('');
    clearHighlight();
  }, [clearHighlight]);

  const startReading = useCallback(() => {
    if (status === 'paused') {
      window.speechSynthesis.resume();
      setStatus('playing');
      return;
    }

    if (!fullTextRef.current) return;
    
    window.speechSynthesis.cancel();
    
    const utterance = new SpeechSynthesisUtterance(fullTextRef.current);
    
    // Apply speed and voice
    utterance.rate = speed;
    const voice = voices.find(v => v.name === selectedVoiceName);
    if (voice) utterance.voice = voice;
    
    utterance.onstart = () => setStatus('playing');
    utterance.onend = () => {
      setStatus('idle');
      clearHighlight();
    };
    utterance.onpause = () => setStatus('paused');
    utterance.onresume = () => setStatus('playing');
    utterance.onerror = (e) => {
      console.error('Speech error', e);
      setStatus('idle');
      clearHighlight();
    };
    
    utterance.onboundary = (e) => {
      if (e.name === 'word') {
        highlightWord(e.charIndex);
      }
    };

    window.speechSynthesis.speak(utterance);
  }, [status, clearHighlight, highlightWord, speed, voices, selectedVoiceName]);

  const addStickyNote = () => {
    if (!newSticky.trim()) return;
    const note: StickyNoteItem = {
      id: Math.random().toString(36).substr(2, 9),
      content: newSticky,
      createdAt: Date.now()
    };
    setStickyNotes([note, ...stickyNotes]);
    setNewSticky('');
  };

  const deleteStickyNote = (id: string) => {
    setStickyNotes(stickyNotes.filter(n => n.id !== id));
  };

  // Clean-up on unmount
  useEffect(() => {
    return () => {
      window.speechSynthesis.cancel();
    };
  }, []);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    const reader = new FileReader();
    reader.onload = (event) => {
      if (event.target?.result) {
        setMarkdown(event.target.result as string);
      }
    };
    reader.readAsText(file);
    // Reset file input
    e.target.value = '';
  };

  return (
    <div className="h-full w-full bg-[#FAF9F6] flex flex-col font-sans text-[#43423E]">
      {/* Header */}
      <nav className="h-16 border-b border-[#E5E2D9] px-8 flex items-center justify-between bg-white shrink-0 shadow-sm sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-[#8FA38B] rounded-lg flex items-center justify-center">
            <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.246 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"></path>
            </svg>
          </div>
          <span className="text-xl font-semibold tracking-tight text-[#43423E]">NoteVoice</span>
        </div>

        <div className="flex items-center gap-6">
          <label className="cursor-pointer group flex items-center justify-center gap-2 bg-[#8FA38B] text-white hover:bg-[#7D8F79] px-5 py-2 rounded-full text-sm font-medium transition-colors shadow-sm">
            <Upload size={16} className="text-white" />
            <span>Upload Markdown</span>
            <input 
              type="file" 
              accept=".md,.txt" 
              className="hidden" 
              onChange={handleFileUpload} 
            />
          </label>
        </div>
      </nav>

      {/* Main Content Area */}
      <main className="flex-1 flex overflow-hidden relative">
        {/* Left Side: Markdown Editor */}
        <aside className="w-[300px] md:w-1/4 lg:w-1/5 flex flex-col border-r border-[#E5E2D9] bg-[#F4F2EB] p-6 shrink-0 overflow-y-auto">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-xs uppercase tracking-widest font-bold text-[#A6A296]">
              Editor
            </h3>
            <button 
              onClick={() => setMarkdown('')}
              className="text-[#A6A296] hover:text-[#43423E] transition-colors"
              title="Clear Editor"
            >
              <Trash2 size={14} />
            </button>
          </div>
          
          <div className="flex-1 min-h-[300px] flex flex-col bg-white rounded-xl border border-[#E5E2D9] shadow-sm overflow-hidden mb-6">
            <textarea
              value={markdown}
              onChange={(e) => setMarkdown(e.target.value)}
              className="flex-1 w-full p-4 resize-none outline-none text-[#7A7870] font-mono text-sm leading-relaxed bg-transparent"
              placeholder="Paste Markdown here..."
            />
          </div>

          {/* Sticky Notes Section */}
          <div className="mt-auto">
            <button 
              onClick={() => setIsNotesExpanded(!isNotesExpanded)}
              className="w-full flex items-center justify-between p-3 bg-[#E5E2D9]/40 rounded-xl hover:bg-[#E5E2D9]/60 transition-colors mb-2"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-[#7A7870]">
                <StickyNote size={14} />
                <span>Sticky Notes</span>
              </div>
              {isNotesExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>

            {isNotesExpanded && (
              <div className="space-y-3 mt-2 animate-in fade-in slide-in-from-top-2 duration-200">
                <div className="flex gap-2">
                  <input 
                    value={newSticky}
                    onChange={(e) => setNewSticky(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && addStickyNote()}
                    placeholder="New note..."
                    className="flex-1 bg-white border border-[#E5E2D9] rounded-lg px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-[#8FA38B]"
                  />
                  <button 
                    onClick={addStickyNote}
                    className="p-1.5 bg-[#8FA38B] text-white rounded-lg hover:bg-[#7D8F79]"
                  >
                    <Plus size={16} />
                  </button>
                </div>

                <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                  {stickyNotes.map(note => (
                    <div key={note.id} className="p-3 bg-white border border-[#E5E2D9] rounded-xl shadow-sm group relative">
                      <p className="text-xs text-[#43423E] leading-relaxed pr-6">{note.content}</p>
                      <button 
                        onClick={() => deleteStickyNote(note.id)}
                        className="absolute top-2 right-2 text-[#A6A296] hover:text-red-500 opacity-0 group-hover:opacity-100 transition-all"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                  {stickyNotes.length === 0 && (
                    <div className="text-center py-4 text-[10px] text-[#A6A296] italic">
                      No sticky notes yet
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Right Side: Preview & Reading Reader */}
        <section className="flex-1 flex flex-col relative bg-[#FAF9F6] overflow-hidden">
          {/* Top Bar for Tooling */}
          <div className="h-12 border-b border-[#E5E2D9] bg-white/50 backdrop-blur-sm flex items-center justify-between px-8 shrink-0">
            <div className="flex items-center gap-4">
              <button 
                onClick={() => setIsHighlighterMode(!isHighlighterMode)}
                className={cn(
                  "flex items-center gap-2 px-3 py-1 rounded-md text-xs font-medium transition-all border",
                  isHighlighterMode 
                    ? "bg-orange-100 border-orange-200 text-orange-700 shadow-inner" 
                    : "bg-white border-[#E5E2D9] text-[#7A7870] hover:bg-slate-50"
                )}
              >
                <Highlighter size={14} className={isHighlighterMode ? "fill-orange-400" : ""} />
                <span>{isHighlighterMode ? "Highlighter Mode ON" : "Highlighter Mode"}</span>
              </button>
              {isHighlighterMode && (
                <span className="text-[10px] text-orange-500 font-medium italic animate-pulse">
                  Click words in preview to highlight
                </span>
              )}
            </div>
            <div className="text-[10px] font-bold text-[#A6A296] uppercase tracking-widest">
              Live Preview
            </div>
          </div>

          <div className="flex-1 overflow-y-auto w-full flex flex-col p-4 lg:p-8 scrollbar-thin scrollbar-thumb-slate-200">
            <div className="flex-1 bg-white rounded-[2.5rem] shadow-[0_10px_40px_rgba(0,0,0,0.02)] border border-[#E5E2D9] flex flex-col relative max-w-4xl mx-auto w-full">
              <div 
                ref={previewContainerRef}
                className="markdown-preview p-10 lg:p-16 w-full pb-64"
                dangerouslySetInnerHTML={{ __html: htmlContent }}
              />
            </div>
          </div>

          <div className="h-28 bg-[#FAF9F6] border-t border-[#E5E2D9] px-6 lg:px-10 flex items-center justify-between shadow-2xl shrink-0 z-20 w-full relative">
            <div className="flex items-center gap-4">
              <div className="flex gap-3">
                <button 
                  onClick={stopReading}
                  disabled={status === 'idle'}
                  className={cn(
                    "w-10 h-10 flex items-center justify-center rounded-full border transition-all",
                    status === 'idle' 
                      ? "border-[#E5E2D9] text-[#A6A296] bg-transparent opacity-50 cursor-not-allowed" 
                      : "border-[#E5E2D9] text-[#43423E] hover:bg-white bg-[#F4F2EB]"
                  )}
                  title="Stop"
                >
                  <Square size={14} fill="currentColor" />
                </button>
                <button 
                  onClick={startReading}
                  className="w-14 h-14 bg-[#43423E] text-white flex items-center justify-center rounded-full shadow-lg hover:scale-105 active:scale-95 transition-all"
                  title={status === 'playing' ? 'Pause' : 'Start Reading'}
                >
                  {status === 'playing' ? (
                    <Pause size={24} fill="currentColor" />
                  ) : (
                    <Play size={24} fill="currentColor" className="ml-1" />
                  )}
                </button>
              </div>
              
              <div className="ml-4 hidden sm:block">
                <div className="text-[10px] font-bold text-[#A6A296] uppercase tracking-tighter">Speaking Word</div>
                <div className="text-sm font-medium text-[#43423E] truncate max-w-[120px] transition-all duration-300">
                  {activeWord || (status === 'playing' ? '...' : 'None')}
                </div>
              </div>
            </div>

            {/* Reading Settings */}
            <div className="flex items-center gap-4 lg:gap-8 bg-white/50 px-6 py-2 rounded-2xl border border-[#E5E2D9]">
              {/* Voice Selection */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-1.5 text-[10px] font-bold text-[#A6A296] uppercase">
                  <Volume2 size={10} />
                  <span>Voice</span>
                </div>
                <select 
                  value={selectedVoiceName}
                  onChange={(e) => setSelectedVoiceName(e.target.value)}
                  className="bg-transparent text-xs font-semibold text-[#43423E] border-none p-0 focus:ring-0 cursor-pointer max-w-[140px] truncate"
                >
                  {voices.map(voice => (
                    <option key={voice.name} value={voice.name}>
                      {voice.name}
                    </option>
                  ))}
                  {voices.length === 0 && <option>Default Voice</option>}
                </select>
              </div>

              {/* Speed Control */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-1.5 text-[10px] font-bold text-[#A6A296] uppercase">
                  <Settings size={10} />
                  <span>Speed</span>
                </div>
                <div className="flex items-center gap-2">
                  <select 
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    className="bg-transparent text-xs font-semibold text-[#43423E] border-none p-0 focus:ring-0 cursor-pointer"
                  >
                    {[0.5, 0.75, 1, 1.25, 1.5, 2].map(s => (
                      <option key={s} value={s}>{s}x</option>
                    ))}
                    {!([0.5, 0.75, 1, 1.25, 1.5, 2].includes(speed)) && <option value={speed}>{speed}x</option>}
                  </select>
                  <input 
                    type="range" 
                    min="0.5" 
                    max="2" 
                    step="0.1" 
                    value={speed} 
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    className="w-20 h-1 bg-[#E5E2D9] rounded-lg appearance-none cursor-pointer accent-[#8FA38B]"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

