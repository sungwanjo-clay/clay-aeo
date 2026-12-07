"""
Q4 Startup SLG sheet (.xlsx export) → the two tabs the VC and Partners list filters read, columns A and B only.

    python3 -I scripts/portfolio-lists-extract.py <workbook.xlsx> <out.json>

Writes {"top20": [[A, B], ...], "extended": [[A, B], ...]} (header row first, as the Sheets API returns values).
No other column is read (ARR, plans and contacts stay out of the files). Tab names: lib/plg/portfolio/lists.ts LIST_TAB.
Exit 3 when a tab is missing.
"""
import json, sys

import openpyxl

TABS = {'top20': 'Top 20', 'extended': 'Extended list Dec7 '}


def main():
    src, out = sys.argv[1], sys.argv[2]
    wb = openpyxl.load_workbook(src, read_only=True, data_only=True)
    names = {n.strip().lower(): n for n in wb.sheetnames}
    res = {}
    for key, tab in TABS.items():
        real = names.get(tab.strip().lower())
        if not real:
            print(f'lists: tab "{tab.strip()}" not found in the workbook'); sys.exit(3)
        rows = []
        for r in wb[real].iter_rows(min_col=1, max_col=2, values_only=True):
            rows.append(['' if v is None else str(v) for v in r])
        while rows and not any(rows[-1]):
            rows.pop()
        res[key] = rows
    json.dump(res, open(out, 'w'), indent=1)
    print(f'lists: extracted {len(res["top20"]) - 1} Top 20 rows and {len(res["extended"]) - 1} extended rows')


if __name__ == '__main__':
    main()
