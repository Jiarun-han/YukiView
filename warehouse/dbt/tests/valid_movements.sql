with steps as (
select f.symbol, seq, qty, price, amount,
       i.initial_qty + sum(signed_qty) over(partition by f.symbol order by seq rows unbounded preceding) as balance,
       row_number() over(partition by f.symbol order by seq) as expected_seq
from {{ ref('fct_fills') }} f join {{ ref('dim_instrument') }} i on i.symbol=f.symbol
)
select * from steps where qty<=0 or price<=0 or amount<0 or balance<0 or seq<>expected_seq
