with actual as (
 select sum(fills) as n,sum(pnl) as net from {{ ref('mart_portfolio_review') }}
), expected as (
 select count(*) as n,sum(pnl) as net from {{ ref('fct_fills') }}
)
select a.n from actual a cross join expected e where a.n<>e.n or a.net<>e.net or e.n=0
