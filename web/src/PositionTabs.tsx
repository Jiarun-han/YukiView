import { say as localize } from "./language";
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
    <div
      className="yv-position-tabs"
      role="group"
      aria-label={localize("持仓范围", "Position filter")}
    >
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
              ? [
                  localize("持有中", "Open positions"),
                  localize("已清仓", "Closed"),
                  localize("待核对", "Needs review"),
                ][i]
              : [
                  localize("当前持仓", "Current positions"),
                  localize("历史清仓", "Closed positions"),
                  localize("待核对", "Needs review"),
                ][i]}
            <span>{state.counts[id]}</span>
          </button>
        ),
      )}
    </div>
  );
}
