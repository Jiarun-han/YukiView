select portfolio_key,symbol,trade_day from {{ ref('fct_position_daily') }}
group by portfolio_key,symbol,trade_day having count(*)<>1
