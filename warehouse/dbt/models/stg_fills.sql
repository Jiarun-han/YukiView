select portfolio_key, event_key, batch_key, order_key, symbol, seq, trade_day,
       executed_at, received_at, side, qty, price, amount, gross,
       basis_released, gross_released,
       case when side='BUY' then qty else -qty end as signed_qty
from {{ source('landing','executions') }}
