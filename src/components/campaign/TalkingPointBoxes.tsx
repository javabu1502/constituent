'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';

const PLACEHOLDERS = [
  'Child care now costs more than rent for many families here',
  'Providers are closing faster than new ones open',
  'Please fund the state child care assistance program',
];

/** One growing box. A long point wraps inside its own box. */
function PointBox({
  id,
  value,
  placeholder,
  label,
  onChange,
  onEnter,
  boxRef,
}: {
  id?: string;
  value: string;
  placeholder: string;
  label: string;
  onChange: (v: string) => void;
  onEnter: () => void;
  boxRef: (el: HTMLTextAreaElement | null) => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    // The text wraps again when the box changes width, so measure again.
    if (typeof ResizeObserver === 'undefined') return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [value]);
  return (
    <textarea
      id={id}
      ref={(el) => { ref.current = el; boxRef(el); }}
      aria-label={label}
      value={value}
      rows={1}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        // Enter that accepts an input-method candidate is not a new point.
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          onEnter();
        }
      }}
      className="flex-1 min-w-0 px-4 py-2.5 border border-gray-300 dark:border-gray-600 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600 focus:border-transparent resize-none overflow-hidden bg-surface dark:bg-gray-700 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500"
    />
  );
}

/**
 * Talking points, one box per point. The form stores them joined by newlines,
 * so a line break typed or pasted into a box starts a new box instead.
 */
export function TalkingPointBoxes({
  boxes,
  onChange,
  max,
  firstId = 'campaign-talking-points',
}: {
  boxes: string[];
  onChange: (boxes: string[]) => void;
  max: number;
  firstId?: string;
}) {
  const refs = useRef<Array<HTMLTextAreaElement | null>>([]);
  // The box to focus once it exists. A timer could fire before the new box
  // rendered, which left the cursor on the Add button.
  const pendingFocus = useRef<number | null>(null);
  const focusAt = (i: number) => { pendingFocus.current = i; };
  useEffect(() => {
    const i = pendingFocus.current;
    if (i === null) return;
    pendingFocus.current = null;
    refs.current[i]?.focus();
  }, [boxes]);

  const update = (i: number, value: string) => {
    if (!/[\r\n]/.test(value)) {
      onChange(boxes.map((b, j) => (j === i ? value : b)));
      return;
    }
    // A pasted list: each line is its own point.
    const pasted = value.replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
    // Never more boxes than the limit: lines past it join the last box.
    const room = Math.max(1, max - (boxes.length - 1));
    const lines = pasted.length > room ? [...pasted.slice(0, room - 1), pasted.slice(room - 1).join(' ')] : pasted;
    const next = [...boxes.slice(0, i), ...(lines.length ? lines : ['']), ...boxes.slice(i + 1)];
    onChange(next);
    focusAt(i + Math.max(lines.length, 1) - 1);
  };

  const add = (at: number) => {
    if (boxes.length >= max) return;
    onChange([...boxes.slice(0, at), '', ...boxes.slice(at)]);
    focusAt(at);
  };

  const remove = (i: number) => {
    const next = boxes.filter((_, j) => j !== i);
    onChange(next.length ? next : ['']);
  };

  return (
    <div className="space-y-2">
      {boxes.map((b, i) => (
        <div key={i} className="flex items-start gap-2">
          <PointBox
            id={i === 0 ? firstId : undefined}
            value={b}
            label={`Talking point ${i + 1}`}
            placeholder={PLACEHOLDERS[i] ?? ''}
            onChange={(v) => update(i, v)}
            onEnter={() => add(i + 1)}
            boxRef={(el) => { refs.current[i] = el; }}
          />
          {(boxes.length > 1 || b) && (
            <button
              type="button"
              onClick={() => remove(i)}
              aria-label={`Remove talking point ${i + 1}`}
              className="shrink-0 mt-1.5 px-2 py-1 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
            >
              Remove
            </button>
          )}
        </div>
      ))}
      {boxes.length < max && (
        <button
          type="button"
          onClick={() => add(boxes.length)}
          className="text-sm font-medium text-purple-700 dark:text-purple-300 hover:underline"
        >
          + Add a point
        </button>
      )}
    </div>
  );
}
