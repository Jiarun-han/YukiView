-- One row per active month. Break ties by the earliest trade date.
with daily as (
  select date_trunc('month', trade_day) as month_start,
         trade_day, fills, pnl
  from mart_portfolio_review
)
select month_start, trade_day as lowest_day, pnl as lowest_pnl,
       sum(fills) over (partition by month_start) as monthly_fills,
       sum(pnl) over (partition by month_start) as monthly_pnl
from daily
qualify row_number() over (
  partition by month_start order by pnl, trade_day
) = 1
order by month_start desc
