with daily as (
 select portfolio_key, trade_day, sum(fills) as fills, count(*) as instruments,
        sum(pnl) as pnl, sum(gross_pnl) as gross_pnl, sum(cash_gap) as cash_gap
 from {{ ref('fct_position_daily') }} group by portfolio_key,trade_day
)
select d.*, sum(pnl) over (partition by portfolio_key order by trade_day rows unbounded preceding) as running_pnl
from daily d
