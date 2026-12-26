with activity as (
    select portfolio_key, symbol, trade_day, count(*) as fills,
           sum(signed_qty) as delta, sum(basis_delta) as basis_delta,
           sum(pnl) as pnl, sum(gross_pnl) as gross_pnl, sum(cash_gap) as cash_gap
    from {{ ref('fct_fills') }} f
    where not exists (select 1 from {{ source('landing','carry') }} c where c.symbol=f.symbol)
    group by portfolio_key, symbol, trade_day
)
select a.*, i.initial_qty + sum(a.delta) over (
           partition by a.portfolio_key,a.symbol order by a.trade_day rows unbounded preceding) as closing_qty,
       i.initial_basis + sum(a.basis_delta) over (
           partition by a.portfolio_key,a.symbol order by a.trade_day rows unbounded preceding) as closing_basis
from activity a join {{ ref('dim_instrument') }} i on i.symbol=a.symbol
union all
select * from {{ source('landing','carry') }}
