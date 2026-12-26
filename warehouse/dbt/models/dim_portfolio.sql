select distinct portfolio_key, book_mode, 'USD' as currency from {{ source('landing','observations') }}
