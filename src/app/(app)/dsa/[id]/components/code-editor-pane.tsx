"use client";

import { useEffect, useMemo, useState } from "react";
import CodeMirror, { type Extension } from "@uiw/react-codemirror";
import { oneDark } from "@codemirror/theme-one-dark";
import type { SupportedCodeLanguage } from "@/features/dsa/specs-types";

interface CodeEditorPaneProps {
  language: SupportedCodeLanguage;
  value: string;
  onChange: (value: string) => void;
  fontSize?: number;
  readOnly?: boolean;
  height?: string;
}

const extensionCache = new Map<SupportedCodeLanguage, Extension>();

async function loadLanguageExtension(language: SupportedCodeLanguage): Promise<Extension> {
  const cached = extensionCache.get(language);
  if (cached) return cached;

  let ext: Extension;
  switch (language) {
    case "Java": {
      const mod = await import("@codemirror/lang-java");
      ext = mod.java();
      break;
    }
    case "C++": {
      const mod = await import("@codemirror/lang-cpp");
      ext = mod.cpp();
      break;
    }
    case "Python": {
      const mod = await import("@codemirror/lang-python");
      ext = mod.python();
      break;
    }
    case "JavaScript": {
      const mod = await import("@codemirror/lang-javascript");
      ext = mod.javascript({ jsx: false, typescript: false });
      break;
    }
  }
  extensionCache.set(language, ext);
  return ext;
}

export function CodeEditorPane({
  language,
  value,
  onChange,
  fontSize = 14,
  readOnly = false,
  height = "440px",
}: CodeEditorPaneProps) {
  const [loadedLang, setLoadedLang] = useState<{
    language: SupportedCodeLanguage;
    ext: Extension;
  } | null>(() => {
    const cached = extensionCache.get(language);
    return cached ? { language, ext: cached } : null;
  });

  useEffect(() => {
    const cached = extensionCache.get(language);
    if (cached) {
      setLoadedLang({ language, ext: cached });
      return;
    }

    let cancelled = false;
    loadLanguageExtension(language)
      .then((ext) => {
        if (!cancelled) {
          setLoadedLang({ language, ext });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedLang(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [language]);

  const extensions = useMemo(
    () => (loadedLang && loadedLang.language === language ? [loadedLang.ext] : []),
    [loadedLang, language]
  );

  return (
    <div className="overflow-hidden rounded-b-md border-t border-neutral-800 bg-[#282c34]">
      <CodeMirror
        value={value}
        height={height}
        theme={oneDark}
        extensions={extensions}
        onChange={onChange}
        readOnly={readOnly}
        basicSetup={{
          lineNumbers: true,
          highlightActiveLineGutter: true,
          foldGutter: true,
          autocompletion: true,
          bracketMatching: true,
          closeBrackets: true,
          indentOnInput: true,
          tabSize: 4,
        }}
        style={{ fontSize: `${fontSize}px` }}
      />
    </div>
  );
}
