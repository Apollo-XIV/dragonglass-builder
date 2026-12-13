/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * The adapter's React wrapper. The value lives in the page's draft, not the editor: edits go up
 * through `onChange`, and the prop is written back only when it differs from the document, which
 * is when another lens changed the text. Writing it back on every keystroke would jump the caret.
 */

import { forwardRef, useEffect, useImperativeHandle, useRef, type ReactNode } from "react";
import { usePlugin } from "../context";
import { createProseEditor, type ProseEditorHandle } from "./prose-editor";

export interface ProseEditorProps {
  value: string;
  placeholder?: string;
  sourcePath?: string;
  onChange(value: string): void;
}

export interface ProseEditorRef {
  focus(): void;
}

export const ProseEditor = forwardRef<ProseEditorRef, ProseEditorProps>(function ProseEditor({ value, placeholder, sourcePath, onChange }, ref): ReactNode {
  const { app } = usePlugin();
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<ProseEditorHandle | undefined>(undefined);
  // The latest callback, so a new closure never rebuilds the editor.
  const latest = useRef(onChange);
  latest.current = onChange;
  // What an editor made now should start with, so one rebuilt by StrictMode loses nothing.
  const current = useRef(value);
  current.current = value;

  useEffect(() => {
    if (!host.current) return;
    // StrictMode runs this, destroys it and runs it again: each run makes its own editor.
    const made = createProseEditor(app, host.current, {
      value: current.current,
      placeholder,
      sourcePath,
      onChange: (v) => latest.current(v),
    });
    handle.current = made;
    return () => {
      made.destroy();
      if (handle.current === made) handle.current = undefined;
    };
  }, [app, placeholder, sourcePath]);

  useEffect(() => {
    const h = handle.current;
    if (h && h.getValue() !== value) h.setValue(value);
  }, [value]);

  useImperativeHandle(ref, () => ({ focus: () => handle.current?.focus() }), []);

  return <div ref={host} className="dg-editor-prose" />;
});
