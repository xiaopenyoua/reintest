import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export function MarkdownText({ text }: { text: string }) {
  return (
    <div className="markdown-body">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ node, ...props }) {
            void node;
            return <a {...props} target="_blank" rel="noreferrer" />;
          },
          table({ node, ...props }) {
            void node;
            return (
              <div className="md-table-wrap">
                <table {...props} />
              </div>
            );
          },
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
