import { memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export const MarkdownText = memo(function MarkdownText({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          a: ({ href, children }) => href && /^https?:\/\//i.test(href)
            ? <a href={href} target="_blank" rel="noreferrer">{children}</a>
            : <>{children}</>,
          img: ({ alt }) => <>{alt}</>,
          table: ({ children }) => <div className="markdown-table" tabIndex={0}><table>{children}</table></div>,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
});
