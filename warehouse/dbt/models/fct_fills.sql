select s.*,
       case when side='BUY' then amount else -basis_released end as basis_delta,
       case when side='SELL' then amount-basis_released else 0 end as pnl,
       case when side='SELL' then gross-gross_released else 0 end as gross_pnl,
       case when side='BUY' then amount-gross else gross-amount end as cash_gap
from {{ ref('stg_fills') }} s
