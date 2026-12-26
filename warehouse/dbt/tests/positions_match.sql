select symbol from {{ ref('fct_quality_check') }}
where diff is null or diff<>0 or verified<>1
   or round(realized,2)<>ref_pnl or round(gross_realized,2)<>ref_gross
   or round(closing_basis,2)<>ref_basis
