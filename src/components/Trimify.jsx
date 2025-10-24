import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
// Lightweight local UI wrappers (project did not include a UI library)
const Button = ({ children, className = '', variant, ...props }) => (
  <button className={className} {...props}>{children}</button>
);
const Card = ({ children, className = '', ...props }) => (
  <div className={className} {...props}>{children}</div>
);
const CardContent = ({ children, className = '', ...props }) => (
  <div className={className} {...props}>{children}</div>
);
import { Sun, Moon, ClipboardCopy, Trash2, Sparkles } from 'lucide-react';

// Trimify React component — single-file implementation with optional Web Worker and internal test harness.
export default function Trimify() {
  // Persistent UI states (from localStorage)
  const [darkMode, setDarkMode] = useState(() => {
    try { return localStorage.getItem('trimify:darkMode') === '1'; } catch { return false; }
  });
  const [preserveParagraphs, setPreserveParagraphs] = useState(() => {
    try { const v = localStorage.getItem('trimify:preserveParagraphs'); return v === null ? true : v === '1'; } catch { return true; }
  });
  const [livePreview, setLivePreview] = useState(() => {
    try { return localStorage.getItem('trimify:livePreview') === '1'; } catch { return true; }
  });
  const [useWorker, setUseWorker] = useState(() => {
    try { return localStorage.getItem('trimify:useWorker') === '1'; } catch { return true; }
  });

  const [inputText, setInputText] = useState('');
  const [outputText, setOutputText] = useState('');
  const [toast, setToast] = useState('');
  const debounceRef = useRef(null);
  const workerRef = useRef(null);
  const requestIdRef = useRef(0);

  // Synchronous cleaning algorithm
  const cleanTextSync = (text, preserve) => {
    if (typeof text !== 'string') return '';

    // Normalize newlines
    let t = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    // Trim each line (remove leading/trailing spaces per line)
    t = t.split('\n').map((ln) => ln.trim()).join('\n');

    // Replace tabs with single space
    t = t.replace(/\t+/g, ' ');

    // Remove space before punctuation
    t = t.replace(/\s+([,.!?;:])/g, '$1');

    // Ensure a single space after punctuation when needed
    t = t.replace(/([,.!?;:])([^\s\n])/g, '$1 $2');

    // Collapse multiple spaces within a line
    t = t.replace(/ {2,}/g, ' ');

    // Handle paragraph preservation
    if (preserve) {
      // Collapse 3+ newlines into exactly 2 (one blank line)
      t = t.replace(/\n{3,}/g, '\n\n');
    } else {
      // Collapse 2+ newlines into 1
      t = t.replace(/\n{2,}/g, '\n');
    }

    return t.trim();
  };

  // Create a Web Worker from inline code (Blob)
  const createWorker = () => {
    const workerCode = `self.onmessage = function(e){
      var id = e.data && e.data.id; var text = e.data && e.data.text; var preserve = e.data && e.data.preserve;
      try{
        if(typeof text !== 'string'){ self.postMessage({id:id,error:'invalid_input'}); return; }
        var t = text.replace(/\r\n/g,'\\n').replace(/\r/g,'\\n');
        t = t.split('\\n').map(function(ln){ return ln.trim(); }).join('\\n');
        t = t.replace(/\\t+/g,' ');
        t = t.replace(/\\s+([,.!?;:])/g,'$1');
        t = t.replace(/([,.!?;:])([^\\s\\n])/g,'$1 $2');
        t = t.replace(/ {2,}/g,' ');
        if(preserve) t = t.replace(/\\n{3,}/g,'\\n\\n'); else t = t.replace(/\\n{2,}/g,'\\n');
        t = t.trim();
        self.postMessage({id:id,result:t});
      }catch(err){ self.postMessage({id:id,error:err && err.message ? err.message : String(err)}); }
    };`;

    try {
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const w = new Worker(url);
      URL.revokeObjectURL(url);
      return w;
    } catch (err) {
      console.warn('Worker creation failed', err);
      return null;
    }
  };

  // Initialize/teardown worker based on useWorker flag
  useEffect(() => {
    if (workerRef.current && !useWorker) {
      workerRef.current.terminate();
      workerRef.current = null;
    }

    if (!useWorker) return;

    try {
      const w = createWorker();
      if (!w) { showToast('Web Worker not available in this environment'); return; }
      workerRef.current = w;

      w.onmessage = (e) => {
        const { id, result, error } = e.data || {};
        if (id !== requestIdRef.current) return; // ignore stale
        if (error) {
          showToast('Worker error: ' + error);
          setOutputText(cleanTextSync(inputText, preserveParagraphs));
        } else {
          setOutputText(result);
        }
      };

      w.onerror = (ev) => {
        console.error('Worker error', ev);
        showToast('Worker encountered an error — falling back to main thread');
        w.terminate();
        workerRef.current = null;
      };

      return () => {
        if (workerRef.current) { workerRef.current.terminate(); workerRef.current = null; }
      };
    } catch (err) {
      console.error('Failed to create worker', err);
      showToast('Unable to create worker — using main thread');
      workerRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useWorker]);

  // Manual clean (button) — uses worker if available
  const handleClean = () => {
    if (useWorker && workerRef.current) {
      const id = ++requestIdRef.current;
      workerRef.current.postMessage({ id, text: inputText, preserve: preserveParagraphs });
    } else {
      setOutputText(cleanTextSync(inputText, preserveParagraphs));
    }
  };

  // Auto-clean with debounce when livePreview enabled
  useEffect(() => {
    if (!livePreview) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (useWorker && workerRef.current) {
        const id = ++requestIdRef.current;
        workerRef.current.postMessage({ id, text: inputText, preserve: preserveParagraphs });
      } else {
        setOutputText(cleanTextSync(inputText, preserveParagraphs));
      }
    }, 400);
    return () => clearTimeout(debounceRef.current);
  }, [inputText, livePreview, preserveParagraphs, useWorker]);

  // Copy with Clipboard API and fallback
  const handleCopy = async () => {
    if (!outputText) { showToast('Nothing to copy'); return; }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(outputText);
        showToast('✅ Cleaned text copied to clipboard!');
        return;
      }
    } catch (err) {
      // ignore and fallback
    }

    try {
      const ta = document.createElement('textarea');
      ta.value = outputText;
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) showToast('✅ Text copied (fallback)!'); else showToast('❌ Copy failed.');
    } catch (e) { showToast('❌ Copy failed.'); }
  };

  const handleClear = () => { setInputText(''); setOutputText(''); };
  const showToast = (msg) => { setToast(msg); setTimeout(() => setToast(''), 3000); };
  const wordsCount = (s) => (typeof s === 'string' ? s.split(/\s+/).filter(Boolean).length : 0);

  // Persist settings
  useEffect(() => { try { localStorage.setItem('trimify:darkMode', darkMode ? '1' : '0'); } catch {} }, [darkMode]);
  useEffect(() => { try { localStorage.setItem('trimify:preserveParagraphs', preserveParagraphs ? '1' : '0'); } catch {} }, [preserveParagraphs]);
  useEffect(() => { try { localStorage.setItem('trimify:livePreview', livePreview ? '1' : '0'); } catch {} }, [livePreview]);
  useEffect(() => { try { localStorage.setItem('trimify:useWorker', useWorker ? '1' : '0'); } catch {} }, [useWorker]);

  // Internal test harness — not run by default. To run tests, open console and set window._TRIMIFY_RUN_TESTS_ = true then reload.
  useEffect(() => {
    if (typeof window !== 'undefined' && window._TRIMIFY_RUN_TESTS_) {
      const cases = [
        { name: 'basic', in: 'Hello , this  is  a test .', out: 'Hello, this is a test.' },
        { name: 'punctuation', in: 'Wait...what ?No way !', out: 'Wait... what? No way!' },
        { name: 'multiline preserve', in: 'Line1 .\n\n\nLine2  here .', out: 'Line1.\n\nLine2 here.' },
        { name: 'tabs and spaces', in: '\tTabbed\t text  .', out: 'Tabbed text.' }
      ];
      console.group('Trimify internal tests');
      cases.forEach((c) => {
        const res = cleanTextSync(c.in, true);
        const pass = res === c.out;
        console.log(c.name, pass ? 'PASS' : 'FAIL', '\nIN:', c.in, '\nEXPECTED:', c.out, '\nOUT:', res);
      });
      console.groupEnd();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openLiveDemo = () => {
    const demoHtml = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Trimify — Live Demo</title><style>body{font-family:Inter,Arial,Helvetica,sans-serif;background:#f7f8fc;padding:24px}textarea{width:100%;height:40vh;padding:12px;font-size:16px;border-radius:8px;border:1px solid #ddd;box-sizing:border-box}button{padding:10px 14px;margin:6px;border-radius:8px;border:none;background:#6b46c1;color:#fff}</style></head><body><h2>Trimify — Live Demo</h2><textarea id="src" placeholder="Paste messy text"></textarea><div><button id="clean">Clean</button><button id="copy">Copy</button><button id="clear">Clear</button></div><pre id="out" style="white-space:pre-wrap;background:#fff;padding:12px;border-radius:8px;border:1px solid #ddd;margin-top:12px;min-height:120px"></pre><script>function clean(t){t=t.replace(/\r\n/g,'\n').replace(/\r/g,'\n');t=t.split('\n').map(l=>l.trim()).join('\n');t=t.replace(/\t+/g,' ');t=t.replace(/\s+([,.!?;:])/g,'$1');t=t.replace(/([,.!?;:])([^\s\n])/g,'$1 $2');t=t.replace(/ {2,}/g,' ');t=t.replace(/\n{3,}/g,'\n\n');return t.trim();}document.getElementById('clean').addEventListener('click',()=>{const t=document.getElementById('src').value;document.getElementById('out').textContent=clean(t)});document.getElementById('copy').addEventListener('click',()=>{const t=document.getElementById('out').textContent;navigator.clipboard?.writeText(t).then(()=>alert('Copied')).catch(()=>{const ta=document.createElement('textarea');ta.value=t;document.body.appendChild(ta);ta.select();document.execCommand('copy');document.body.removeChild(ta);alert('Copied (fallback)')})});document.getElementById('clear').addEventListener('click',()=>{document.getElementById('src').value='';document.getElementById('out').textContent='';});</script></body></html>`;
    const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(demoHtml);
    window.open(dataUrl, '_blank');
  };

  return (
    <div className={`min-h-screen flex flex-col items-center justify-center p-6 transition-all duration-700 ${darkMode ? 'bg-gradient-to-br from-indigo-950 via-purple-900 to-gray-900 text-white' : 'bg-gradient-to-br from-indigo-100 via-purple-50 to-white text-gray-900'}`}>
      <motion.h1 initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }} className="text-5xl font-extrabold mb-10 text-center bg-gradient-to-r from-indigo-400 via-purple-500 to-pink-500 text-transparent bg-clip-text drop-shadow-lg">✨ Trimify — Smart Space Cleaner</motion.h1>

      <Card className={`w-full max-w-7xl p-6 shadow-2xl rounded-3xl border-none transform transition-transform hover:scale-[1.02] duration-300 ${darkMode ? 'bg-gradient-to-br from-gray-800 via-gray-900 to-gray-800 backdrop-blur-md' : 'bg-gradient-to-br from-white via-indigo-50 to-purple-50 backdrop-blur-sm'}`}>
        <CardContent className="space-y-6">
          <motion.textarea initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }} value={inputText} onChange={(e) => setInputText(e.target.value)} placeholder="Paste or type your messy text here..." className={`w-full h-48 p-4 text-base rounded-xl border focus:ring-4 transition-all duration-300 resize-y shadow-inner ${darkMode ? 'bg-gray-800 text-white border-gray-700 placeholder-gray-400 focus:ring-purple-500' : 'bg-gray-50 border-gray-300 placeholder-gray-600 focus:ring-indigo-400'}`} />

          <div className="flex flex-wrap gap-4 justify-center mt-4">
            <Button onClick={handleClean} className="flex items-center gap-2 px-6 py-2 rounded-full text-base shadow-lg bg-gradient-to-r from-indigo-500 via-purple-500 to-pink-500 text-white hover:shadow-pink-400/40 hover:scale-105 transition-transform duration-200"><Sparkles size={18} /> Clean Text</Button>

            <Button onClick={handleCopy} variant="outline" className="flex items-center gap-2 px-6 py-2 rounded-full text-base border-2 border-indigo-400 text-indigo-600 bg-white hover:bg-indigo-50 hover:scale-105 transition-transform duration-200 dark:bg-gray-900 dark:text-indigo-300 dark:border-indigo-700"><ClipboardCopy size={18} /> Copy Result</Button>

            <Button onClick={handleClear} variant="destructive" className="flex items-center gap-2 px-6 py-2 rounded-full text-base bg-gradient-to-r from-rose-600 via-red-500 to-pink-500 text-white hover:shadow-red-400/50 hover:scale-105 transition-transform duration-200"><Trash2 size={18} /> Clear All</Button>

            <Button onClick={() => setDarkMode(!darkMode)} variant="secondary" className="flex items-center gap-2 px-6 py-2 rounded-full text-base shadow-md bg-gradient-to-r from-gray-200 via-gray-300 to-gray-200 dark:from-gray-700 dark:to-gray-800 hover:scale-105 transition-transform duration-200">{darkMode ? <Sun size={18} /> : <Moon size={18} />} {darkMode ? 'Light Mode' : 'Dark Mode'}</Button>
          </div>

          <div className="flex items-center justify-center gap-4 mt-2">
            <label className="flex items-center gap-2 text-sm opacity-90"><input type="checkbox" checked={livePreview} onChange={(e)=>setLivePreview(e.target.checked)} /> Live Preview</label>
            <label className="flex items-center gap-2 text-sm opacity-90"><input type="checkbox" checked={preserveParagraphs} onChange={(e)=>setPreserveParagraphs(e.target.checked)} /> Preserve Paragraph Breaks</label>
            <label className="flex items-center gap-2 text-sm opacity-90"><input type="checkbox" checked={useWorker} onChange={(e)=>setUseWorker(e.target.checked)} /> Use Web Worker</label>
          </div>

          <motion.textarea initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }} value={outputText} readOnly placeholder="Your cleaned text will appear here..." className={`w-full h-48 p-4 text-base rounded-xl border transition-all duration-300 resize-y shadow-inner ${darkMode ? 'bg-gray-800 text-white border-gray-700' : 'bg-gray-50 border-gray-300'}`} />

          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.7 }} className="flex flex-col sm:flex-row sm:justify-between gap-3 text-sm opacity-90 font-medium bg-gradient-to-r from-indigo-500/20 via-purple-500/20 to-pink-500/20 p-3 rounded-xl">
            <div>Words before: <strong>{wordsCount(inputText)}</strong> | After: <strong>{wordsCount(outputText)}</strong></div>
            <div>Chars before: <strong>{inputText.length}</strong> | After: <strong>{outputText.length}</strong></div>
          </motion.div>
        </CardContent>
      </Card>

      <motion.button onClick={() => window.location.reload()} className="mt-10 text-lg text-indigo-500 font-semibold hover:text-purple-600 hover:scale-110 transition-transform duration-300" whileHover={{ scale: 1.1 }}>🔄 Live Reload / Apply Changes</motion.button>

      {toast && (<motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }} className="fixed bottom-6 right-6 bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 text-white px-6 py-3 rounded-lg shadow-lg">{toast}</motion.div>)}
    </div>
  );
}