import { useCallback } from "react";
import { useLocation, useNavigate, type NavigateOptions, type To } from "react-router-dom";
import { useAppData } from "./app-data";
import { workspacePath } from "./workspace-url";

/** useNavigate 的包装：自动补齐当前工作区的路径前缀 /{workspaceId}/...。 */
export function useAppNavigate() {
  const navigate = useNavigate();
  const location = useLocation();
  const { activeWorkspaceId } = useAppData();
  return useCallback(
    (to: To, options?: NavigateOptions) => {
      if (typeof to !== "string") {
        navigate(to, options);
        return;
      }
      navigate(workspacePath(activeWorkspaceId, to), options);
    },
    [navigate, activeWorkspaceId],
  );
}
