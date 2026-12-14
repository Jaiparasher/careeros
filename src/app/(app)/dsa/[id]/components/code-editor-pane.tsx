"use client";

import CodeMirror from "@uiw/react-codemirror";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { python } from "@codemirror/lang-python";
import { javascript } from "@codemirror/lang-javascript";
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

function getLanguageExtension(language: SupportedCodeLanguage) {
  switch (language) {
    case "Java":
      return java();
    case "C++":
      return cpp();
    case "Python":
      return python();
    case "JavaScript":
      return javascript({ jsx: false, typescript: false });
  }
}

export function CodeEditorPane({
  language,
  value,
  onChange,
  fontSize = 14,
  readOnly = false,
  height = "440px",
}: CodeEditorPaneProps) {
  return (
    <div className="overflow-hidden rounded-b-md border-t border-neutral-800 bg-[#282c34]">
      <CodeMirror
        value={value}
        height={height}
        theme={oneDark}
        extensions={[getLanguageExtension(language)]}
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
