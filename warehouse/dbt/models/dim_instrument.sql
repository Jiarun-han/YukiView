select symbol, initial_qty, initial_basis from {{ source('landing','observations') }}
