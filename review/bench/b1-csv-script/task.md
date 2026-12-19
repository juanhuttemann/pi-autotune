Create a Python script `summarize_sales.py` in this directory that:
- takes a CSV file path as its only command-line argument
- CSV header is `date,region,product,quantity,unit_price`
- ignores blank lines, lines whose first field starts with `#`, and rows with an empty region
- normalizes region to trimmed uppercase
- quantities are positive integers; invalid quantity or non-numeric price is an error (exit 2)
- prints one line per region: `REGION,total_cents` sorted by total_cents descending then region ascending
- total_cents is the integer sum of `round(quantity * unit_price * 100)` for that region
- exits 2 with a message on stderr for a missing/extra argument or unreadable file
Use only the Python standard library.
