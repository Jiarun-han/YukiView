with result as (
 select symbol, sum(delta) as delta, sum(pnl) as pnl, sum(gross_pnl) as gross_pnl,
        sum(basis_delta) as basis_delta, sum(fills) as fills
 from {{ ref('fct_position_daily') }} group by symbol
)
select o.*, coalesce(r.fills,0) as fills,
       o.initial_qty + coalesce(r.delta,0) as closing_qty,
       o.initial_basis + coalesce(r.basis_delta,0) as closing_basis,
       o.broker_qty - (o.initial_qty + coalesce(r.delta,0)) as diff,
       coalesce(r.pnl,0) as realized, coalesce(r.gross_pnl,0) as gross_realized
from {{ source('landing','observations') }} o left join result r on o.symbol=r.symbol
