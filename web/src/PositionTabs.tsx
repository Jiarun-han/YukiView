import { type usePositionGroup } from "./positionView";
import "./positions.css";
export function PositionTabs({
  state,
  change,
  compact = false,
}: {
  state: ReturnType<typeof usePositionGroup>;
  change?: () => void;
  compact?: boolean;
}) {
  return (
    <div className="yv-position-tabs" role="group" aria-label="持仓范围">
      {(["current", "closed", "review"] as const).map((id, i) =>
        id === "review" &&
        !state.counts.review &&
        state.active !== "review" ? null : (
          <button
            key={id}
            type="button"
            aria-pressed={state.active === id}
            onClick={() => {
              state.set(id);
              change?.();
            }}
          >
            {compact
              ? ["持有中", "已清仓", "待核对"][i]
              : ["当前持仓", "历史清仓", "待核对"][i]}
            <span>{state.counts[id]}</span>
          </button>
        ),
      )}
    </div>
  );
}
