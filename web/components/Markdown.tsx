import ReactMarkdown, { type Components } from "react-markdown";

// Model text can echo CI output, so: no raw HTML (react-markdown's default), no images, links open
// in a new tab without referrer, and unsafe URLs are dropped by react-markdown's default urlTransform.
const parts: Components = {
  p: ({ children }) => <p className="my-1.5 first:mt-0 last:mb-0">{children}</p>,
  h1: ({ children }) => <h3 className="mb-1 mt-3 text-base font-semibold text-bone first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="mb-1 mt-3 text-base font-semibold text-bone first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="mb-1 mt-3 font-semibold text-bone first:mt-0">{children}</h4>,
  h4: ({ children }) => <h4 className="mb-1 mt-2 font-semibold text-bone first:mt-0">{children}</h4>,
  ul: ({ children }) => <ul className="my-1.5 list-disc space-y-1 pl-5 marker:text-fog">{children}</ul>,
  ol: ({ children }) => <ol className="my-1.5 list-decimal space-y-1 pl-5 marker:text-fog">{children}</ol>,
  li: ({ children }) => <li className="pl-0.5">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-bone">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  code: ({ children }) => (
    <code className="break-words rounded bg-void/80 px-1 py-0.5 font-mono text-[0.85em] text-moon">{children}</code>
  ),
  pre: ({ children }) => (
    <pre className="my-2 max-h-72 overflow-auto rounded bg-void/80 p-2 font-mono text-xs [&_code]:bg-transparent [&_code]:p-0">
      {children}
    </pre>
  ),
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-moon underline underline-offset-2">
      {children}
    </a>
  ),
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 border-line pl-3 text-fog">{children}</blockquote>,
  hr: () => <hr className="my-3 border-line" />,
};

export function Markdown({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`break-words ${className}`}>
      <ReactMarkdown components={parts} disallowedElements={["img"]} unwrapDisallowed>
        {text}
      </ReactMarkdown>
    </div>
  );
}
