import React, { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import { translateTextStream } from '../lib/gemini';
import { translateTextStreamOpenAI } from '../lib/openai';
import { translateTextStreamLocal } from '../lib/chromeAI';
import { parseTranslation } from '../lib/prompt';
import { clearResumeFlag, shouldResumeTranslation } from '../lib/pin';
import { ArrowDown, Loader2, Copy, Check, X } from 'lucide-react';

interface TranslatorProps {
    isModalOpen?: boolean;
}

export const Translator: React.FC<TranslatorProps> = ({ isModalOpen = false }) => {
    const {
        provider, apiKey, openaiApiKey, model, customPrompt,
        sourceText, translatedText, isTranslating: isLoading,
        setSourceText, setTranslatedText, setIsTranslating: setIsLoading
    } = useStore();
    const [status, setStatus] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const canTranslate = !isLoading && sourceText.trim().length > 0;

    const handleTranslate = async () => {
        if (!canTranslate) return;

        const currentKey = provider === 'gemini' ? apiKey : openaiApiKey;
        if (provider !== 'local' && !currentKey) {
            setError(`Please enter your ${provider === 'gemini' ? 'Gemini' : 'OpenAI'} API Key in settings first.`);
            return;
        }

        setIsLoading(true);
        setError(null);
        setTranslatedText(''); // Clear previous translation

        try {
            // Providers stream the raw response; only the <translation> block is shown.
            const startedAt = performance.now();
            let firstChunkAt: number | null = null;
            const onChunk = (raw: string) => {
                firstChunkAt ??= performance.now();
                setTranslatedText(parseTranslation(raw));
            };
            let raw: string;

            if (provider === 'local') {
                raw = await translateTextStreamLocal(
                    customPrompt,
                    sourceText,
                    (currentRaw) => {
                        setStatus(null);
                        onChunk(currentRaw);
                    },
                    (fraction) => setStatus(`Downloading on-device model… ${Math.round(fraction * 100)}%`)
                );
            } else {
                const streamFunction = provider === 'gemini' ? translateTextStream : translateTextStreamOpenAI;
                raw = await streamFunction(currentKey, model, customPrompt, sourceText, onChunk);
            }

            const result = parseTranslation(raw, true);
            const elapsed = (t: number | null) => (t === null ? '-' : `${Math.round(t - startedAt)} ms`);
            console.info(`[translate] ${provider}/${model}: first token ${elapsed(firstChunkAt)}, done ${elapsed(performance.now())}`);
            setTranslatedText(result);
            if (!result) throw new Error('The model returned an empty translation.');

            useStore.getState().addToHistory({
                source: sourceText,
                target: result,
            });
        } catch (err) {
            if (provider === 'local' || (err instanceof Error && err.message.startsWith('The model returned'))) {
                setError(err instanceof Error ? err.message : 'On-device translation failed.');
            } else {
                setError('Translation failed. Please check your API key and try again.');
            }
            console.error(err);
        } finally {
            setIsLoading(false);
            setStatus(null);
        }
    };

    // Pinned mid-translation: the popup (and its request) closed, so restart it here.
    const resumed = useRef(false);
    useEffect(() => {
        if (!shouldResumeTranslation || resumed.current) return;
        resumed.current = true;
        clearResumeFlag(); // don't re-run on reload / reopen
        handleTranslate();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleTranslateRef = useRef(handleTranslate);
    handleTranslateRef.current = handleTranslate;

    useEffect(() => {
        if (isModalOpen) return;

        const onWindowKeyDown = (e: KeyboardEvent) => {
            if (e.isComposing || e.keyCode === 229) return;
            if (e.key !== 'Enter') return;

            if (e.metaKey || e.ctrlKey) {
                e.preventDefault();
                handleTranslateRef.current();
                return;
            }

            if (!e.shiftKey && !e.altKey) {
                const target = e.target as HTMLElement | null;
                if (target && target.closest('button, a, input, textarea, select, [role="button"]')) {
                    return;
                }
                e.preventDefault();
                handleTranslateRef.current();
            }
        };

        window.addEventListener('keydown', onWindowKeyDown);
        return () => window.removeEventListener('keydown', onWindowKeyDown);
    }, [isModalOpen]);

    const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key !== 'Enter') return;

        if (e.metaKey || e.ctrlKey || (!e.shiftKey && !e.altKey)) {
            e.preventDefault();
            e.stopPropagation();
            handleTranslate();
        }
    };

    const copyToClipboard = async () => {
        if (!translatedText) return;
        await navigator.clipboard.writeText(translatedText);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const handleClear = () => {
        setSourceText('');
        setTranslatedText('');
        setError(null);
    };

    const panel = 'flex-1 min-h-0 flex flex-col bg-surface rounded-xl border border-line overflow-hidden';
    const panelHeader = 'h-9 px-3 flex-shrink-0 flex justify-between items-center border-b border-line/70';
    const panelTitle = 'text-xs font-medium uppercase tracking-wider text-muted';
    const panelAction = 'p-1 rounded-md text-muted hover:bg-subtle hover:text-ink transition-colors';

    return (
        <div className="flex flex-col h-full gap-2.5">
            {/* Source Input */}
            <div className={`${panel} focus-within:border-accent/60 transition-colors`}>
                <div className={panelHeader}>
                    <span className={panelTitle}>Source</span>
                    {sourceText && (
                        <button onClick={handleClear} className={panelAction} title="Clear input">
                            <X size={15} />
                        </button>
                    )}
                </div>
                <textarea
                    autoFocus
                    value={sourceText}
                    onChange={(e) => setSourceText(e.target.value)}
                    onKeyDown={handleTextareaKeyDown}
                    placeholder="Paste your text here… (Enter to translate, Shift+Enter for new line)"
                    className="flex-1 w-full px-3.5 py-3 text-sm leading-relaxed resize-none focus:outline-none bg-transparent text-ink placeholder:text-muted/60"
                />
            </div>

            {/* Action */}
            <div className="flex items-center justify-center gap-3">
                <button
                    onClick={handleTranslate}
                    disabled={!canTranslate}
                    title="Translate (Enter or Ctrl/⌘ + Enter)"
                    className="inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-medium bg-accent text-accent-fg hover:bg-accent-hover disabled:bg-subtle disabled:text-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                >
                    {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowDown className="w-4 h-4" />}
                    {isLoading ? 'Translating' : 'Translate'}
                </button>
            </div>

            {/* Translated Output */}
            <div className={panel}>
                <div className={panelHeader}>
                    <span className={panelTitle}>Translation</span>
                    {translatedText && (
                        <button onClick={copyToClipboard} className={panelAction} title="Copy to clipboard">
                            {copied ? <Check size={15} className="text-accent" /> : <Copy size={15} />}
                        </button>
                    )}
                </div>
                <div className="flex-1 px-3.5 py-3 overflow-auto text-sm leading-relaxed">
                    {translatedText ? (
                        <div className="whitespace-pre-wrap">{translatedText}</div>
                    ) : (
                        <div className="h-full flex items-center justify-center text-muted/70">
                            {status ?? (isLoading ? 'Working…' : 'Translation will appear here')}
                        </div>
                    )}
                </div>
            </div>

            {error && (
                <div className="px-3 py-2 rounded-lg text-xs text-center text-danger bg-danger/10 border border-danger/20">
                    {error}
                </div>
            )}
        </div>
    );
};
