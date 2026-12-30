import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import { authFetch } from "../keycloak";

interface PdfPagesPreviewProps {
  projectId: string;
  docPath: string;
  pageCount: number;
  title?: string;
}

interface PageState {
  state: "loading" | "ready" | "error";
  dataUrl?: string;
  error?: string;
}

export function PdfPagesPreview({
  projectId,
  docPath,
  pageCount,
  title,
}: PdfPagesPreviewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const requestedRef = useRef<Set<number>>(new Set());
  const requestSeqRef = useRef(0);
  const [zoom, setZoom] = useState(1);
  const [stageWidth, setStageWidth] = useState(0);
  const [pages, setPages] = useState<Record<number, PageState>>({});
  const [currentPage, setCurrentPage] = useState(1);
  const totalPages = Math.max(1, pageCount);

  const loadPage = useCallback(
    async (pageNumber: number) => {
      if (!projectId || !docPath) return;
      if (requestedRef.current.has(pageNumber)) return;
      requestedRef.current.add(pageNumber);
      const seq = requestSeqRef.current;
      setPages((previous) => ({
        ...previous,
        [pageNumber]: { state: "loading" },
      }));
      try {
        const response = await authFetch(
          `/api/v1/projects/${projectId}/documents/pdf-page?path=${encodeURIComponent(docPath)}&page=${pageNumber}&scale=2`,
        );
        if (!response.ok) throw new Error(`渲染失败：${response.status}`);
        const body = (await response.json()) as { dataUrl: string };
        if (requestSeqRef.current !== seq) return;
        setPages((previous) => ({
          ...previous,
          [pageNumber]: { state: "ready", dataUrl: body.dataUrl },
        }));
      } catch (error) {
        if (requestSeqRef.current !== seq) return;
        setPages((previous) => ({
          ...previous,
          [pageNumber]: {
            state: "error",
            error: error instanceof Error ? error.message : "PDF 渲染失败",
          },
        }));
      }
    },
    [projectId, docPath],
  );

  // Reset when switching documents / page counts.
  useEffect(() => {
    requestSeqRef.current += 1;
    requestedRef.current = new Set();
    setPages({});
    setZoom(1);
    setCurrentPage(1);
    const stage = stageRef.current;
    if (stage) stage.scrollTop = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docPath, totalPages]);

  // Load the visible page and its immediate neighbor.
  useEffect(() => {
    void loadPage(currentPage);
    if (currentPage < totalPages) void loadPage(currentPage + 1);
  }, [currentPage, totalPages, loadPage]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const update = () => setStageWidth(stage.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const handleScroll = () => {
    const stage = stageRef.current;
    if (!stage) return;
    const stageTop = stage.getBoundingClientRect().top;
    let nextPage = 1;
    pageRefs.current.forEach((element, index) => {
      if (!element) return;
      const rect = element.getBoundingClientRect();
      if (rect.top - stageTop <= 80) nextPage = index + 1;
    });
    setCurrentPage(nextPage);
  };

  const goToPage = (pageNumber: number) => {
    const target = Math.max(1, Math.min(totalPages, pageNumber));
    setCurrentPage(target);
    const element = pageRefs.current[target - 1];
    const stage = stageRef.current;
    if (element && stage) {
      const delta =
        element.getBoundingClientRect().top -
        stage.getBoundingClientRect().top;
      stage.scrollTo({ top: stage.scrollTop + delta - 8 });
    }
  };

  const fitWidth = Math.max(240, (stageWidth || 800) - 24);
  const displayWidth = Math.round(fitWidth * zoom);

  return (
    <div className="pdf-preview">
      <div className="pdf-preview-toolbar">
        <button
          type="button"
          className="pdf-tool-btn"
          disabled={currentPage <= 1}
          onClick={() => goToPage(currentPage - 1)}
          aria-label="上一页"
        >
          <ChevronLeft size={14} />
        </button>
        <span className="pdf-page-info">
          {currentPage} / {totalPages}
        </span>
        <button
          type="button"
          className="pdf-tool-btn"
          disabled={currentPage >= totalPages}
          onClick={() => goToPage(currentPage + 1)}
          aria-label="下一页"
        >
          <ChevronRight size={14} />
        </button>
        <span className="pdf-toolbar-spacer" />
        <button
          type="button"
          className="pdf-tool-btn"
          onClick={() =>
            setZoom((current) =>
              Math.max(0.5, Number((current - 0.25).toFixed(2))),
            )
          }
          aria-label="缩小"
        >
          <Minus size={14} />
        </button>
        <span className="pdf-zoom-info">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          className="pdf-tool-btn"
          onClick={() =>
            setZoom((current) =>
              Math.min(3, Number((current + 0.25).toFixed(2))),
            )
          }
          aria-label="放大"
        >
          <Plus size={14} />
        </button>
      </div>
      <div
        className="pdf-preview-stage"
        ref={stageRef}
        onScroll={handleScroll}
      >
        <div className="pdf-preview-pages">
          {Array.from({ length: totalPages }, (_, index) => {
            const pageNumber = index + 1;
            const page = pages[pageNumber];
            return (
              <div
                key={pageNumber}
                ref={(node) => {
                  pageRefs.current[index] = node;
                }}
                className="pdf-preview-page"
                data-page={pageNumber}
                style={{
                  width: `${displayWidth}px`,
                  minHeight: `${Math.round(displayWidth * 1.414)}px`,
                }}
              >
                {(!page || page.state === "loading") && (
                  <div className="pdf-preview-page-loading">
                    正在加载第 {pageNumber} 页…
                  </div>
                )}
                {page?.state === "error" && (
                  <div className="pdf-preview-page-error">
                    <span>{page.error}</span>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        requestedRef.current.delete(pageNumber);
                        void loadPage(pageNumber);
                      }}
                    >
                      重试
                    </button>
                  </div>
                )}
                {page?.state === "ready" && page.dataUrl && (
                  <img
                    src={page.dataUrl}
                    alt={`${title ?? "PDF"} 第 ${pageNumber} 页`}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
